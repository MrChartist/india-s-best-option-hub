# Changelog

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
