// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! The desktop shell: one window, one typed command into the engine, one event stream out.

mod updates;

use diskverse_core::{
    api::{Event, Request},
    Engine, Error,
};
use std::{fs, sync::Arc};
use tauri::{Emitter, Manager, State, WindowEvent};

struct Core(Arc<Engine>);

/// Every engine call runs on a worker thread, so a slow disk can never freeze the window.
#[tauri::command]
async fn engine(state: State<'_, Core>, request: Request) -> Result<serde_json::Value, Error> {
    let e = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || e.handle(request))
        .await
        .map_err(|_| Error::Invalid("That action stopped unexpectedly. Please try again.".into()))?
}

/// Diagnostics stay on this computer and never contain file paths.
fn start_log(dir: &std::path::Path) {
    let path = dir.join("diskverse.log");
    if path.metadata().is_ok_and(|m| m.len() > 1 << 20) {
        let _ = fs::remove_file(&path);
    }
    if let Ok(f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = tracing_subscriber::fmt()
            .with_ansi(false)
            .with_max_level(tracing::Level::INFO)
            .with_writer(std::sync::Mutex::new(f))
            .try_init();
    }
}

fn main() {
    tauri::Builder::default()
        // A second start would open the same database; bring the running window forward instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Pictures, sound and films for the preview, by token. The engine decides what a token is
        // worth; no path ever comes from the page.
        .register_asynchronous_uri_scheme_protocol("dvmedia", |ctx, rq, out| {
            let engine = ctx.app_handle().state::<Core>().0.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let range = rq.headers().get("range").and_then(|v| v.to_str().ok());
                let r = tauri::http::Response::builder()
                    .header("X-Content-Type-Options", "nosniff")
                    .header("Cache-Control", "no-store");
                let r = match engine.media(rq.uri().path().trim_start_matches('/'), range) {
                    Ok((mime, part)) => {
                        let mut r = r.status(part.status).header("Content-Type", mime).header("Accept-Ranges", "bytes");
                        if let Some(x) = part.range {
                            r = r.header("Content-Range", x);
                        }
                        r.body(part.body)
                    }
                    Err(_) => r.status(404).body(vec![]),
                };
                if let Ok(r) = r {
                    out.respond(r);
                }
            });
        })
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            fs::create_dir_all(&dir)?;
            start_log(&dir);
            tracing::info!(version = env!("CARGO_PKG_VERSION"), os = std::env::consts::OS, "started");
            let h = app.handle().clone();
            let engine = Engine::open(&dir, move |e: Event| {
                if let Event::ScanFinished(f) = &e {
                    tracing::info!(status = %f.status, "scan finished");
                }
                if let Event::DuplicatesFinished(f) = &e {
                    tracing::info!(status = %f.status, "duplicate search finished");
                }
                let _ = h.emit("engine", &e);
            })?;
            app.manage(Core(engine));
            Ok(())
        })
        .on_window_event(|w, e| {
            // Finish the current database batch: stop jobs before the process ends.
            if let WindowEvent::CloseRequested { .. } = e {
                if let Some(c) = w.try_state::<Core>() {
                    let _ = c.0.handle(Request::ScanCancel);
                    let _ = c.0.handle(Request::DuplicatesCancel);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            engine,
            updates::updates_configured,
            updates::check_update,
            updates::install_update
        ])
        .run(tauri::generate_context!())
        .expect("DiskVerse could not start");
}
