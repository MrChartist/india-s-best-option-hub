# Option Hub desktop and iOS apps (Tauri v2)

One React UI ships everywhere: the web app, the macOS and Windows desktop apps (Linux builds too),
and, later, iOS / iPadOS. The native apps are a thin [Tauri v2](https://v2.tauri.app) shell around
the same Vite build, plus the market-data proxy compiled in as Rust.

```
src/                 React UI (shared by every platform)
src-tauri/           Tauri app shell: window, CSP, icons, bundling   (crate "option-hub")
crates/proxy-rs/     native port of proxy-server.mjs, embedded by src-tauri
proxy-server.mjs     Node proxy (still what the web app and `npm run dev` use)
.env.desktop         Vite mode "desktop": VITE_PROXY_URL=http://127.0.0.1:4002
```

## Run and build

Prerequisites: Node 20+, Rust stable (`rustup`), and the platform webview toolchain:
macOS = Xcode Command Line Tools; Windows = MSVC build tools + WebView2 (preinstalled on Windows
10/11); Linux = `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`.

| Command | What it does |
| --- | --- |
| `npm run desktop:dev` | `tauri dev`: starts Vite on :4001 (`npm run dev:desktop-web`) and opens the app with hot reload |
| `npm run desktop:build` | `tauri build`: Vite build in mode `desktop`, release Rust build, installers in `target/release/bundle/` |
| `npm run tauri -- build --target universal-apple-darwin` | macOS universal (Apple silicon + Intel) `.app` / `.dmg` (needs both Rust targets) |
| `npm run tauri -- build --no-bundle` | Just the release binary, no installers |
| `cargo run -p proxy-rs` | The native proxy alone (parity testing against `node proxy-server.mjs`) |

The web scripts (`npm run dev`, `build`, `check`, CI) do not touch Tauri. The frontend for the apps
is built only through `tauri.conf.json`'s `beforeBuildCommand` / `beforeDevCommand`.

In `desktop:dev`, if the Node proxy is already running on 4002 (`npm run dev` in another
terminal), the app logs that the port is taken and uses it, so you can work on either proxy.

## Architecture

- **One UI.** `src/lib/platform.ts` detects the Tauri webview (`window.__TAURI_INTERNALS__`) and sets
  `data-shell`, `data-os` and, on macOS, `data-titlebar="overlay"` on `<html>`. CSS in
  `src/index.css` turns the floating toolbar into the window's drag region and, only with
  `data-titlebar="overlay"`, reserves room for the window controls.
- **Window.** 1440x900 (min 1024x700), centred. macOS: `titleBarStyle: "Overlay"`, hidden title,
  traffic lights at (22, 22) inside the nav island's top-left corner. Windows: native title bar and
  caption buttons for now (custom caption buttons, and then `data-titlebar="overlay"` on Windows
  with its 140px right-hand reservation, are a later step).
- **Proxy.** On start-up the app runs `proxy_rs::serve` on `127.0.0.1:4002` on Tauri's async
  runtime and stops it on exit. If the port is taken it logs and carries on. The UI is built with
  `VITE_PROXY_URL=http://127.0.0.1:4002`.
- **Corporate networks.** The embedded proxy uses `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` and
  trusts the OS certificate store, the bundled webpki roots and any CA in `SSL_CERT_FILE`,
  `SSL_CERT_DIR` or `NODE_EXTRA_CA_CERTS`, so an inspecting proxy that re-signs TLS works once its
  CA is installed or named there. The Node proxy needs `NODE_USE_ENV_PROXY=1` plus
  `NODE_EXTRA_CA_CERTS`; see [DATA_ENDPOINTS.md](DATA_ENDPOINTS.md#behind-a-corporate-or-inspecting-proxy).
- **Links.** The main window is built in `src-tauri/src/lib.rs` (`"create": false` in the config)
  with navigation and new-window handlers: anything outside the app (`https://` sites,
  `target="_blank"`, `mailto:`) opens in the system browser via `tauri-plugin-opener`, called from
  Rust only (no JS permission granted).
- **Security.** Capabilities: only `core:window:allow-start-dragging`; no shell, fs or http plugins.
  CSP (`src-tauri/tauri.conf.json`): scripts only from the bundle (Tauri hashes the inline theme
  script at build time), `connect-src` only `'self'`, the IPC channel and `http://` / `ws://`
  `127.0.0.1:4002`; styles allow `'unsafe-inline'` (React style attributes, Radix, charts), fonts
  only `'self'` (self-hosted in `public/fonts`); no remote scripts, styles, fonts, frames or objects. Every data request
  in the UI goes through the proxy (no direct `fetch` to third-party hosts).
- **Window vibrancy (TODO).** macOS vibrancy (`window-vibrancy` crate / `macOSPrivateApi` +
  transparent window) is not enabled: the UI paints opaque canvases today, so it would need the CSS
  materials (`--window-backdrop`, `--material-*`) made translucent in the desktop shell first.
  Windows Mica is the same story.
- **Service worker.** The PWA worker is still built into the desktop bundle. Registration fails
  harmlessly on macOS (`tauri://` scheme); on Windows it may register. Follow-up: skip the PWA
  plugin in Vite mode `desktop`.

## Signing and notarisation

CI: `.github/workflows/desktop.yml` runs on **Run workflow** (Actions tab) or when a `v*` tag is
pushed. It builds macOS (universal), Windows and Linux, uploads the installers as workflow
artifacts and, for tags (or a manual run with "release" ticked), attaches them to a **draft**
release. Without the secrets below the builds still succeed, unsigned.

Add these in GitHub: Settings > Secrets and variables > Actions.

### macOS (Apple Developer Program)

| Secret | Where it comes from |
| --- | --- |
| `APPLE_CERTIFICATE` | developer.apple.com > Certificates > **+** > *Developer ID Application*. Install it in Keychain Access, export cert + private key as `.p12`, then `base64 -i cert.p12 \| pbcopy` |
| `APPLE_CERTIFICATE_PASSWORD` | The password you set when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | The certificate's full name, e.g. `Developer ID Application: Your Name (TEAMID1234)` (`security find-identity -v -p codesigning`) |
| `APPLE_ID` | The Apple Account email of the developer account (for notarisation) |
| `APPLE_PASSWORD` | An **app-specific password** from account.apple.com > Sign-In and Security > App-Specific Passwords (not the account password) |
| `APPLE_TEAM_ID` | developer.apple.com > Account > Membership details > Team ID |

Tauri signs with the identity, enables the hardened runtime and notarises + staples the `.dmg`
when `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` are present. (An App Store Connect API key,
`APPLE_API_KEY` / `APPLE_API_ISSUER` / `APPLE_API_KEY_PATH`, works instead of the Apple ID trio.)

### Windows (Authenticode)

| Secret | Where it comes from |
| --- | --- |
| `WINDOWS_CERTIFICATE` | An OV or EV code-signing certificate from a CA (DigiCert, Sectigo, SSL.com...), exported as `.pfx` with its private key, then `base64` encoded (`[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx"))`) |
| `WINDOWS_CERTIFICATE_PASSWORD` | The `.pfx` password |

The workflow imports the `.pfx` into the runner's certificate store and passes its thumbprint to
Tauri (`bundle.windows.certificateThumbprint`); SHA-256 and the DigiCert timestamp server are set in
`tauri.conf.json`. EV certificates on hardware tokens / cloud HSMs (Azure Trusted Signing,
DigiCert KeyLocker, SSL.com eSigner) cannot be exported as `.pfx`: use Tauri's
`bundle.windows.signCommand` with the vendor's CLI instead, e.g.
`"signCommand": "trusted-signing-cli -e https://<region>.codesigning.azure.net -a <account> -c <profile> %1"`.
Unsigned installers work but show a SmartScreen warning.

## iOS (and iPadOS)

`src-tauri/src/lib.rs` already has the `#[tauri::mobile_entry_point]` and the crate builds as a
`staticlib`; the iOS icon set is in `src-tauri/icons/ios/` (full-bleed variant,
`icons/source/app-icon-ios.svg`). The Xcode project has to be generated on a Mac:

1. Mac with Xcode (latest), CocoaPods not needed; `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`.
2. `export APPLE_DEVELOPMENT_TEAM=<Team ID>` (or set `bundle.iOS.developmentTeam` in `tauri.conf.json`).
3. `npm run tauri ios init`, then commit `src-tauri/gen/apple` (except its `build/` output).
4. `npm run tauri ios dev` (simulator or a plugged-in device; for a device use
   `--host` so it can reach Vite), `npm run tauri ios build -- --export-method app-store-connect`
   for an `.ipa`.
5. App Store Connect: create the app with bundle ID `com.mrchartist.optionhub`, upload the `.ipa`
   (Xcode Organizer, Transporter or `xcrun altool`) and add testers in **TestFlight**.
6. CI: enable the `ios` job in `desktop.yml` (remove `if: false`) and add the secrets listed there
   (distribution `.p12`, App Store provisioning profile, App Store Connect API key).

On iOS the embedded proxy binds 127.0.0.1:4002 inside the app; iOS suspends it with the app in the
background, which suits a foreground terminal.

### iOS app configuration

| Setting | Value | Where |
| --- | --- | --- |
| Bundle ID | `com.mrchartist.optionhub` | `identifier` in `tauri.conf.json` (shared with desktop; App Store Connect must match) |
| Minimum iOS | 16.0 | `bundle.iOS.minimumSystemVersion`. 16 is the floor for `overscroll-behavior` (the shell must not rubber-band), and covers `svh` units (15.4) the shell is sized with |
| Devices | iPhone and iPad | the generated Xcode project (`TARGETED_DEVICE_FAMILY = 1,2`) |
| Orientations | iPhone: portrait, landscape left/right (no upside-down); iPad: all four | `src-tauri/Info.ios.plist` (see below) |
| Status bar | Follows the app theme (dark text on light, light on dark), not hidden | `UIStatusBarStyle` = `UIStatusBarStyleDefault` in `Info.ios.plist`; the web view draws under it (`viewport-fit=cover`) |
| Capabilities | None: `capabilities/default.json` is limited to macOS / Windows / Linux (window dragging), so the iOS web view gets no Tauri commands | `src-tauri/capabilities/` |

`src-tauri/Info.ios.plist` (next to `tauri.conf.json`) is checked in. The Tauri v2 CLI picks it up
by that file name and merges its keys into the generated Xcode project's `Info.plist`, so it needs
no entry in `tauri.conf.json`; edit this file, not `gen/apple/**/Info.plist`, which is regenerated.
Its contents:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>UISupportedInterfaceOrientations</key>
  <array>
    <string>UIInterfaceOrientationPortrait</string>
    <string>UIInterfaceOrientationLandscapeLeft</string>
    <string>UIInterfaceOrientationLandscapeRight</string>
  </array>
  <key>UISupportedInterfaceOrientations~ipad</key>
  <array>
    <string>UIInterfaceOrientationPortrait</string>
    <string>UIInterfaceOrientationPortraitUpsideDown</string>
    <string>UIInterfaceOrientationLandscapeLeft</string>
    <string>UIInterfaceOrientationLandscapeRight</string>
  </array>
  <key>UIStatusBarStyle</key>
  <string>UIStatusBarStyleDefault</string>
  <key>UIViewControllerBasedStatusBarAppearance</key>
  <false/>
  <key>UIRequiresFullScreen</key>
  <false/>
  <key>ITSAppUsesNonExemptEncryption</key>
  <false/>
</dict>
</plist>
```

`ITSAppUsesNonExemptEncryption = false` skips the export-compliance question on every TestFlight
upload (the app uses only the system's HTTPS). `UIRequiresFullScreen = false` keeps iPad Split
View and Stage Manager working; the shell switches to the sidebar layout from 768px.

### What the web UI does for iOS

The same React shell runs in Safari, as a home-screen web app and inside the iOS app:

- **Safe areas.** `index.html` sets `viewport-fit=cover`; `src/index.css` reads the insets through
  `--safe-top / --safe-right / --safe-bottom / --safe-left` (from `env(safe-area-inset-*)`). The
  floating toolbar clears the notch / Dynamic Island, the tab bar and status line clear the home
  indicator, and in landscape both clear the sensor housing on either side. The "More" drawer
  (`ui/sidebar.tsx`) is inset the same way.
- **Tab bar** (`MobileTabBar`, below 768px): 48px targets, tinted active tab with `aria-current`,
  a shrink-and-dim press state (none with Reduce Motion), hidden while the on-screen keyboard is up,
  and it fetches a tab's page on touch-down (other tabs prefetch at idle on fast connections).
- **Touch.** No tap highlight, `touch-action: manipulation` on every control (no double-tap-zoom
  delay, pinch zoom still works), form fields are 16px on touch screens so focusing one never zooms
  the page, the document never rubber-bands (only `<main>` scrolls, with momentum), and sideways
  table scrolls don't trigger the back-swipe.
- **Large titles.** Page `<h1>`s are 30px on phones; the toolbar fades in the small title once the
  page header scrolls under it.
- **No data detectors.** `format-detection` stops iOS from turning prices and strikes into phone
  links.
- **Fonts.** Inter / Plus Jakarta Sans / JetBrains Mono are bundled (`public/fonts`, SIL OFL), so
  the app shows the same faces offline; `font-display: swap` over metric-matched local fallbacks
  keeps first paint unblocked.

To check a change on a simulator: rotate to landscape (the toolbar and tab bar must clear the
notch), focus the symbol search (no zoom, tab bar hides), scroll the option chain sideways (no back
navigation) and pull the page down (only the content bounces).

## Rust proxy: stage plan

The web app keeps using `proxy-server.mjs` until `crates/proxy-rs` reaches parity; the desktop
and iOS apps use the Rust proxy (or whatever already listens on 4002).

| Stage | Routes | Status |
| --- | --- | --- |
| 0 | `serve` / `shutdown`, bind 127.0.0.1:4002 | Done |
| 1 | Security model, `/health`, `/api/nse-proxy`, `/api/yahoo-chart`, most `/api/x/*` | Done |
| 2 | Dhan credential policy (`PROXY_TRUSTED_NETS` incl.), read-only `/api/dhan-proxy` (option-chain, expiry-list, ltp, index-quotes, historical, instruments), `/api/test-connection`, `/api/x/chain-multi`, `/api/x/snapshots(.csv)` + recorder | Done (parity: 134 checks, only trading differs by design) |
| 3a | `/ws` live-feed relay: Dhan binary feed, subscription registry, disconnect codes (805 back-off, 806–810 halt), per-socket key ownership, 4 MB backpressure, Zerodha index relay; in-process tick channel for the risk engine | Done (parity: 136 checks incl. a `/ws` scenario against one mock Dhan feed and Kite ticker, browser and upstream messages identical; only trading differs by design) |
| 3b | Trading on `/api/dhan-proxy`: orders (place / status / cancel / modify), portfolio reads, order guard, trading lock, audit log, panic layer (F6 / F7), risk engine on the tick channel, basket resolution | Ported, **off by default** (`Config::trading` / `PROXY_TRADING=1`; off, the native proxy answers 503 as before). Parity: 70 trading cases + the audit log identical to Node against a mock Dhan API (guard steps past the market-session check only compare during NSE hours) |
| 3c | `/api/broker-*` (generic broker adapters, session login) | Node only (native answers 503) |

Stage 3b turns trading on only when asked: the desktop and iOS shells leave `Config::trading`
false. When on, the lock file and audit log live in `trading_dir` (default `cache_dir`) with
Node's layout (`trading-lock.json`, `audit/<IST day>.ndjson`), so either proxy reads the other's
lock. A real order still needs `liveArmed: true` in its body, an unlocked lock and an open market.

Check `crates/proxy-rs/src` for the current state; when a stage lands, run the CI proxy smoke test
(`/health`, unknown route = 404) against `cargo run -p proxy-rs` as well.
