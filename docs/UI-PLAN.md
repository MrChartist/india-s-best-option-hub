# UI plan

Worked through in order. Each step: look at it on phone and desktop in light and dark, improve it, test it, tick it.
Survey of 24 Dec 2026: every page at 390 px and 1440 px.

## Rules for every page

1. The first number, table or chart shows on the first phone screen, before any scrolling where possible.
2. One header row, one filter row. Less-used filters go behind a **Filters** button that says how many are on.
3. Colour has a job: subject icons, market direction, status. Never decoration alone.
4. Buttons look pressable, tags do not. At least 44 px to tap on a phone where there is room.
5. On a phone, a page opens on one plain-language answer and one main action. Everything else is one tap away.
6. Buy is green, Sell red, Call blue, Put purple, Futures amber; any other selected choice is the accent.
7. "Sample data" is said once at the top, clearly, and not again on every row.
8. Nothing overlaps or is cut off mid-word.

## Order of work

### 1. Frame around every page
- [x] Top bar: search, market status, sample/live notice, refresh, alerts, settings
- [x] Left menu: groups, colour, current page, collapsed state, bottom controls
- [x] Phone bottom bar, "More" menu and footer line

### 2. Page 1: Dashboard, section by section
- [x] Title row, boards and edit controls
- [x] Welcome tour and market line
- [x] Shortcut buttons
- [x] Indices
- [x] Daily market brief
- [x] Remaining widgets (key metrics, movers, sectors, breadth, most active, futures and VIX)

### 3. The two phone screens marked by the owner
- [x] Broker settings › Brokers: title, tabs and filters
- [x] F&O screener: alert, tabs and filters

### 4. Markets
- [x] Watchlist
- [x] Events

### 5. Chain & OI
- [x] Option chain
- [x] OI analysis
- [x] Max pain & PCR
- [x] F&O screener: other tabs
- [x] Expiry day
- [x] Straddles
- [x] Contract

### 6. Volatility and positioning
- [x] Volatility
- [x] Gamma exposure
- [x] Options flow
- [x] FII / DII positioning
- [x] Futures & rollover

### 7. Strategy
- [x] Strategy builder
- [x] Ideas (first idea starts 574 px down on a phone)
- [x] Optimizer
- [x] Backtester
- [x] Calculators

### 8. Trade and portfolio
- [x] 1Cliq
- [x] Orders
- [x] Positions
- [x] Paper trading
- [x] Trade journal (548 px down on a phone)
- [x] Alerts

### 9. Learn and settings
- [x] Learn and lessons
- [x] Ecosystem
- [x] Broker settings: Data tab
- [x] Personalise

### 10. Final pass
- [x] Pop-ups and menus: every button pressed
- [ ] Full test suites, accessibility in both themes, no sideways scrolling at 360 px
