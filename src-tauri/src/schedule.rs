use crate::models::ScheduleStatus;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
const TASK_NAME: &str = "CloudBackupTask";
#[cfg(target_os = "windows")]
const TASK_FOLDER: &str = "\\CloudBackup\\";

#[cfg(target_os = "windows")]
fn run_powershell(script: &str) -> Result<String, String> {
    let output = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Failed to run PowerShell: {e}"))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Err(if !err.is_empty() { err } else { out })
    }
}

pub fn get_schedule_status() -> Result<ScheduleStatus, String> {
    #[cfg(target_os = "windows")]
    {
        let script = format!(
            r#"
$task = Get-ScheduledTask -TaskName '{TASK_NAME}' -TaskPath '{TASK_FOLDER}' -ErrorAction SilentlyContinue
if ($null -eq $task) {{
    @{{ registered = $false }} | ConvertTo-Json -Compress
    exit 0
}}
$info = Get-ScheduledTaskInfo -TaskName '{TASK_NAME}' -TaskPath '{TASK_FOLDER}' -ErrorAction SilentlyContinue
$trigger = $task.Triggers | Select-Object -First 1
$timeStr = $null
if ($null -ne $trigger -and $trigger.StartBoundary) {{
    try {{
        $dt = [DateTime]::Parse($trigger.StartBoundary)
        $timeStr = $dt.ToString('HH:mm')
    }} catch {{}}
}}
$lastRun = if ($info -and $info.LastRunTime.Year -gt 1999) {{ $info.LastRunTime.ToString('yyyy-MM-dd HH:mm:ss') }} else {{ $null }}
$nextRun = if ($info -and $info.NextRunTime.Year -gt 1999) {{ $info.NextRunTime.ToString('yyyy-MM-dd HH:mm:ss') }} else {{ $null }}
@{{
    registered = $true
    time = $timeStr
    last_run = $lastRun
    next_run = $nextRun
    state = $task.State.ToString()
}} | ConvertTo-Json -Compress
"#
        );

        let raw = run_powershell(&script)?;
        serde_json::from_str::<ScheduleStatus>(&raw)
            .map_err(|e| format!("Failed to parse schedule status: {e} ({raw})"))
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(ScheduleStatus {
            registered: false,
            time: None,
            last_run: None,
            next_run: None,
            state: Some("Windows Task Scheduler is only available on Windows.".to_string()),
        })
    }
}

pub fn register_schedule(time_24h: &str) -> Result<ScheduleStatus, String> {
    #[cfg(target_os = "windows")]
    {
        let exe_path = std::env::current_exe()
            .map_err(|e| format!("Could not resolve executable path: {e}"))?;
        let exe_str = exe_path.to_string_lossy().replace('\'', "''");
        let safe_time = time_24h.trim().replace('\'', "");

        let script = format!(
            r#"
$ErrorActionPreference = 'Stop'
$StartTime = [DateTime]::ParseExact('{safe_time}', 'HH:mm', $null)
$Action = New-ScheduledTaskAction -Execute '{exe_str}' -Argument '--run-backup'
$Trigger = New-ScheduledTaskTrigger -Daily -At $StartTime
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName '{TASK_NAME}' -TaskPath '{TASK_FOLDER}' -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
"#
        );

        run_powershell(&script)?;
        get_schedule_status()
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = time_24h;
        Err("Windows Task Scheduler is only supported on Windows.".to_string())
    }
}

pub fn remove_schedule() -> Result<ScheduleStatus, String> {
    #[cfg(target_os = "windows")]
    {
        let script = format!(
            r#"
$task = Get-ScheduledTask -TaskName '{TASK_NAME}' -TaskPath '{TASK_FOLDER}' -ErrorAction SilentlyContinue
if ($null -ne $task) {{
    Unregister-ScheduledTask -TaskName '{TASK_NAME}' -TaskPath '{TASK_FOLDER}' -Confirm:$false
}}
"#
        );
        run_powershell(&script)?;
        get_schedule_status()
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Windows Task Scheduler is only supported on Windows.".to_string())
    }
}
