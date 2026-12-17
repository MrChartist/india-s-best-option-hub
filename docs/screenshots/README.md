# Option Hub screenshot gallery

Every page of Option Hub by Mr. Chartist in dark and light mode, plus phone views and feature close-ups: **114 images** of WebP.

All captures were taken in **sample-data mode** (`VITE_DATA_MODE=sample`, no proxy, no broker keys), which is what you see on first run. Numbers are generated for illustration and are never real prices. Desktop images are 1600 × 1000; phone images are 390 × 844 at 2× (780 × 1688).

A machine-readable list with titles, routes, themes, sizes and descriptions is in [`manifest.json`](manifest.json), for reuse on [mrchartist.com](https://mrchartist.com) and elsewhere. Regenerate them with `npm run screenshots` (`-- --only <text>` for a subset, `-- --list` to preview); the script reads `manifest.json`. Back to the [main README](../../README.md).

## Contents

- [Markets](#markets)
- [Chain & OI](#chain--oi)
- [Volatility](#volatility)
- [Positioning](#positioning)
- [Strategy](#strategy)
- [Trade](#trade)
- [Portfolio](#portfolio)
- [Learn](#learn)
- [Settings](#settings)
- [Mobile](#mobile)
- [Feature views](#feature-views)
- [New in v3](#new-in-v3)

## Markets

### Market dashboard

`/` · Indices, India VIX, the daily market brief and key metrics on one customisable page.

| Dark | Light |
|---|---|
| <img src="dashboard-dark.webp" alt="Market dashboard, dark mode"> | <img src="dashboard-light.webp" alt="Market dashboard, light mode"> |
| [`dashboard-dark.webp`](dashboard-dark.webp) · dark · 1600 × 1000 | [`dashboard-light.webp`](dashboard-light.webp) · light · 1600 × 1000 |

### Watchlist

`/watchlist` · Your symbols with price, change, day range, volume and OI, one click from their option chain.

| Dark | Light |
|---|---|
| <img src="watchlist-dark.webp" alt="Watchlist, dark mode"> | <img src="watchlist-light.webp" alt="Watchlist, light mode"> |
| [`watchlist-dark.webp`](watchlist-dark.webp) · dark · 1600 × 1000 | [`watchlist-light.webp`](watchlist-light.webp) · light · 1600 × 1000 |

### Events Calendar

`/events` · Results, RBI policy, macro data, expiries and holidays in IST, linked to the chain and straddles.

| Dark | Light |
|---|---|
| <img src="events-calendar-dark.webp" alt="Events Calendar, dark mode"> | <img src="events-calendar-light.webp" alt="Events Calendar, light mode"> |
| [`events-calendar-dark.webp`](events-calendar-dark.webp) · dark · 1600 × 1000 | [`events-calendar-light.webp`](events-calendar-light.webp) · light · 1600 × 1000 |

## Chain & OI

### Option Chain

`/option-chain` · NSE and BSE chain with Greeks, OI build-up labels, ATM focus, volume spikes and a basket.

| Dark | Light |
|---|---|
| <img src="option-chain-dark.webp" alt="Option Chain, dark mode"> | <img src="option-chain-light.webp" alt="Option Chain, light mode"> |
| [`option-chain-dark.webp`](option-chain-dark.webp) · dark · 1600 × 1000 | [`option-chain-light.webp`](option-chain-light.webp) · light · 1600 × 1000 |

### OI Analysis

`/oi-analysis` · Open-interest walls, intraday OI change, buildup and PCR by strike for one expiry.

| Dark | Light |
|---|---|
| <img src="oi-analysis-dark.webp" alt="OI Analysis, dark mode"> | <img src="oi-analysis-light.webp" alt="OI Analysis, light mode"> |
| [`oi-analysis-dark.webp`](oi-analysis-dark.webp) · dark · 1600 × 1000 | [`oi-analysis-light.webp`](oi-analysis-light.webp) · light · 1600 × 1000 |

### Max Pain & PCR

`/max-pain-pcr` · Writer payout curve, max pain across expiries and the put-call ratio suite.

| Dark | Light |
|---|---|
| <img src="max-pain-pcr-dark.webp" alt="Max Pain & PCR, dark mode"> | <img src="max-pain-pcr-light.webp" alt="Max Pain & PCR, light mode"> |
| [`max-pain-pcr-dark.webp`](max-pain-pcr-dark.webp) · dark · 1600 × 1000 | [`max-pain-pcr-light.webp`](max-pain-pcr-light.webp) · light · 1600 × 1000 |

### F&O Screener

`/screener` · Every F&O stock and index with buildup, ATM IV, IV percentile, PCR, MWPL and ban-list flags.

| Dark | Light |
|---|---|
| <img src="fno-screener-dark.webp" alt="F&O Screener, dark mode"> | <img src="fno-screener-light.webp" alt="F&O Screener, light mode"> |
| [`fno-screener-dark.webp`](fno-screener-dark.webp) · dark · 1600 × 1000 | [`fno-screener-light.webp`](fno-screener-light.webp) · light · 1600 × 1000 |

### Expiry Day

`/expiry-day` · 0DTE command centre for the NIFTY and SENSEX weeklies: straddle decay, theta per minute and OI walls.

| Dark | Light |
|---|---|
| <img src="expiry-day-dark.webp" alt="Expiry Day, dark mode"> | <img src="expiry-day-light.webp" alt="Expiry Day, light mode"> |
| [`expiry-day-dark.webp`](expiry-day-dark.webp) · dark · 1600 × 1000 | [`expiry-day-light.webp`](expiry-day-light.webp) · light · 1600 × 1000 |

### Straddles

`/straddles` · Combined CE + PE premium with VWAP for any symbol and expiry, rolling ATM or fixed strike.

| Dark | Light |
|---|---|
| <img src="straddles-dark.webp" alt="Straddles, dark mode"> | <img src="straddles-light.webp" alt="Straddles, light mode"> |
| [`straddles-dark.webp`](straddles-dark.webp) · dark · 1600 × 1000 | [`straddles-light.webp`](straddles-light.webp) · light · 1600 × 1000 |

### Contract

`/contract/NIFTY/2026-10-19/24300/CE` · One option through the session: LTP vs spot, OI, IV and volume with top-of-book depth.

| Dark | Light |
|---|---|
| <img src="contract-dark.webp" alt="Contract, dark mode"> | <img src="contract-light.webp" alt="Contract, light mode"> |
| [`contract-dark.webp`](contract-dark.webp) · dark · 1600 × 1000 | [`contract-light.webp`](contract-light.webp) · light · 1600 × 1000 |

## Volatility

### Volatility

`/volatility` · IV smile, term structure, surface, volatility cone, expected move and India VIX analytics.

| Dark | Light |
|---|---|
| <img src="volatility-dark.webp" alt="Volatility, dark mode"> | <img src="volatility-light.webp" alt="Volatility, light mode"> |
| [`volatility-dark.webp`](volatility-dark.webp) · dark · 1600 × 1000 | [`volatility-light.webp`](volatility-light.webp) · light · 1600 × 1000 |

## Positioning

### Gamma Exposure

`/gex` · GEX profile with call and put walls, gamma flip and DEX / VEX / CEX by strike.

| Dark | Light |
|---|---|
| <img src="gamma-exposure-dark.webp" alt="Gamma Exposure, dark mode"> | <img src="gamma-exposure-light.webp" alt="Gamma Exposure, light mode"> |
| [`gamma-exposure-dark.webp`](gamma-exposure-dark.webp) · dark · 1600 × 1000 | [`gamma-exposure-light.webp`](gamma-exposure-light.webp) · light · 1600 × 1000 |

### Options Flow

`/flow` · Derived flow tape, Premium Tide, unusual activity and the hottest chains from successive snapshots.

| Dark | Light |
|---|---|
| <img src="options-flow-dark.webp" alt="Options Flow, dark mode"> | <img src="options-flow-light.webp" alt="Options Flow, light mode"> |
| [`options-flow-dark.webp`](options-flow-dark.webp) · dark · 1600 × 1000 | [`options-flow-light.webp`](options-flow-light.webp) · light · 1600 × 1000 |

### FII / DII Positioning

`/participants` · Participant-wise OI and volume for FIIs, DIIs, prop desks and clients, with the index-futures long ratio.

| Dark | Light |
|---|---|
| <img src="fii-dii-positioning-dark.webp" alt="FII / DII Positioning, dark mode"> | <img src="fii-dii-positioning-light.webp" alt="FII / DII Positioning, light mode"> |
| [`fii-dii-positioning-dark.webp`](fii-dii-positioning-dark.webp) · dark · 1600 × 1000 | [`fii-dii-positioning-light.webp`](fii-dii-positioning-light.webp) · light · 1600 × 1000 |

### Futures & Rollover

`/futures` · Basis, annualised carry, rollover and roll cost across near, next and far months.

| Dark | Light |
|---|---|
| <img src="futures-rollover-dark.webp" alt="Futures & Rollover, dark mode"> | <img src="futures-rollover-light.webp" alt="Futures & Rollover, light mode"> |
| [`futures-rollover-dark.webp`](futures-rollover-dark.webp) · dark · 1600 × 1000 | [`futures-rollover-light.webp`](futures-rollover-light.webp) · light · 1600 × 1000 |

## Strategy

### Strategy Builder

`/strategy-builder` · Multi-leg payoff with target-date and IV sliders, POP, margin and charges.

| Dark | Light |
|---|---|
| <img src="strategy-builder-dark.webp" alt="Strategy Builder, dark mode"> | <img src="strategy-builder-light.webp" alt="Strategy Builder, light mode"> |
| [`strategy-builder-dark.webp`](strategy-builder-dark.webp) · dark · 1600 × 1000 | [`strategy-builder-light.webp`](strategy-builder-light.webp) · light · 1600 × 1000 |

### Strategy Optimizer

`/optimizer` · Strategies ranked by return on funds and chance of profit for your view, target and budget.

| Dark | Light |
|---|---|
| <img src="optimizer-dark.webp" alt="Strategy Optimizer, dark mode"> | <img src="optimizer-light.webp" alt="Strategy Optimizer, light mode"> |
| [`optimizer-dark.webp`](optimizer-dark.webp) · dark · 1600 × 1000 | [`optimizer-light.webp`](optimizer-light.webp) · light · 1600 × 1000 |

### Backtester

`/backtest` · Replay a strategy over past expiries with entry, exit, stop and target rules.

| Dark | Light |
|---|---|
| <img src="backtester-dark.webp" alt="Backtester, dark mode"> | <img src="backtester-light.webp" alt="Backtester, light mode"> |
| [`backtester-dark.webp`](backtester-dark.webp) · dark · 1600 × 1000 | [`backtester-light.webp`](backtester-light.webp) · light · 1600 × 1000 |

### Calculators

`/calculators` · F&O charges, SPAN-style margin, position size, option price, IV and lot lookup.

| Dark | Light |
|---|---|
| <img src="calculators-dark.webp" alt="Calculators, dark mode"> | <img src="calculators-light.webp" alt="Calculators, light mode"> |
| [`calculators-dark.webp`](calculators-dark.webp) · dark · 1600 × 1000 | [`calculators-light.webp`](calculators-light.webp) · light · 1600 × 1000 |

## Trade

### 1Cliq Trade

`/one-cliq` · Keyboard-first one-click terminal: arming, server-side SL/target, F6 close all, F7 cancel all, trading lock. Paper fills until Live trading is on.

| Dark | Light |
|---|---|
| <img src="one-cliq-dark.webp" alt="1Cliq Trade, dark mode"> | <img src="one-cliq-light.webp" alt="1Cliq Trade, light mode"> |
| [`one-cliq-dark.webp`](one-cliq-dark.webp) · dark · 1600 × 1000 | [`one-cliq-light.webp`](one-cliq-light.webp) · light · 1600 × 1000 |

### Orders

`/orders` · Today's real Dhan order book with cancel for resting orders. Empty while Live trading is off.

| Dark | Light |
|---|---|
| <img src="orders-dark.webp" alt="Orders, dark mode"> | <img src="orders-light.webp" alt="Orders, light mode"> |
| [`orders-dark.webp`](orders-dark.webp) · dark · 1600 × 1000 | [`orders-light.webp`](orders-light.webp) · light · 1600 × 1000 |

## Portfolio

### Positions

`/position-tracker` · Live P&L and Greeks in rupees, NIFTY-equivalent delta, and what-if scenarios.

| Dark | Light |
|---|---|
| <img src="positions-dark.webp" alt="Positions, dark mode"> | <img src="positions-light.webp" alt="Positions, light mode"> |
| [`positions-dark.webp`](positions-dark.webp) · dark · 1600 × 1000 | [`positions-light.webp`](positions-light.webp) · light · 1600 × 1000 |

### Paper Trading

`/paper-trading` · Practise on live chains with a real order ticket, slippage, charges and guardrails.

| Dark | Light |
|---|---|
| <img src="paper-trading-dark.webp" alt="Paper Trading, dark mode"> | <img src="paper-trading-light.webp" alt="Paper Trading, light mode"> |
| [`paper-trading-dark.webp`](paper-trading-dark.webp) · dark · 1600 × 1000 | [`paper-trading-light.webp`](paper-trading-light.webp) · light · 1600 × 1000 |

### Trade Journal

`/journal` · Import a broker tradebook and see expectancy, P&L after charges and ITR-ready turnover.

| Dark | Light |
|---|---|
| <img src="trade-journal-dark.webp" alt="Trade Journal, dark mode"> | <img src="trade-journal-light.webp" alt="Trade Journal, light mode"> |
| [`trade-journal-dark.webp`](trade-journal-dark.webp) · dark · 1600 × 1000 | [`trade-journal-light.webp`](trade-journal-light.webp) · light · 1600 × 1000 |

### Alerts

`/alerts` · Price, IV, PCR, OI wall, max pain and gamma-flip alerts, checked in the browser.

| Dark | Light |
|---|---|
| <img src="alerts-dark.webp" alt="Alerts, dark mode"> | <img src="alerts-light.webp" alt="Alerts, light mode"> |
| [`alerts-dark.webp`](alerts-dark.webp) · dark · 1600 × 1000 | [`alerts-light.webp`](alerts-light.webp) · light · 1600 × 1000 |

## Learn

### Learn

`/learn` · Lessons with NISMExams.com from options basics to dealer gamma, with quizzes and simulators.

| Dark | Light |
|---|---|
| <img src="learn-dark.webp" alt="Learn, dark mode"> | <img src="learn-light.webp" alt="Learn, light mode"> |
| [`learn-dark.webp`](learn-dark.webp) · dark · 1600 × 1000 | [`learn-light.webp`](learn-light.webp) · light · 1600 × 1000 |

### Learn lesson

`/learn/what-is-an-option` · A lesson page: plain-English explanation, payoff builder and progress through the path.

| Dark | Light |
|---|---|
| <img src="learn-lesson-dark.webp" alt="Learn lesson, dark mode"> | <img src="learn-lesson-light.webp" alt="Learn lesson, light mode"> |
| [`learn-lesson-dark.webp`](learn-lesson-dark.webp) · dark · 1600 × 1000 | [`learn-lesson-light.webp`](learn-lesson-light.webp) · light · 1600 × 1000 |

### More from Mr. Chartist

`/ecosystem` · Every Mr. Chartist product, course and channel in one place.

| Dark | Light |
|---|---|
| <img src="ecosystem-dark.webp" alt="More from Mr. Chartist, dark mode"> | <img src="ecosystem-light.webp" alt="More from Mr. Chartist, light mode"> |
| [`ecosystem-dark.webp`](ecosystem-dark.webp) · dark · 1600 × 1000 | [`ecosystem-light.webp`](ecosystem-light.webp) · light · 1600 × 1000 |

## Settings

### Broker Settings

`/broker-settings` · Key storage, Dhan keys, data-source health and the Live trading switch.

| Dark | Light |
|---|---|
| <img src="broker-settings-dark.webp" alt="Broker Settings, dark mode"> | <img src="broker-settings-light.webp" alt="Broker Settings, light mode"> |
| [`broker-settings-dark.webp`](broker-settings-dark.webp) · dark · 1600 × 1000 | [`broker-settings-light.webp`](broker-settings-light.webp) · light · 1600 × 1000 |

## Mobile

### Market dashboard (mobile)

`/` · Indices, India VIX, the daily market brief and key metrics on one customisable page.

| Dark | Light |
|---|---|
| <img src="mobile-dashboard-dark.webp" alt="Market dashboard (mobile), dark mode" width="320"> | <img src="mobile-dashboard-light.webp" alt="Market dashboard (mobile), light mode" width="320"> |
| [`mobile-dashboard-dark.webp`](mobile-dashboard-dark.webp) · dark · 780 × 1688 | [`mobile-dashboard-light.webp`](mobile-dashboard-light.webp) · light · 780 × 1688 |

### Option Chain (mobile)

`/option-chain` · NSE and BSE chain with Greeks, OI build-up labels, ATM focus, volume spikes and a basket.

| Dark | Light |
|---|---|
| <img src="mobile-option-chain-dark.webp" alt="Option Chain (mobile), dark mode" width="320"> | <img src="mobile-option-chain-light.webp" alt="Option Chain (mobile), light mode" width="320"> |
| [`mobile-option-chain-dark.webp`](mobile-option-chain-dark.webp) · dark · 780 × 1688 | [`mobile-option-chain-light.webp`](mobile-option-chain-light.webp) · light · 780 × 1688 |

### Strategy Builder (mobile)

`/strategy-builder` · Multi-leg payoff with target-date and IV sliders, POP, margin and charges.

| Dark | Light |
|---|---|
| <img src="mobile-strategy-builder-dark.webp" alt="Strategy Builder (mobile), dark mode" width="320"> | <img src="mobile-strategy-builder-light.webp" alt="Strategy Builder (mobile), light mode" width="320"> |
| [`mobile-strategy-builder-dark.webp`](mobile-strategy-builder-dark.webp) · dark · 780 × 1688 | [`mobile-strategy-builder-light.webp`](mobile-strategy-builder-light.webp) · light · 780 × 1688 |

### Gamma Exposure (mobile)

`/gex` · GEX profile with call and put walls, gamma flip and DEX / VEX / CEX by strike.

| Dark | Light |
|---|---|
| <img src="mobile-gamma-exposure-dark.webp" alt="Gamma Exposure (mobile), dark mode" width="320"> | <img src="mobile-gamma-exposure-light.webp" alt="Gamma Exposure (mobile), light mode" width="320"> |
| [`mobile-gamma-exposure-dark.webp`](mobile-gamma-exposure-dark.webp) · dark · 780 × 1688 | [`mobile-gamma-exposure-light.webp`](mobile-gamma-exposure-light.webp) · light · 780 × 1688 |

### Broker Settings (mobile)

`/broker-settings` · Key storage, Dhan keys, data-source health and the Live trading switch.

| Dark | Light |
|---|---|
| <img src="mobile-broker-settings-dark.webp" alt="Broker Settings (mobile), dark mode" width="320"> | <img src="mobile-broker-settings-light.webp" alt="Broker Settings (mobile), light mode" width="320"> |
| [`mobile-broker-settings-dark.webp`](mobile-broker-settings-dark.webp) · dark · 780 × 1688 | [`mobile-broker-settings-light.webp`](mobile-broker-settings-light.webp) · light · 780 × 1688 |

### 1Cliq Trade (mobile)

`/one-cliq` · Keyboard-first one-click terminal: arming, server-side SL/target, F6 close all, F7 cancel all, trading lock. Paper fills until Live trading is on.

| Dark | Light |
|---|---|
| <img src="mobile-one-cliq-dark.webp" alt="1Cliq Trade (mobile), dark mode" width="320"> | <img src="mobile-one-cliq-light.webp" alt="1Cliq Trade (mobile), light mode" width="320"> |
| [`mobile-one-cliq-dark.webp`](mobile-one-cliq-dark.webp) · dark · 780 × 1688 | [`mobile-one-cliq-light.webp`](mobile-one-cliq-light.webp) · light · 780 × 1688 |

### Learn (mobile)

`/learn` · Lessons with NISMExams.com from options basics to dealer gamma, with quizzes and simulators.

| Dark | Light |
|---|---|
| <img src="mobile-learn-dark.webp" alt="Learn (mobile), dark mode" width="320"> | <img src="mobile-learn-light.webp" alt="Learn (mobile), light mode" width="320"> |
| [`mobile-learn-dark.webp`](mobile-learn-dark.webp) · dark · 780 × 1688 | [`mobile-learn-light.webp`](mobile-learn-light.webp) · light · 780 × 1688 |

## Feature views

### Command palette

`/` · Ctrl K opens the palette: pages, indices and F&O stocks, here searching for NIFTY.

| Dark | Light |
|---|---|
| <img src="feature-command-palette-dark.webp" alt="Command palette, dark mode"> | <img src="feature-command-palette-light.webp" alt="Command palette, light mode"> |
| [`feature-command-palette-dark.webp`](feature-command-palette-dark.webp) · dark · 1600 × 1000 | [`feature-command-palette-light.webp`](feature-command-palette-light.webp) · light · 1600 × 1000 |

### Keyboard shortcuts

`/` · The ? overlay with every navigation and tool shortcut.

| Dark | Light |
|---|---|
| <img src="feature-keyboard-shortcuts-dark.webp" alt="Keyboard shortcuts, dark mode"> | <img src="feature-keyboard-shortcuts-light.webp" alt="Keyboard shortcuts, light mode"> |
| [`feature-keyboard-shortcuts-dark.webp`](feature-keyboard-shortcuts-dark.webp) · dark · 1600 × 1000 | [`feature-keyboard-shortcuts-light.webp`](feature-keyboard-shortcuts-light.webp) · light · 1600 × 1000 |

### Collapsed sidebar

`/` · The sidebar collapsed to an icon rail for more chart room.

| Dark | Light |
|---|---|
| <img src="feature-collapsed-sidebar-dark.webp" alt="Collapsed sidebar, dark mode"> | <img src="feature-collapsed-sidebar-light.webp" alt="Collapsed sidebar, light mode"> |
| [`feature-collapsed-sidebar-dark.webp`](feature-collapsed-sidebar-dark.webp) · dark · 1600 × 1000 | [`feature-collapsed-sidebar-light.webp`](feature-collapsed-sidebar-light.webp) · light · 1600 × 1000 |

### 41-broker directory

`/broker-settings` · All 41 brokers with search, filters and a capability matrix: chain, quotes, live feed, portfolio and orders.

| Dark | Light |
|---|---|
| <img src="feature-broker-directory-dark.webp" alt="41-broker directory, dark mode"> | <img src="feature-broker-directory-light.webp" alt="41-broker directory, light mode"> |
| [`feature-broker-directory-dark.webp`](feature-broker-directory-dark.webp) · dark · 1600 × 1000 | [`feature-broker-directory-light.webp`](feature-broker-directory-light.webp) · light · 1600 × 1000 |

### Broker session login

`/broker-settings` · The Log in dialog for a session-login broker (Angel One): PIN and TOTP are sent once to the local proxy and never saved.

| Dark | Light |
|---|---|
| <img src="feature-session-login-dark.webp" alt="Broker session login, dark mode"> | <img src="feature-session-login-light.webp" alt="Broker session login, light mode"> |
| [`feature-session-login-dark.webp`](feature-session-login-dark.webp) · dark · 1600 × 1000 | [`feature-session-login-light.webp`](feature-session-login-light.webp) · light · 1600 × 1000 |

### Strategy template applied

`/strategy-builder` · Strategy Builder after picking Bull Call Spread from the template library.

| Dark | Light |
|---|---|
| <img src="feature-strategy-template-dark.webp" alt="Strategy template applied, dark mode"> | <img src="feature-strategy-template-light.webp" alt="Strategy template applied, light mode"> |
| [`feature-strategy-template-dark.webp`](feature-strategy-template-dark.webp) · dark · 1600 × 1000 | [`feature-strategy-template-light.webp`](feature-strategy-template-light.webp) · light · 1600 × 1000 |

### Option chain by strike

`/option-chain` · One strike across every expiry, with the IV term structure.

| Dark | Light |
|---|---|
| <img src="feature-option-chain-by-strike-dark.webp" alt="Option chain by strike, dark mode"> | <img src="feature-option-chain-by-strike-light.webp" alt="Option chain by strike, light mode"> |
| [`feature-option-chain-by-strike-dark.webp`](feature-option-chain-by-strike-dark.webp) · dark · 1600 × 1000 | [`feature-option-chain-by-strike-light.webp`](feature-option-chain-by-strike-light.webp) · light · 1600 × 1000 |

### Page not found

`/this-page-does-not-exist` · The 404 page suggests the closest routes.

| Dark | Light |
|---|---|
| <img src="feature-not-found-dark.webp" alt="Page not found, dark mode"> | <img src="feature-not-found-light.webp" alt="Page not found, light mode"> |
| [`feature-not-found-dark.webp`](feature-not-found-dark.webp) · dark · 1600 × 1000 | [`feature-not-found-light.webp`](feature-not-found-light.webp) · light · 1600 × 1000 |

---

Option Hub is free for personal use by individuals under the [Option Hub Personal Use Licence](../../LICENSE); see [COMMERCIAL-LICENSE.md](../../COMMERCIAL-LICENSE.md) for commercial use. Data for education and research. Not investment advice.

## New in v3

Shell close-ups, the Futures sections and iPhone layouts (390 × 844 and 430 × 932 points at 2×).

### Futures build-up scanner

`/futures` · Long build-up, short build-up, short covering and long unwinding across index and stock futures, from price and OI change.

| Dark | Light |
|---|---|
| <img src="futures-buildup-dark.webp" alt="Futures build-up scanner, dark mode"> | <img src="futures-buildup-light.webp" alt="Futures build-up scanner, light mode"> |
| [`futures-buildup-dark.webp`](futures-buildup-dark.webp) · dark · 1600 × 1000 | [`futures-buildup-light.webp`](futures-buildup-light.webp) · light · 1600 × 1000 |

### Futures basis and carry

`/futures` · Basis, annualised cost of carry and the near, next and far term structure for the selected symbol.

| Dark | Light |
|---|---|
| <img src="futures-basis-carry-dark.webp" alt="Futures basis and carry, dark mode"> | <img src="futures-basis-carry-light.webp" alt="Futures basis and carry, light mode"> |
| [`futures-basis-carry-dark.webp`](futures-basis-carry-dark.webp) · dark · 1600 × 1000 | [`futures-basis-carry-light.webp`](futures-basis-carry-light.webp) · light · 1600 × 1000 |

### Futures VWAP

`/futures` · Futures price against its session VWAP with deviation bands.

| Dark | Light |
|---|---|
| <img src="futures-vwap-dark.webp" alt="Futures VWAP, dark mode"> | <img src="futures-vwap-light.webp" alt="Futures VWAP, light mode"> |
| [`futures-vwap-dark.webp`](futures-vwap-dark.webp) · dark · 1600 × 1000 | [`futures-vwap-light.webp`](futures-vwap-light.webp) · light · 1600 × 1000 |

### Island sidebar

`/` · The floating island sidebar: grouped pages, own icon set, active-page highlight.

| Dark | Light |
|---|---|
| <img src="shell-island-sidebar-dark.webp" alt="Island sidebar, dark mode"> | <img src="shell-island-sidebar-light.webp" alt="Island sidebar, light mode"> |
| [`shell-island-sidebar-dark.webp`](shell-island-sidebar-dark.webp) · dark · 504 × 2000 | [`shell-island-sidebar-light.webp`](shell-island-sidebar-light.webp) · light · 504 × 2000 |

### macOS-style toolbar

`/` · The glass toolbar: page title, symbol search, IST market clock, data-source pill and theme switch.

| Dark | Light |
|---|---|
| <img src="shell-toolbar-dark.webp" alt="macOS-style toolbar, dark mode"> | <img src="shell-toolbar-light.webp" alt="macOS-style toolbar, light mode"> |
| [`shell-toolbar-dark.webp`](shell-toolbar-dark.webp) · dark · 2676 × 212 | [`shell-toolbar-light.webp`](shell-toolbar-light.webp) · light · 2676 × 212 |

### Dashboard on iPhone (390 x 844)

`/` · Dashboard at 390 x 844 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-390-dashboard-dark.webp" alt="Dashboard on iPhone (390 x 844), dark mode"> | <img src="iphone-390-dashboard-light.webp" alt="Dashboard on iPhone (390 x 844), light mode"> |
| [`iphone-390-dashboard-dark.webp`](iphone-390-dashboard-dark.webp) · dark · 780 × 1688 | [`iphone-390-dashboard-light.webp`](iphone-390-dashboard-light.webp) · light · 780 × 1688 |

### Dashboard on iPhone (430 x 932)

`/` · Dashboard at 430 x 932 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-430-dashboard-dark.webp" alt="Dashboard on iPhone (430 x 932), dark mode"> | <img src="iphone-430-dashboard-light.webp" alt="Dashboard on iPhone (430 x 932), light mode"> |
| [`iphone-430-dashboard-dark.webp`](iphone-430-dashboard-dark.webp) · dark · 860 × 1864 | [`iphone-430-dashboard-light.webp`](iphone-430-dashboard-light.webp) · light · 860 × 1864 |

### Option chain on iPhone (390 x 844)

`/option-chain` · Option chain at 390 x 844 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-390-option-chain-dark.webp" alt="Option chain on iPhone (390 x 844), dark mode"> | <img src="iphone-390-option-chain-light.webp" alt="Option chain on iPhone (390 x 844), light mode"> |
| [`iphone-390-option-chain-dark.webp`](iphone-390-option-chain-dark.webp) · dark · 780 × 1688 | [`iphone-390-option-chain-light.webp`](iphone-390-option-chain-light.webp) · light · 780 × 1688 |

### Option chain on iPhone (430 x 932)

`/option-chain` · Option chain at 430 x 932 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-430-option-chain-dark.webp" alt="Option chain on iPhone (430 x 932), dark mode"> | <img src="iphone-430-option-chain-light.webp" alt="Option chain on iPhone (430 x 932), light mode"> |
| [`iphone-430-option-chain-dark.webp`](iphone-430-option-chain-dark.webp) · dark · 860 × 1864 | [`iphone-430-option-chain-light.webp`](iphone-430-option-chain-light.webp) · light · 860 × 1864 |

### Futures on iPhone (390 x 844)

`/futures` · Futures at 390 x 844 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-390-futures-dark.webp" alt="Futures on iPhone (390 x 844), dark mode"> | <img src="iphone-390-futures-light.webp" alt="Futures on iPhone (390 x 844), light mode"> |
| [`iphone-390-futures-dark.webp`](iphone-390-futures-dark.webp) · dark · 780 × 1688 | [`iphone-390-futures-light.webp`](iphone-390-futures-light.webp) · light · 780 × 1688 |

### Futures on iPhone (430 x 932)

`/futures` · Futures at 430 x 932 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-430-futures-dark.webp" alt="Futures on iPhone (430 x 932), dark mode"> | <img src="iphone-430-futures-light.webp" alt="Futures on iPhone (430 x 932), light mode"> |
| [`iphone-430-futures-dark.webp`](iphone-430-futures-dark.webp) · dark · 860 × 1864 | [`iphone-430-futures-light.webp`](iphone-430-futures-light.webp) · light · 860 × 1864 |

### Strategy builder on iPhone (390 x 844)

`/strategy-builder` · Strategy builder at 390 x 844 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-390-strategy-builder-dark.webp" alt="Strategy builder on iPhone (390 x 844), dark mode"> | <img src="iphone-390-strategy-builder-light.webp" alt="Strategy builder on iPhone (390 x 844), light mode"> |
| [`iphone-390-strategy-builder-dark.webp`](iphone-390-strategy-builder-dark.webp) · dark · 780 × 1688 | [`iphone-390-strategy-builder-light.webp`](iphone-390-strategy-builder-light.webp) · light · 780 × 1688 |

### Strategy builder on iPhone (430 x 932)

`/strategy-builder` · Strategy builder at 430 x 932 points, the layout the iOS app uses, with the native-style tab bar.

| Dark | Light |
|---|---|
| <img src="iphone-430-strategy-builder-dark.webp" alt="Strategy builder on iPhone (430 x 932), dark mode"> | <img src="iphone-430-strategy-builder-light.webp" alt="Strategy builder on iPhone (430 x 932), light mode"> |
| [`iphone-430-strategy-builder-dark.webp`](iphone-430-strategy-builder-dark.webp) · dark · 860 × 1864 | [`iphone-430-strategy-builder-light.webp`](iphone-430-strategy-builder-light.webp) · light · 860 × 1864 |
