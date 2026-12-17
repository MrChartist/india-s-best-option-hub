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

## Next

- [ ] Verify the Rust live feed against real Dhan ticks during market hours (scheduled), then retire the test token.
- [ ] Live option chain on WebSocket ticks for visible strikes and open positions.
- [ ] Read-only broker sync: Dhan positions, funds and trades in Positions, 1Cliq and Journal.
- [ ] Exact margin from Dhan's margin calculator in Strategy builder and Optimizer.
- [ ] A background engine in the proxy for alerts, paper stop-losses and targets, and the snapshot recorder.
- [ ] Rust proxy stage 3c: `/api/broker-*`.
- [ ] Generate the Xcode project on a Mac (`tauri ios init`) and run the simulator checklist in `docs/DESKTOP.md`.
- [ ] Old 1Cliq paper rows (untagged) can be moved to the paper account by hand: add a "Move to paper account"
      action.
- [ ] Product decision: should beginner mode and per-trade max loss apply to 1Cliq paper fills?
- [ ] Next tier from the feature audit:
  - [ ] a server-side screener and nightly IV history;
  - [ ] adjustments with before/after payoff;
  - [ ] comparing strategies;
  - [ ] a strategy builder set to a past date;
  - [ ] skew history;
  - [ ] intraday backtests.
