// Hide the console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod anforderung;
mod auth;
mod commands;
mod db;
mod devices;
mod error;
mod import;
mod remote;
mod webform;

mod vorgang;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub struct AppState {
    pub conn: Mutex<rusqlite::Connection>,
    /// The signed-in account on THIS PC (None = logged out). Every data command checks it.
    pub session: Mutex<Option<auth::Session>>,
    /// Admin-PC: angemeldete Mitarbeiter-PCs (Token → Sitzung).
    pub remote_tokens: Mutex<HashMap<String, auth::Session>>,
    /// Admin-PC: laufende Netzwerk-Freigabe.
    pub server: Mutex<Option<Arc<tiny_http::Server>>>,
    /// Mitarbeiter-PC: Anmeldetoken beim Admin-PC.
    pub client_token: Mutex<Option<String>>,
    pub data_dir: PathBuf,
}

/// Real fullscreen toggle (async = off the main thread, avoids the Windows deadlock).
/// After switching, the cursor is hidden/shown and the webview refocused so Windows
/// redraws the cursor instead of leaving a frozen image.
#[tauri::command]
async fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    let e = |e: tauri::Error| e.to_string();
    let on = !window.is_fullscreen().map_err(e)?;
    if on {
        window.set_decorations(false).map_err(e)?;
        window.set_fullscreen(true).map_err(e)?;
    } else {
        window.set_fullscreen(false).map_err(e)?;
        window.set_decorations(true).map_err(e)?;
    }
    std::thread::sleep(std::time::Duration::from_millis(60));
    let _ = window.set_cursor_visible(false);
    let _ = window.set_cursor_visible(true);
    let _ = window.set_focus();
    Ok(on)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // STOCKROOM_DATA_DIR: eigener Datenordner (z. B. für Tests), sonst %APPDATA%\com.stockroom.app
            let dir = match std::env::var_os("STOCKROOM_DATA_DIR") {
                Some(d) if !d.is_empty() => PathBuf::from(d),
                _ => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("stockroom.db"))?;
            app.manage(AppState {
                conn: Mutex::new(conn),
                session: Mutex::new(None),
                remote_tokens: Mutex::new(HashMap::new()),
                server: Mutex::new(None),
                client_token: Mutex::new(None),
                data_dir: dir,
            });
            remote::autostart(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            toggle_fullscreen,
            auth::auth_status,
            auth::setup_admin,
            auth::login,
            auth::logout,
            auth::list_users,
            auth::save_user,
            auth::delete_user,
            auth::change_password,
            remote::submit_request,
            remote::list_requests,
            remote::request_counts,
            remote::decide_request,
            remote::list_invites,
            remote::new_invite,
            remote::list_join_requests,
            remote::decide_join,
            remote::network_status,
            remote::network_set,
            remote::client_config,
            remote::join_company,
            remote::join_status,
            remote::client_reset,
            remote::remote_call,
            remote::remote_resume,
            commands::list_workspaces,
            commands::create_workspace,
            commands::rename_workspace,
            commands::delete_workspace,
            commands::get_dashboard,
            commands::get_stats,
            commands::list_materials,
            commands::save_material,
            commands::delete_material,
            commands::restock_material,
            commands::correct_stock,
            commands::list_workers,
            commands::save_worker,
            commands::delete_worker,
            commands::list_assignments,
            commands::assign_material,
            commands::return_assignment,
            commands::consume_assignment,
            commands::list_movements,
            commands::backup_database,
            commands::confirm_received,
            commands::set_worker_status,
            commands::dismiss_worker,
            commands::rehire_worker,
            commands::get_setting,
            commands::set_setting,
            commands::list_catalog,
            commands::save_catalog_item,
            commands::delete_catalog_item,
            commands::import_materials,
            import::parse_import,
            devices::list_devices,
            devices::scan_device,
            devices::save_device,
            devices::delete_device,
            devices::set_device_status,
            devices::import_devices,
            vorgang::list_firms,
            vorgang::save_firm,
            vorgang::firm_new_code,
            vorgang::portal_info,
            vorgang::portal_submit,
            vorgang::portal_status,
            vorgang::open_vorgang,
            vorgang::commit_handover,
            vorgang::close_vorgang,
            vorgang::beleg_signature,
            vorgang::device_belege,
            devices::return_devices,
            devices::qr_svgs,
            anforderung::submit_material_request,
            anforderung::list_material_requests,
            anforderung::request_signature,
            anforderung::reject_material_request,
            webform::web_config,
            webform::web_set,
            webform::web_export,
            webform::web_sync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Stockroom");
}
