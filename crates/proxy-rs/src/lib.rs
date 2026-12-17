//! Native port of `proxy-server.mjs`, the local data proxy behind Option Hub.
//!
//! The same server runs three ways: embedded in the Tauri app (desktop and iOS, where Node is not
//! available), and as the standalone `proxy-rs` binary for development and parity testing.
//! It listens on 127.0.0.1 (port 4002 by default, the address the web app already uses).
//!
//! Public interface (stable; the Tauri shell depends on it):
//! - [`Config`]: where to listen and which browser origins may call it.
//! - [`serve`]: bind and start serving in the background; returns the bound address and a handle.
//! - [`ServerHandle::shutdown`]: stop the server.
//!
//! Module map (each names the Node functions it ports):
//! - `server`: request handler, admission order, `send()`, `/ws` upgrade
//! - `security`: Origin/Host allowlists, token bucket
//! - `upstream`: `upstreamFetch`, health table, 429 back-off
//! - `cache`: `LRUCache`, `coalesce`, `RateQueue`, last-good store
//! - `nse`, `yahoo`, `x`: the data routes; `health`: `/health`
//! - `js`: JavaScript-compatible JSON and coercions, so bodies match Node byte for byte

mod cache;
mod error;
#[cfg(test)]
mod fixture_tests;
mod health;
mod js;
mod nse;
mod security;
mod server;
mod state;
mod time;
mod upstream;
mod validate;
mod x;
mod yahoo;

#[doc(hidden)]
pub mod testutil;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;

pub use error::ProxyError;

/// Upstream base URLs. Overridable so tests (and the parity script) can point the proxy at a
/// local mock; production uses the defaults.
#[derive(Debug, Clone)]
pub struct Upstreams {
    /// www.nseindia.com (JSON APIs and the session warm-up pages).
    pub nse_base: String,
    /// nsearchives.nseindia.com (CSV/ZIP files).
    pub nse_archives_base: String,
    /// query1.finance.yahoo.com (charts).
    pub yahoo_base: String,
}

impl Default for Upstreams {
    fn default() -> Self {
        Self {
            nse_base: "https://www.nseindia.com".into(),
            nse_archives_base: "https://nsearchives.nseindia.com".into(),
            yahoo_base: "https://query1.finance.yahoo.com".into(),
        }
    }
}

/// Server configuration. Construct with `Config { .., ..Default::default() }`: fields may be added.
#[derive(Debug, Clone)]
pub struct Config {
    /// Host to bind. Defaults to 127.0.0.1; never bind wider without an explicit allowlist.
    pub host: String,
    /// Port to bind. 0 picks a free port.
    pub port: u16,
    /// Extra browser origins allowed by CORS and the Origin check, on top of the defaults
    /// (local dev servers and the Tauri webview origins). `PROXY_ALLOWED_ORIGINS` in Node.
    pub extra_origins: Vec<String>,
    /// Extra Host header names accepted (DNS-rebinding allowlist). `PROXY_ALLOWED_HOSTS` in Node.
    pub extra_hosts: Vec<String>,
    /// Where last-good copies are persisted (Node: `.cache/` next to the script). `None` keeps
    /// them in memory only. The app should pass its app-data directory.
    pub cache_dir: Option<PathBuf>,
    /// Upstream base URLs (tests point these at a mock server).
    pub upstreams: Upstreams,
    /// Warm the NSE session on start, as the Node proxy does, so the first request is fast.
    pub warm_nse_session: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".into(),
            port: 4002,
            extra_origins: Vec::new(),
            extra_hosts: Vec::new(),
            cache_dir: None,
            upstreams: Upstreams::default(),
            warm_nse_session: true,
        }
    }
}

/// A running server.
pub struct ServerHandle {
    pub addr: SocketAddr,
    shutdown: Option<tokio::sync::watch::Sender<bool>>,
}

impl ServerHandle {
    /// Stop accepting connections, close live sockets and shut the server down.
    pub fn shutdown(mut self) {
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(true);
        }
    }
}

/// `?a=1&b=2` as `URLSearchParams` (`get` returns the first value).
#[derive(Debug, Default, Clone)]
pub(crate) struct Query(Vec<(String, String)>);

impl Query {
    pub fn parse(q: Option<&str>) -> Self {
        Self(
            q.map(|q| form_urlencoded::parse(q.as_bytes()).into_owned().collect())
                .unwrap_or_default(),
        )
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }
}

/// Bind and start serving in the background on the current Tokio runtime.
///
/// A bind failure (for example the port is taken) is returned with the `std::io::Error` in the
/// error chain.
pub async fn serve(cfg: Config) -> anyhow::Result<ServerHandle> {
    let listener = tokio::net::TcpListener::bind((cfg.host.as_str(), cfg.port)).await?;
    let addr = listener.local_addr()?;
    let (tx, rx) = tokio::sync::watch::channel(false);
    let st = Arc::new(state::AppState::new(&cfg, rx.clone())?);

    let app = Router::new()
        .fallback(server::handle)
        .with_state(st.clone());
    let mut stop = rx.clone();
    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            let _ = stop.wait_for(|v| *v).await;
        })
        .await;
    });

    // Housekeeping: flush throttled last-good writes and sweep idle token buckets.
    let (bg, mut stop) = (st.clone(), rx);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(15));
        loop {
            tokio::select! {
                _ = stop.wait_for(|v| *v) => break,
                _ = tick.tick() => {
                    bg.last_good.flush_dirty(false);
                    bg.buckets.sweep(time::now_ms());
                }
            }
        }
        bg.last_good.flush_dirty(true);
    });

    if cfg.warm_nse_session {
        let warm = st.clone();
        tokio::spawn(async move {
            let _ = warm.nse_session(false).await;
        });
    }
    Ok(ServerHandle {
        addr,
        shutdown: Some(tx),
    })
}
