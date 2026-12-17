# proxy-rs: the native data proxy

A Rust port of `proxy-server.mjs`, the local proxy the React app talks to on
`http://127.0.0.1:4002`. The Tauri shell (`src-tauri`) embeds it so the desktop and iOS apps work
without Node. The standalone binary (`cargo run -p proxy-rs`) is for development and parity tests.

Stage 1 ported the security model, `/health`, `/api/yahoo-chart`, `/api/nse-proxy` and most
`/api/x/*` envelope routes. Stage 2 adds the Dhan credential policy, the read-only
`/api/dhan-proxy` endpoints, `/api/test-connection`, `/api/x/chain-multi`, the snapshot store
(`/api/x/snapshots`, `/api/x/snapshots.csv`) and the snapshot recorder. Stage 3a ports the `/ws`
live market-data relay (Dhan binary feed, subscriptions, disconnect codes, the Zerodha index relay).
Stage 3b ports trading on `/api/dhan-proxy` (orders, portfolio, order guard, trading lock, audit
log, panic layer, risk engine, baskets); it is **off by default** (`Config::trading`). The broker
adapters (`/api/broker-*`) are not ported: they answer with an honest 503 that the frontend already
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

`Config` (and `Upstreams`) gain fields over time; always fill the rest with `..Default::default()`.

`handle.subscribe_dhan_ticks()` gives an in-process `tokio::sync::broadcast` receiver of the merged
Dhan ticks that carry a price (Node's `tickBus`), published before the browser fan-out. The risk
engine consumes the same channel. Zerodha relay ticks never go on it.

| Field | Default | Node equivalent |
| --- | --- | --- |
| `host`, `port` | `127.0.0.1`, `4002` | `PROXY_HOST`, `PROXY_PORT` |
| `extra_origins` | none | `PROXY_ALLOWED_ORIGINS` |
| `extra_hosts` | none | `PROXY_ALLOWED_HOSTS` |
| `cache_dir` | `None` (memory only) | `.cache/` next to the script |
| `upstreams` | the real NSE / NSE archives / Yahoo / Dhan API / Dhan scrip-master hosts, `wss://api-feed.dhan.co` (`dhan_feed_url`), `wss://ws.kite.trade` (`kite_ws_url`), `https://api.kite.trade` (`kite_api_base`) | none (tests only) |
| `warm_nse_session` | `true` | always on |
| `trusted_nets` | none (loopback only) | `PROXY_TRUSTED_NETS` |
| `dhan_env` | `None` (header keys only) | `DHAN_CLIENT_ID` / `DHAN_ACCESS_TOKEN` in `.env` (as in Node, the live feed connects with them on start) |
| `record_dir` | `None` (no snapshot store, recorder off) | `RECORD_DIR` (`data/snapshots`) |
| `recorder` | no symbols (NIFTY,SENSEX when both `DHAN_*` keys are set; `RECORD_SYMBOLS=off` disables), 60 s, 1 expiry, 30 days | `RECORD_SYMBOLS`, `RECORD_INTERVAL_SEC`, `RECORD_EXPIRIES`, `RECORD_RETENTION_DAYS` |
| `trading` | `false` (trading endpoints answer 503) | always on in Node |
| `trading_dir` | `None` = `cache_dir` (one of them is required when `trading` is on) | `.cache/` (`trading-lock.json`, `audit/`) |
| `feed_release_grace_ms` | `5000` (at most 60 000) | `PROXY_FEED_RELEASE_GRACE_MS` |

`DhanCredentials`' `Debug` output redacts the token; keys are never logged or put in an error.

The standalone binary reads the same `PROXY_*`, `DHAN_*` and `RECORD_*` variables (it does not
read a `.env` file; `RECORD_DIR` defaults to `data/snapshots` in the working directory), plus
`PROXY_CACHE_DIR`, `PROXY_NSE_BASE`, `PROXY_NSE_ARCHIVES_BASE`, `PROXY_YAHOO_BASE`,
`PROXY_DHAN_BASE`, `PROXY_DHAN_IMAGES_BASE`, `PROXY_DHAN_FEED_URL`, `PROXY_KITE_WS_URL`,
`PROXY_KITE_API_BASE`, `PROXY_NO_WARMUP=1`, `PROXY_FEED_RELEASE_GRACE_MS`, `PROXY_TRADING=1` and `PROXY_TRADING_DIR` (default
`PROXY_CACHE_DIR`, else `.cache` in the working directory).

## Security model (same as Node)

- Binds 127.0.0.1 by default.
- Host header allowlist (DNS-rebinding defence): `localhost`, `127.0.0.1`, `::1`, the bind host,
  every host in the Origin allowlist, plus `extra_hosts`.
- Origin allowlist for CORS and for rejecting browser requests from other sites: the Node defaults
  (`http://localhost` and `http://127.0.0.1` on 8080, 5173, 4001), the Tauri webview origins
  `tauri://localhost`, `http://tauri.localhost` and `https://tauri.localhost`, and
  `capacitor://localhost`, plus `extra_origins`. No Origin header (curl, same machine) is allowed.
- `OPTIONS` preflight answers 204 with the same CORS headers; only GET (and POST on the trading and
  session-login routes) are accepted; everything else is 405.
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
| `GET /health` | Ported. Same shape (`websocket` reports the live feed); unported features report honest "off" values (`brokers: []`, risk engine not alive). Adds `native: true`, `engine: "rust"`, `engineVersion`. |
| `GET /api/yahoo-chart` | Ported (cache key, coalescing, 150 ms queue, IST day bounds, 429 back-off). |
| `GET /api/nse-proxy` | Ported: `option-chain` (contract-info + v3, legacy fallback, 15 s cache, last-good with `stale`/`cachedAt`) and `indices`, `market-status`, `equity-derivatives`, `market-data-pre-open`, `fii-dii`. Shared NSE session warm-up, 350 ms queue, retry with a fresh session, 60 s back-off after an Akamai 403. |
| `GET /api/x/*` | Ported: `ban-list`, `mwpl`, `bhavcopy-fo`, `vix-history` (with the Yahoo fallback), `oi-spurts`, `participant-oi`, `participant-vol`, `participant-oi/history`, `fii-stats`, `lot-sizes`, `holidays`, `most-active`, `event-calendar`, `bulk-deals`, `block-deals`, `chain-multi` (Dhan with keys: cached expiries first, the rest on the background lane, each expiry on its own; a failed one falls back to a last-good Dhan copy ≤ 10 min old in session, then NSE fills only what is missing (never for BSE-only indices); partial answers list `data.missing`, `meta.missing` / `meta.staleExpiries` / `meta.mixed`, kept on cache hits), `snapshots`, `snapshots.csv`, `snapshots/status`. |
| `GET /api/dhan-proxy` (read) | Ported: `option-chain` (cache by expiry rank: nearest 3 s, second 15 s, later 60 s; last-good with `stale`/`afterHours`/`cachedAt`/`reason`; `?priority=background` or `x-priority: background` puts it in the background lane), `expiry-list` (5 min cache, last-good), `ltp` (2 s), `index-quotes` (`/marketfeed/ohlc` + previous session close from daily candles, 3 s, last-good), `historical` (intraday clamped to 90 days, daily), `instruments` (scrip master, 1 h, no keys). Dhan queues (`RateQueue`, `server/lib/rateQueue.mjs`): option chain 1 per 3 s (depth 8, focus and background lanes, the last 2 slots kept for focus jobs, a waiting focus job always next, a focus caller promotes a queued background fetch of the same chain), the rest 250 ms (depth 80), 20 s max wait, `… queue full` / `… queue wait exceeded` 429s; 429 back-off per endpoint family and key; `Dhan: <message>` for Dhan's own failure answers; 401 without keys before any cache lookup; 502 `{ status: "error", reason }` otherwise. |
| `/api/dhan-proxy` (trading) | Ported (stage 3b, module `src/trading/`), **off by default**: with `Config::trading` false every `TRADE_POST_ENDPOINTS` / `TRADE_GET_ENDPOINTS` endpoint answers `503 { error: "Not available in the native build yet", reason }` after the method rules and never reaches Dhan. On: see below. |
| `GET /api/test-connection` | Ported (one expiry-list call with the caller's keys; always 200). |
| `/api/broker-proxy`, `/api/broker-test-connection`, `/api/broker-capabilities`, `/api/broker-session-login` | Not ported → `503 { error: "Not available in the native build yet", reason }` (method rules still apply first, as in Node). |
| `/api/x/engine/*` (GET `status`, `log`; POST `alerts`, `paper`, `enable`, `telegram`, `telegram/test`) | Not ported → `501 { data: null, code: "ENGINE_NOT_PORTED", error, meta: { source: "engine", stale: true, reason } }` for every method, before the POST rule (the app shows "Background alerts need the desktop/Node proxy"). The parity harness pins this as a known difference. See "Background engine: what a port needs" below. |
| `/ws` | Ported (see below). |

### Background engine: what a port needs

The Node proxy's `server/engine/*` (alerts, paper stops/targets, Telegram) is not in this build. A port
would need, in order:

1. `rules.mjs` validation and `evaluate.mjs` (pure; the crossing/zone/cooldown primitives are in
   `server/engine/shared/alertCore.mjs`, the paper pricing in `shared/paperCore.mjs`).
2. `market.mjs` (chain → PCR, quoted ATM IV, max pain, contract quotes with live-tick overrides).
3. `store.mjs`: `secrets.json` (0600 in a 0700 folder, atomic writes), `state.json`, the NDJSON
   trigger log with the `seq` cursor and 30-day pruning.
4. `notify.mjs`: Telegram `sendMessage` and the webhook (Discord `content` vs JSON payload), token
   redaction, the notification gate (dedupe, one per rule per minute, 20 per minute).
5. `engine.mjs` scheduling (30 s, `engineWindow` with the NSE holiday list, idle when nothing is
   synced), browser-activity heartbeats (90 s) and the pending/ack paper-fill protocol.
6. The HTTP surface and its trust rules (trusted client only, Origin-less only from loopback,
   256 KB JSON bodies), then flip the parity cases from known-different to equal.

### `/ws` live feed

Module `src/feed/` (Node SECTION 4). Same upgrade gate as Node: path `/ws`, allowed Host, allowed
(or no) Origin, trusted peer (loopback or `PROXY_TRUSTED_NETS`), else `403` and the connection is
closed; 64 KiB message limit.

- Browser protocol: `configure` (Dhan `clientId` / `accessToken`), `unconfigure`, `subscribe` /
  `unsubscribe` (1–100 `{ ExchangeSegment, SecurityId }`, `validateSubscribe`), and `configure` /
  `unconfigure` with `broker: "zerodha"` (`apiKey`, `accessToken`). Failures answer
  `{ type: "error", message }`.
- Budgets per socket and 10 s window: 120 `subscribe` / `unsubscribe` messages and, separately, 30
  of everything else (invalid JSON included). A message past its budget is not acted on and is
  answered with `{ type: "error", code: "RATE_LIMITED", message, op: "subscribe" | "unsubscribe" |
  null, retryAfterMs }` (at most 30 such answers per window; past that a flooding socket is ignored).
  A socket holds at most 1000 instruments; a subscribe past that is refused whole with
  `{ type: "error", code: "TOO_MANY_INSTRUMENTS", message }`.
- Per-socket routing: a Dhan tick goes only to the sockets that subscribed its instrument; the
  pinned index feeds (the seven `IDX_I` ids every page shows), Zerodha index ticks and status
  messages go to every socket. On connect a socket gets `feedStatus()`, the latest pinned Dhan ticks
  and the latest Zerodha ticks; a subscribe to an instrument that already streams (another
  socket's, or in its grace period) is answered at once with its latest tick.
- Release grace period (`feed_release_grace_ms`, `PROXY_FEED_RELEASE_GRACE_MS`, default 5 s): an
  instrument the last socket released (unsubscribe or close) stays subscribed upstream that long;
  a socket that subscribes it again meanwhile costs no RequestCode 21 / 22 and gets the latest tick.
  At most 1000 instruments wait out the grace period (the oldest are released early past that);
  evictions under the 4000 budget are released at once; a new upstream connection forgets the
  waiting list.
- One upstream Dhan connection (`dhan_feed_url?version=2&token=…&clientId=…&authType=2`), owned by
  the most recent socket that configured keys; when it leaves or unconfigures, the next most recent,
  then the `.env` keys, then the feed stops. On open: the subscriptions as RequestCode 21 in chunks
  of 100; releases as RequestCode 22. Reconnect back-off doubles from 1 s to 30 s; a `429` handshake
  or disconnect code 805 backs off 2 minutes; codes 806–810 halt until different keys arrive.
- `SubscriptionRegistry`: 4000-instrument budget, the seven index feeds pinned, per-socket reference
  counts, least-recently-subscribed eviction.
- `parseDhanFrame`: float32/int32 little-endian (the decoder in proxy-server.mjs, not the
  deprecated `server/lib/dhanPacketParser.mjs`), multi-packet frames, unknown codes skipped by
  header length, truncated tails dropped. Ticks are merged per key (`prevClose` → `change` /
  `changePercent`) and sent to every browser as Node's exact JSON.
- Backpressure: a browser socket with more than 4 MB queued is terminated at the next broadcast.
- Zerodha index relay (`kiteIndexRelay.mjs`, `zerodhaFeed.mjs`): only while no Dhan keys are
  active; index tokens from the INDICES rows of the Kite NSE/BSE instrument dumps
  (`kite_api_base/instruments/:exchange`, cached for a day), `kite_ws_url?api_key=…&access_token=…`
  in full mode, big-endian frames, ticks re-keyed to `IDX_I:<dhan id>` with `source: "zerodha"`,
  reconnect 1 s → 30 s, stop on a refused handshake. Kept in their own map; never on the Dhan tick
  channel.
- Outbound feed sockets (`src/feed/ws_client.rs`) work on proxied and corporate networks:
  `HTTPS_PROXY` / `https_proxy` (for `wss://`; `HTTP_PROXY` for `ws://`) is used through a `CONNECT`
  tunnel (Basic `Proxy-Authorization` from `http://user:pass@host:port`) unless `NO_PROXY` /
  `no_proxy` excludes the host (names, `.suffix` / `*.suffix`, IPs, CIDRs, `*`). TLS for the
  feeds is the platform stack (native-tls), like Node's OpenSSL, because Dhan's feed edge answers
  rustls handshakes with HTTP 429: OpenSSL on Linux (system store, and it also honours
  `SSL_CERT_FILE` / `SSL_CERT_DIR`; links the system libssl), Security.framework on macOS and iOS
  (keychain), SChannel on Windows (Windows certificate store). On every OS the certificates in
  `SSL_CERT_FILE` and the PEM files in `SSL_CERT_DIR` are also added explicitly (proxies that
  re-terminate TLS). The REST calls (reqwest) stay on rustls with bundled roots. Read once from the environment at start. Neither the
  token-bearing feed URL nor proxy credentials are logged or put in an error. Node's `ws` client
  does not use these variables itself.

### Trading (`src/trading/`, stage 3b)

Same rules and answers as Node's `handleTradeEndpoint`:

- Admission: method rules (POST endpoints refuse GET with 405 `Allow: POST`); a request without an
  Origin only from loopback; `risk-*` / `panic-lock-state` / `panic-set-lock` only from a trusted
  peer (403). POST bodies: `Content-Type: application/json` (415 `UNSUPPORTED_MEDIA_TYPE`), at most
  64 KiB (413 `BODY_TOO_LARGE`), a JSON object (400 `BAD_JSON`; empty = `{}`). Then the Dhan keys
  (malformed = 400), then 401 `NO_CREDENTIALS` for every endpoint that calls Dhan.
- Refusals are `{ status: "error", error, message, code }` (`TradeError`); bad input (order ids,
  symbols) is 400 `{ status, error: "Bad request", reason }`; anything else, including Dhan's own
  rejection (`Dhan API error [<status>]: <body>`), is 502 `UPSTREAM_ERROR`.
- Trading lock (`lock.rs`, `tradingLockState.mjs`): `<trading_dir>/trading-lock.json`; a missing
  file is a first run (written as `unlocked`, `meta: { reason: "first-run" }`), an unreadable or
  corrupt one fails closed as `locked-by-engine-fault`. `place-order` and `basket-deploy` check it
  first (422 `TRADING_LOCKED`); cancel, modify and the panic controls never do. `panic-set-lock`
  takes only `locked-by-user` / `unlocked` (422 `BAD_LOCK_STATE`); unlocking an engine-fault lock is
  422 `UNLOCK_REJECTED`; loss locks need 10 minutes and the typed realised-loss figure.
- Order guard (`guard.rs`, `orderGuard.mjs` + `marketHours.mjs`): `liveArmed === true`, IST
  session (pre-open / closed / weekend), shape, lot size from the Dhan scrip master
  (`instruments.rs`; the client's `lotSize` is ignored), lot / notional caps (user limits only
  lower them), the limit-price band against a fresh (≤ 10 s, feed connected) LTP, 15 orders a
  minute, a 2 s duplicate window, the expiry-day warning; the accepted order is recorded atomically
  with the rate and duplicate checks. Same codes and messages (₹ amounts in en-IN grouping).
- Orders and portfolio (`broker.rs`, `dhanOrders.mjs` / `dhanPortfolio.mjs`): direct Dhan calls, no
  queue, no cache, no redirects, 10 s reads / 15 s writes; `buildOrderBody` /
  `buildModifyOrderBody` byte for byte.
- Panic layer (`panic.rs`): F7 cancels twice 1.5 s apart and re-fetches; F6 cancels first, then
  closes in waves (short options by loss, long options, the rest) with freeze halving, two network
  retries and the margin-stop resume; success is a re-fetched empty book. Every step is audited;
  a failed audit write never stops an exit (`auditFailures`).
- Audit log (`audit.rs`): `<trading_dir>/audit/<IST day>.ndjson`, append-only, Node's line format.
- Risk engine (`risk.rs`): arm / disarm validation, the state machine, two-tick confirmation, the
  trailing modes, a 1 s heartbeat, fed by the in-process tick channel. Paper only, as in Node: the
  exit executor is not wired, so a trigger ends in `EXIT_FAILED`. `/health` reports it.
- Exact margin (`margin.rs`, `marginCalc.mjs` + `marginContracts.mjs`; `margin-calc`, read-only
  POST, never checks the lock): validation with Node's codes and messages (422
  `MARGIN_INPUT_INVALID`, `CONTRACT_NOT_FOUND`, `LOT_SIZE_UNRESOLVED`, `QTY_NOT_LOT_MULTIPLE`); a
  leg by securityId or by its terms (`symbol`, `expiry`, `strike`, `optionType`), looked up in the
  scrip master (`instruments.rs` keeps strike, option and instrument type and underlying for it);
  `POST /margincalculator` per leg and `/margincalculator/multi` for two or more legs (its total is
  the headline; when it fails, the per-leg sum labelled "per leg, no hedge benefit" with
  `basketError`); its own queue (125 ms between starts, 120 deep, 20 s wait → 429
  `MARGIN_QUEUE_BUSY`); a 30 s cache (256 entries) keyed by sha256 of the account and the legs (the
  same digest as Node's), and identical requests in flight share one computation (`cached: true`).
  A Dhan refusal is 502 `UPSTREAM_ERROR` with Dhan's text.
- Baskets (`basket.rs`): `basket-deploy` resolves legs against the live chains (lookahead of 6
  expiries + named absolute dates) and audits `BASKET_RESOLVE`; it never places an order.

### Snapshot recorder

With `record_dir` set and at least one symbol in `recorder.symbols`, the recorder runs 2 s after
start and then every `interval_sec`: during NSE hours (Mon–Fri 09:15–15:30 IST, F&O holidays
skipped when the holiday list is reachable) it fetches the nearest `expiries` chains per symbol
(Dhan with the `.env` keys, else NSE) and appends one NDJSON line per symbol/expiry to
`<record_dir>/<SYMBOL>/<yyyy-mm-dd>.ndjson`. A chain identical to the previous one is skipped;
day files older than `retention_days` are deleted once a day. The file format is Node's, so either
proxy reads the other's store. `/health` and `/api/x/snapshots/status` report the real state.

## Still to port

- `/api/broker-*` (generic broker adapters and session login).
- Own IV history (`GET /api/x/iv-history`, Node `server/lib/ivHistory.mjs`: the 15:35 IST end-of-day
  row, the start-up backfill from the snapshot store and the gap listing) and the recorder settings
  (`GET`/`POST /api/x/recorder/config`, `server/lib/recorderConfig.mjs`). Both answer
  `501 { data: null, code: "IV_HISTORY_NOT_PORTED" | "RECORDER_CONFIG_NOT_PORTED", error, meta: { source: "cache", stale: true, reason } }`
  for every method, before the POST rule; the frontend shows "needs the Node proxy". The parity harness
  pins these as known differences (Node's status per case, Rust 501 with the code). A port reads and
  writes the same files (`<IV_HISTORY_DIR>/<SYMBOL>.ndjson`, `.cache/recorder-config.json`), so either
  proxy can read the other's history.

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
- `src/fixture_tests.rs` also replays Node-generated live-feed vectors: 400 random Dhan frames
  (every packet code, unknown codes, NaN/∞ floats, truncation) and 300 Kite frames through both
  decoders, 600 random `SubscriptionRegistry` operations, `validateSubscribe` payloads,
  `parseKiteCsv` and `toRelayTick` (`tests/fixtures/node/{dhan_frames,kite_frames,subscription_ops,
  validate_subscribe,kite_csv,relay_ticks}.json`).
- `tests/feed.rs` runs the proxy against a mock Dhan feed, a mock Kite ticker and instrument dump:
  status on connect, configure → upstream URL, RequestCode 21/22 (chunks of 100), tick JSON, replay,
  reconnect + resubscribe, 805 back-off, 807 halt, 429 handshake back-off, owner hand-off (incl.
  `.env` keys on start), per-socket tick routing, the release grace period (no churn on a quick
  comeback, RequestCode 22 after it), the subscribe / other budgets and their `RATE_LIMITED`
  answers, the 1000-instrument cap, the 4 MB cut-off, the Zerodha relay (lookup, subscription,
  re-keyed ticks, status fields, Dhan take-over, refused handshake), the upgrade gate.
- `tests/feed_proxy.rs` (its own binary: it sets env vars) puts a TLS mock feed, whose certificate
  chains to a throwaway test CA (`tests/fixtures/tls/`), behind a local CONNECT proxy: TLS failure
  without the CA, tunnel with Basic auth and `SSL_CERT_FILE` trust (native TLS), a `NO_PROXY`
  bypass, and a 407 refusal.
- `tests/integration.rs` runs `serve()` on port 0 against a mock NSE/Yahoo/Dhan (status codes,
  headers, Host/Origin rejection, 404/503/400 shapes, session cookies, coalescing, caching, 429 and
  403 back-off, last-good from disk, Yahoo fallback, `/ws`, shutdown; Dhan credential policy incl.
  an untrusted non-loopback peer (skipped when the machine has no non-loopback address), Dhan
  queues and 429 back-off, every read endpoint's happy and error paths, trading 503s (trading off), chain-multi,
  snapshots JSON/CSV, recorder status).
- `tests/trading.rs` runs `serve()` with trading on against a mock Dhan order / portfolio API,
  scrip master and live feed (fixed test clock): admission and body rules, 401/400, a non-loopback
  peer, the lock (first run, user lock, corrupt file, loss-lock ritual), every guard step, the
  exact order bodies Dhan receives, portfolio reads, cancel / modify, F6 / F7 with the audit log,
  basket resolution, `margin-calc` against a mock margin calculator (exact Dhan bodies, per leg +
  `/multi`, the per-leg fallback, reported and computed hedge benefit, the queue spacing, the cache
  and in-flight sharing), and the risk engine firing on live ticks from the feed. Unit tests in each
  `src/trading/*.rs` cover the ported pure functions with Node's expected outputs.
- `tests/parity/parity.mjs` starts the Node proxy (from a temp copy, `fetch` redirected to the mock
  by `fetch-redirect.mjs`; `proxy-server.mjs` is not modified) and the Rust binary against the same
  mock (NSE, Yahoo, Dhan API and scrip master) and a shared snapshot store, sends 240 requests in the
  same order to both and compares status, headers and body bytes (only epoch-ms values within 3
  minutes of now are masked). Dhan keys there are header keys (obvious fakes). The Rust proxy runs
with `PROXY_TRADING=1`; the trading cases (105, incl. lock-file states written into both proxies'
`.cache` and 38 `margin-calc` cases: every validation rule, contract lookup, per leg + `/multi`, the
per-leg fallback, Dhan's refusal and the cache) run against the mock's stateless Dhan order /
portfolio / margin routes, and the two audit logs
are compared at the end (timestamps and generated intent ids masked). Guard steps after the
market-session check only compare during NSE hours (Node has no clock seam). It then plays one
  `/ws` scenario against each proxy in turn, both connected to the same mock Dhan feed and Kite
  ticker (`mock-feed.mjs`; Node's hard-coded `wss://` URLs are redirected by a `ws` module hook,
  `ws-hooks.mjs` / `ws-shim.mjs`), and compares every message each browser receives, every message
  each proxy sends upstream, the upstream URLs and `/health`'s `websocket` object (both proxies run
  with a 1 s release grace period; the scenario covers routing, the grace-period comeback and
  release, `RATE_LIMITED` with `retryAfterMs` masked, and the instrument cap). The Node copy
  runs with `--preserve-symlinks` and `VITEST=1` so `server/`'s caches stay out of the repo.

## Known differences from Node

Trading:

- The lot-size index (scrip master) is cached in memory for a day; Node also keeps a disk copy in
  `.cache/`, so after a restart this port downloads it again.
- A Dhan answer that is not JSON fails with serde's message, not V8's `Unexpected token …`; a
  network failure is `fetch failed` as in Node, but without undici's `cause`.
- JSON bodies with lone UTF-16 surrogate escapes or numbers beyond ±1.8e308 are `BAD_JSON` here
  (JS accepts them).
- The risk engine's CAS runs under a mutex on the tick consumer task (Node: synchronously inside
  `tickBus.publish`), so a trigger is evaluated just after the browser fan-out rather than before.

Live feed:

- A failed upstream connection's `/health` `lastError` uses tungstenite's wording for network
  errors (Node: `connect ECONNREFUSED …`); an HTTP refusal is `Unexpected server response: <status>`
  in both, so the 429 back-off works the same.
- The Kite instrument dump is cached in memory (INDICES rows only), not in `.cache/`.
- A Kite packet too short to hold its token at the end of a frame ends decoding of that frame (Node
  throws an uncaught `RangeError` there). `createFeed().unsubscribe` is not ported (the relay never
  calls it).
- No `Sec-WebSocket-Extensions: permessage-deflate` is offered upstream (Node's `ws` offers it):
  tungstenite 0.29 cannot inflate, so a server that accepted it would send compressed (RSV1)
  frames the client rejects as a protocol error.
- Backpressure counts the bytes queued in the proxy for a socket (Node: `ws.bufferedAmount`); the
  4 MB threshold and the terminate-then-replay-on-reconnect behaviour are the same.

HTTP routes:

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
