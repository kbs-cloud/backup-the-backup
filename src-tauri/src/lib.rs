mod config;
mod models;
mod schedule;
mod sync;

use std::fs;
use std::sync::atomic::Ordering;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

use models::{AppConfig, RunSummary, ScheduleStatus};

#[tauri::command]
fn get_config(app: AppHandle) -> Result<AppConfig, String> {
    config::load_config(&app)
}

#[tauri::command]
fn save_config(app: AppHandle, new_config: AppConfig) -> Result<(), String> {
    config::save_config(&app, &new_config)
}

#[tauri::command]
fn import_config_file(app: AppHandle, file_path: String) -> Result<AppConfig, String> {
    let raw = fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read selected file: {e}"))?;
    let parsed = serde_json::from_str::<AppConfig>(&raw)
        .map_err(|e| format!("Invalid config.json format: {e}"))?;
    config::save_config(&app, &parsed)?;
    Ok(parsed)
}

#[tauri::command]
fn export_config_file(app: AppHandle, file_path: String) -> Result<(), String> {
    let current = config::load_config(&app)?;
    let json = serde_json::to_string_pretty(&current)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(&file_path, json).map_err(|e| format!("Failed to write file: {e}"))
}

#[tauri::command]
async fn run_backup(app: AppHandle, job_id: Option<String>) -> Result<RunSummary, String> {
    tauri::async_runtime::spawn_blocking(move || sync::execute_backup(&app, job_id))
        .await
        .map_err(|e| format!("Backup task panicked: {e}"))?
}

#[tauri::command]
fn is_backup_running() -> bool {
    sync::IS_RUNNING.load(Ordering::SeqCst)
}

#[tauri::command]
fn cancel_backup() {
    sync::cancel_backup();
}

#[tauri::command]
fn get_history(app: AppHandle) -> Vec<RunSummary> {
    config::load_history(&app)
}

#[tauri::command]
fn clear_history(app: AppHandle) -> Result<(), String> {
    config::clear_history_file(&app)
}

#[tauri::command]
fn get_schedule_status() -> Result<ScheduleStatus, String> {
    schedule::get_schedule_status()
}

#[tauri::command]
fn register_schedule(time_24h: String) -> Result<ScheduleStatus, String> {
    schedule::register_schedule(&time_24h)
}

#[tauri::command]
fn remove_schedule() -> Result<ScheduleStatus, String> {
    schedule::remove_schedule()
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let headless_run = std::env::args().any(|arg| arg == "--run-backup");

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|a| a == "--run-backup") {
                let app_clone = app.clone();
                std::thread::spawn(move || {
                    let _ = sync::execute_backup(&app_clone, None);
                });
            } else {
                show_main_window(app);
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            import_config_file,
            export_config_file,
            run_backup,
            cancel_backup,
            is_backup_running,
            get_history,
            clear_history,
            get_schedule_status,
            register_schedule,
            remove_schedule,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            if headless_run {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
                std::thread::spawn(move || {
                    let exit_code = match sync::execute_backup(&handle, None) {
                        Ok(summary) if summary.success => 0,
                        _ => 1,
                    };
                    std::process::exit(exit_code);
                });
                return Ok(());
            }

            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }

            let open_item = MenuItem::with_id(app, "open", "Open Backup the Backup", true, None::<&str>)?;
            let run_item = MenuItem::with_id(app, "run_now", "Run Backup Now", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &run_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Backup the Backup")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "run_now" => {
                        let app_clone = app.clone();
                        std::thread::spawn(move || {
                            let _ = sync::execute_backup(&app_clone, None);
                        });
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let minimize = config::load_config(app)
                    .map(|c| c.minimize_to_tray)
                    .unwrap_or(true);
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
