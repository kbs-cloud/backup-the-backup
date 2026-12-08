mod config;
mod models;
mod schedule;
mod sync;

use std::fs;
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

use models::{AppConfig, RunSummary, ScheduleStatus, SyncJob};

struct EditorDraftState(Mutex<Option<SyncJob>>);

#[derive(serde::Serialize)]
struct PathInfo {
    path: String,
    is_dir: bool,
    is_file: bool,
}

#[tauri::command]
fn inspect_paths(paths: Vec<String>) -> Vec<PathInfo> {
    paths
        .into_iter()
        .map(|p| {
            let meta = fs::metadata(&p);
            let (is_dir, is_file) = match meta {
                Ok(m) => (m.is_dir(), m.is_file()),
                Err(_) => (false, false),
            };
            PathInfo {
                path: p,
                is_dir,
                is_file,
            }
        })
        .collect()
}

#[tauri::command]
fn get_config(app: AppHandle) -> Result<AppConfig, String> {
    config::load_config(&app)
}

#[tauri::command]
fn save_config(app: AppHandle, new_config: AppConfig) -> Result<(), String> {
    config::save_config(&app, &new_config)?;
    let _ = app.emit("config-updated", &new_config);
    Ok(())
}

#[tauri::command]
fn get_editor_job(state: State<'_, EditorDraftState>) -> Option<SyncJob> {
    state.0.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
async fn open_job_editor_window(
    app: AppHandle,
    state: State<'_, EditorDraftState>,
    job: Option<SyncJob>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("job-editor") {
        let should_replace = if let Some(ref incoming) = job {
            let current_id = state
                .0
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|j| j.id.clone()));
            current_id.as_deref() != Some(incoming.id.as_str())
        } else {
            false
        };

        if should_replace {
            if let Ok(mut guard) = state.0.lock() {
                *guard = job.clone();
            }
            let title = if job.is_some() { "Edit Sync Job" } else { "New Sync Job" };
            let _ = existing.set_title(title);
            let _ = existing.emit("editor-load-job", job);
        }

        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        let _ = existing.request_user_attention(Some(UserAttentionType::Informational));
        return Ok(());
    }

    let title = if job.is_some() {
        "Edit Sync Job"
    } else {
        "New Sync Job"
    };

    if let Ok(mut guard) = state.0.lock() {
        *guard = job;
    }

    let popup_w = 580.0;
    let popup_h = 560.0;

    let mut builder = WebviewWindowBuilder::new(
        &app,
        "job-editor",
        WebviewUrl::App("index.html".into()),
    )
    .title(title)
    .inner_size(popup_w, popup_h)
    .min_inner_size(460.0, 480.0)
    .resizable(true)
    .initialization_script("window.__IS_JOB_EDITOR__ = true;");

    if let Some(main_win) = app.get_webview_window("main") {
        builder = builder
            .parent(&main_win)
            .map_err(|e| format!("Failed to set parent window: {e}"))?;

        if let (Ok(pos), Ok(size), Ok(scale)) = (
            main_win.outer_position(),
            main_win.outer_size(),
            main_win.scale_factor(),
        ) {
            let main_x = pos.x as f64 / scale;
            let main_y = pos.y as f64 / scale;
            let main_w = size.width as f64 / scale;
            let main_h = size.height as f64 / scale;
            let x = main_x + (main_w - popup_w) / 2.0;
            let y = main_y + (main_h - popup_h) / 2.0;
            builder = builder.position(x, y);
        } else {
            builder = builder.center();
        }
    } else {
        builder = builder.center();
    }

    builder
        .build()
        .map_err(|e| format!("Failed to open job editor window: {e}"))?;

    Ok(())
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
        .manage(EditorDraftState(Mutex::new(None)))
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
            inspect_paths,
            get_editor_job,
            open_job_editor_window,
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
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let app = window.app_handle();
                    let minimize = config::load_config(app)
                        .map(|c| c.minimize_to_tray)
                        .unwrap_or(true);
                    if minimize {
                        api.prevent_close();
                        let _ = window.hide();
                        if let Some(editor) = app.get_webview_window("job-editor") {
                            let _ = editor.close();
                        }
                    }
                }
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
