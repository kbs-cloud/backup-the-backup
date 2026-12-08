import type { SyncJob } from "./types";

export interface PathInfo {
  path: string;
  is_dir: boolean;
  is_file: boolean;
}

export interface DropTarget {
  zone: string;
  jobId?: string;
}

export const emptyJob = (): SyncJob => ({
  id: crypto.randomUUID(),
  SourceName: "",
  SourcePath: "",
  DestinationPath: "",
  ExcludeDirs: [],
  ExcludeFiles: [],
  enabled: true,
});

export function parseCsvList(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function appendUniqueCsv(currentText: string, additions: string[]): string {
  const existing = parseCsvList(currentText);
  const seen = new Set(existing.map((s) => s.toLowerCase()));
  for (const item of additions) {
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      seen.add(trimmed.toLowerCase());
      existing.push(trimmed);
    }
  }
  return existing.join(", ");
}

export function folderBasename(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function findDropZoneAt(position: { x: number; y: number }): DropTarget | null {
  const dpr = window.devicePixelRatio || 1;
  const x = position.x / dpr;
  const y = position.y / dpr;
  const el = document.elementFromPoint(x, y);
  const zoneEl = el?.closest<HTMLElement>("[data-drop-zone]");
  if (!zoneEl) return null;
  return {
    zone: zoneEl.dataset.dropZone ?? "",
    jobId: zoneEl.dataset.jobId,
  };
}
