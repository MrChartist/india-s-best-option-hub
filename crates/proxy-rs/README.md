# proxy-rs: the native data proxy

A Rust port of `proxy-server.mjs`, the local proxy the React app talks to on
`http://127.0.0.1:4002`. The Tauri shell (`src-tauri`) embeds it so the desktop and iOS apps work
without Node. The standalone binary (`cargo run -p proxy-rs`) is for development and parity tests.

Stage 1 ported the security model, `/health`, `/api/yahoo-chart`, `/api/nse-proxy` and most
`/api/x/*` envelope routes. Stage 2 adds the Dhan credential policy, the read-only
`/api/dhan-proxy` endpoints, `/api/test-connection`, `/api/x/chain-multi`, the snapshot store
(`/api/x/snapshots`, `/api/x/snapshots.csv`) and the snapshot recorder. Trading, the broker
adapters and the `/ws` live feed are not ported: they answer with an honest 503 (or, on `/ws`, a
"feed unavailable" status) that the frontend already handles (see below).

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
| `upstreams` | the real NSE / NSE archives / Yahoo / Dhan API / Dhan scrip-master hosts | none (tests only) |
| `warm_nse_session` | `true` | always on |
| `trusted_nets` | none (loopback only) | `PROXY_TRUSTED_NETS` |
| `dhan_env` | `None` (header keys only) | `DHAN_CLIENT_ID` / `DHAN_ACCESS_TOKEN` in `.env` |
| `record_dir` | `None` (no snapshot store, recorder off) | `RECORD_DIR` (`data/snapshots`) |
| `recorder` | no symbols, 60 s, 1 expiry, 30 days | `RECORD_SYMBOLS`, `RECORD_INTERVAL_SEC`, `RECORD_EXPIRIES`, `RECORD_RETENTION_DAYS` |

`DhanCredentials`' `Debug` output redacts the token; keys are never logged or put in an error.

The standalone binary reads the same `PROXY_*`, `DHAN_*` and `RECORD_*` variables (it does not
read a `.env` file; `RECORD_DIR` defaults to `data/snapshots` in the working directory), plus
`PROXY_CACHE_DIR`, `PROXY_NSE_BASE`, `PROXY_NSE_ARCHIVES_BASE`, `PROXY_YAHOO_BASE`,
`PROXY_DHAN_BASE`, `PROXY_DHAN_IMAGES_BASE` and `PROXY_NO_WARMUP=1`.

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
- `/ws` upgrades need the right path, an allowed Host and Origin, and a trusted peer (loopback or
  `PROXY_TRUSTED_NETS`); otherwise `403` and the connection is closed, as in Node.
- Dhan credentials (`mayUseEnvCreds` / `resolveDhanCreds`): the `x-dhan-client-id` /
  `x-dhan-access-token` headers work from any allowed client; the owner's `.env` keys only for a
  trusted peer, decided by the socket address (never by Origin or Host). A trusted peer may supply
  one half in a header and take the other from `.env`, as in Node. Malformed keys are a 400 on
  `/api/dhan-proxy` and `chain-multi`, an `"error"` answer on `/api/test-connection`, and ignored by
  NSE-only routes. Cache, in-flight and last-good keys carry `credTag` (sha256, same value as
  Node), so a caller never receives data fetched with another key.

## Routes

| Route | Status in this build |
| --- | --- |
| `GET /health` | Ported. Same shape; unported features report honest "off" values (no feed, recorder off, `brokers: []`, risk engine not alive). Adds `native: true`, `engine: "rust"`, `engineVersion`, `websocket.reason`. |
| `GET /api/yahoo-chart` | Ported (cache key, coalescing, 150 ms queue, IST day bounds, 429 back-off). |
| `GET /api/nse-proxy` | Ported: `option-chain` (contract-info + v3, legacy fallback, 15 s cache, last-good with `stale`/`cachedAt`) and `indices`, `market-status`, `equity-derivatives`, `market-data-pre-open`, `fii-dii`. Shared NSE session warm-up, 350 ms queue, retry with a fresh session, 60 s back-off after an Akamai 403. |
| `GET /api/x/*` | Ported: `ban-list`, `mwpl`, `bhavcopy-fo`, `vix-history` (with the Yahoo fallback), `oi-spurts`, `participant-oi`, `participant-vol`, `participant-oi/history`, `fii-stats`, `lot-sizes`, `holidays`, `most-active`, `event-calendar`, `bulk-deals`, `block-deals`, `chain-multi` (Dhan with keys, else NSE; Dhan failures fall back to NSE except for BSE-only indices), `snapshots`, `snapshots.csv`, `snapshots/status`. |
| `GET /api/dhan-proxy` (read) | Ported: `option-chain` (3 s cache, last-good with `stale`/`afterHours`/`cachedAt`/`reason`), `expiry-list` (5 min cache, last-good), `ltp` (2 s), `index-quotes` (`/marketfeed/ohlc` + previous session close from daily candles, 3 s, last-good), `historical` (intraday clamped to 90 days, daily), `instruments` (scrip master, 1 h, no keys). Dhan queues: option chain 1 per 3 s (depth 8), the rest 250 ms (depth 80), 20 s max wait, `… queue full` / `… queue wait exceeded` 429s; 429 back-off per endpoint family and key; `Dhan: <message>` for Dhan's own failure answers; 401 without keys before any cache lookup; 502 `{ status: "error", reason }` otherwise. |
| `/api/dhan-proxy` (trading) | Not ported: every `TRADE_POST_ENDPOINTS` / `TRADE_GET_ENDPOINTS` endpoint (orders, positions, funds, holdings, trades, order-status, risk-*, panic-*, basket-deploy) answers `503 { error: "Not available in the native build yet", reason }` after the method rules, and never reaches Dhan. |
| `GET /api/test-connection` | Ported (one expiry-list call with the caller's keys; always 200). |
| `/api/broker-proxy`, `/api/broker-test-connection`, `/api/broker-capabilities`, `/api/broker-session-login` | Not ported → `503 { error: "Not available in the native build yet", reason }` (method rules still apply first, as in Node). |
| `/ws` | The upgrade is accepted and the socket is sent the usual status message with `connected: false` and `message: "Live feed is not available in the native build yet"`, then kept open (repeated on `configure`). The frontend shows "proxy connected, feed down" instead of reconnecting in a loop. |

### Snapshot recorder

With `record_dir` set and at least one symbol in `recorder.symbols`, the recorder runs 2 s after
start and then every `interval_sec`: during NSE hours (Mon–Fri 09:15–15:30 IST, F&O holidays
skipped when the holiday list is reachable) it fetches the nearest `expiries` chains per symbol
(Dhan with the `.env` keys, else NSE) and appends one NDJSON line per symbol/expiry to
`<record_dir>/<SYMBOL>/<yyyy-mm-dd>.ndjson`. A chain identical to the previous one is skipped;
day files older than `retention_days` are deleted once a day. The file format is Node's, so either
proxy reads the other's store. `/health` and `/api/x/snapshots/status` report the real state.

## Still to port

- `/ws` live feed relay (Dhan binary feed, subscriptions, disconnect codes, Zerodha index relay).
- Trading on `/api/dhan-proxy` (orders, portfolio, risk engine, panic layer, baskets).
- `/api/broker-*` (generic broker adapters and session login).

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
- `tests/integration.rs` runs `serve()` on port 0 against a mock NSE/Yahoo/Dhan (status codes,
  headers, Host/Origin rejection, 404/503/400 shapes, session cookies, coalescing, caching, 429 and
  403 back-off, last-good from disk, Yahoo fallback, `/ws`, shutdown; Dhan credential policy incl.
  an untrusted non-loopback peer (skipped when the machine has no non-loopback address), Dhan
  queues and 429 back-off, every read endpoint's happy and error paths, trading 503s, chain-multi,
  snapshots JSON/CSV, recorder status).
- `tests/parity/parity.mjs` starts the Node proxy (from a temp copy, `fetch` redirected to the mock
  by `fetch-redirect.mjs`; `proxy-server.mjs` is not modified) and the Rust binary against the same
  mock (NSE, Yahoo, Dhan API and scrip master) and a shared snapshot store, sends 132 requests in the
  same order to both and compares status, headers and body bytes (only epoch-ms values within 3
  minutes of now are masked). Dhan keys there are header keys (obvious fakes); `.env` keys are not
  exercised in parity because the Node proxy would open the real Dhan WebSocket with them.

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
- A JSON parse failure of a Dhan answer is reported with serde's message, as for NSE.
- The recorder's duplicate-chain fingerprint is sha256, not sha1 (it is only compared in memory).
- The standalone binary does not read a `.env` file (export `DHAN_*` / `RECORD_*` instead).
- An `/api/test-connection` request whose client disconnects while it waits in the Dhan queue
  leaves the queue at once (Node keeps it queued and runs it). Every other Dhan call runs on its
  own coalesced task, as in Node.
