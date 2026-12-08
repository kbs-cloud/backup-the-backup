use serde::{Deserialize, Serialize};
use uuid::Uuid;

fn default_true() -> bool {
    true
}

fn default_id() -> String {
    Uuid::new_v4().to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncJob {
    #[serde(default = "default_id")]
    pub id: String,
    #[serde(rename = "SourceName")]
    pub source_name: String,
    #[serde(rename = "SourcePath")]
    pub source_path: String,
    #[serde(rename = "DestinationPath")]
    pub destination_path: String,
    #[serde(rename = "ExcludeDirs", default)]
    pub exclude_dirs: Vec<String>,
    #[serde(rename = "ExcludeFiles", default)]
    pub exclude_files: Vec<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    #[serde(rename = "SyncJobs", default)]
    pub sync_jobs: Vec<SyncJob>,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default = "default_true")]
    pub notify_on_success: bool,
    #[serde(default = "default_true")]
    pub notify_on_error: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            sync_jobs: Vec::new(),
            minimize_to_tray: true,
            notify_on_success: true,
            notify_on_error: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunLogEntry {
    pub timestamp: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunSummary {
    pub id: String,
    pub started_at: String,
    pub finished_at: String,
    pub success: bool,
    pub jobs_run: usize,
    pub jobs_failed: usize,
    pub logs: Vec<RunLogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupProgress {
    pub running: bool,
    pub current_job: Option<String>,
    pub completed_jobs: usize,
    pub total_jobs: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleStatus {
    pub registered: bool,
    pub time: Option<String>,
    pub last_run: Option<String>,
    pub next_run: Option<String>,
    pub state: Option<String>,
}
