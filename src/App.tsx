import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import { enable as enableAutostart, disable as disableAutostart, isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import {
  HardDrive,
  Play,
  Plus,
  FolderOpen,
  GripVertical,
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
import {
  emptyJob,
  findDropZoneAt,
  folderBasename,
  type DropTarget,
  type PathInfo,
} from "./utils";
import "./App.css";

type Tab = "jobs" | "schedule" | "logs";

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

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scheduleBusy, setScheduleBusy] = useState(false);

  const [osDragActive, setOsDragActive] = useState(false);
  const [hoveredDropTarget, setHoveredDropTarget] = useState<DropTarget | null>(null);

  const [draggingJobIndex, setDraggingJobIndex] = useState<number | null>(null);
  const [dropJobIndex, setDropJobIndex] = useState<number | null>(null);
  const dropJobIndexRef = useRef<number | null>(null);

  const stateRef = useRef({
    config,
    tab,
  });
  stateRef.current = {
    config,
    tab,
  };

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

    const unlistenConfig = listen<AppConfig>("config-updated", (e) => {
      setConfig(e.payload);
    });

    return () => {
      unlistenLog.then((f) => f());
      unlistenProgress.then((f) => f());
      unlistenFinished.then((f) => f());
      unlistenConfig.then((f) => f());
    };
  }, []);

  useEffect(() => {
    let active = true;
    const unlistenPromise = getCurrentWebview().onDragDropEvent(async (event) => {
      if (!active) return;
      const payload = event.payload;

      if (payload.type === "enter" || payload.type === "over") {
        setOsDragActive(true);
        setHoveredDropTarget(findDropZoneAt(payload.position));
        return;
      }

      if (payload.type === "leave") {
        setOsDragActive(false);
        setHoveredDropTarget(null);
        return;
      }

      if (payload.type === "drop") {
        const target = findDropZoneAt(payload.position);
        setOsDragActive(false);
        setHoveredDropTarget(null);

        if (!target || payload.paths.length === 0) return;

        try {
          const inspected = await invoke<PathInfo[]>("inspect_paths", {
            paths: payload.paths,
          });
          const dirs = inspected.filter((p) => p.is_dir).map((p) => p.path);
          const { config: curConfig } = stateRef.current;

          if ((target.zone === "job-src" || target.zone === "job-dst") && target.jobId) {
            if (!curConfig) return;
            if (dirs.length === 0) {
              setErrorMsg("Please drop a folder (not a file) onto a job's Source or Destination.");
              return;
            }
            const picked = dirs[0];
            setErrorMsg(null);
            const nextJobs = curConfig.SyncJobs.map((j) =>
              j.id === target.jobId
                ? {
                    ...j,
                    [target.zone === "job-src" ? "SourcePath" : "DestinationPath"]: picked,
                  }
                : j
            );
            await persistConfig({ ...curConfig, SyncJobs: nextJobs });
            return;
          }

          if (target.zone === "new-job-src") {
            if (dirs.length === 0) {
              setErrorMsg("Please drop a folder to create a new sync job.");
              return;
            }
            const picked = dirs[0];
            setErrorMsg(null);
            setTab("jobs");
            const draft = emptyJob();
            draft.SourcePath = picked;
            draft.SourceName = folderBasename(picked);
            await invoke("open_job_editor_window", { job: draft });
          }
        } catch (err) {
          setErrorMsg(String(err));
        }
      }
    });

    return () => {
      active = false;
      unlistenPromise.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (draggingJobIndex === null) return;

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";

    const handlePointerMove = (e: PointerEvent) => {
      const cards = Array.from(
        document.querySelectorAll<HTMLElement>("[data-job-card-index]")
      );
      if (cards.length === 0) return;

      let targetIdx = cards.length - 1;
      for (let i = 0; i < cards.length; i++) {
        const rect = cards[i].getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (e.clientY < midY) {
          targetIdx = i;
          break;
        }
        if (i === cards.length - 1) {
          targetIdx = cards.length - 1;
        }
      }

      dropJobIndexRef.current = targetIdx;
      setDropJobIndex(targetIdx);
    };

    const handlePointerUp = () => {
      const fromIdx = draggingJobIndex;
      const toIdx = dropJobIndexRef.current;
      const curConfig = stateRef.current.config;

      setDraggingJobIndex(null);
      setDropJobIndex(null);
      dropJobIndexRef.current = null;

      if (curConfig && toIdx !== null && fromIdx !== toIdx) {
        const nextJobs = [...curConfig.SyncJobs];
        const [moved] = nextJobs.splice(fromIdx, 1);
        nextJobs.splice(toIdx, 0, moved);
        persistConfig({ ...curConfig, SyncJobs: nextJobs });
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);

    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [draggingJobIndex]);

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

  async function openJobEditor(job?: SyncJob) {
    try {
      await invoke("open_job_editor_window", { job: job ?? null });
    } catch (err) {
      setErrorMsg(String(err));
    }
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
              <div
                className={`card empty-state drop-zone ${
                  osDragActive ? "drop-zone-ready" : ""
                } ${
                  hoveredDropTarget?.zone === "new-job-src"
                    ? "drop-zone-active"
                    : ""
                }`}
                data-drop-zone="new-job-src"
              >
                <p>No sync jobs configured yet.</p>
                <p className="drop-hint">
                  Drag and drop a source folder here, or click below to create a job.
                </p>
                <button
                  className="btn btn-primary"
                  onClick={() => openJobEditor()}
                >
                  <Plus size={15} /> Create Your First Job
                </button>
              </div>
            ) : (
              <>
                {config.SyncJobs.map((job, index) => {
                  const isDragging = draggingJobIndex === index;
                  const isDropBefore =
                    draggingJobIndex !== null &&
                    dropJobIndex === index &&
                    dropJobIndex < draggingJobIndex;
                  const isDropAfter =
                    draggingJobIndex !== null &&
                    dropJobIndex === index &&
                    dropJobIndex > draggingJobIndex;

                  return (
                    <div
                      key={job.id}
                      data-job-card-index={index}
                      className={`card job-card ${job.enabled ? "" : "disabled"} ${
                        isDragging ? "is-dragging" : ""
                      } ${isDropBefore ? "drop-before" : ""} ${
                        isDropAfter ? "drop-after" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="drag-handle"
                        title="Drag to reorder job"
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.preventDefault();
                          dropJobIndexRef.current = index;
                          setDraggingJobIndex(index);
                          setDropJobIndex(index);
                        }}
                      >
                        <GripVertical size={16} />
                      </button>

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
                          <div
                            className={`path-line path-drop-target ${
                              osDragActive ? "drop-zone-ready" : ""
                            } ${
                              hoveredDropTarget?.zone === "job-src" &&
                              hoveredDropTarget?.jobId === job.id
                                ? "drop-zone-active"
                                : ""
                            }`}
                            data-drop-zone="job-src"
                            data-job-id={job.id}
                            title="Drop a folder here to update Source"
                          >
                            <span className="path-label">SRC</span>
                            <span>{job.SourcePath}</span>
                          </div>
                          <div
                            className={`path-line path-drop-target ${
                              osDragActive ? "drop-zone-ready" : ""
                            } ${
                              hoveredDropTarget?.zone === "job-dst" &&
                              hoveredDropTarget?.jobId === job.id
                                ? "drop-zone-active"
                                : ""
                            }`}
                            data-drop-zone="job-dst"
                            data-job-id={job.id}
                            title="Drop a folder here to update Destination"
                          >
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
                  );
                })}

                <div
                  className={`new-job-drop-banner drop-zone ${
                    osDragActive ? "drop-zone-ready" : ""
                  } ${
                    hoveredDropTarget?.zone === "new-job-src"
                      ? "drop-zone-active"
                      : ""
                  }`}
                  data-drop-zone="new-job-src"
                >
                  <FolderOpen size={16} />
                  <span>
                    Drop a folder here to create a new Sync Job (or drop directly onto a job's SRC / DST above)
                  </span>
                </div>
              </>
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
    </div>
  );
}

export default App;
