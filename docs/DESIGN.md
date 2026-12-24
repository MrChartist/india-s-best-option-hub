# Design system

Option Hub's look is a calm, native-feeling terminal. Its reference is Apple's macOS 27 UI Kit
(https://www.sketch.com/s/57153a31-3379-4737-8ac6-dbfd6525f052): neutral greys, system colours, capsule controls,
adapted where a dense data screen needs something else (see Departures); the layout, icons and logo are our own. Do not
copy another company's assets or logo. Broker logos, used only to identify each broker, are the exception.

## The frame

Five rules decide every screen:

1. **Clean backgrounds.** The page is pure white or true black, never grey, and backgrounds carry no colour or gradient. Cards are told apart by a hairline. Colour belongs to numbers, labels, icons, bars
   and charts.
2. **A colour means one thing.** In data, green and red are gain and loss (or put and call side) and amber is caution. The
   accent marks the primary action, focus and where you are. Settings pages may give each subject its own icon colour
   (`IconTile`), and a broker its logo and brand colour (`BrokerLogo`). Menu groups and dashboard sections use the same
   plates. These subject colours never carry gain or loss.
   **Sample data is said once**, by the toolbar, while the whole app is on sample data (`useAppSample`). A single feed
   that falls back while the proxy is up keeps its own label.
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
- **Neutral ladder.** Greys carry no hue. Dark: black window and sidebar, cards at 3 % so they still read as black, fills
  and controls lighter in small steps. Light: white window, cards and sidebar, label ink black at about 85 %.
- **Accessible tones.** The kit's system red, green, blue and orange are tuned for fills. Where they carry small text
  we keep the hue and move the lightness until it passes 4.5:1. Heatmap fills stop at 50 % for the same reason.
- **Washes.** `--wash-profit`, `--wash-loss`, `--wash-warning` and `--wash-brand` are soft fills behind a value
  that carries meaning.
- **Colour-blind palette.** `html[data-palette="cvd"]` swaps the gain and loss hues. Never hard-code a green or
  red: always go through the tokens.
- **Surfaces:**
  - `--window` and `--grouped` / `--grouped-row`: page and grouped lists.
  - `--material-*`: sidebar, toolbar, menus and sheets.
  - `--tile` / `--tile-hover`: tinted capsules.
- **Departures from the kit**, on purpose: the dark window is deeper than `#1E1E1E`, so red figures do not have to turn
  pink to stay readable; light cards are white on white with a hairline, so data gets the cleanest surface; sidebar
  icons sit on a plate tinted in their group's colour (`GROUP_TONE`, `NavIcon`), solid for the current page, so a page can
  be found by colour.
- **Radius.** Controls and segment thumbs are capsules (`rounded-pill`, `rounded-segment`), cards 12 px, the sidebar
  18 px, sidebar and menu rows 8 px. Personalise › Corners offers Soft and Square.
- **Round pill = press it. Squared tag = information.** `Button` and `Chip` are capsules; `Badge` has 6 px corners and is never a button.
- **Bordered buttons** are neutral grey fills (`--tile`) with a fine edge. `soft` is a tinted accent for a small action in a row. Menus highlight in the accent.
- **Selected choices are coloured** (`src/lib/choiceTone.ts`): Buy green, Sell red, Call blue, Put purple, Futures amber, anything else the accent. Never a grey thumb.
- **`Reveal`** (`src/components/ui/reveal.tsx`) folds detail on phones; it always starts closed.
- **Segmented controls.** A recessed `segment-track` with one filled thumb (`bg-primary`, `shadow-segment`) that
  slides between options (`useSlidingThumb`).

## Type

- **Inter** (`font-sans`) for the UI and **all numbers** (`font-num`, tabular figures).
- Page titles and hero figures (`font-display`) are Inter too, at a heavier weight. **Plus Jakarta Sans** (`font-brand`)
  is only for the wordmark.
- Base UI text is 14 px. Use two weights only: 450 for body, 550 for emphasis.
- Use sentence case everywhere, for titles, tabs, buttons and labels. Keep tickers and acronyms in capitals
  (NIFTY, PCR, IV, OI, FII, VIX).

## Shell

`DashboardLayout.tsx` composes:

- **Island sidebar** (`AppSidebar.tsx`, `.shell-island-frame`): a floating rounded panel on screens 1024 px and
  wider, grouped by `ROUTE_GROUPS` from `src/lib/routes.ts`. Each group folds from its caption (remembered), and one
  `ActiveMarker` glides to the current page.
- **macOS-style toolbar** (`.shell-glass`, `.mac-toolbar`): part of the window from 1024 px (content fades under
  it, controls sit in `.glass-group` capsules), a glass card below that. One row with the index ticker, search, the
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
| Short option lists in forms | `OptionSelect` (`src/components/ui/option-select.tsx`); never a browser `<select>` or `<datalist>` |
| Choosing a symbol | `SymbolCombobox` (`src/components/symbols/SymbolCombobox.tsx`) |
| Menus and dropdowns on phones | add `menu-sheet` so they open as a bottom sheet (selects and menus already do) |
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
