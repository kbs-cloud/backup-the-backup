use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

use crate::models::{AppConfig, RunSummary};

const MAX_HISTORY_ENTRIES: usize = 25;

pub fn get_config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    if !dir.exists() {
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create config directory: {e}"))?;
    }
    Ok(dir)
}

pub fn get_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(get_config_dir(app)?.join("config.json"))
}

pub fn get_history_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(get_config_dir(app)?.join("history.json"))
}

pub fn load_config(app: &AppHandle) -> Result<AppConfig, String> {
    let config_path = get_config_path(app)?;

    if !config_path.exists() {
        // Auto-import legacy config.json from working directory or exe directory if present
        let candidates = [
            std::env::current_dir().ok().map(|p| p.join("config.json")),
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("config.json"))),
        ];

        for candidate in candidates.into_iter().flatten() {
            if candidate.exists() {
                if let Ok(raw) = fs::read_to_string(&candidate) {
                    if let Ok(parsed) = serde_json::from_str::<AppConfig>(&raw) {
                        let _ = save_config(app, &parsed);
                        return Ok(parsed);
                    }
                }
            }
        }

        let default_cfg = AppConfig::default();
        save_config(app, &default_cfg)?;
        return Ok(default_cfg);
    }

    let raw = fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read config.json: {e}"))?;
    serde_json::from_str::<AppConfig>(&raw)
        .map_err(|e| format!("Failed to parse config.json: {e}"))
}

pub fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let config_path = get_config_path(app)?;
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(&config_path, json).map_err(|e| format!("Failed to write config.json: {e}"))
}

pub fn load_history(app: &AppHandle) -> Vec<RunSummary> {
    let Ok(path) = get_history_path(app) else {
        return Vec::new();
    };
    if !path.exists() {
        return Vec::new();
    }
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<RunSummary>>(&raw).unwrap_or_default()
}

pub fn append_history(app: &AppHandle, summary: RunSummary) -> Result<(), String> {
    let path = get_history_path(app)?;
    let mut history = load_history(app);
    history.insert(0, summary);
    history.truncate(MAX_HISTORY_ENTRIES);
    let json = serde_json::to_string_pretty(&history)
        .map_err(|e| format!("Failed to serialize history: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Failed to write history.json: {e}"))
}

pub fn clear_history_file(app: &AppHandle) -> Result<(), String> {
    let path = get_history_path(app)?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| format!("Failed to clear history: {e}"))?;
    }
    Ok(())
}
