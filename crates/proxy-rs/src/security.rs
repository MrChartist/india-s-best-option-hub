//! Request admission (ports `ALLOWED_ORIGINS`, `isAllowedOrigin`, `hostnameOf`, `ALLOWED_HOSTS`,
//! `isAllowedHost`, `isLoopbackAddress` and the per-IP token bucket `takeToken`).

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::sync::Mutex;

/// The local dev servers the Node proxy always allows (`DEFAULT_ORIGINS`).
pub fn default_dev_origins() -> Vec<String> {
    [8080, 5173, 4001]
        .iter()
        .flat_map(|p| {
            [
                format!("http://localhost:{p}"),
                format!("http://127.0.0.1:{p}"),
            ]
        })
        .collect()
}

/// Webview origins of the Tauri shells (macOS/iOS/Linux use `tauri://localhost`, Windows uses
/// `http(s)://tauri.localhost`) and Capacitor, in case the app is ever wrapped that way.
pub const APP_ORIGINS: [&str; 4] = [
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "capacitor://localhost",
];

/// `hostnameOf(hostHeader)`: lower-cased host without port; IPv6 brackets removed.
pub fn hostname_of(host_header: &str) -> String {
    let h = crate::js::trim(host_header).to_lowercase();
    if h.is_empty() {
        return String::new();
    }
    if let Some(rest) = h.strip_prefix('[') {
        return match rest.find(']') {
            Some(end) if end > 0 => rest[..end].to_string(),
            _ => String::new(),
        };
    }
    // `.replace(/:\d*$/, "")`
    if let Some(colon) = h.rfind(':') {
        if h[colon + 1..].bytes().all(|b| b.is_ascii_digit()) {
            return h[..colon].to_string();
        }
    }
    h
}

/// The host part of an origin URL (`new URL(o).host` → `hostnameOf`).
fn origin_host(origin: &str) -> Option<String> {
    let rest = origin.split_once("://")?.1;
    let host = rest.split(['/', '?', '#']).next()?;
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    let name = hostname_of(host);
    (!name.is_empty()).then_some(name)
}

/// The Origin and Host allowlists.
pub struct Security {
    /// Ordered, for `/health`.
    pub allowed_origins: Vec<String>,
    origin_set: HashSet<String>,
    host_set: HashSet<String>,
}

impl Security {
    pub fn new(bind_host: &str, extra_origins: &[String], extra_hosts: &[String]) -> Self {
        let mut allowed_origins: Vec<String> = Vec::new();
        let extra = extra_origins
            .iter()
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty());
        for o in default_dev_origins()
            .into_iter()
            .chain(APP_ORIGINS.iter().map(|s| s.to_string()))
            .chain(extra)
        {
            if !allowed_origins.contains(&o) {
                allowed_origins.push(o);
            }
        }
        let mut host_set: HashSet<String> = ["localhost", "127.0.0.1", "::1"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        if !bind_host.is_empty() && bind_host != "0.0.0.0" && bind_host != "::" {
            let h = if bind_host.contains(':') && !bind_host.starts_with('[') {
                format!("[{bind_host}]")
            } else {
                bind_host.to_string()
            };
            host_set.insert(hostname_of(&h));
        }
        for o in &allowed_origins {
            if let Some(h) = origin_host(o) {
                host_set.insert(h);
            }
        }
        for h in extra_hosts {
            let name = hostname_of(h);
            if !name.is_empty() {
                host_set.insert(name);
            }
        }
        let origin_set = allowed_origins.iter().cloned().collect();
        Self {
            allowed_origins,
            origin_set,
            host_set,
        }
    }

    /// `isAllowedOrigin(origin)`: no Origin (curl, same machine) is fine.
    pub fn origin_ok(&self, origin: Option<&str>) -> bool {
        match origin {
            None | Some("") => true,
            Some(o) => self.origin_set.contains(o),
        }
    }

    /// `isAllowedHost(hostHeader)` (DNS-rebinding defence).
    pub fn host_ok(&self, host_header: Option<&str>) -> bool {
        let name = hostname_of(host_header.unwrap_or(""));
        !name.is_empty() && self.host_set.contains(&name)
    }
}

/// `isLoopbackAddress(addr)`.
pub fn is_loopback(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.octets()[0] == 127,
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.octets()[0] == 127)
        }
    }
}

const BUCKET_CAPACITY: f64 = 80.0;
const BUCKET_REFILL_PER_SEC: f64 = 25.0;

/// Per-IP token bucket: 80 burst, 25 per second.
#[derive(Default)]
pub struct Buckets(Mutex<HashMap<IpAddr, (f64, i64)>>);

impl Buckets {
    /// `takeToken(ip, now)`.
    pub fn take(&self, ip: IpAddr, now: i64) -> bool {
        let mut m = self.0.lock().unwrap_or_else(|p| p.into_inner());
        let b = m.entry(ip).or_insert((BUCKET_CAPACITY, now));
        b.0 = BUCKET_CAPACITY.min(b.0 + ((now - b.1) as f64 / 1000.0) * BUCKET_REFILL_PER_SEC);
        b.1 = now;
        if b.0 < 1.0 {
            return false;
        }
        b.0 -= 1.0;
        true
    }

    /// Drop buckets idle for 10 minutes (the Node proxy sweeps every minute).
    pub fn sweep(&self, now: i64) {
        let cutoff = now - 10 * 60 * 1000;
        self.0
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .retain(|_, b| b.1 >= cutoff);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hostnames() {
        assert_eq!(hostname_of("LOCALHOST:4002"), "localhost");
        assert_eq!(hostname_of("[::1]:4002"), "::1");
        assert_eq!(hostname_of("127.0.0.1"), "127.0.0.1");
        assert_eq!(hostname_of("evil.com:"), "evil.com");
        assert_eq!(hostname_of(""), "");
    }

    #[test]
    fn allowlists() {
        let s = Security::new(
            "127.0.0.1",
            &["https://app.example.com/".into()],
            &["box.lan".into()],
        );
        assert!(s.origin_ok(None));
        assert!(s.origin_ok(Some("http://localhost:8080")));
        assert!(s.origin_ok(Some("tauri://localhost")));
        assert!(s.origin_ok(Some("http://tauri.localhost")));
        assert!(s.origin_ok(Some("https://app.example.com")));
        assert!(!s.origin_ok(Some("https://evil.example")));
        assert!(!s.origin_ok(Some("null")));
        assert!(s.host_ok(Some("127.0.0.1:4002")));
        assert!(s.host_ok(Some("tauri.localhost")));
        assert!(s.host_ok(Some("app.example.com")));
        assert!(s.host_ok(Some("box.lan:4002")));
        assert!(!s.host_ok(Some("evil.example")));
        assert!(!s.host_ok(None));
    }

    #[test]
    fn token_bucket() {
        let b = Buckets::default();
        let ip: IpAddr = "127.0.0.1".parse().unwrap();
        for _ in 0..80 {
            assert!(b.take(ip, 1_000));
        }
        assert!(!b.take(ip, 1_000));
        assert!(b.take(ip, 1_040)); // 40 ms → one token
    }
}
