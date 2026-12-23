# Design system

Option Hub's look is a calm, native-feeling terminal. The colour system follows Apple's interface colours
(system greys, label levels, system blue, green, red and orange); the layout, icons and logo are our own. Do not
copy another company's assets or logo.

## The frame

Five rules decide every screen:

1. **Depth, not outlines.** Page, card, fill and floating layer are four steps of one neutral grey. A surface is
   told apart by its step first and its border second.
2. **A colour means one thing.** Green and red are gain and loss (or put and call side). Amber is caution. The
   accent marks the primary action, focus and where you are. Decorative icons are grey.
3. **Say it once.** A fact shown in the shell (sample data, market state, expiry countdown) needs no second row.
4. **Numbers become shapes** when a comparison matters: OI depth bars, day-range bars, the VIX scale.
5. **Motion has a reason.** Rise-in for what arrived, wipe-in for a drawn line, a digit roll for what changed, a
   sliding thumb or marker for where you are. Nothing loops, and reduced motion turns all of it off.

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
  - `--primary`: the accent, for the one primary action, focus and the current page. System blue by default;
    Personalise offers the Mr. Chartist orange, teal, purple and graphite. Text in the accent uses
    `--primary-ink`, which keeps 4.5:1 on cards and washes.
  - Do not use green, red, amber or the accent for decoration.
- **Neutral ladder (dark).** Page near-black, card `#1C1C1E`, fill `#2C2C2E`, control `#3A3A3C` and up. **Light:** page
  `#F2F2F7`, white cards, label ink `#1D1D1F`.
- **Accessible tones.** Light mode uses the darker system green and red, so 11 px figures keep 4.5:1.
- **Washes.** `--wash-profit`, `--wash-loss`, `--wash-warning` and `--wash-brand` are soft fills behind a value
  that carries meaning.
- **Colour-blind palette.** `html[data-palette="cvd"]` swaps the gain and loss hues. Never hard-code a green or
  red: always go through the tokens.
- **Surfaces:**
  - `--window` and `--grouped` / `--grouped-row`: page and grouped lists.
  - `--material-*`: sidebar, toolbar, menus and sheets.
  - `--tile` / `--tile-hover`: tinted capsules.
- **Radius.** Cards are 18 px and the sidebar island 22 px. Controls use `rounded-pill` (10 px) and segment thumbs
  `rounded-segment` (7 px); Personalise › Corners offers Capsule for fully round controls.
- **Segmented controls.** A recessed `segment-track` with one raised thumb (`bg-segment`, `shadow-segment`) that
  slides between options (`useSlidingThumb`).

## Type

- **Inter** (`font-sans`) for the UI and **all numbers** (`font-num`, tabular figures).
- **Plus Jakarta Sans** (`font-display`) for page titles and hero figures.
- Base UI text is 14 px. Use two weights only: 450 for body, 550 for emphasis.
- Use sentence case everywhere, for titles, tabs, buttons and labels. Keep tickers and acronyms in capitals
  (NIFTY, PCR, IV, OI, FII, VIX).

## Shell

`DashboardLayout.tsx` composes:

- **Island sidebar** (`AppSidebar.tsx`, `.shell-island-frame`): a floating rounded panel on screens 1024 px and
  wider, grouped by `ROUTE_GROUPS` from `src/lib/routes.ts`. Each group folds from its caption (remembered), and one
  `ActiveMarker` glides to the current page.
- **macOS-style toolbar** (`.shell-glass`, `.mac-toolbar`): one row with the index ticker, search, the
  data-source chip (`SampleChip`), market state and icon actions. The page's breadcrumb appears once its own header
  has scrolled away. Below 1024 px the data source is a strip (`SampleBanner`) under the row.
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
