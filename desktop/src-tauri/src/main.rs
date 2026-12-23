//! Lumen for Mac, Windows and Linux: one window that shows the live Lumen site (docs/DESKTOP-APP.md).
//! The app never bundles the web app, so it is always the newest version; the only page inside it is
//! the small offline page in desktop/src/.

// No console window behind the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod nav;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse},
    window::Color,
    WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_window_state::{StateFlags, WindowExt};

/// The window's colour before the page paints (the app's wall after dark, docs/LOOK.md), so there is no white flash.
const BACKGROUND: Color = Color(0x21, 0x21, 0x22, 0xff);

/// WebKitGTK's DMA-BUF renderer shows a blank window on some graphics drivers (often NVIDIA).
#[cfg(target_os = "linux")]
fn graphics_workarounds() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

#[cfg(not(target_os = "linux"))]
fn graphics_workarounds() {}

/// Hands a link to the default browser (or mail app). The window has nowhere to show a failure, so it
/// is logged.
fn open_outside(url: &tauri::Url) {
    if let Err(e) = open::that_detached(url.as_str()) {
        eprintln!("Lumen: could not open {url}: {e}");
    }
}

fn main() {
    graphics_workarounds();

    // Remember where the window was and how big; never its visibility.
    let remembered = StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED;

    tauri::Builder::default()
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(remembered)
                // Restored by hand below, before the window first shows, so it never jumps.
                .skip_initial_state("main")
                .build(),
        )
        .setup(move |app| {
            let version = app.package_info().version.to_string();
            let os = nav::Os::current();
            let lumen = nav::origin();
            let extra = nav::extra_hosts();
            let engine = tauri::webview_version().ok();
            let user_agent = nav::user_agent(os, &version, engine.as_deref());

            // Whether the page showing now is Lumen (or the offline page). Set as each page starts.
            let on_lumen = Arc::new(AtomicBool::new(true));

            let nav_lumen = lumen.clone();
            let (load_lumen, load_on) = (lumen.clone(), on_lumen.clone());
            let ask_on = on_lumen.clone();

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Lumen")
                .inner_size(1280.0, 820.0)
                .min_inner_size(960.0, 640.0)
                .center()
                .visible(false)
                .background_color(BACKGROUND)
                .user_agent(&user_agent)
                .initialization_script(nav::init_script(&version, os, &lumen))
                .on_navigation(move |url| {
                    let place = nav::classify(url, &nav_lumen, &extra);
                    match nav::decide(place) {
                        nav::Decision::Stay => true,
                        nav::Decision::OpenOutside => {
                            open_outside(url);
                            false
                        }
                        nav::Decision::Block => false,
                    }
                })
                .on_new_window(|url, _features| {
                    if nav::opens_outside(&url) {
                        open_outside(&url);
                    }
                    NewWindowResponse::Deny
                })
                .on_page_load(move |_window, payload| {
                    if matches!(payload.event(), PageLoadEvent::Started) {
                        load_on.store(nav::is_lumen_page(payload.url(), &load_lumen), Ordering::SeqCst);
                    }
                })
                // Location for Sun and weather: allowed for Lumen only. The system still asks once
                // (macOS asks by itself, from the words in Info.plist).
                .on_permission_request(move |_webview, kind| match kind {
                    PermissionKind::Geolocation if ask_on.load(Ordering::SeqCst) => PermissionResponse::Allow,
                    _ => PermissionResponse::Default,
                })
                .build()?;

            let _ = window.restore_state(remembered);
            window.show()?;
            window.set_focus()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Lumen could not start");
}
