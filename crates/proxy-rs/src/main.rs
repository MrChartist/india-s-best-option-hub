//! Standalone native proxy: `cargo run -p proxy-rs`.
//!
//! Environment (same names as the Node proxy where they exist):
//! - `PROXY_PORT`, `PROXY_HOST`
//! - `PROXY_ALLOWED_ORIGINS`, `PROXY_ALLOWED_HOSTS` (comma-separated)
//! - `PROXY_CACHE_DIR` (last-good files; unset keeps them in memory)
//! - `PROXY_NSE_BASE`, `PROXY_NSE_ARCHIVES_BASE`, `PROXY_YAHOO_BASE` (point at a mock for tests)
//! - `PROXY_NO_WARMUP=1` skips the NSE session warm-up on start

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
    cfg.warm_nse_session = std::env::var("PROXY_NO_WARMUP")
        .map(|v| v != "1")
        .unwrap_or(true);
    let handle = proxy_rs::serve(cfg).await?;
    eprintln!("proxy-rs listening on http://{}", handle.addr);
    tokio::signal::ctrl_c().await?;
    handle.shutdown();
    Ok(())
}
