# proxy-rs: the native data proxy

A Rust port of `proxy-server.mjs`, the local proxy the React app talks to on
`http://127.0.0.1:4002`. The Tauri shell (`src-tauri`) embeds it so the desktop and iOS apps work
without Node. The standalone binary (`cargo run -p proxy-rs`) is for development and parity tests.

Stage 1 ports the security model, `/health`, `/api/yahoo-chart`, `/api/nse-proxy` and most
`/api/x/*` envelope routes. Every other route answers with an honest 503 that the frontend already
handles (see below).

## Embedding

```rust
let handle = proxy_rs::serve(proxy_rs::Config {
    port: 4002,
    cache_dir: Some(app_data_dir.join("proxy-cache")), // last-good copies survive restarts
    ..Default::default()
}).await?;
// … on exit:
handle.shutdown();
```

`Config` gains fields over time; always fill the rest with `..Default::default()`.

| Field | Default | Node equivalent |
| --- | --- | --- |
| `host`, `port` | `127.0.0.1`, `4002` | `PROXY_HOST`, `PROXY_PORT` |
| `extra_origins` | none | `PROXY_ALLOWED_ORIGINS` |
| `extra_hosts` | none | `PROXY_ALLOWED_HOSTS` |
| `cache_dir` | `None` (memory only) | `.cache/` next to the script |
| `upstreams` | the real NSE / NSE archives / Yahoo hosts | none (tests only) |
| `warm_nse_session` | `true` | always on |

The standalone binary reads the same `PROXY_*` variables, plus `PROXY_CACHE_DIR`,
`PROXY_NSE_BASE`, `PROXY_NSE_ARCHIVES_BASE`, `PROXY_YAHOO_BASE` and `PROXY_NO_WARMUP=1`.

## Security model (same as Node)

- Binds 127.0.0.1 by default.
- Host header allowlist (DNS-rebinding defence): `localhost`, `127.0.0.1`, `::1`, the bind host,
  every host in the Origin allowlist, plus `extra_hosts`.
- Origin allowlist for CORS and for rejecting browser requests from other sites: the Node defaults
  (`http://localhost` and `http://127.0.0.1` on 8080, 5173, 4001), the Tauri webview origins
  `tauri://localhost`, `http://tauri.localhost` and `https://tauri.localhost`, and
  `capacitor://localhost`, plus `extra_origins`. No Origin header (curl, same machine) is allowed.
- `OPTIONS` preflight answers 204 with the same CORS headers; only GET (and POST on the trading and
  session-login routes, which are not ported) are accepted; everything else is 405.
- Per-IP token bucket (80 burst, 25/s) → 429 with `Retry-After: 1`.
- Every JSON answer carries `Content-Type: application/json; charset=utf-8` and
  `Cache-Control: no-store`.
- `/ws` upgrades need the right path, an allowed Host and Origin, and a loopback peer; otherwise
  `403` and the connection is closed, as in Node.

## Routes

| Route | Status in this build |
| --- | --- |
| `GET /health` | Ported. Same shape; unported features report honest "off" values (no feed, recorder off, `brokers: []`, risk engine not alive). Adds `native: true`, `engine: "rust"`, `engineVersion`, `websocket.reason`. |
| `GET /api/yahoo-chart` | Ported (cache key, coalescing, 150 ms queue, IST day bounds, 429 back-off). |
| `GET /api/nse-proxy` | Ported: `option-chain` (contract-info + v3, legacy fallback, 15 s cache, last-good with `stale`/`cachedAt`) and `indices`, `market-status`, `equity-derivatives`, `market-data-pre-open`, `fii-dii`. Shared NSE session warm-up, 350 ms queue, retry with a fresh session, 60 s back-off after an Akamai 403. |
| `GET /api/x/*` | Ported: `ban-list`, `mwpl`, `bhavcopy-fo`, `vix-history` (with the Yahoo fallback), `oi-spurts`, `participant-oi`, `participant-vol`, `participant-oi/history`, `fii-stats`, `lot-sizes`, `holidays`, `most-active`, `event-calendar`, `bulk-deals`, `block-deals`, `snapshots/status`. Not yet: `chain-multi`, `snapshots`, `snapshots.csv` → `503 { data: null, meta: { source: "cache", asOf, stale: true, reason: "not yet available in the native build" } }`. |
| `/api/dhan-proxy`, `/api/broker-proxy`, `/api/broker-test-connection`, `/api/broker-capabilities`, `/api/broker-session-login`, `/api/test-connection` | Not ported → `503 { error: "Not available in the native build yet", reason }` (method rules still apply first, as in Node). |
| `/ws` | The upgrade is accepted and the socket is sent the usual status message with `connected: false` and `message: "Live feed is not available in the native build yet"`, then kept open (repeated on `configure`). The frontend shows "proxy connected, feed down" instead of reconnecting in a loop. |

## Byte-for-byte JSON

The Node proxy builds its bodies with JavaScript semantics. `src/js.rs` reproduces them:
`JSON.stringify` number formatting (`100.0` → `100`, `1e21` → `1e+21`), property order
(array-index keys first), `||`/`??` truthiness, `String(v)`, `parseFloat`, `Math.round`, `.trim()`
whitespace, `encodeURIComponent`, and lengths in UTF-16 units. NSE pass-through JSON keeps its key
order (`serde_json` with `preserve_order`).

## Tests

```sh
cargo test -p proxy-rs                               # unit + fixture + integration (no network)
cargo clippy -p proxy-rs --all-targets -- -D warnings
node crates/proxy-rs/tests/parity/parity.mjs         # Node vs Rust against one mock upstream
node crates/proxy-rs/tests/parity/record-node-outputs.mjs   # re-record tests/fixtures/node/*
```

- `src/fixture_tests.rs` compares every parser/normaliser with what the Node functions produce for
  the same fixtures (`tests/fixtures/node/*.json`, recorded by `record-node-outputs.mjs`).
- `tests/integration.rs` runs `serve()` on port 0 against a mock NSE/Yahoo (status codes, headers,
  Host/Origin rejection, 404/503/400 shapes, session cookies, coalescing, caching, 429 and 403
  back-off, last-good from disk, Yahoo fallback, `/ws`, shutdown).
- `tests/parity/parity.mjs` starts the Node proxy (from a temp copy, `fetch` redirected to the mock
  by `fetch-redirect.mjs`; `proxy-server.mjs` is not modified) and the Rust binary against the same
  mock, sends 75 requests in the same order to both and compares status, headers and body bytes
  (only epoch-ms values within 3 minutes of now are masked).

## Known differences from Node

- Error text from a JSON parse failure is serde's (`Invalid JSON from upstream: …`), not V8's
  `Unexpected token …`. Same status and envelope; only `reason` differs.
- A few defensive `TypeError` messages for malformed upstream payloads are approximations of V8's
  wording.
- `Retry-After` HTTP dates are parsed in IMF-fixdate form only (V8's `Date.parse` accepts more).
- Numbers beyond ±1.8e308 in upstream JSON fail to parse (JS would make them `Infinity` → `null`);
  lone UTF-16 surrogates in upstream JSON are rejected (JS keeps them).
- Equal-date holiday rows keep their upstream order (Node's comparator is not consistent for ties).
- The path is only trimmed of trailing slashes; WHATWG URL dot-segment normalisation (`/a/../health`)
  is not applied.
- A timeout while reading a body is reported as `… timed out after N ms` (Node reports the abort).
- Upstream TLS is rustls; Akamai may fingerprint it differently from Node's OpenSSL.
- `PROXY_TRUSTED_NETS` is not ported: `/ws` accepts loopback peers only (the native app never needs
  more).
