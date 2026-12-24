# UI plan

Worked through in order. Each step: look at it on phone and desktop in light and dark, improve it, test it, tick it.
Survey of 24 Dec 2026: every page at 390 px and 1440 px.

## Rules for every page

1. The first number, table or chart shows on the first phone screen, before any scrolling where possible.
2. One header row, one filter row. Less-used filters go behind a **Filters** button that says how many are on.
3. Colour has a job: subject icons, market direction, status. Never decoration alone.
4. Buttons look pressable, tags do not. At least 44 px to tap on a phone where there is room.
5. "Sample data" is said once at the top, clearly, and not again on every row.
6. Nothing overlaps or is cut off mid-word.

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
- [ ] Option chain (first strike starts 486 px down on a phone)
- [ ] OI analysis
- [ ] Max pain & PCR
- [ ] F&O screener: other tabs
- [ ] Expiry day
- [ ] Straddles
- [ ] Contract

### 6. Volatility and positioning
- [ ] Volatility
- [ ] Gamma exposure
- [ ] Options flow
- [ ] FII / DII positioning
- [ ] Futures & rollover

### 7. Strategy
- [ ] Strategy builder
- [ ] Ideas (first idea starts 574 px down on a phone)
- [ ] Optimizer
- [ ] Backtester
- [ ] Calculators

### 8. Trade and portfolio
- [ ] 1Cliq
- [ ] Orders
- [ ] Positions
- [ ] Paper trading
- [ ] Trade journal (548 px down on a phone)
- [ ] Alerts

### 9. Learn and settings
- [ ] Learn and lessons
- [ ] Ecosystem
- [ ] Broker settings: Data tab
- [ ] Personalise

### 10. Final pass
- [ ] Pop-ups and menus: every button pressed
- [ ] Full test suites, accessibility in both themes, no sideways scrolling at 360 px
