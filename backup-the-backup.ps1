<#
.SYNOPSIS
    Performs an incremental backup based on a JSON configuration file.
    
.DESCRIPTION
    Reads source/destination pairs from config.json and uses Robocopy 
    with the /XO flag to sync only newer files. Returns exit code 1 on
    script errors and passes through Robocopy failure codes (>=8).
    The log file is cleared at the start of each session.
#>

# --- Setup Logging ---
$LogFile = Join-Path $PSScriptRoot "backup_log.txt"

# Delete the log file if it exists to start fresh
if (Test-Path $LogFile) {
    Remove-Item $LogFile -Force
}

function Write-Log {
    param (
        [Parameter(Mandatory = $true)]
        [string]$Message,
        [Parameter(Mandatory = $false)]
        [ValidateSet("INFO", "WARN", "ERROR")]
        [string]$Level = "INFO"
    )
    $Timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $FormattedMessage = "[$Timestamp] [$Level] $Message"
    
    # Output to console with colors
    $Color = switch ($Level) {
        "WARN" { "Yellow" }
        "ERROR" { "Red" }
        default { "Gray" }
    }
    Write-Host $FormattedMessage -ForegroundColor $Color
    
    # Append to log file
    $FormattedMessage | Out-File -FilePath $LogFile -Append -Encoding utf8
}

Write-Log "--------------------------------------------------"
Write-Log "Starting backup session..."

# --- Configuration ---
$ConfigFile = Join-Path $PSScriptRoot "config.json"
$GlobalError = $false

if (-not (Test-Path $ConfigFile)) {
    Write-Log "Configuration file not found at $ConfigFile" -Level "ERROR"
    exit 1
}

# Read and parse the JSON
try {
    $Config = Get-Content -Raw $ConfigFile -ErrorAction Stop | ConvertFrom-Json
}
catch {
    Write-Log "Failed to parse JSON config: $($_.Exception.Message)" -Level "ERROR"
    exit 1
}

# Robocopy Options
$Options = @("/E", "/XO", "/Z", "/MT:8", "/R:3", "/W:5", "/NP", "/TS", "/FP")

foreach ($Job in $Config.SyncJobs) {
    Write-Log "Processing Job: $($Job.SourceName) ($($Job.SourcePath) -> $($Job.DestinationPath))"
    
    # Check if Source exists - MUST exist or it is an error
    if (-not (Test-Path $Job.SourcePath)) {
        Write-Log "Source path not found: $($Job.SourcePath)" -Level "ERROR"
        $GlobalError = $true
        continue 
    }

    # Ensure Destination exists
    try {
        if (-not (Test-Path $Job.DestinationPath)) {
            New-Item -ItemType Directory -Path $Job.DestinationPath -Force | Out-Null
        }
    }
    catch {
        Write-Log "Could not create or access destination: $($Job.DestinationPath)" -Level "ERROR"
        $GlobalError = $true
        continue
    }
    
    # Build Robocopy Options for this specific job
    $JobOptions = @($Options)
    if ($null -ne $Job.ExcludeDirs) {
        $JobOptions += "/XD"
        $JobOptions += $Job.ExcludeDirs
    }
    if ($null -ne $Job.ExcludeFiles) {
        $JobOptions += "/XF"
        $JobOptions += $Job.ExcludeFiles
    }

    # Execute Robocopy
    robocopy $Job.SourcePath $Job.DestinationPath $JobOptions | Out-File -FilePath $LogFile -Append -Encoding utf8
    
    $LastExit = $LASTEXITCODE
    if ($LastExit -ge 8) {
        Write-Log "Robocopy failed for job '$($Job.SourceName)' with exit code $LastExit" -Level "ERROR"
        $GlobalError = $true
    }
    else {
        Write-Log "Job '$($Job.SourceName)' finished with exit code $LastExit (Success)."
    }
}

# Final Exit Logic
if ($GlobalError) {
    Write-Log "Backup completed with one or more errors." -Level "ERROR"
    Write-Log "Session ended.`n"
    exit 1
}
else {
    Write-Log "All backup jobs completed successfully."
    Write-Log "Session ended.`n"
    exit 0
}