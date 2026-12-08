import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { FilePlus2, FolderOpen } from "lucide-react";
import type { AppConfig, SyncJob } from "./types";
import {
  appendUniqueCsv,
  emptyJob,
  findDropZoneAt,
  folderBasename,
  parseCsvList,
  type DropTarget,
  type PathInfo,
} from "./utils";
import "./App.css";

export function JobEditorWindow() {
  const [job, setJob] = useState<SyncJob | null>(null);
  const [isExisting, setIsExisting] = useState(false);
  const [excludeDirsText, setExcludeDirsText] = useState("");
  const [excludeFilesText, setExcludeFilesText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [osDragActive, setOsDragActive] = useState(false);
  const [hoveredDropTarget, setHoveredDropTarget] = useState<DropTarget | null>(null);

  const jobRef = useRef<SyncJob | null>(null);
  jobRef.current = job;

  function applyLoadedJob(loaded: SyncJob | null) {
    if (loaded) {
      setJob({ ...loaded });
      setIsExisting(true);
      setExcludeDirsText(loaded.ExcludeDirs.join(", "));
      setExcludeFilesText(loaded.ExcludeFiles.join(", "));
    } else {
      const fresh = emptyJob();
      setJob(fresh);
      setIsExisting(false);
      setExcludeDirsText("");
      setExcludeFilesText("");
    }
    setErrorMsg(null);
  }

  useEffect(() => {
    invoke<SyncJob | null>("get_editor_job")
      .then((loaded) => applyLoadedJob(loaded))
      .catch((err) => setErrorMsg(String(err)));

    const unlistenLoad = listen<SyncJob | null>("editor-load-job", (e) => {
      applyLoadedJob(e.payload);
    });

    return () => {
      unlistenLoad.then((f) => f());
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
          const files = inspected.filter((p) => p.is_file).map((p) => p.path);
          const curJob = jobRef.current;

          if (target.zone === "modal-src" || target.zone === "modal-dst") {
            if (!curJob) return;
            if (dirs.length === 0) {
              setErrorMsg("Please drop a folder (not a file) for Source or Destination.");
              return;
            }
            const picked = dirs[0];
            setErrorMsg(null);
            if (target.zone === "modal-src") {
              setJob({
                ...curJob,
                SourcePath: picked,
                SourceName: curJob.SourceName.trim()
                  ? curJob.SourceName
                  : folderBasename(picked),
              });
            } else {
              setJob({
                ...curJob,
                DestinationPath: picked,
              });
            }
            return;
          }

          if (target.zone === "modal-exclude-dir") {
            if (dirs.length === 0) {
              setErrorMsg("Please drop a folder onto Exclude Directories.");
              return;
            }
            setErrorMsg(null);
            setExcludeDirsText((prev) => appendUniqueCsv(prev, dirs));
            return;
          }

          if (target.zone === "modal-exclude-file") {
            if (files.length === 0) {
              setErrorMsg("Please drop a file onto Exclude Files.");
              return;
            }
            setErrorMsg(null);
            setExcludeFilesText((prev) => appendUniqueCsv(prev, files));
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

  async function pickFolder(field: "SourcePath" | "DestinationPath") {
    if (!job) return;
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      if (field === "SourcePath") {
        setJob({
          ...job,
          SourcePath: selected,
          SourceName: job.SourceName.trim()
            ? job.SourceName
            : folderBasename(selected),
        });
      } else {
        setJob({ ...job, DestinationPath: selected });
      }
    }
  }

  async function pickExcludeDirs() {
    const selected = await open({ directory: true, multiple: true });
    const items = Array.isArray(selected) ? selected : selected ? [selected] : [];
    if (items.length > 0) {
      setExcludeDirsText((prev) => appendUniqueCsv(prev, items));
    }
  }

  async function pickExcludeFiles() {
    const selected = await open({ directory: false, multiple: true });
    const items = Array.isArray(selected) ? selected : selected ? [selected] : [];
    if (items.length > 0) {
      setExcludeFilesText((prev) => appendUniqueCsv(prev, items));
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!job || saving) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const config = await invoke<AppConfig>("get_config");
      const updatedJob: SyncJob = {
        ...job,
        SourceName: job.SourceName.trim() || "Untitled Job",
        SourcePath: job.SourcePath.trim(),
        DestinationPath: job.DestinationPath.trim(),
        ExcludeDirs: parseCsvList(excludeDirsText),
        ExcludeFiles: parseCsvList(excludeFilesText),
      };

      const exists = config.SyncJobs.some((j) => j.id === updatedJob.id);
      const nextJobs = exists
        ? config.SyncJobs.map((j) => (j.id === updatedJob.id ? updatedJob : j))
        : [...config.SyncJobs, updatedJob];

      await invoke("save_config", {
        newConfig: { ...config, SyncJobs: nextJobs },
      });
      await getCurrentWebviewWindow().close();
    } catch (err) {
      setErrorMsg(String(err));
      setSaving(false);
    }
  }

  async function handleCancel() {
    await getCurrentWebviewWindow().close();
  }

  if (!job) {
    return (
      <div className="editor-window-shell">
        <p style={{ color: "var(--text-muted)" }}>Loading...</p>
      </div>
    );
  }

  return (
    <form className="editor-window-shell" onSubmit={handleSave}>
      <h2>{isExisting ? "Edit Sync Job" : "New Sync Job"}</h2>

      {errorMsg && (
        <div className="banner-error">
          <span>{errorMsg}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setErrorMsg(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="form-group">
        <label>Job Name</label>
        <input
          className="input"
          required
          placeholder="e.g. Photos to External HDD"
          value={job.SourceName}
          onChange={(e) => setJob({ ...job, SourceName: e.target.value })}
        />
      </div>

      <div
        className={`form-group drop-zone-box drop-zone ${
          osDragActive ? "drop-zone-ready" : ""
        } ${hoveredDropTarget?.zone === "modal-src" ? "drop-zone-active" : ""}`}
        data-drop-zone="modal-src"
      >
        <div className="label-row">
          <label>Source Folder</label>
          <span className="drop-hint-pill">Drop folder here</span>
        </div>
        <div className="input-row">
          <input
            className="input"
            required
            placeholder="C:\Users\... (or drag & drop a folder)"
            value={job.SourcePath}
            onChange={(e) => setJob({ ...job, SourcePath: e.target.value })}
          />
          <button
            type="button"
            className="btn"
            onClick={() => pickFolder("SourcePath")}
            title="Browse for Source Folder"
          >
            <FolderOpen size={15} />
          </button>
        </div>
      </div>

      <div
        className={`form-group drop-zone-box drop-zone ${
          osDragActive ? "drop-zone-ready" : ""
        } ${hoveredDropTarget?.zone === "modal-dst" ? "drop-zone-active" : ""}`}
        data-drop-zone="modal-dst"
      >
        <div className="label-row">
          <label>Destination Folder</label>
          <span className="drop-hint-pill">Drop folder here</span>
        </div>
        <div className="input-row">
          <input
            className="input"
            required
            placeholder="E:\Backups\... (or drag & drop a folder)"
            value={job.DestinationPath}
            onChange={(e) =>
              setJob({ ...job, DestinationPath: e.target.value })
            }
          />
          <button
            type="button"
            className="btn"
            onClick={() => pickFolder("DestinationPath")}
            title="Browse for Destination Folder"
          >
            <FolderOpen size={15} />
          </button>
        </div>
      </div>

      <div
        className={`form-group drop-zone-box drop-zone ${
          osDragActive ? "drop-zone-ready" : ""
        } ${
          hoveredDropTarget?.zone === "modal-exclude-dir"
            ? "drop-zone-active"
            : ""
        }`}
        data-drop-zone="modal-exclude-dir"
      >
        <div className="label-row">
          <label>Exclude Directories (comma-separated)</label>
          <span className="drop-hint-pill">Drop folder or browse</span>
        </div>
        <div className="input-row">
          <input
            className="input"
            placeholder=".*, .canary, node_modules, C:\Users\...\Pictures"
            value={excludeDirsText}
            onChange={(e) => setExcludeDirsText(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            onClick={pickExcludeDirs}
            title="Browse for a folder to exclude"
          >
            <FolderOpen size={15} />
          </button>
        </div>
      </div>

      <div
        className={`form-group drop-zone-box drop-zone ${
          osDragActive ? "drop-zone-ready" : ""
        } ${
          hoveredDropTarget?.zone === "modal-exclude-file"
            ? "drop-zone-active"
            : ""
        }`}
        data-drop-zone="modal-exclude-file"
      >
        <div className="label-row">
          <label>Exclude Files (comma-separated)</label>
          <span className="drop-hint-pill">Drop file or browse</span>
        </div>
        <div className="input-row">
          <input
            className="input"
            placeholder="*.tmp, Thumbs.db, D:\VMs\disk.vhd"
            value={excludeFilesText}
            onChange={(e) => setExcludeFilesText(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            onClick={pickExcludeFiles}
            title="Browse for a file to exclude"
          >
            <FilePlus2 size={15} />
          </button>
        </div>
      </div>

      <div className="modal-footer">
        <button type="button" className="btn" onClick={handleCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Saving..." : "Save Job"}
        </button>
      </div>
    </form>
  );
}
