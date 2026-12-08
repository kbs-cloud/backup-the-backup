import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { enable as enableAutostart, disable as disableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import {
  HardDrive,
  Play,
  Plus,
  FolderOpen,
  Trash2,
  Edit3,
  Clock,
  FileText,
  Settings,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Upload,
  Download,
  ChevronDown,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  Square,
} from "lucide-react";
import type {
  AppConfig,
  BackupProgress,
  RunLogEntry,
  RunSummary,
  ScheduleStatus,
  SyncJob,
} from "./types";
import "./App.css";

type Tab = "jobs" | "schedule" | "logs";

const emptyJob = (): SyncJob => ({
  id: crypto.randomUUID(),
  SourceName: "",
  SourcePath: "",
  DestinationPath: "",
  ExcludeDirs: [],
  ExcludeFiles: [],
  enabled: true,
});

function parseCsvList(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function App() {
  const [tab, setTab] = useState<Tab>("jobs");
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const [schedule, setSchedule] = useState<ScheduleStatus | null>(null);
  const [scheduleTime, setScheduleTime] = useState("03:00");
  const [autostart, setAutostart] = useState(false);

  const [progress, setProgress] = useState<BackupProgress>({
    running: false,
    current_job: null,
    completed_jobs: 0,
    total_jobs: 0,
  });
  const [liveLogs, setLiveLogs] = useState<RunLogEntry[]>([]);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const [editingJob, setEditingJob] = useState<SyncJob | null>(null);
  const [excludeDirsText, setExcludeDirsText] = useState("");
  const [excludeFilesText, setExcludeFilesText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false);

  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [liveLogs]);

  useEffect(() => {
    async function init() {
      try {
        const [cfg, hist, sched, running, auto] = await Promise.all([
          invoke<AppConfig>("get_config"),
          invoke<RunSummary[]>("get_history"),
          invoke<ScheduleStatus>("get_schedule_status"),
          invoke<boolean>("is_backup_running"),
          isAutostartEnabled().catch(() => false),
        ]);
        setConfig(cfg);
        setHistory(hist);
        setSchedule(sched);
        if (sched.time) setScheduleTime(sched.time);
        setAutostart(auto);
        if (running) {
          setProgress((p) => ({ ...p, running: true }));
        }
      } catch (err) {
        setErrorMsg(String(err));
      }
    }
    init();

    const unlistenLog = listen<RunLogEntry>("backup-log", (e) => {
      setLiveLogs((prev) => [...prev.slice(-500), e.payload]);
    });

    const unlistenProgress = listen<BackupProgress>("backup-progress", (e) => {
      setProgress(e.payload);
    });

    const unlistenFinished = listen<RunSummary>("backup-finished", (e) => {
      setHistory((prev) => [e.payload, ...prev].slice(0, 25));
    });

    return () => {
      unlistenLog.then((f) => f());
      unlistenProgress.then((f) => f());
      unlistenFinished.then((f) => f());
    };
  }, []);

  async function persistConfig(next: AppConfig) {
    setConfig(next);
    try {
      await invoke("save_config", { newConfig: next });
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  async function handleRunBackup(jobId?: string) {
    setErrorMsg(null);
    setLiveLogs([]);
    setTab("logs");
    try {
      await invoke<RunSummary>("run_backup", { jobId: jobId ?? null });
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  async function handleCancelBackup() {
    try {
      await invoke("cancel_backup");
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  function openJobEditor(job?: SyncJob) {
    const target = job ? { ...job } : emptyJob();
    setEditingJob(target);
    setExcludeDirsText(target.ExcludeDirs.join(", "));
    setExcludeFilesText(target.ExcludeFiles.join(", "));
  }

  async function pickFolder(field: "SourcePath" | "DestinationPath") {
    if (!editingJob) return;
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      setEditingJob({ ...editingJob, [field]: selected });
    }
  }

  async function saveJobModal(e: React.FormEvent) {
    e.preventDefault();
    if (!config || !editingJob) return;

    const updatedJob: SyncJob = {
      ...editingJob,
      SourceName: editingJob.SourceName.trim() || "Untitled Job",
      SourcePath: editingJob.SourcePath.trim(),
      DestinationPath: editingJob.DestinationPath.trim(),
      ExcludeDirs: parseCsvList(excludeDirsText),
      ExcludeFiles: parseCsvList(excludeFilesText),
    };

    const exists = config.SyncJobs.some((j) => j.id === updatedJob.id);
    const nextJobs = exists
      ? config.SyncJobs.map((j) => (j.id === updatedJob.id ? updatedJob : j))
      : [...config.SyncJobs, updatedJob];

    await persistConfig({ ...config, SyncJobs: nextJobs });
    setEditingJob(null);
  }

  async function deleteJob(id: string) {
    if (!config) return;
    await persistConfig({
      ...config,
      SyncJobs: config.SyncJobs.filter((j) => j.id !== id),
    });
  }

  async function toggleJobEnabled(id: string) {
    if (!config) return;
    await persistConfig({
      ...config,
      SyncJobs: config.SyncJobs.map((j) =>
        j.id === id ? { ...j, enabled: !j.enabled } : j
      ),
    });
  }

  async function moveJob(index: number, direction: -1 | 1) {
    if (!config) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= config.SyncJobs.length) return;
    const nextJobs = [...config.SyncJobs];
    [nextJobs[index], nextJobs[targetIndex]] = [
      nextJobs[targetIndex],
      nextJobs[index],
    ];
    await persistConfig({ ...config, SyncJobs: nextJobs });
  }

  async function handleImportConfig() {
    const file = await open({
      multiple: false,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (typeof file === "string") {
      try {
        const imported = await invoke<AppConfig>("import_config_file", {
          filePath: file,
        });
        setConfig(imported);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(String(err));
      }
    }
  }

  async function handleExportConfig() {
    const file = await save({
      defaultPath: "config.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (typeof file === "string") {
      try {
        await invoke("export_config_file", { filePath: file });
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(String(err));
      }
    }
  }

  async function handleRegisterSchedule() {
    setScheduleBusy(true);
    setErrorMsg(null);
    try {
      const next = await invoke<ScheduleStatus>("register_schedule", {
        time24h: scheduleTime,
      });
      setSchedule(next);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setScheduleBusy(false);
    }
  }

  async function handleRemoveSchedule() {
    setScheduleBusy(true);
    setErrorMsg(null);
    try {
      const next = await invoke<ScheduleStatus>("remove_schedule");
      setSchedule(next);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setScheduleBusy(false);
    }
  }

  async function handleToggleAutostart(nextVal: boolean) {
    try {
      if (nextVal) {
        await enableAutostart();
      } else {
        await disableAutostart();
      }
      setAutostart(nextVal);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  async function handleClearHistory() {
    try {
      await invoke("clear_history");
      setHistory([]);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }

  const lastRun = history[0];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <HardDrive size={20} />
          </div>
          <div>
            <h1>Backup the Backup</h1>
            <p>
              {progress.running
                ? `Syncing ${progress.current_job ?? "..."} (${progress.completed_jobs}/${progress.total_jobs})`
                : lastRun
                ? `Last run: ${lastRun.finished_at} — ${lastRun.success ? "Success" : "Failed"}`
                : "Incremental folder sync & scheduler"}
            </p>
          </div>
        </div>

        <div className="topbar-actions">
          {progress.running ? (
            <span className="badge badge-info">
              <Loader2 size={13} className="spin" /> Running
            </span>
          ) : lastRun ? (
            <span
              className={`badge ${
                lastRun.success ? "badge-success" : "badge-error"
              }`}
            >
              {lastRun.success ? (
                <CheckCircle2 size={13} />
              ) : (
                <AlertCircle size={13} />
              )}
              {lastRun.success ? "Healthy" : "Last Run Failed"}
            </span>
          ) : null}

          {progress.running ? (
            <button
              className="btn btn-danger"
              onClick={handleCancelBackup}
            >
              <Square size={14} /> Cancel Backup
            </button>
          ) : (
            <button
              className="btn btn-primary"
              disabled={!config?.SyncJobs.some((j) => j.enabled)}
              onClick={() => handleRunBackup()}
            >
              <Play size={15} /> Run Backup Now
            </button>
          )}
        </div>
      </header>

      <nav className="nav-tabs">
        <button
          className={`nav-tab ${tab === "jobs" ? "active" : ""}`}
          onClick={() => setTab("jobs")}
        >
          <HardDrive size={15} /> Sync Jobs ({config?.SyncJobs.length ?? 0})
        </button>
        <button
          className={`nav-tab ${tab === "schedule" ? "active" : ""}`}
          onClick={() => setTab("schedule")}
        >
          <Clock size={15} /> Schedule & Settings
        </button>
        <button
          className={`nav-tab ${tab === "logs" ? "active" : ""}`}
          onClick={() => setTab("logs")}
        >
          <FileText size={15} /> Logs & History
        </button>
      </nav>

      <main className="main-content">
        {errorMsg && (
          <div className="banner-error">
            <span>{errorMsg}</span>
            <button
              className="btn btn-sm"
              onClick={() => setErrorMsg(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {tab === "jobs" && (
          <>
            <div className="toolbar">
              <div className="toolbar-group">
                <button
                  className="btn btn-primary"
                  onClick={() => openJobEditor()}
                >
                  <Plus size={15} /> Add Sync Job
                </button>
              </div>
              <div className="toolbar-group">
                <button className="btn btn-sm" onClick={handleImportConfig}>
                  <Upload size={14} /> Import config.json
                </button>
                <button className="btn btn-sm" onClick={handleExportConfig}>
                  <Download size={14} /> Export config.json
                </button>
              </div>
            </div>

            {!config || config.SyncJobs.length === 0 ? (
              <div className="card empty-state">
                <p>No sync jobs configured yet.</p>
                <button
                  className="btn btn-primary"
                  onClick={() => openJobEditor()}
                >
                  <Plus size={15} /> Create Your First Job
                </button>
              </div>
            ) : (
              config.SyncJobs.map((job, index) => (
                <div
                  key={job.id}
                  className={`card job-card ${job.enabled ? "" : "disabled"}`}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="job-title-row">
                      <span className="badge badge-muted">#{index + 1}</span>
                      <input
                        type="checkbox"
                        checked={job.enabled}
                        onChange={() => toggleJobEnabled(job.id)}
                        title="Enable or disable this job"
                      />
                      <span className="job-title">{job.SourceName}</span>
                      {!job.enabled && (
                        <span className="badge badge-muted">Disabled</span>
                      )}
                    </div>

                    <div className="job-paths">
                      <div className="path-line">
                        <span className="path-label">SRC</span>
                        <span>{job.SourcePath}</span>
                      </div>
                      <div className="path-line">
                        <span className="path-label">DST</span>
                        <span>{job.DestinationPath}</span>
                      </div>
                    </div>

                    {(job.ExcludeDirs.length > 0 ||
                      job.ExcludeFiles.length > 0) && (
                      <div className="chips">
                        {job.ExcludeDirs.map((d) => (
                          <span key={`d-${d}`} className="chip">
                            Exclude dir: {d}
                          </span>
                        ))}
                        {job.ExcludeFiles.map((f) => (
                          <span key={`f-${f}`} className="chip">
                            Exclude file: {f}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="toolbar-group">
                    <button
                      className="btn btn-sm"
                      disabled={index === 0}
                      onClick={() => moveJob(index, -1)}
                      title="Move job up"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={index === config.SyncJobs.length - 1}
                      onClick={() => moveJob(index, 1)}
                      title="Move job down"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={progress.running}
                      onClick={() => handleRunBackup(job.id)}
                      title="Run only this job"
                    >
                      <Play size={13} /> Run
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => openJobEditor(job)}
                      title="Edit job"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => deleteJob(job.id)}
                      title="Delete job"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {tab === "schedule" && (
          <>
            <div className="card">
              <div className="toolbar" style={{ marginBottom: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15 }}>
                    Windows Task Scheduler
                  </h3>
                  <p
                    style={{
                      margin: "2px 0 0",
                      fontSize: 12.5,
                      color: "var(--text-muted)",
                    }}
                  >
                    Runs <code>--run-backup</code> silently in the background
                    via <code>\CloudBackup\CloudBackupTask</code>.
                  </p>
                </div>
                <span
                  className={`badge ${
                    schedule?.registered ? "badge-success" : "badge-muted"
                  }`}
                >
                  {schedule?.registered
                    ? `Registered (${schedule.state ?? "Ready"})`
                    : "Not Scheduled"}
                </span>
              </div>

              <div className="input-row" style={{ maxWidth: 420, marginTop: 12 }}>
                <input
                  type="time"
                  className="input"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                />
                <button
                  className="btn btn-primary"
                  disabled={scheduleBusy}
                  onClick={handleRegisterSchedule}
                >
                  {schedule?.registered ? "Update Schedule" : "Enable Daily"}
                </button>
                {schedule?.registered && (
                  <button
                    className="btn btn-danger"
                    disabled={scheduleBusy}
                    onClick={handleRemoveSchedule}
                  >
                    Remove
                  </button>
                )}
              </div>

              {schedule?.registered && (
                <div
                  style={{
                    marginTop: 12,
                    fontSize: 12.5,
                    color: "var(--text-muted)",
                  }}
                >
                  <div>Daily at: {schedule.time ?? scheduleTime}</div>
                  {schedule.next_run && <div>Next run: {schedule.next_run}</div>}
                  {schedule.last_run && <div>Last run: {schedule.last_run}</div>}
                </div>
              )}
            </div>

            {config && (
              <div className="card">
                <h3
                  style={{
                    margin: "0 0 8px",
                    fontSize: 15,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Settings size={15} /> System Tray & Notifications
                </h3>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">
                      Start with Windows (minimized to tray)
                    </div>
                    <div className="setting-desc">
                      Launches quietly in the system tray when you sign in.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={autostart}
                    onChange={(e) => handleToggleAutostart(e.target.checked)}
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">
                      Minimize to system tray on close
                    </div>
                    <div className="setting-desc">
                      Closing the window keeps the tray icon running. Use Tray →
                      Quit to exit completely.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.minimize_to_tray}
                    onChange={(e) =>
                      persistConfig({
                        ...config,
                        minimize_to_tray: e.target.checked,
                      })
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">Notify on backup error</div>
                    <div className="setting-desc">
                      Show a Windows notification if any sync job fails.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.notify_on_error}
                    onChange={(e) =>
                      persistConfig({
                        ...config,
                        notify_on_error: e.target.checked,
                      })
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div className="setting-title">Notify on backup success</div>
                    <div className="setting-desc">
                      Show a Windows notification when all jobs finish cleanly.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.notify_on_success}
                    onChange={(e) =>
                      persistConfig({
                        ...config,
                        notify_on_success: e.target.checked,
                      })
                    }
                  />
                </div>
              </div>
            )}
          </>
        )}

        {tab === "logs" && (
          <>
            {(progress.running || liveLogs.length > 0) && (
              <div className="card">
                <div className="toolbar" style={{ marginBottom: 10 }}>
                  <strong>
                    {progress.running ? "Live Session Output" : "Latest Session Output"}
                  </strong>
                  {!progress.running && (
                    <button
                      className="btn btn-sm"
                      onClick={() => setLiveLogs([])}
                    >
                      Clear Console
                    </button>
                  )}
                </div>
                <div className="log-box">
                  {liveLogs.map((entry, idx) => (
                    <div key={idx} className={`log-line log-${entry.level}`}>
                      [{entry.timestamp}] [{entry.level}] {entry.message}
                    </div>
                  ))}
                  <div ref={logEndRef} />
                </div>
              </div>
            )}

            <div className="toolbar">
              <h3 style={{ margin: 0, fontSize: 15 }}>Run History</h3>
              {history.length > 0 && (
                <button
                  className="btn btn-sm btn-danger"
                  onClick={handleClearHistory}
                >
                  Clear History
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <div className="card empty-state">
                No backup runs recorded yet.
              </div>
            ) : (
              history.map((run) => {
                const isOpen = expandedRunId === run.id;
                return (
                  <div key={run.id} className="card">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        cursor: "pointer",
                      }}
                      onClick={() =>
                        setExpandedRunId(isOpen ? null : run.id)
                      }
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        {isOpen ? (
                          <ChevronDown size={16} />
                        ) : (
                          <ChevronRight size={16} />
                        )}
                        <span
                          className={`badge ${
                            run.success ? "badge-success" : "badge-error"
                          }`}
                        >
                          {run.success ? "Success" : "Errors"}
                        </span>
                        <span style={{ fontWeight: 500 }}>
                          {run.started_at}
                        </span>
                      </div>
                      <span
                        style={{ fontSize: 12.5, color: "var(--text-muted)" }}
                      >
                        {run.jobs_run} job(s) · {run.jobs_failed} failed
                      </span>
                    </div>

                    {isOpen && (
                      <div className="log-box" style={{ marginTop: 12 }}>
                        {run.logs.map((entry, idx) => (
                          <div
                            key={idx}
                            className={`log-line log-${entry.level}`}
                          >
                            [{entry.timestamp}] [{entry.level}] {entry.message}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </>
        )}
      </main>

      {editingJob && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={saveJobModal}>
            <h2>
              {config?.SyncJobs.some((j) => j.id === editingJob.id)
                ? "Edit Sync Job"
                : "New Sync Job"}
            </h2>

            <div className="form-group">
              <label>Job Name</label>
              <input
                className="input"
                required
                placeholder="e.g. Photos to External HDD"
                value={editingJob.SourceName}
                onChange={(e) =>
                  setEditingJob({ ...editingJob, SourceName: e.target.value })
                }
              />
            </div>

            <div className="form-group">
              <label>Source Folder</label>
              <div className="input-row">
                <input
                  className="input"
                  required
                  placeholder="C:\Users\..."
                  value={editingJob.SourcePath}
                  onChange={(e) =>
                    setEditingJob({ ...editingJob, SourcePath: e.target.value })
                  }
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => pickFolder("SourcePath")}
                >
                  <FolderOpen size={15} />
                </button>
              </div>
            </div>

            <div className="form-group">
              <label>Destination Folder</label>
              <div className="input-row">
                <input
                  className="input"
                  required
                  placeholder="E:\Backups\..."
                  value={editingJob.DestinationPath}
                  onChange={(e) =>
                    setEditingJob({
                      ...editingJob,
                      DestinationPath: e.target.value,
                    })
                  }
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => pickFolder("DestinationPath")}
                >
                  <FolderOpen size={15} />
                </button>
              </div>
            </div>

            <div className="form-group">
              <label>Exclude Directories (comma-separated)</label>
              <input
                className="input"
                placeholder=".*, .canary, node_modules"
                value={excludeDirsText}
                onChange={(e) => setExcludeDirsText(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label>Exclude Files (comma-separated)</label>
              <input
                className="input"
                placeholder="*.tmp, Thumbs.db"
                value={excludeFilesText}
                onChange={(e) => setExcludeFilesText(e.target.value)}
              />
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setEditingJob(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save Job
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default App;
