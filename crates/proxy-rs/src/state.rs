//! Shared server state: the module-level globals of proxy-server.mjs gathered in one struct.

use std::sync::atomic::AtomicUsize;
use std::time::Instant;

use crate::cache::{Coalescer, LastGood, LruCache, RateQueue};
use crate::nse::NseSession;
use crate::security::{Buckets, Security};
use crate::upstream::Health;
use crate::{Config, Upstreams};

pub struct AppState {
    pub host: String,
    pub upstreams: Upstreams,
    pub security: Security,
    pub started: Instant,
    pub http: reqwest::Client,
    /// `cache` (LRU, 600 entries).
    pub cache: LruCache,
    /// `inflight` (coalesced requests).
    pub inflight: Coalescer,
    pub last_good: LastGood,
    /// `queues.nse` / `queues.nseArchive` / `queues.yahoo`.
    pub q_nse: RateQueue,
    pub q_nse_archive: RateQueue,
    pub q_yahoo: RateQueue,
    pub health: Health,
    pub nse: NseSession,
    pub buckets: Buckets,
    /// Open `/ws` sockets (`localWSS.clients.size`).
    pub ws_clients: AtomicUsize,
    pub shutdown: tokio::sync::watch::Receiver<bool>,
}

impl AppState {
    pub fn new(cfg: &Config, shutdown: tokio::sync::watch::Receiver<bool>) -> anyhow::Result<Self> {
        let mut builder = reqwest::Client::builder()
            .http1_only()
            .redirect(reqwest::redirect::Policy::limited(20));
        // A loopback upstream (the test mock) must never go through an HTTP(S)_PROXY from the env.
        let u = &cfg.upstreams;
        if [&u.nse_base, &u.nse_archives_base, &u.yahoo_base]
            .iter()
            .all(|b| b.starts_with("http://127.0.0.1") || b.starts_with("http://localhost"))
        {
            builder = builder.no_proxy();
        }
        let http = builder.build()?;
        Ok(Self {
            host: cfg.host.clone(),
            upstreams: cfg.upstreams.clone(),
            security: Security::new(&cfg.host, &cfg.extra_origins, &cfg.extra_hosts),
            started: Instant::now(),
            http,
            cache: LruCache::new(600),
            inflight: Coalescer::default(),
            last_good: LastGood::new(cfg.cache_dir.clone()),
            q_nse: RateQueue::new(350),
            q_nse_archive: RateQueue::new(300),
            q_yahoo: RateQueue::new(150),
            health: Health::default(),
            nse: NseSession::default(),
            buckets: Buckets::default(),
            ws_clients: AtomicUsize::new(0),
            shutdown,
        })
    }
}
