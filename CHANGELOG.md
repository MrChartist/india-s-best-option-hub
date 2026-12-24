# Changelog

## Unreleased: use the data in other tools

- New read-only local data API (`/api/v1`) for Excel, scripts and AI assistants on your computer: expiries, a summary (spot, ATM IV, PCR,
  max pain), option chains as JSON or CSV, and single values for a spreadsheet cell. No extra program or broker login.
- New MCP server (`server/tools/mcp.mjs`) so an AI assistant can read your option data. It cannot place orders.
- Broker settings › Other tools builds the Excel formula, Python code or assistant setup for you, next to a preview with your own data.
  Guide: [docs/LOCAL-API.md](docs/LOCAL-API.md).
- Broker settings is four short tabs (Connection, Brokers, Data, Other tools) instead of one long page. Brokers are tiles that open their
  keys in a dialog, and the capability table is under Compare.
- Every broker shows its logo and brand colour (stored in the app, so nothing is requested from a broker's site). Settings cards have coloured icons.
- Small buttons: the ⓘ help buttons now open on tap and click (they only worked on hover, so never on a phone). Larger tap areas, clearer
  colours, and status tags no longer look like buttons.
- Screener on phones: the fixed Symbol column is narrower, so the figures are visible. 1Cliq confirms when positions are refreshed.
- New browser test (`e2e/buttons.spec.ts`) checks the small buttons on every page at phone and desktop size.
- Option chain: red OI changes on the at-the-money put row are easier to read in dark mode.

## Unreleased: page-by-page polish

Worked through in order from [docs/UI-PLAN.md](docs/UI-PLAN.md); every page has had its pass; the final round of checks is still open.

- F&O screener: Build-up, Ban list, Rollover and Big deals open on one plain answer, with tappable lists in place of wide tables on
  phones. All five tabs now show on a phone, and the ban list and big deals no longer run off the screen.
- Pop-ups: help text is no longer cut off, menus keep clear of the screen edge and have finger-sized rows on touch screens, and
  confirmations open near the thumb on phones. Help cards lead with plain words; the formula is one tap away.
- 1Cliq: Arm is disabled, with the reason, while Live trading is off, so it can no longer be armed ahead of time.
- Gamma exposure and Futures confirm when they have refreshed.
- Dropdowns rebuilt: the chosen option is blue with a tick, days to expiry line up on the right, and on phones every list opens as a sheet at the bottom of the screen.
- One symbol picker everywhere, with index tiles and a search that knows company names ("state bank" finds SBIN). It replaces two older pickers, the browser's own suggestion lists and the long unsearchable stock lists.
- Calendar, checkbox and menus restyled to match. The browser's plain dropdowns are gone.
- `e2e/buttons.spec.ts` also opens the pop-ups and dropdowns on the main pages and checks they fit, can be tapped and close with Escape.

- Phones open on one plain answer and one main action. Calculators start as a list of questions ("How much money do I need?"), the
  Strategy builder says when the trade makes money, and the option chain and futures pages keep ratios and history one tap away.
- Colour for every choice: Buy green, Sell red, Call blue, Put purple, Futures amber, and the accent for anything else selected.
- Open interest, volatility, strategy, trading and learning pages redesigned: one large number first, lists in place of wide tables on phones.
- The payoff chart fits itself to the strategy, and a What if panel shows the result for any price, date and IV.

- Backgrounds are clean everywhere: true black in dark mode (no grey) and pure white in light mode. Colour stays in numbers and charts.
- Option chain: a price panel with a track showing support, resistance, max pain and the expected range. OI reads as stronger mirrored bars,
  in-the-money prices are bold, and the spot line is blue. On phones, price and OI sit side by side and tapping a strike opens large
  Buy and Sell buttons in place of the tiny B / S in every row; view options moved into one sheet.
- Every menu group has its own colour, in the left menu, the phone tab bar's current tab and the dashboard's section headings.
- "Sample data" is said once, in the toolbar, instead of on every page and card. A single feed that falls back still has its own label.
- Phones: a one-line footer, the product name in the top bar, and content that starts much higher on the dashboard, Brokers, Screener,
  Watchlist and Events. A browser test (`e2e/phone-tops.spec.ts`) keeps it that way.
- Dashboard: two index cards per row on phones, a coloured daily brief, a shorter tour, market status as tags, and one clear key under each
  expected move bar.
- Fixed: Premium tide cut off its axis numbers, including the minus sign; "Time left" was cut off in the expiry table on phones.
- Screener: extra filters sit behind one Filters button that counts them. The grey stripes in the Symbol column are gone.

## Unreleased: design refresh

- New visual system based on Apple's macOS 27 UI Kit: neutral greys, capsule controls, wide-thumb switches, system blue as the default accent,
  clearer green and red. Orange is still one tap away in Personalise › Accent.
- Toolbar: part of the window, with glass capsule groups; one row with live index quotes, search, data source, market state and quiet icon actions.
- Sidebar: foldable sections, a selection that glides to the current page, denser rows.
- Option chain: OI depth bars behind the numbers and tighter rows. Index cards show the day range and a VIX scale.
- Phones: page actions sit in one scrolling row, so content starts higher.
- Segmented controls and tabs slide; prices roll only the digits that changed. All of it respects reduced motion.

## Unreleased: live-market fixes

Found by running every page against live Dhan data during market hours.

### Numbers
- IV and Greeks are solved with Black-76 on the chain's parity forward for every strike. Dhan's own IVs are
  spot-based (call and put at one strike 1-2 points apart, deep ITM legs at 0% or 59%), which skewed ATM IV,
  expected moves and IV rank.
- Premium traded, flow-tape premium and "contracts", and unusual-activity premium no longer multiply Dhan's
  unit volumes by the lot size again (NIFTY premium was 65x too high, SENSEX 20x).
- Margin estimate recalibrated against Dhan's calculator (index scan 9%, stock 13.5%): a short ATM NIFTY lot
  was estimated about 30% low.
- Stock chains show moves in rupees, not points; "−0 pts" reads "0 pts"; phone LTP change shows the sign on
  the percentage; axes in crores keep digit grouping; the expiry-day chart says "First 10:10" when recording
  started after the open.

### Live data
- Index prices no longer keep the "Zerodha" source after Dhan takes over the feed.
- Stock option chains (RELIANCE, HDFCBANK, …) come from Dhan instead of falling back to NSE or sample data.
- Futures page: live near, next and far futures from Dhan quotes, with basis, carry, rollover and OI change
  against yesterday's bhavcopy (new `/api/x/futures-live`).
- F&O screener, F&O volume and breadth work when NSE is blocked: every F&O stock quote from Dhan
  (new `/api/x/fno-quotes`); India VIX from Dhan's index quotes.
- The proxy backs off from NSE when it times out, not only on 403 (calls took up to 45 s each and delayed
  every fallback); Dhan quote calls get their own 1-per-second lane (bursts were answered with 429 and
  froze other Dhan calls for a minute).
- The feed pill no longer flashes "Connected" when Dhan accepts the socket and drops it at once; reconnects
  back off instead of retrying every 2 s.
- Volatility shows the nearest three expiries while the full term structure loads, and says "Loading"
  instead of "Last saved · Offline".

### Speed
- The option chain recomputes gamma walls at most every 30 s (or on a 0.25% spot move) and compares Greeks
  at display precision, so fewer rows re-render per poll.

### Rust proxy
- Trusts native roots plus `SSL_CERT_FILE`, `SSL_CERT_DIR` and `NODE_EXTRA_CA_CERTS` (webpki roots as a
  fallback), so it works behind inspecting corporate proxies. Same feed "connected" confirmation as Node.

## 3.1

### Make it yours
- Personalise page: accent colour, density, text size, corners, motion, number grouping, startup page, default
  symbol, refresh rate, toolbar widgets, and backup and restore (broker keys are never exported).
- Build your own dashboards: several boards, 26 widgets, drag and resize, templates, share links.
- Sidebar favourites and hidden pages, your own phone tabs, recents in Cmd K, saved option-chain column presets.

### Trade better
- Tick-live option chain: visible strikes stream from the Dhan feed with cell flashes.
- Exact Dhan margin with hedge benefit in Strategy builder and Optimizer.
- Read-only Dhan positions, funds and trades in Positions, 1Cliq and Journal.
- Strategy lab: adjustments with before/after payoff, compare up to 3 strategies, what-if heatmap, replay, undo.
- Ideas: the market read turned into explained, ranked strategy ideas.
- Backtester: intraday tests on recorded snapshots, monthly returns heatmap, parameter sweep.

### Under the hood
- Proxies route ticks per browser tab and answer rate limits explicitly; the Rust proxy gains margin-calc.
- Dead code removed; a GEX test no longer depends on the time of day.

## 3.0

### Design and shell
- New clean, broker-app-style design: flat page, hairline borders, capsule controls, one accent colour.
- Island sidebar, macOS-style toolbar, own icon set, light and dark themes, colour-blind palette.
- Native-style tab bar on phones (Dashboard, Option Chain, Futures, Strategy, More) with safe-area support.
- Option chain opens in a trader's view with stacked bid and ask, key levels, market depth and price headers.
- Lighter dashboard, row rules instead of stripes, calmer ATM rows.

### Native apps
- Tauri v2 shell for macOS, Windows and iOS around the same React UI.
- Rust proxy (`crates/proxy-rs`): security model, market data, snapshots and the live Dhan `/ws` feed. The trading port is in progress.

### Data
- Index prices come from Dhan when NSE is unavailable; the feed pill reports what is actually connected.
- New Watchlist.
- Futures: untraded contracts use NSE's settlement price; build-up scanner, basis and carry, VWAP.
- Fixes to Dhan intraday dates and Greeks for contracts without saved snapshots.

### Trading safety
- The trading lock now blocks new orders but allows exits; fresh installs start unlocked.
- Exits no longer wait on the audit log.

### Performance and quality
- Route-level code splitting and vendor chunks.
- Dependency security upgrades (npm audit findings 26 to 4, none high or critical).
- `npm run screenshots` regenerates the documentation screenshots from `docs/screenshots/manifest.json`.
