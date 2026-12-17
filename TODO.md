# TODO

Option Hub v3: a clean, broker-app-style options terminal with one UI on the web, macOS, Windows and iOS.
Design rules live in [`docs/DESIGN.md`](docs/DESIGN.md). Safety rules never change in a design pass: live
trading is off by default, and the order guard, F6 / F7 panic exits and the trading lock stay as they are.

## Done in v3

### Design and shell

- [x] Calm-fintech tokens (light and dark), colour-blind palette, capsule controls, our own icon set.
- [x] Island sidebar, macOS-style toolbar, mobile tab bar and More sheet; one route list feeds all of them and ⌘K.
- [x] Sentence case across navigation and page titles.
- [x] One source tag per page (Live / Delayed / Sample); no per-tile Sample tags, promo strips or developer text.
- [x] iOS-grade mobile shell:
  - [x] safe areas and a status-bar band;
  - [x] 48 px tab bar that hides with the keyboard;
  - [x] no input zoom and no tap highlight;
  - [x] momentum scrolling and large titles;
  - [x] a landscape layout.
- [x] Phone card layouts for wide tables (Orders, Flow, Journal, Futures).
- [x] `docs/DESIGN.md`.

### Pages and features

- [x] Futures:
  - [x] build-up scanner across F&O stocks;
  - [x] annualised basis and carry;
  - [x] calendar spreads;
  - [x] intraday chart with VWAP;
  - [x] lot size and approximate margin;
  - [x] top movers.
- [x] Straddles: "Seller P&L since open".
- [x] Orders:
  - [x] confirm before cancel and typed cancel-all;
  - [x] modify;
  - [x] fills, average price and rejection reason;
  - [x] session-aware polling.
- [x] Charges follow the broker set in Broker settings.
- [x] One paper ledger shared by 1Cliq, Paper trading and Positions.
- [x] Missing values show "—", never a made-up zero (OI change, PCR, unknown spot).
- [x] Clear message when trading is locked (`TRADING_LOCKED`); exits still work.

### Data and proxies

- [x] Dhan index-quotes fallback when NSE is blocked.
- [x] Option chains no longer starve each other:
  - [x] focus and background queue lanes;
  - [x] expiry-rank cache;
  - [x] partial multi-expiry results.
- [x] Trading lock: a fresh install starts unlocked; a corrupt lock file fails closed; new orders are blocked while
      locked.
- [x] Rust proxy:
  - [x] stage 1: market data;
  - [x] stage 2: Dhan read endpoints and snapshots;
  - [x] stage 3a: the `/ws` live feed;
  - [x] stage 3b: trading, guard, lock, panic, risk engine and baskets (off by default);
  - [x] parity with Node.

### Speed

- [x] Route preload, page-only vendor code moved off the first paint, prefetch on hover and touch, non-blocking
      fonts.
- [x] LCP on a slow phone profile: 9.7 s → 6.6 s on the dashboard, and 9.1 s → 5.9 s on the option chain.

## Done in 3.1

- [x] Customise the whole terminal: Personalise page (accent, density, text size, corners, motion, number grouping,
      startup page, default symbol, refresh, toolbar widgets, backup and restore without secrets).
- [x] Build your own dashboards: boards, widget library, drag and resize, templates, share links.
- [x] Navigation: sidebar favourites and hidden pages, phone tab choice, recents in Cmd K, chain column presets.
- [x] Tick-live option chain on the Dhan feed; paper positions marked from ticks.
- [x] Exact Dhan margin (basket with hedge benefit) in Strategy builder and Optimizer; Rust port.
- [x] Read-only Dhan positions, funds and trades in Positions, 1Cliq and Journal.
- [x] Strategy lab: adjustments with before/after, compare, what-if heatmap, replay, undo/redo.
- [x] Ideas page: market read to explained, ranked strategy ideas.
- [x] Backtester: intraday tests on recorded snapshots, monthly heatmap, parameter sweep.
- [x] Move old tracked rows to the paper account (preview and undo).
- [x] Proxies: per-socket tick routing, explicit rate limits; parity 241 checks, 0 differences.
- [x] Decision: 1Cliq paper fills keep the kill switch, daily cap and funds checks, but not beginner mode or per-trade
      max loss (those would block its sell keys).

## Next

- [ ] Verify the Rust live feed, the tick-live chain units and Dhan margin against a real account during market
      hours (scheduled), then retire the test token.
- [ ] A background engine in the proxy for alerts (Telegram), paper stop-losses and targets, and the snapshot
      recorder (in progress).
- [ ] Rust proxy stage 3c: `/api/broker-*`.
- [ ] Generate the Xcode project on a Mac (`tauri ios init`) and run the simulator checklist in `docs/DESKTOP.md`.
- [ ] Per-leg stops in intraday backtests; Dhan intraday candles for longer intraday history.
- [ ] A server-side screener, nightly IV history and skew history.
- [ ] Compare pins in share links; an "Ideas" origin for compare pins.
