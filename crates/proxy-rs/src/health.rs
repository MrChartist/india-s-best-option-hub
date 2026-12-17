//! `GET /health` (ports `healthPayload()` and `recorderStatus()`).
//!
//! Same shape as the Node proxy. Features that are not ported yet report honest "off" values:
//! no Dhan or Zerodha feed, no snapshot recorder, no broker adapters, no risk engine.

use std::sync::atomic::Ordering;

use serde_json::{json, Value};

use crate::state::AppState;
use crate::time::{is_recording_window, now_ms};

/// The proxy protocol version the frontend sees (same as the Node proxy it replaces).
pub const VERSION: &str = "2.0.0";

/// Why the live feed is down in this build (also sent on `/ws`).
pub const FEED_UNAVAILABLE: &str = "Live feed is not available in the native build yet";

/// `recorderStatus()`: the recorder is not ported, so it is off (defaults of `parseRecordConfig`).
pub fn recorder_status() -> Value {
    json!({
        "enabled": false,
        "running": false,
        "symbols": [],
        "intervalSec": 60,
        "expiries": 1,
        "retentionDays": 30,
        "inWindow": is_recording_window(now_ms()),
        "lastRunAt": null,
        "lastWriteAt": null,
        "writes": 0,
        "skippedSame": 0,
        "lastError": null,
    })
}

impl AppState {
    /// `healthPayload()`.
    pub fn health_payload(&self) -> Value {
        json!({
            "status": "ok",
            "version": VERSION,
            "uptime": self.started.elapsed().as_secs_f64(),
            "websocket": {
                "dhanConnected": false,
                "zerodhaIndexFeed": { "active": false, "connected": false, "reason": null },
                "browserClients": self.ws_clients.load(Ordering::Relaxed),
                "instrumentsSubscribed": 0,
                "cachedTicks": 0,
                "lastDisconnectCode": null,
                "reason": FEED_UNAVAILABLE,
            },
            "upstreams": self.health.to_json(),
            "sources": { "dhan": false, "nse": true, "yahoo": true },
            "cache": { "entries": self.cache.len(), "lastGood": self.last_good.len(), "inflight": self.inflight.len() },
            "recorder": recorder_status(),
            "security": { "host": self.host, "allowedOrigins": self.security.allowed_origins },
            "brokers": [],
            "riskEngine": { "alive": false, "lastTickAgeMs": null, "armedCount": 0 },
            "native": true,
            "engine": "rust",
            "engineVersion": env!("CARGO_PKG_VERSION"),
        })
    }
}
