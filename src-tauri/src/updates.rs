//! Opt-in updates. Address and public key are compiled in by the release workflow; without
//! both, the feature is off. The updater refuses any package whose signature does not match.

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

const ENDPOINT: Option<&str> = option_env!("DISKVERSE_UPDATE_URL");
const PUBKEY: Option<&str> = option_env!("DISKVERSE_UPDATE_PUBKEY");

#[derive(Serialize)]
pub struct Available {
    version: String,
    notes: Option<String>,
}
#[derive(Serialize)]
pub struct Info {
    configured: bool,
    available: Option<Available>,
}

fn configuration() -> Option<(&'static str, &'static str)> {
    match (ENDPOINT, PUBKEY) {
        (Some(e), Some(k)) if e.starts_with("https://") && !k.is_empty() => Some((e, k)),
        _ => None,
    }
}

#[tauri::command]
pub fn updates_configured() -> bool {
    configuration().is_some()
}

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let (endpoint, key) = configuration().ok_or("This build has no update address.")?;
    let url = endpoint.parse::<url::Url>().map_err(|e| e.to_string())?;
    app.updater_builder()
        .pubkey(key)
        .endpoints(vec![url])
        .and_then(|b| b.build())
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("The update check failed: {e}"))
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Info, String> {
    let u = find(&app).await?;
    Ok(Info { configured: true, available: u.map(|u| Available { version: u.version.clone(), notes: u.body.clone() }) })
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<Info, String> {
    if let Some(u) = find(&app).await? {
        u.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("The update was not installed: {e}"))?;
        app.restart();
    }
    Ok(Info { configured: true, available: None })
}
