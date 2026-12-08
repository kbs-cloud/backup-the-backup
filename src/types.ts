export interface SyncJob {
  id: string;
  SourceName: string;
  SourcePath: string;
  DestinationPath: string;
  ExcludeDirs: string[];
  ExcludeFiles: string[];
  enabled: boolean;
}

export interface AppConfig {
  SyncJobs: SyncJob[];
  minimize_to_tray: boolean;
  notify_on_success: boolean;
  notify_on_error: boolean;
}

export interface RunLogEntry {
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR" | string;
  message: string;
}

export interface RunSummary {
  id: string;
  started_at: string;
  finished_at: string;
  success: boolean;
  jobs_run: number;
  jobs_failed: number;
  logs: RunLogEntry[];
}

export interface BackupProgress {
  running: boolean;
  current_job: string | null;
  completed_jobs: number;
  total_jobs: number;
}

export interface ScheduleStatus {
  registered: boolean;
  time: string | null;
  last_run: string | null;
  next_run: string | null;
  state: string | null;
}
