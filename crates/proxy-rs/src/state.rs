//! Shared server state: the module-level globals of proxy-server.mjs gathered in one struct.

use std::time::Instant;

use crate::cache::{Coalescer, LastGood, LruCache, RateQueue};
use crate::feed::Feed;
use crate::nse::NseSession;
use crate::security::{parse_trusted_nets, Buckets, Security, TrustedNet};
use crate::upstream::Health;
use crate::x::snapshots::{RecorderSettings, RecorderState};
use crate::{Config, DhanCredentials, Upstreams};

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
    /// `queues.dhanOC` (1 option-chain request per 3 s) and `queues.dhan` (everything else).
    pub q_dhan_oc: RateQueue,
    pub q_dhan: RateQueue,
    /// `PROXY_TRUSTED_NETS`.
    pub trusted_nets: Vec<TrustedNet>,
    /// `process.env.DHAN_CLIENT_ID` / `DHAN_ACCESS_TOKEN`.
    pub dhan_env: DhanCredentials,
    /// `recorderState.config` (with `dir`) and the rest of `recorderState`.
    pub recorder_cfg: RecorderSettings,
    pub recorder: RecorderState,
    pub health: Health,
    pub nse: NseSession,
    pub buckets: Buckets,
    /// The `/ws` live feed (Dhan feed client, browser sockets, Zerodha index relay).
    pub feed: Feed,
    /// Trading (`trading/`): lock, audit log, order guard, risk engine.
    pub trading: crate::trading::Trading,
    pub shutdown: tokio::sync::watch::Receiver<bool>,
}

impl AppState {
    pub fn new(cfg: &Config, shutdown: tokio::sync::watch::Receiver<bool>) -> anyhow::Result<Self> {
        let mut builder = crate::tls::client_builder()
            .http1_only()
            .redirect(reqwest::redirect::Policy::limited(20));
        // A loopback upstream (the test mock) must never go through an HTTP(S)_PROXY from the env.
        let u = &cfg.upstreams;
        if [
            &u.nse_base,
            &u.nse_archives_base,
            &u.yahoo_base,
            &u.dhan_base,
            &u.dhan_images_base,
        ]
        .iter()
        .all(|b| b.starts_with("http://127.0.0.1") || b.starts_with("http://localhost"))
        {
            builder = builder.no_proxy();
        }
        let http = builder.build()?;
        let trading = crate::trading::Trading::new(cfg, http.clone())?;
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
            q_dhan_oc: RateQueue::with_reserve(3000, 8, Some(20_000), "dhan", 2),
            q_dhan: RateQueue::bounded(250, 80, Some(20_000), "dhan"),
            trusted_nets: parse_trusted_nets(&cfg.trusted_nets),
            dhan_env: cfg.dhan_env.clone().unwrap_or_default(),
            recorder_cfg: RecorderSettings::new(&cfg.recorder, cfg.record_dir.clone()),
            recorder: RecorderState::default(),
            health: Health::default(),
            nse: NseSession::default(),
            buckets: Buckets::default(),
            feed: Feed::new(&cfg.upstreams, cfg.feed_release_grace_ms.min(60_000))?,
            trading,
            shutdown,
        })
    }
}
