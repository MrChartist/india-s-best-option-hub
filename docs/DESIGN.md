# Design system

Option Hub's look is calm fintech: one flat page (white in light mode, neutral graphite in dark), hairline
borders instead of heavy shadows, capsule controls, and one accent colour. The layout takes inspiration from
leading Indian retail broker apps (clear hierarchy, roomy cards, quiet chrome), but every colour, icon and logo
is our own. Do not copy another company's assets, logo or brand colours.

The same UI ships on the web, in the macOS and Windows apps (Tauri) and on iOS, so everything here must work
from 320 px phones to 1920 px desktops, in light and dark.

## Tokens

All tokens live in `src/index.css` and are wired into Tailwind in `tailwind.config.ts`.

- **Colour channels.** Colour tokens are raw HSL triples, used as `hsl(var(--x) / <alpha>)`. Tailwind classes
  such as `bg-card`, `text-muted-foreground`, `text-bullish` and `border-border` already do this.
- **Tokens that carry their own alpha.** Material, separator, selection and tile tokens are used as
  `hsl(var(--x))`, with no alpha argument.
- **Meaning colours:**
  - `--bullish` / `--bearish`: gain and loss only.
  - `--warning`: caution.
  - `--info` / `--product`: interactive and informational.
  - `--primary`: the Mr. Chartist orange, used for the one primary action and focus.
  - Do not use green, red or orange for decoration.
- **Washes.** `--wash-profit`, `--wash-loss`, `--wash-warning` and `--wash-brand` are soft fills behind a value
  that carries meaning.
- **Colour-blind palette.** `html[data-palette="cvd"]` swaps the gain and loss hues. Never hard-code a green or
  red: always go through the tokens.
- **Surfaces:**
  - `--window` and `--grouped` / `--grouped-row`: page and grouped lists.
  - `--material-*`: sidebar, toolbar, menus and sheets.
  - `--tile` / `--tile-hover`: tinted capsules.
- **Radius.** `--radius` is 10 px for cards and inputs. Controls are fully round (`rounded-pill`). The sidebar
  island is 22 px.

## Type

- **Inter** (`font-sans`) for the UI and **all numbers** (`font-num`, tabular figures).
- **Plus Jakarta Sans** (`font-display`) for page titles and hero figures.
- Base UI text is 14 px. Use two weights only: 450 for body, 550 for emphasis.
- Use sentence case everywhere, for titles, tabs, buttons and labels. Keep tickers and acronyms in capitals
  (NIFTY, PCR, IV, OI, FII, VIX).

## Shell

`DashboardLayout.tsx` composes:

- **Island sidebar** (`AppSidebar.tsx`, `.shell-island-frame`): a floating rounded panel on screens 1024 px and
  wider, grouped by `ROUTE_GROUPS` from `src/lib/routes.ts`.
- **macOS-style toolbar** (`.shell-glass`, `.mac-toolbar`): page title, symbol search, IST market clock, a
  data-source pill (Live / Delayed / Sample) and the theme switch.
  - Toolbar buttons are `.shell-tile` capsules.
- **Mobile tab bar** (`MobileTabBar.tsx`) below 1024 px: Dashboard, Option Chain, Futures, Strategy and More.
- **One route list.** `src/lib/routes.ts` feeds the sidebar, tab bar, More sheet and command palette (⌘K).
  Add a page there and nowhere else.
- **Safe areas.** Every edge respects `env(safe-area-inset-*)`, so the shell works with a notch, the Dynamic
  Island and the home indicator.

## Components

| Need | Use |
| --- | --- |
| Page title, eyebrow, actions, source tag, price line | `PageHeader` (`quote` for Contract / Futures / index pages) |
| Workspace page header (table, chart or builder below) | `PageHeader variant="compact"`: one line, smaller h1, description in an ⓘ popover |
| Secondary stat strips, "How this works" notes | `SectionToggle` + `SectionRegion`, `Disclosure` (`src/components/ui/section-toggle.tsx`), remembered per section by `useRememberedToggle` |
| Cards, tables, tabs, sheets, dialogs | `src/components/ui/*` (shadcn, re-skinned by the tokens) |
| Filter capsules | `Chip` (`src/components/ui/chip.tsx`) |
| Status and small labels | `Badge` |
| Long-build-up, short-covering and similar labels | `buildup-badge.tsx` |
| Icons | `src/components/icons` (our own set made with `createIcon`; nav icons in `nav.tsx`) |
| Chart labels | `InkCapsuleLabel`; chart colours via `tokenColor()` in `src/lib/chartTheme.ts` |
| Market depth | `src/components/market/DepthPanel` |
| Order tickets (Buy / Sell tabs, order-type pills, price ladder, lots, Protect exits, preview, submit) | `src/components/order-ticket` (paper ticket, 1Cliq and the basket all use it) |

## Numbers

Use the formatters in `src/lib/options/format.ts`. Never call `toFixed` in a component.

- `formatNumberIN`, `formatINR`, `formatPct`, `formatSigned`, `formatPoints` and `formatStrike` for ordinary
  values.
- `formatCompactIN` and `formatOI` for lakh and crore compaction (1.31L, 2.4Cr).
- Missing values show `DASH` (—). Never show `NaN`, `Infinity` or a made-up zero.
- Negative values use the true minus sign `MINUS` (−).
- Times and dates are always IST: `formatTimeIST`, `formatDateIST`.

## Honesty about data

- Every page says where its numbers come from with **one** source tag in its header: Live, Delayed or Sample.
  Tiles never carry their own Sample tags.
- Never present sample or fallback numbers as live data.
- Approximate figures, such as estimated margin, say "approx.".

## Clean and airy rules

- Separate sections with spacing, not lines, on one tight terminal rhythm: 12 px between related blocks,
  16–20 px between sections. Cards use 16 px padding (`Card` header and content). Desktop table rows are
  about 44–48 px tall.
- Don't leave empty space. Workspace pages (tables, chains, charts, boards, builders) use the full width up to
  1760 px; only reading pages (Events, Learn, Ecosystem, Broker settings, Personalise) keep the 1280 px
  measure. Grids close their last row (auto-fit columns, flex-wrap tiles that grow, or a widened last item),
  side-by-side cards align to the start unless equal heights help, single-chart views size with
  `clamp(…, …vh, …)`, and empty states are one short band: icon, one line and an action.
- Show the essentials by default and put detail behind "Show more" or a column picker.
- Workspace pages give the main content the room: a compact header, secondary stat strips collapsed behind
  "Show stats" (remembered), and explainers as collapsed disclosures. Reading pages (Learn, Ecosystem,
  Personalise, Broker settings, Events) keep the full descriptive header.
- Give each card one hero figure, with secondary text quieter.
- No promo strips inside content. "More from Mr. Chartist" lives only in the sidebar footer and on Ecosystem.
- No developer text in the UI (environment variables, stack traces).
- Touch targets are at least 44 px on phones. There is no horizontal page scroll at 320 px.
- Motion is short and eased (`--dur-fast`, `--ease-out`). Use skeletons while loading, and give every list an
  empty state.

## Trading surfaces

- Live trading is off by default.
- 1Cliq keeps one quiet "Beta" tag. Its safety rules (arming, the order guard, F6 / F7 panic exits and the
  trading lock) are product rules, not styling: never change them in a design pass.
- While the trading lock is on, the proxy refuses new orders with `TRADING_LOCKED`, and the UI says so plainly.
  Exits keep working.
