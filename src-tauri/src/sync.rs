use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use chrono::Local;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use crate::config::{append_history, load_config};
use crate::models::{BackupProgress, RunLogEntry, RunSummary, SyncJob};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub static IS_RUNNING: AtomicBool = AtomicBool::new(false);
pub static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);
pub static ACTIVE_CHILD_PID: AtomicU32 = AtomicU32::new(0);

pub fn cancel_backup() {
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
    let pid = ACTIVE_CHILD_PID.load(Ordering::SeqCst);
    if pid != 0 {
        #[cfg(target_os = "windows")]
        {
            let _ = Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = Command::new("kill")
                .args(["-TERM", &pid.to_string()])
                .output();
        }
    }
}

fn now_str() -> String {
    Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn push_log(
    app: &AppHandle,
    logs: &mut Vec<RunLogEntry>,
    level: &str,
    message: impl Into<String>,
) {
    let entry = RunLogEntry {
        timestamp: now_str(),
        level: level.to_string(),
        message: message.into(),
    };
    let _ = app.emit("backup-log", &entry);
    logs.push(entry);
}

fn emit_progress(
    app: &AppHandle,
    running: bool,
    current_job: Option<String>,
    completed_jobs: usize,
    total_jobs: usize,
) {
    let _ = app.emit(
        "backup-progress",
        BackupProgress {
            running,
            current_job,
            completed_jobs,
            total_jobs,
        },
    );
}

fn run_single_job(app: &AppHandle, job: &SyncJob, logs: &mut Vec<RunLogEntry>) -> bool {
    push_log(
        app,
        logs,
        "INFO",
        format!(
            "Processing Job: {} ({} -> {})",
            job.source_name, job.source_path, job.destination_path
        ),
    );

    let src = Path::new(&job.source_path);
    if !src.exists() {
        push_log(
            app,
            logs,
            "ERROR",
            format!("Source path not found: {}", job.source_path),
        );
        return false;
    }

    let dst = Path::new(&job.destination_path);
    if !dst.exists() {
        if let Err(e) = fs::create_dir_all(dst) {
            push_log(
                app,
                logs,
                "ERROR",
                format!(
                    "Could not create or access destination {}: {}",
                    job.destination_path, e
                ),
            );
            return false;
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("robocopy");
        cmd.arg(&job.source_path)
            .arg(&job.destination_path)
            .args(["/E", "/XO", "/Z", "/MT:8", "/R:3", "/W:5", "/NP", "/TS", "/FP"]);

        if !job.exclude_dirs.is_empty() {
            cmd.arg("/XD");
            for d in &job.exclude_dirs {
                if !d.trim().is_empty() {
                    cmd.arg(d.trim());
                }
            }
        }

        if !job.exclude_files.is_empty() {
            cmd.arg("/XF");
            for f in &job.exclude_files {
                if !f.trim().is_empty() {
                    cmd.arg(f.trim());
                }
            }
        }

        cmd.creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                push_log(
                    app,
                    logs,
                    "ERROR",
                    format!("Failed to launch robocopy for '{}': {}", job.source_name, e),
                );
                return false;
            }
        };

        ACTIVE_CHILD_PID.store(child.id(), Ordering::SeqCst);

        if let Some(stdout) = child.stdout.take() {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    push_log(app, logs, "INFO", trimmed.to_string());
                }
            }
        }

        if let Some(stderr) = child.stderr.take() {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    push_log(app, logs, "ERROR", trimmed.to_string());
                }
            }
        }

        let wait_result = child.wait();
        ACTIVE_CHILD_PID.store(0, Ordering::SeqCst);

        if CANCEL_REQUESTED.load(Ordering::SeqCst) {
            push_log(
                app,
                logs,
                "WARN",
                format!("Job '{}' cancelled by user.", job.source_name),
            );
            return false;
        }

        match wait_result {
            Ok(status) => {
                let code = status.code().unwrap_or(16);
                if code >= 8 {
                    push_log(
                        app,
                        logs,
                        "ERROR",
                        format!(
                            "Robocopy failed for job '{}' with exit code {}",
                            job.source_name, code
                        ),
                    );
                    false
                } else {
                    push_log(
                        app,
                        logs,
                        "INFO",
                        format!(
                            "Job '{}' finished with exit code {} (Success).",
                            job.source_name, code
                        ),
                    );
                    true
                }
            }
            Err(e) => {
                push_log(
                    app,
                    logs,
                    "ERROR",
                    format!("Failed waiting for robocopy on '{}': {}", job.source_name, e),
                );
                false
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = Command::new("rsync");
        cmd.args(["-av", "--update"]);
        for d in &job.exclude_dirs {
            if !d.trim().is_empty() {
                cmd.arg(format!("--exclude={}", d.trim()));
            }
        }
        for f in &job.exclude_files {
            if !f.trim().is_empty() {
                cmd.arg(format!("--exclude={}", f.trim()));
            }
        }
        let src_arg = format!("{}/", job.source_path.trim_end_matches('/'));
        let dst_arg = format!("{}/", job.destination_path.trim_end_matches('/'));
        cmd.arg(src_arg)
            .arg(dst_arg)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        match cmd.output() {
            Ok(output) => {
                let out_str = String::from_utf8_lossy(&output.stdout);
                for line in out_str.lines() {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() {
                        push_log(app, logs, "INFO", trimmed.to_string());
                    }
                }
                if output.status.success() {
                    push_log(
                        app,
                        logs,
                        "INFO",
                        format!("Job '{}' finished successfully.", job.source_name),
                    );
                    true
                } else {
                    let err_str = String::from_utf8_lossy(&output.stderr);
                    push_log(
                        app,
                        logs,
                        "ERROR",
                        format!("Job '{}' failed: {}", job.source_name, err_str.trim()),
                    );
                    false
                }
            }
            Err(e) => {
                push_log(
                    app,
                    logs,
                    "ERROR",
                    format!("Failed to launch rsync for '{}': {}", job.source_name, e),
                );
                false
            }
        }
    }
}

pub fn execute_backup(app: &AppHandle, only_job_id: Option<String>) -> Result<RunSummary, String> {
    if IS_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("A backup session is already running.".to_string());
    }

    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    ACTIVE_CHILD_PID.store(0, Ordering::SeqCst);

    let config = match load_config(app) {
        Ok(c) => c,
        Err(e) => {
            IS_RUNNING.store(false, Ordering::SeqCst);
            return Err(e);
        }
    };

    let jobs: Vec<SyncJob> = match only_job_id {
        Some(ref id) => config
            .sync_jobs
            .iter()
            .filter(|j| &j.id == id)
            .cloned()
            .collect(),
        None => config
            .sync_jobs
            .iter()
            .filter(|j| j.enabled)
            .cloned()
            .collect(),
    };

    let started_at = now_str();
    let mut logs = Vec::new();
    let total_jobs = jobs.len();
    let mut jobs_failed = 0usize;

    push_log(app, &mut logs, "INFO", "Starting backup session...");
    emit_progress(app, true, None, 0, total_jobs);

    if jobs.is_empty() {
        push_log(
            app,
            &mut logs,
            "WARN",
            "No enabled sync jobs found to run.",
        );
    }

    for (idx, job) in jobs.iter().enumerate() {
        if CANCEL_REQUESTED.load(Ordering::SeqCst) {
            break;
        }
        emit_progress(
            app,
            true,
            Some(job.source_name.clone()),
            idx,
            total_jobs,
        );
        if !run_single_job(app, job, &mut logs) {
            jobs_failed += 1;
        }
    }

    let cancelled = CANCEL_REQUESTED.load(Ordering::SeqCst);
    let success = !cancelled && jobs_failed == 0;
    if cancelled {
        push_log(app, &mut logs, "WARN", "Backup session cancelled by user.");
    } else if success {
        push_log(app, &mut logs, "INFO", "All backup jobs completed successfully.");
    } else {
        push_log(
            app,
            &mut logs,
            "ERROR",
            format!("Backup completed with {jobs_failed} failed job(s)."),
        );
    }

    let finished_at = now_str();
    emit_progress(app, false, None, total_jobs, total_jobs);
    IS_RUNNING.store(false, Ordering::SeqCst);
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);

    let summary = RunSummary {
        id: Uuid::new_v4().to_string(),
        started_at,
        finished_at,
        success,
        jobs_run: total_jobs,
        jobs_failed,
        logs,
    };

    let _ = append_history(app, summary.clone());
    let _ = app.emit("backup-finished", &summary);

    if success && config.notify_on_success {
        let _ = app
            .notification()
            .builder()
            .title("Backup Complete")
            .body(format!("Successfully synced {total_jobs} job(s)."))
            .show();
    } else if !cancelled && !success && config.notify_on_error {
        let _ = app
            .notification()
            .builder()
            .title("Backup Failed")
            .body(format!(
                "{jobs_failed} of {total_jobs} backup job(s) encountered errors. Open app to view logs."
            ))
            .show();
    }

    Ok(summary)
}
