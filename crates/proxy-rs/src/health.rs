//! `GET /health` (ports `healthPayload()` and `recorderStatus()`).
//!
//! Same shape as the Node proxy. Features that are not ported yet report honest "off" values:
//! no broker adapters, no risk engine.

use serde_json::{json, Value};

use crate::state::AppState;

/// The proxy protocol version the frontend sees (same as the Node proxy it replaces).
pub const VERSION: &str = "2.0.0";

impl AppState {
    /// `healthPayload()`.
    pub fn health_payload(&self) -> Value {
        json!({
            "status": "ok",
            "version": VERSION,
            "uptime": self.started.elapsed().as_secs_f64(),
            "websocket": self.feed.health(),
            "upstreams": self.health.to_json(),
            // Back-compat flag: sources.dhan = both .env keys present.
            "sources": { "dhan": !self.dhan_env.client_id.is_empty() && !self.dhan_env.access_token.is_empty(), "nse": true, "yahoo": true },
            "cache": { "entries": self.cache.len(), "lastGood": self.last_good.len(), "inflight": self.inflight.len() },
            "recorder": self.recorder_status(),
            "security": { "host": self.host, "allowedOrigins": self.security.allowed_origins },
            "brokers": [],
            "riskEngine": { "alive": false, "lastTickAgeMs": null, "armedCount": 0 },
            "native": true,
            "engine": "rust",
            "engineVersion": env!("CARGO_PKG_VERSION"),
        })
    }
}
