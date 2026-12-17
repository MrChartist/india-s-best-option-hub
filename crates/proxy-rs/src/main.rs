//! Standalone native proxy: `cargo run -p proxy-rs`.
//!
//! Environment (same names as the Node proxy where they exist):
//! - `PROXY_PORT`, `PROXY_HOST`
//! - `PROXY_ALLOWED_ORIGINS`, `PROXY_ALLOWED_HOSTS` (comma-separated)
//! - `PROXY_CACHE_DIR` (last-good files; unset keeps them in memory)
//! - `PROXY_NSE_BASE`, `PROXY_NSE_ARCHIVES_BASE`, `PROXY_YAHOO_BASE` (point at a mock for tests)
//! - `PROXY_DHAN_BASE`, `PROXY_DHAN_IMAGES_BASE` (Dhan API / scrip master; mocks in tests)
//! - `PROXY_DHAN_FEED_URL`, `PROXY_KITE_WS_URL`, `PROXY_KITE_API_BASE` (live feeds; mocks in tests)
//! - `PROXY_NO_WARMUP=1` skips the NSE session warm-up on start
//! - `PROXY_FEED_RELEASE_GRACE_MS` (default 5000): how long an instrument nobody wants stays
//!   subscribed on the Dhan feed before it is released
//! - `PROXY_TRUSTED_NETS` (comma-separated IPv4 / CIDR / IPv6 peers trusted like loopback)
//! - `DHAN_CLIENT_ID`, `DHAN_ACCESS_TOKEN` (owner keys, used for trusted peers only; the live
//!   feed connects with them on start, as in Node)
//! - `RECORD_SYMBOLS` (unset: NIFTY,SENSEX when both Dhan keys are set; "off" disables), `RECORD_INTERVAL_SEC`, `RECORD_EXPIRIES`, `RECORD_RETENTION_DAYS`,
//!   `RECORD_DIR` (default `data/snapshots`, relative to the working directory)
//! - `PROXY_TRADING=1` turns trading on (off by default); `PROXY_TRADING_DIR` is where the
//!   trading lock and audit log live (default `PROXY_CACHE_DIR`, else `.cache` in the working
//!   directory, like Node's `.cache/`)
//!
//! Unlike Node, no `.env` file is read: export the variables instead.

fn list(var: &str) -> Vec<String> {
    std::env::var(var)
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut cfg = proxy_rs::Config::default();
    if let Ok(p) = std::env::var("PROXY_PORT") {
        cfg.port = p.parse()?;
    }
    if let Ok(h) = std::env::var("PROXY_HOST") {
        cfg.host = h;
    }
    cfg.extra_origins = list("PROXY_ALLOWED_ORIGINS");
    cfg.extra_hosts = list("PROXY_ALLOWED_HOSTS");
    cfg.cache_dir = std::env::var_os("PROXY_CACHE_DIR").map(Into::into);
    if let Ok(v) = std::env::var("PROXY_NSE_BASE") {
        cfg.upstreams.nse_base = v;
    }
    if let Ok(v) = std::env::var("PROXY_NSE_ARCHIVES_BASE") {
        cfg.upstreams.nse_archives_base = v;
    }
    if let Ok(v) = std::env::var("PROXY_YAHOO_BASE") {
        cfg.upstreams.yahoo_base = v;
    }
    if let Ok(v) = std::env::var("PROXY_DHAN_BASE") {
        cfg.upstreams.dhan_base = v;
    }
    if let Ok(v) = std::env::var("PROXY_DHAN_IMAGES_BASE") {
        cfg.upstreams.dhan_images_base = v;
    }
    if let Ok(v) = std::env::var("PROXY_DHAN_FEED_URL") {
        cfg.upstreams.dhan_feed_url = v;
    }
    if let Ok(v) = std::env::var("PROXY_KITE_WS_URL") {
        cfg.upstreams.kite_ws_url = v;
    }
    if let Ok(v) = std::env::var("PROXY_KITE_API_BASE") {
        cfg.upstreams.kite_api_base = v;
    }
    cfg.trusted_nets = list("PROXY_TRUSTED_NETS");
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    let (id, token) = (env("DHAN_CLIENT_ID"), env("DHAN_ACCESS_TOKEN"));
    let has_dhan_env = !id.is_empty() && !token.is_empty();
    if !id.is_empty() || !token.is_empty() {
        cfg.dhan_env = Some(proxy_rs::DhanCredentials {
            client_id: id,
            access_token: token,
        });
    }
    let opt = |k: &str| std::env::var(k).ok();
    let record_symbols = proxy_rs::RecorderConfig::symbols_from_env(
        std::env::var("RECORD_SYMBOLS").ok().as_deref(),
        has_dhan_env,
    );
    cfg.recorder = proxy_rs::RecorderConfig::from_env_values(
        &record_symbols,
        opt("RECORD_INTERVAL_SEC").as_deref(),
        opt("RECORD_EXPIRIES").as_deref(),
        opt("RECORD_RETENTION_DAYS").as_deref(),
    );
    cfg.record_dir = Some(
        std::env::var_os("RECORD_DIR")
            .filter(|v| !v.is_empty())
            .map(Into::into)
            .unwrap_or_else(|| "data/snapshots".into()),
    );
    cfg.trading = std::env::var("PROXY_TRADING").is_ok_and(|v| v == "1");
    cfg.trading_dir = std::env::var_os("PROXY_TRADING_DIR")
        .filter(|v| !v.is_empty())
        .map(Into::into);
    if cfg.trading && cfg.trading_dir.is_none() && cfg.cache_dir.is_none() {
        cfg.trading_dir = Some(".cache".into());
    }
    // Node: `Number(env)` within 0–60000 ms (an empty value is 0), else 5000.
    if let Ok(v) = std::env::var("PROXY_FEED_RELEASE_GRACE_MS") {
        let t = v.trim();
        let n = if t.is_empty() {
            Some(0.0)
        } else {
            t.parse::<f64>().ok()
        };
        if let Some(n) = n.filter(|n| n.is_finite() && (0.0..=60_000.0).contains(n)) {
            cfg.feed_release_grace_ms = n.floor() as u64;
        }
    }
    cfg.warm_nse_session = std::env::var("PROXY_NO_WARMUP")
        .map(|v| v != "1")
        .unwrap_or(true);
    let handle = proxy_rs::serve(cfg).await?;
    eprintln!("proxy-rs listening on http://{}", handle.addr);
    tokio::signal::ctrl_c().await?;
    handle.shutdown();
    Ok(())
}
