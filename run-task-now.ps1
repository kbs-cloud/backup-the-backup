# Simple script to trigger the scheduled task manually
$TaskName = "CloudBackupTask"
$TaskFolder = "\CloudBackup\"

try {
    Write-Host "Checking for existing task..." -NoNewline
    $Task = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskFolder -ErrorAction Stop
    Write-Host " Found." -ForegroundColor Green
    
    Write-Host "Starting backup task..." -ForegroundColor Cyan
    Start-ScheduledTask -TaskName $TaskName -TaskPath $TaskFolder
    Write-Host "The backup is now running silently in the background." -ForegroundColor Yellow
} catch {
    Write-Error "Could not find or start the task. Ensure you have run 'setup_backup_task.ps1' first."
}

# Keep window open for 2 seconds to see the status
Start-Sleep -Seconds 2