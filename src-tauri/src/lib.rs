//! Option Hub app shell (Tauri v2): one React UI on macOS, Windows, Linux and iOS.
//!
//! On start it embeds the native market-data proxy (`proxy_rs`) on 127.0.0.1:4002, the address the
//! frontend is built against (`VITE_PROXY_URL=http://127.0.0.1:4002`). If that port is already taken
//! (typically the Node proxy from `npm run dev` during development) the app logs it and keeps
//! running, and the UI talks to whatever is listening there. The proxy is shut down on exit.
//!
//! The main window is built here (not from tauri.conf.json, where it has `"create": false`) so that
//! links leaving the app (broker docs, mrchartist.com, `target="_blank"`, mailto:) open in the
//! system browser instead of replacing the UI or spawning a bare webview window.

use std::sync::Mutex;

use tauri::{Manager, RunEvent, Url, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// Where the embedded proxy listens. Must match VITE_PROXY_URL and the CSP in tauri.conf.json.
const PROXY_HOST: &str = "127.0.0.1";
const PROXY_PORT: u16 = 4002;

/// The embedded proxy, if this process started it.
#[derive(Default)]
struct EmbeddedProxy(Mutex<Option<proxy_rs::ServerHandle>>);

impl EmbeddedProxy {
    fn stop(&self) {
        let handle = self
            .0
            .lock()
            .map(|mut slot| slot.take())
            .unwrap_or_else(|poisoned| poisoned.into_inner().take());
        if let Some(handle) = handle {
            eprintln!("[option-hub] stopping embedded proxy on {}", handle.addr);
            handle.shutdown();
        }
    }
}

fn start_proxy(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Last-good market data is kept in the app's data folder so it survives a restart
        // (and works offline after hours); memory only if that folder is unavailable.
        let cache_dir = app
            .path()
            .app_data_dir()
            .ok()
            .map(|dir| dir.join("proxy-cache"));
        let cfg = proxy_rs::Config {
            host: PROXY_HOST.into(),
            port: PROXY_PORT,
            cache_dir,
            ..Default::default()
        };
        match proxy_rs::serve(cfg).await {
            Ok(handle) => {
                eprintln!(
                    "[option-hub] embedded proxy listening on http://{}",
                    handle.addr
                );
                if let Ok(mut slot) = app.state::<EmbeddedProxy>().0.lock() {
                    *slot = Some(handle);
                }
            }
            Err(err) => {
                let in_use = err.chain().any(|cause| {
                    cause
                        .downcast_ref::<std::io::Error>()
                        .is_some_and(|e| e.kind() == std::io::ErrorKind::AddrInUse)
                });
                if in_use {
                    eprintln!(
                        "[option-hub] port {PROXY_PORT} is already in use (the Node proxy from `npm run dev`?); \
                         using the server that is already listening there"
                    );
                } else {
                    eprintln!("[option-hub] embedded proxy failed to start on {PROXY_HOST}:{PROXY_PORT}: {err:#}");
                }
            }
        }
    });
}

/// True for URLs that belong to the app itself: the bundled assets (`tauri://localhost` on macOS
/// and iOS, `http(s)://tauri.localhost` on Windows and Android), the Vite dev server, and anything
/// that is not a web or mail link (`about:`, `data:`, `blob:`).
fn is_internal(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" => matches!(
            url.host_str(),
            Some("tauri.localhost" | "localhost" | "127.0.0.1")
        ),
        "mailto" | "tel" => false,
        _ => true,
    }
}

fn open_externally(app: &tauri::AppHandle, url: &Url) {
    if let Err(err) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("[option-hub] could not open {url} in the system browser: {err}");
    }
}

fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .unwrap_or_default();
    let nav_app = app.handle().clone();
    let builder =
        WebviewWindowBuilder::from_config(app.handle(), &config)?.on_navigation(move |url| {
            if is_internal(url) {
                return true;
            }
            open_externally(&nav_app, url);
            false
        });
    // window.open / target="_blank" (desktop only: mobile webviews do not raise new-window requests).
    #[cfg(desktop)]
    let builder = {
        let new_window_app = app.handle().clone();
        builder.on_new_window(move |url, _features| {
            open_externally(&new_window_app, &url);
            tauri::webview::NewWindowResponse::Deny
        })
    };
    builder.build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(EmbeddedProxy::default())
        .setup(|app| {
            start_proxy(app.handle());
            create_main_window(app)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Option Hub app");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle.state::<EmbeddedProxy>().stop();
        }
    });
}
