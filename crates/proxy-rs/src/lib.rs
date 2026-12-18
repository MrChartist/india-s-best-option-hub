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
//! - `feed`: the `/ws` live feed: Dhan binary feed client, subscriptions, browser protocol,
//!   Zerodha index relay (`feed::dhan_frame`, `feed::registry`, `feed::kite`)
//! - `security`: Origin/Host allowlists, token bucket
//! - `upstream`: `upstreamFetch`, health table, 429 back-off
//! - `cache`: `LRUCache`, `coalesce`, `RateQueue`, last-good store
//! - `nse`, `yahoo`, `x`: the data routes; `health`: `/health`
//! - `dhan`: credential policy and the read-only `/api/dhan-proxy` + `/api/test-connection`
//! - `trading`: `/api/dhan-proxy` trading (order guard, trading lock, audit log, panic layer,
//!   risk engine, basket resolution), off unless `Config::trading`
//! - `x::chain`, `x::snapshots`: `/api/x/chain-multi`, the snapshot store and the recorder
//! - `js`: JavaScript-compatible JSON and coercions, so bodies match Node byte for byte
//! - `tls`: outbound HTTPS trust (native + webpki roots, `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`)

mod cache;
mod dhan;
mod error;
mod feed;
#[cfg(test)]
mod fixture_tests;
mod health;
mod js;
mod nse;
mod security;
mod server;
mod state;
mod time;
mod tls;
mod trading;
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
    /// api.dhan.co/v2 (Dhan REST API: option chain, expiries, LTP, charts).
    pub dhan_base: String,
    /// images.dhan.co (the Dhan scrip master CSV).
    pub dhan_images_base: String,
    /// wss://api-feed.dhan.co (the Dhan v2 live market feed).
    pub dhan_feed_url: String,
    /// wss://ws.kite.trade (the Zerodha Kite ticker, for the index relay).
    pub kite_ws_url: String,
    /// https://api.kite.trade (Kite Connect REST: the instrument dump for the index relay).
    pub kite_api_base: String,
}

impl Default for Upstreams {
    fn default() -> Self {
        Self {
            nse_base: "https://www.nseindia.com".into(),
            nse_archives_base: "https://nsearchives.nseindia.com".into(),
            yahoo_base: "https://query1.finance.yahoo.com".into(),
            dhan_base: "https://api.dhan.co/v2".into(),
            dhan_images_base: "https://images.dhan.co".into(),
            dhan_feed_url: "wss://api-feed.dhan.co".into(),
            kite_ws_url: "wss://ws.kite.trade".into(),
            kite_api_base: "https://api.kite.trade".into(),
        }
    }
}

/// A Dhan client id / access token pair (`DHAN_CLIENT_ID` / `DHAN_ACCESS_TOKEN` in Node).
/// Either half may be empty: like Node, a request header can supply the other half.
/// `Debug` never prints the token.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct DhanCredentials {
    pub client_id: String,
    pub access_token: String,
}

impl std::fmt::Debug for DhanCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DhanCredentials")
            .field(
                "client_id",
                &if self.client_id.is_empty() {
                    ""
                } else {
                    "<set>"
                },
            )
            .field(
                "access_token",
                &if self.access_token.is_empty() {
                    ""
                } else {
                    "<redacted>"
                },
            )
            .finish()
    }
}

/// Snapshot recorder settings (`RECORD_SYMBOLS`, `RECORD_INTERVAL_SEC`, `RECORD_EXPIRIES`,
/// `RECORD_RETENTION_DAYS` in Node). Values are normalised as Node's `parseRecordConfig` does:
/// invalid symbols dropped (at most 10), numbers clamped.
#[derive(Debug, Clone)]
pub struct RecorderConfig {
    /// Symbols to record. Empty = recorder off.
    pub symbols: Vec<String>,
    /// Seconds between runs (60–180).
    pub interval_sec: i64,
    /// Nearest expiries per symbol (1–3).
    pub expiries: i64,
    /// Day files older than this are deleted (1–365).
    pub retention_days: i64,
}

impl Default for RecorderConfig {
    fn default() -> Self {
        Self {
            symbols: Vec::new(),
            interval_sec: 60,
            expiries: 1,
            retention_days: 30,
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
    /// Extra client networks trusted like loopback (`PROXY_TRUSTED_NETS`): IPv4 addresses, IPv4
    /// CIDRs or exact IPv6 addresses (each entry may itself be a comma list). Trusted peers may use
    /// `dhan_env` and open `/ws`.
    pub trusted_nets: Vec<String>,
    /// The owner's Dhan keys (`DHAN_CLIENT_ID` / `DHAN_ACCESS_TOKEN` in `.env`). Used only for
    /// trusted peers that send no header credentials. `None` (the default) = header keys only.
    pub dhan_env: Option<DhanCredentials>,
    /// Where recorded option-chain snapshots live (`RECORD_DIR`; NDJSON, one file per symbol and
    /// IST day). `None` (the default) = no store: the recorder is off and `/api/x/snapshots`
    /// answers an empty list.
    pub record_dir: Option<PathBuf>,
    /// Recorder settings; it runs only with `record_dir` set and at least one symbol.
    pub recorder: RecorderConfig,
    /// Trading on `/api/dhan-proxy` (orders, portfolio, risk engine, panic controls, baskets).
    /// Off by default: the trading endpoints then answer 503 and never reach the broker. On, they
    /// behave as in the Node proxy (a real order still needs `liveArmed: true` in its body and an
    /// unlocked trading lock). Needs `trading_dir` or `cache_dir`.
    pub trading: bool,
    /// Where the trading lock (`trading-lock.json`) and the audit log (`audit/<day>.ndjson`) live
    /// (Node: `.cache/`). `None` uses `cache_dir`.
    pub trading_dir: Option<PathBuf>,
    /// Test seam: a fixed clock (epoch ms) for the order guard and the trading lock, and no waits
    /// in the panic sweeps. Never set this outside tests.
    #[doc(hidden)]
    pub trading_test_clock_ms: Option<i64>,
    /// How long an instrument no browser socket wants any more stays subscribed on the Dhan feed
    /// before RequestCode 22 (`PROXY_FEED_RELEASE_GRACE_MS`, default 5000 ms, at most 60 s), so
    /// expiry flips and page reloads do not churn the upstream subscription.
    pub feed_release_grace_ms: u64,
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
            trusted_nets: Vec::new(),
            dhan_env: None,
            record_dir: None,
            recorder: RecorderConfig::default(),
            trading: false,
            trading_dir: None,
            trading_test_clock_ms: None,
            feed_release_grace_ms: 5000,
        }
    }
}

/// A merged Dhan live-feed tick (the JSON object browsers receive on `/ws`).
pub type FeedTick = Arc<serde_json::Map<String, serde_json::Value>>;

/// A running server.
pub struct ServerHandle {
    pub addr: SocketAddr,
    shutdown: Option<tokio::sync::watch::Sender<bool>>,
    ticks: tokio::sync::broadcast::Sender<FeedTick>,
}

impl ServerHandle {
    /// In-process subscription to the merged Dhan ticks that carry a price, published before the
    /// browser fan-out (Node's `tickBus`; for the risk-engine port). Zerodha relay ticks are never
    /// published here. A slow receiver misses ticks (`RecvError::Lagged`) rather than holding the feed.
    pub fn subscribe_dhan_ticks(&self) -> tokio::sync::broadcast::Receiver<FeedTick> {
        self.ticks.subscribe()
    }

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

    /// `params.set(key, value)` for a key that is not present yet.
    pub fn push(&mut self, key: &str, value: &str) {
        self.0.push((key.to_string(), value.to_string()));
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

    x::snapshots::start_recorder(&st);
    trading::start_risk_engine(&st);
    st.start_feed();
    if cfg.warm_nse_session {
        let warm = st.clone();
        tokio::spawn(async move {
            let _ = warm.nse_session(false).await;
        });
    }
    Ok(ServerHandle {
        addr,
        shutdown: Some(tx),
        ticks: st.feed.tick_sender(),
    })
}
