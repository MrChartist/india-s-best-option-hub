//! The live feed behind an HTTP proxy: `HTTPS_PROXY` (CONNECT tunnel with Basic auth), `NO_PROXY`
//! bypass, and a TLS feed whose certificate chains to a CA named only by `SSL_CERT_FILE` (as with
//! corporate proxies that re-terminate TLS). Its own test binary, because it sets process env vars,
//! and one test function, so the phases never race. The CA and key in tests/fixtures/tls are
//! throwaway test material, trusted nowhere else.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::Message;

const TLS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/tls");
const T: Duration = Duration::from_secs(5);
const ID: &str = "FAKEPROXY01";
const TOKEN: &str = "fake.proxy.token.not-a-secret-01";

/// A wss:// Dhan feed mock with the test server certificate. Records handshake paths; after the
/// first subscription request it sends one NIFTY ticker packet.
async fn tls_feed() -> (u16, Arc<Mutex<Vec<String>>>) {
    let certs: Vec<CertificateDer<'static>> =
        CertificateDer::pem_file_iter(format!("{TLS}/server.pem"))
            .unwrap()
            .map(Result::unwrap)
            .collect();
    let key = PrivateKeyDer::from_pem_file(format!("{TLS}/server.key")).unwrap();
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(cfg));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let paths = Arc::new(Mutex::new(Vec::new()));
    let p = paths.clone();
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            let (acceptor, p) = (acceptor.clone(), p.clone());
            tokio::spawn(async move {
                let Ok(tls) = acceptor.accept(tcp).await else {
                    return;
                };
                let cb = |req: &tokio_tungstenite::tungstenite::handshake::server::Request,
                          res: tokio_tungstenite::tungstenite::handshake::server::Response| {
                    p.lock().unwrap().push(req.uri().to_string());
                    Ok(res)
                };
                let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(tls, cb).await else {
                    return;
                };
                let mut sent = false;
                while let Some(Ok(m)) = ws.next().await {
                    if m.is_text() && !sent {
                        sent = true;
                        let mut b = vec![2u8, 16, 0, 0];
                        b.extend_from_slice(&13u32.to_le_bytes());
                        b.extend_from_slice(&25_000.5f32.to_le_bytes());
                        b.extend_from_slice(&1i32.to_le_bytes());
                        let _ = ws.send(Message::Binary(b.into())).await;
                    }
                }
            });
        }
    });
    (port, paths)
}

/// A minimal HTTP CONNECT proxy: records each request head, answers 407 without the expected
/// Proxy-Authorization, else tunnels to the target.
async fn connect_proxy(expected_auth: &'static str) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let heads = Arc::new(Mutex::new(Vec::new()));
    let h = heads.clone();
    tokio::spawn(async move {
        while let Ok((mut client, _)) = listener.accept().await {
            let h = h.clone();
            tokio::spawn(async move {
                let mut head = Vec::new();
                let mut b = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") {
                    if client.read(&mut b).await.unwrap_or(0) == 0 {
                        return;
                    }
                    head.push(b[0]);
                }
                let head = String::from_utf8_lossy(&head).into_owned();
                h.lock().unwrap().push(head.clone());
                let target = head.split_whitespace().nth(1).unwrap_or("").to_string();
                let authed = head.lines().any(|l| {
                    l.eq_ignore_ascii_case(&format!("Proxy-Authorization: {expected_auth}"))
                });
                if !head.starts_with("CONNECT ") || !authed {
                    let _ = client.write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n").await;
                    return;
                }
                let Ok(mut upstream) = TcpStream::connect(target.as_str()).await else {
                    let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n").await;
                    return;
                };
                let _ = client
                    .write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")
                    .await;
                let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
            });
        }
    });
    (port, heads)
}

fn set_env(https_proxy: &str, no_proxy: &str, cert_file: Option<&str>) {
    for k in ["HTTPS_PROXY", "https_proxy"] {
        std::env::set_var(k, https_proxy);
    }
    for k in ["HTTP_PROXY", "http_proxy", "SSL_CERT_DIR"] {
        std::env::remove_var(k);
    }
    for k in ["NO_PROXY", "no_proxy"] {
        std::env::set_var(k, no_proxy);
    }
    match cert_file {
        Some(f) => std::env::set_var("SSL_CERT_FILE", f),
        None => std::env::remove_var("SSL_CERT_FILE"),
    }
}

struct Run {
    handle: proxy_rs::ServerHandle,
    ws: tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>,
}

/// Start the proxy (it reads the env now), open a browser socket and configure Dhan keys.
async fn start(feed_port: u16) -> Run {
    let handle = proxy_rs::serve(proxy_rs::Config {
        port: 0,
        warm_nse_session: false,
        upstreams: proxy_rs::Upstreams {
            dhan_feed_url: format!("wss://localhost:{feed_port}"),
            ..Default::default()
        },
        ..Default::default()
    })
    .await
    .unwrap();
    let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/ws", handle.addr))
        .await
        .unwrap();
    ws.send(Message::Text(
        json!({ "type": "configure", "clientId": ID, "accessToken": TOKEN })
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    Run { handle, ws }
}

impl Run {
    /// Messages until `f` matches (or `None` after the timeout).
    async fn until(&mut self, f: impl Fn(&Value) -> bool) -> Option<Value> {
        let deadline = tokio::time::Instant::now() + T;
        loop {
            let m = tokio::time::timeout_at(deadline, self.ws.next())
                .await
                .ok()??
                .ok()?;
            if let Message::Text(t) = m {
                let v: Value = serde_json::from_str(t.as_str()).unwrap();
                if f(&v) {
                    return Some(v);
                }
            }
        }
    }
    async fn dhan_last_error(&self) -> Value {
        let body = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{}/health", self.handle.addr))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        serde_json::from_str::<Value>(&body).unwrap()["upstreams"]["dhan"]["lastError"].clone()
    }
}

#[tokio::test]
async fn feed_through_an_https_proxy_with_a_custom_ca() {
    let (feed_port, feed_paths) = tls_feed().await;
    // user "fake-user", password "p@ss" (percent-encoded in the URL).
    let expected = "Basic ZmFrZS11c2VyOnBAc3M=";
    let (proxy_port, heads) = connect_proxy(expected).await;
    let ca = format!("{TLS}/ca.pem");

    // 0. Without SSL_CERT_FILE the test CA is unknown: TLS fails, the feed stays down. First, because
    //    native-tls (OpenSSL) probes SSL_CERT_FILE once per process; the later phases therefore
    //    trust the CA only through the roots the proxy adds explicitly from SSL_CERT_FILE.
    set_env("", "", None);
    let mut r = start(feed_port).await;
    assert!(r.until(|v| v["connected"] == true).await.is_none());
    let err = r.dhan_last_error().await;
    assert!(
        err.as_str()
            .unwrap_or("")
            .to_lowercase()
            .contains("certificate"),
        "{err}"
    );
    r.handle.shutdown();

    // 1. Through the proxy: CONNECT with Basic auth, then TLS trusted via SSL_CERT_FILE.
    set_env(
        &format!("http://fake-user:p%40ss@127.0.0.1:{proxy_port}"),
        "",
        Some(&ca),
    );
    let mut r = start(feed_port).await;
    assert!(
        r.until(|v| v["type"] == "status" && v["connected"] == true)
            .await
            .is_some(),
        "feed did not connect through the proxy"
    );
    let tick = r
        .until(|v| v["key"] == "IDX_I:13")
        .await
        .expect("tick through the tunnel");
    assert_eq!(tick["ltp"], 25000.5);
    {
        let h = heads.lock().unwrap();
        assert_eq!(h.len(), 1);
        assert!(
            h[0].starts_with(&format!(
                "CONNECT localhost:{feed_port} HTTP/1.1\r\nHost: localhost:{feed_port}\r\n"
            )),
            "{}",
            h[0]
        );
        assert!(h[0].contains(&format!("Proxy-Authorization: {expected}")));
        // The token travels only inside the TLS tunnel, never in the CONNECT request.
        assert!(!h[0].contains(TOKEN));
    }
    assert_eq!(
        feed_paths.lock().unwrap()[0],
        format!("/?version=2&token={TOKEN}&clientId={ID}&authType=2")
    );
    r.handle.shutdown();

    // 2. NO_PROXY bypass (domain entry): direct connection, the proxy sees nothing.
    set_env(
        &format!("http://fake-user:p%40ss@127.0.0.1:{proxy_port}"),
        "example.org,.localhost,localhost",
        Some(&ca),
    );
    let mut r = start(feed_port).await;
    assert!(
        r.until(|v| v["connected"] == true).await.is_some(),
        "no direct connection with NO_PROXY"
    );
    assert_eq!(heads.lock().unwrap().len(), 1);
    r.handle.shutdown();

    // 4. A proxy that refuses (wrong credentials → 407): reported without the credentials.
    set_env(
        &format!("http://fake-user:wrong-secret@127.0.0.1:{proxy_port}"),
        "",
        Some(&ca),
    );
    let mut r = start(feed_port).await;
    assert!(r.until(|v| v["connected"] == true).await.is_none());
    let err = r.dhan_last_error().await;
    assert_eq!(err, "Proxy CONNECT refused: HTTP 407");
    r.handle.shutdown();
}
