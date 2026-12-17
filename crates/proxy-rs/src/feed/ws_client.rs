//! Outbound WebSocket connections (the Dhan feed and the Kite ticker): tokio-tungstenite over the
//! platform TLS stack (native-tls: OpenSSL on Linux, Security.framework on macOS and iOS, SChannel
//! on Windows). Dhan's feed edge answers rustls handshakes with HTTP 429 while it accepts OpenSSL
//! (Node), so the feeds do not use rustls; the REST calls (reqwest) still do.
//!
//! No `Sec-WebSocket-Extensions: permessage-deflate` is offered (Node's `ws` offers it): tungstenite
//! cannot inflate, and a server that accepted it would send compressed frames it rejects.
//!
//! Corporate networks (and some machines) reach the internet only through an HTTP proxy that
//! tunnels with `CONNECT` and may re-terminate TLS with its own CA, so, like reqwest:
//! - `HTTPS_PROXY` / `https_proxy` (for `wss://`) or `HTTP_PROXY` / `http_proxy` (for `ws://`),
//!   unless `NO_PROXY` / `no_proxy` excludes the host (names, `.suffix` / `*.suffix` domains, IPs,
//!   CIDRs, `*`). `http://user:pass@host:port` proxies get `Proxy-Authorization: Basic`.
//! - TLS roots: the OS trust store (OpenSSL on Linux also reads `SSL_CERT_FILE` / `SSL_CERT_DIR`
//!   itself), plus the certificates in the PEM bundle named by `SSL_CERT_FILE` and the PEM files in
//!   `SSL_CERT_DIR`, added explicitly so they count on macOS, iOS and Windows too.
//!
//! The settings are read from the environment once, when the server starts ([`Net::from_env`]).
//! The request URL carries the access token and the proxy URL may carry a password: neither is ever
//! put in a log line or an error message.

use std::net::IpAddr;
use std::path::Path;
use std::time::Duration;

use rustls_pki_types::pem::PemObject;
use rustls_pki_types::CertificateDer;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Error as WsError;
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream};

pub type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// How long a proxy may take to answer `CONNECT`.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug)]
pub enum ConnectError {
    /// The server answered the handshake with this HTTP status (ws: `unexpected-response`).
    Http(u16),
    /// Anything else (DNS, TCP, proxy, TLS, protocol).
    Other(String),
}

impl ConnectError {
    /// The `error` event's message as the `ws` package words it, where it matters (`429` is
    /// looked for in it). Never contains the URL, so never a token.
    pub fn message(&self) -> String {
        match self {
            Self::Http(s) => format!("Unexpected server response: {s}"),
            Self::Other(m) => m.clone(),
        }
    }
}

// ── Proxy settings ────────────────────────────────────────────────────────────────────────────

/// An `http://[user:pass@]host[:port]` proxy. `Debug` never prints the credentials.
#[derive(Clone, PartialEq)]
pub struct ProxyUrl {
    pub host: String,
    pub port: u16,
    /// `Basic …` value for `Proxy-Authorization`, when the URL has credentials.
    auth: Option<String>,
}

impl std::fmt::Debug for ProxyUrl {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "ProxyUrl({}:{}{})",
            self.host,
            self.port,
            if self.auth.is_some() { ", <auth>" } else { "" }
        )
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn base64(input: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for c in input.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            if i <= c.len() {
                out.push(T[((n >> shift) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

impl ProxyUrl {
    /// Parse a proxy URL as reqwest / curl take it (`http://` assumed when there is no scheme;
    /// port 80 by default). `None` for an empty value or another scheme (HTTPS or SOCKS proxies
    /// are not supported here).
    pub fn parse(raw: &str) -> Option<Self> {
        let raw = raw.trim();
        if raw.is_empty() {
            return None;
        }
        let rest = match raw.split_once("://") {
            Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => rest,
            Some(_) => return None,
            None => raw,
        };
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        let (userinfo, hostport) = match authority.rsplit_once('@') {
            Some((u, h)) => (Some(u), h),
            None => (None, authority),
        };
        let (host, port) = if let Some(v6) = hostport.strip_prefix('[') {
            let (h, after) = v6.split_once(']')?;
            (h.to_string(), after.strip_prefix(':').map(str::to_string))
        } else {
            match hostport.rsplit_once(':') {
                Some((h, p)) => (h.to_string(), Some(p.to_string())),
                None => (hostport.to_string(), None),
            }
        };
        if host.is_empty() {
            return None;
        }
        let port = match port.filter(|p| !p.is_empty()) {
            Some(p) => p.parse().ok()?,
            None => 80,
        };
        let auth = userinfo.map(|u| {
            let (user, pass) = u.split_once(':').unwrap_or((u, ""));
            format!(
                "Basic {}",
                base64(format!("{}:{}", percent_decode(user), percent_decode(pass)).as_bytes())
            )
        });
        Some(Self { host, port, auth })
    }
}

/// One `NO_PROXY` entry.
#[derive(Debug, Clone, PartialEq)]
enum NoProxyRule {
    All,
    Ip(IpAddr),
    Cidr(IpAddr, u8),
    /// A domain: matches itself and its subdomains (`.example.com`, `*.example.com` and
    /// `example.com` all mean the same, as in reqwest and curl).
    Domain(String),
}

/// `NO_PROXY` / `no_proxy`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NoProxy(Vec<NoProxyRule>);

fn ip_in(ip: IpAddr, net: IpAddr, bits: u8) -> bool {
    match (ip, net) {
        (IpAddr::V4(a), IpAddr::V4(n)) if bits <= 32 => {
            let mask = if bits == 0 {
                0
            } else {
                u32::MAX << (32 - bits)
            };
            u32::from(a) & mask == u32::from(n) & mask
        }
        (IpAddr::V6(a), IpAddr::V6(n)) if bits <= 128 => {
            let mask = if bits == 0 {
                0
            } else {
                u128::MAX << (128 - bits)
            };
            u128::from(a) & mask == u128::from(n) & mask
        }
        _ => false,
    }
}

impl NoProxy {
    pub fn parse(raw: &str) -> Self {
        let mut rules = Vec::new();
        for item in raw.split(',') {
            let item = item.trim().to_ascii_lowercase();
            if item.is_empty() {
                continue;
            }
            if item == "*" {
                rules.push(NoProxyRule::All);
                continue;
            }
            if let Some((addr, bits)) = item.split_once('/') {
                if let (Ok(ip), Ok(bits)) = (addr.trim_matches(['[', ']']).parse(), bits.parse()) {
                    rules.push(NoProxyRule::Cidr(ip, bits));
                }
                continue;
            }
            let bare = item.trim_start_matches('[');
            let bare = bare.split(']').next().unwrap_or(bare);
            if let Ok(ip) = bare.parse::<IpAddr>() {
                rules.push(NoProxyRule::Ip(ip));
                continue;
            }
            // `host:port` entries: the port is ignored.
            let host = item.rsplit_once(':').map_or(item.as_str(), |(h, _)| h);
            let domain = host.trim_start_matches("*.").trim_start_matches('.');
            if !domain.is_empty() {
                rules.push(NoProxyRule::Domain(domain.to_string()));
            }
        }
        Self(rules)
    }

    /// Whether `host` (a name or an IP literal, brackets allowed) bypasses the proxy.
    pub fn matches(&self, host: &str) -> bool {
        let host = host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .to_ascii_lowercase();
        let host = host.trim_end_matches('.');
        let ip = host.parse::<IpAddr>().ok();
        self.0.iter().any(|r| match r {
            NoProxyRule::All => true,
            NoProxyRule::Ip(a) => ip == Some(*a),
            NoProxyRule::Cidr(net, bits) => ip.is_some_and(|ip| ip_in(ip, *net, *bits)),
            NoProxyRule::Domain(d) => {
                ip.is_none() && (host == d || host.ends_with(&format!(".{d}")))
            }
        })
    }
}

/// The proxy environment.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ProxySettings {
    /// For `wss://` (`HTTPS_PROXY` / `https_proxy`).
    pub https: Option<ProxyUrl>,
    /// For `ws://` (`HTTP_PROXY` / `http_proxy`).
    pub http: Option<ProxyUrl>,
    pub no_proxy: NoProxy,
}

impl ProxySettings {
    /// From an environment lookup (`get(name)`); the upper-case name wins, as in reqwest.
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let first = |a: &str, b: &str| get(a).filter(|v| !v.trim().is_empty()).or_else(|| get(b));
        Self {
            https: first("HTTPS_PROXY", "https_proxy")
                .as_deref()
                .and_then(ProxyUrl::parse),
            http: first("HTTP_PROXY", "http_proxy")
                .as_deref()
                .and_then(ProxyUrl::parse),
            no_proxy: NoProxy::parse(&first("NO_PROXY", "no_proxy").unwrap_or_default()),
        }
    }

    /// The proxy for this target, if any.
    pub fn for_target(&self, secure: bool, host: &str) -> Option<&ProxyUrl> {
        let p = if secure {
            self.https.as_ref()
        } else {
            self.http.as_ref()
        }?;
        (!self.no_proxy.matches(host)).then_some(p)
    }
}

// ── TLS roots ─────────────────────────────────────────────────────────────────────────────────

/// The certificates of `SSL_CERT_FILE` and of the PEM files in `SSL_CERT_DIR` (a `:`-separated
/// list, as OpenSSL takes it). Unreadable or malformed entries are skipped.
pub fn extra_roots(
    cert_file: Option<&Path>,
    cert_dirs: Option<&str>,
) -> Vec<native_tls::Certificate> {
    let mut out = Vec::new();
    let mut add_pem = |path: &Path| {
        if let Ok(iter) = CertificateDer::pem_file_iter(path) {
            out.extend(
                iter.flatten()
                    .filter_map(|der| native_tls::Certificate::from_der(&der).ok()),
            );
        }
    };
    if let Some(f) = cert_file {
        add_pem(f);
    }
    for dir in cert_dirs.unwrap_or("").split(':').filter(|d| !d.is_empty()) {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for e in entries.flatten() {
                if e.path().is_file() {
                    add_pem(&e.path());
                }
            }
        }
    }
    out
}

/// The platform TLS connector: the OS trust store plus `extra` roots.
pub fn tls_connector(extra: Vec<native_tls::Certificate>) -> Option<native_tls::TlsConnector> {
    let mut b = native_tls::TlsConnector::builder();
    for c in extra {
        b.add_root_certificate(c);
    }
    match b.build() {
        Ok(c) => Some(c),
        Err(e) => {
            eprintln!("[proxy-rs] TLS setup failed: {e}");
            None
        }
    }
}

/// Everything an outbound WebSocket needs from the machine: proxy settings and TLS roots.
#[derive(Clone)]
pub struct Net {
    pub proxies: ProxySettings,
    /// `None` when the platform TLS stack could not be set up (wss:// then fails with a message).
    pub tls: Option<native_tls::TlsConnector>,
}

impl Net {
    /// From this process's environment (read once, at server start).
    pub fn from_env() -> Self {
        let var = |k: &str| std::env::var(k).ok();
        let cert_file = var("SSL_CERT_FILE").filter(|v| !v.is_empty());
        Self {
            proxies: ProxySettings::from_lookup(var),
            tls: tls_connector(extra_roots(
                cert_file.as_deref().map(Path::new),
                var("SSL_CERT_DIR").as_deref(),
            )),
        }
    }
}

// ── Connecting ────────────────────────────────────────────────────────────────────────────────

/// WHATWG URL serialisation gives an empty path a "/" (`wss://host?x` → `wss://host/?x`), which is
/// the request line the `ws` package sends.
pub fn with_root_path(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else {
        return url.to_string();
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    if rest[end..].starts_with('/') {
        return url.to_string();
    }
    format!("{scheme}://{}/{}", &rest[..end], &rest[end..])
}

/// tungstenite errors do not carry the URL, but keep the message short and plain anyway.
fn redact(e: &WsError) -> String {
    crate::js::truncate(&e.to_string(), 160)
}

/// `CONNECT host:port` through `proxy`; the open tunnel on a 2xx.
async fn tunnel(proxy: &ProxyUrl, host: &str, port: u16) -> Result<TcpStream, ConnectError> {
    let mut tcp = TcpStream::connect((proxy.host.as_str(), proxy.port))
        .await
        .map_err(|e| ConnectError::Other(format!("Proxy connection failed: {}", e.kind())))?;
    let target = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let mut req = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n");
    if let Some(a) = &proxy.auth {
        req.push_str(&format!("Proxy-Authorization: {a}\r\n"));
    }
    req.push_str("\r\n");
    let exchange = async {
        tcp.write_all(req.as_bytes()).await?;
        // Read the response head byte by byte, so nothing after it (the TLS handshake) is consumed.
        let mut head = Vec::new();
        let mut b = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            if tcp.read(&mut b).await? == 0 || head.len() > 16 * 1024 {
                return Err(std::io::Error::from(std::io::ErrorKind::UnexpectedEof));
            }
            head.push(b[0]);
        }
        Ok(head)
    };
    let head = match tokio::time::timeout(CONNECT_TIMEOUT, exchange).await {
        Ok(Ok(h)) => h,
        Ok(Err(e)) => {
            return Err(ConnectError::Other(format!(
                "Proxy CONNECT failed: {}",
                e.kind()
            )))
        }
        Err(_) => return Err(ConnectError::Other("Proxy CONNECT timed out".into())),
    };
    let line = String::from_utf8_lossy(&head);
    let status: u16 = line
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    if !(200..300).contains(&status) {
        return Err(ConnectError::Other(format!(
            "Proxy CONNECT refused: HTTP {status}"
        )));
    }
    Ok(tcp)
}

/// Open a WebSocket to `url` (ws or wss), through the proxy that applies to its host.
pub async fn connect(url: &str, net: &Net) -> Result<Ws, ConnectError> {
    let req = with_root_path(url)
        .into_client_request()
        .map_err(|e| ConnectError::Other(redact(&e)))?;
    let uri = req.uri().clone();
    let secure = match uri.scheme_str() {
        Some("wss") => true,
        Some("ws") => false,
        _ => return Err(ConnectError::Other("Unsupported URL scheme".into())),
    };
    let host = uri
        .host()
        .ok_or_else(|| ConnectError::Other("URL has no host".into()))?
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    let port = uri.port_u16().unwrap_or(if secure { 443 } else { 80 });
    let tcp = match net.proxies.for_target(secure, &host) {
        Some(proxy) => tunnel(proxy, &host, port).await?,
        None => TcpStream::connect((host.as_str(), port))
            .await
            .map_err(|e| ConnectError::Other(format!("Connection failed: {}", e.kind())))?,
    };
    let _ = tcp.set_nodelay(true);
    let connector = if secure {
        match &net.tls {
            Some(t) => Connector::NativeTls(t.clone()),
            None => {
                return Err(ConnectError::Other(
                    "TLS is not available on this system".into(),
                ))
            }
        }
    } else {
        Connector::Plain
    };
    match tokio_tungstenite::client_async_tls_with_config(req, tcp, None, Some(connector)).await {
        Ok((ws, _)) => Ok(ws),
        Err(WsError::Http(res)) => Err(ConnectError::Http(res.status().as_u16())),
        Err(e) => Err(ConnectError::Other(redact(&e))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn root_path() {
        assert_eq!(
            with_root_path("wss://api-feed.dhan.co?version=2"),
            "wss://api-feed.dhan.co/?version=2"
        );
        assert_eq!(
            with_root_path("ws://127.0.0.1:9/feed?x=1"),
            "ws://127.0.0.1:9/feed?x=1"
        );
        assert_eq!(with_root_path("ws://127.0.0.1:9"), "ws://127.0.0.1:9/");
        assert_eq!(with_root_path("nonsense"), "nonsense");
    }

    #[test]
    fn proxy_urls() {
        let p = ProxyUrl::parse("http://127.0.0.1:38007").unwrap();
        assert_eq!(
            (p.host.as_str(), p.port, p.auth.is_none()),
            ("127.0.0.1", 38007, true)
        );
        let p = ProxyUrl::parse("proxy.corp:3128/").unwrap();
        assert_eq!((p.host.as_str(), p.port), ("proxy.corp", 3128));
        assert_eq!(ProxyUrl::parse("http://proxy.corp").unwrap().port, 80);
        let p = ProxyUrl::parse("http://user%40corp:p%3Ass@proxy.corp:8080").unwrap();
        assert_eq!(
            p.auth.as_deref(),
            Some(format!("Basic {}", base64(b"user@corp:p:ss")).as_str())
        );
        assert_eq!(
            base64(b"Aladdin:open sesame"),
            "QWxhZGRpbjpvcGVuIHNlc2FtZQ=="
        );
        assert_eq!(base64(b"ab"), "YWI=");
        assert_eq!(base64(b""), "");
        let p = ProxyUrl::parse("http://[::1]:3128").unwrap();
        assert_eq!((p.host.as_str(), p.port), ("::1", 3128));
        assert!(ProxyUrl::parse("").is_none());
        assert!(ProxyUrl::parse("socks5://h:1").is_none());
        assert!(ProxyUrl::parse("http://h:notaport").is_none());
        // Credentials never show in Debug.
        assert!(
            !format!("{:?}", ProxyUrl::parse("http://u:secret@h:1").unwrap()).contains("secret")
        );
    }

    #[test]
    fn no_proxy_matching() {
        let n = NoProxy::parse("localhost, 127.0.0.0/8,::1, 10.0.0.0/8,.svc.cluster.local,*.corp.example, example.org,host.lan:8080,[fe80::1],fd00::/8");
        for h in [
            "localhost",
            "LOCALHOST",
            "127.0.0.1",
            "127.9.9.9",
            "::1",
            "[::1]",
            "10.1.2.3",
            "a.svc.cluster.local",
            "svc.cluster.local",
            "x.y.corp.example",
            "corp.example",
            "example.org",
            "www.example.org",
            "host.lan",
            "fe80::1",
            "fd12::5",
            "example.org.",
        ] {
            assert!(n.matches(h), "{h} should bypass");
        }
        for h in [
            "api-feed.dhan.co",
            "ws.kite.trade",
            "11.0.0.1",
            "notexample.org",
            "example.org.evil.com",
            "localhost.evil.com",
            "fe80::2",
            "128.0.0.1",
        ] {
            assert!(!n.matches(h), "{h} should use the proxy");
        }
        assert!(NoProxy::parse("*").matches("anything.example"));
        assert!(!NoProxy::parse("").matches("localhost"));
        // A CIDR never matches a name.
        assert!(!NoProxy::parse("0.0.0.0/0").matches("example.com"));
    }

    #[test]
    fn proxy_settings_from_env() {
        let env = |pairs: &'static [(&'static str, &'static str)]| {
            move |k: &str| {
                pairs
                    .iter()
                    .find(|(n, _)| *n == k)
                    .map(|(_, v)| v.to_string())
            }
        };
        let s = ProxySettings::from_lookup(env(&[
            ("https_proxy", "http://p:1"),
            ("no_proxy", "localhost"),
        ]));
        assert_eq!(
            s.for_target(true, "api-feed.dhan.co").map(|p| p.port),
            Some(1)
        );
        assert!(s.for_target(true, "localhost").is_none());
        assert!(s.for_target(false, "api-feed.dhan.co").is_none()); // no HTTP_PROXY for ws://
        let s = ProxySettings::from_lookup(env(&[
            ("HTTPS_PROXY", "http://upper:2"),
            ("https_proxy", "http://lower:3"),
            ("HTTP_PROXY", "http://h:4"),
        ]));
        assert_eq!(s.https.as_ref().unwrap().host, "upper");
        assert_eq!(s.for_target(false, "x").unwrap().port, 4);
        assert_eq!(
            ProxySettings::from_lookup(env(&[])),
            ProxySettings::default()
        );
    }

    #[test]
    fn extra_roots_from_ssl_cert_file_and_dir() {
        let fx = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/tls"));
        assert_eq!(extra_roots(None, None).len(), 0);
        assert_eq!(extra_roots(Some(&fx.join("ca.pem")), None).len(), 1);
        // A directory: ca.pem and server.pem hold one certificate each; server.key holds none.
        assert_eq!(extra_roots(None, Some(fx.to_str().unwrap())).len(), 2);
        // Missing paths are skipped.
        assert_eq!(
            extra_roots(Some(Path::new("/nonexistent.pem")), Some("/nonexistent:")).len(),
            0
        );
        assert!(tls_connector(extra_roots(Some(&fx.join("ca.pem")), None)).is_some());
    }
}
