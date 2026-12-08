<#
.SYNOPSIS
    Registers or updates a Windows Scheduled Task to run the backup script.
    
.DESCRIPTION
    Creates a folder named 'CloudBackup' in Task Scheduler and adds a task 
    to run 'backup-the-backup.ps1'. The task is explicitly configured 
    to run with -WindowStyle Hidden to prevent console flashes.

.PARAMETER ExecutionTime
    The time to run the task (e.g., "03:00", "11:00 PM").
#>

param (
    [Parameter(Mandatory=$false)]
    [string]$ExecutionTime
)

# 1. Handle Time Input
if ([string]::IsNullOrWhiteSpace($ExecutionTime)) {
    $DefaultTime = "03:00 AM"
    $InputTime = Read-Host "Enter the scheduled time (e.g., 03:00 AM) [Default: $DefaultTime]"
    
    if ([string]::IsNullOrWhiteSpace($InputTime)) {
        $ExecutionTime = $DefaultTime
    } else {
        $ExecutionTime = $InputTime
    }
}

# Validate Time Format
try {
    $StartTime = Get-Date $ExecutionTime
    Write-Host "Scheduling for: $($StartTime.ToShortTimeString())" -ForegroundColor Green
} catch {
    Write-Error "Invalid time format provided: $ExecutionTime"
    exit
}

# 2. Define Paths
$ScriptName = "backup-the-backup.ps1"
$ScriptPath = Join-Path $PSScriptRoot $ScriptName
$TaskName = "CloudBackupTask"
$TaskFolder = "\CloudBackup\"

if (-not (Test-Path $ScriptPath)) {
    Write-Error "Could not find $ScriptName in the current directory ($PSScriptRoot)."
    exit
}

# 3. Create Task Components
# -WindowStyle Hidden is applied here to ensure the process starts without a window
$Action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ScriptPath`""

$Trigger = New-ScheduledTaskTrigger -Daily -At $StartTime

$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

# 4. Register the Task
try {
    Register-ScheduledTask -TaskName $TaskName `
                           -TaskPath $TaskFolder `
                           -Action $Action `
                           -Trigger $Trigger `
                           -Settings $Settings `
                           -Force

    Write-Host "Success: Task '$TaskName' registered in folder '$TaskFolder'." -ForegroundColor Cyan
    Write-Host "The backup will run daily at $($StartTime.ToShortTimeString()) fully hidden." -ForegroundColor Cyan
    
    $RunNow = Read-Host "`nWould you like to run the backup now to test the hidden window? (y/N)"
    if ($RunNow -eq 'y') {
        Start-ScheduledTask -TaskName $TaskName -TaskPath $TaskFolder
        Write-Host "Task triggered. Check backup_log.txt for progress." -ForegroundColor Yellow
    }
} catch {
    Write-Error "Failed to register task. Ensure you are running PowerShell as Administrator."
    Write-Error $_.Exception.Message
}