# Backup the Backup

A lightweight Windows desktop utility (Tauri v2 + React + TypeScript) for incremental folder synchronization, scheduling, and system tray operation. Built to replace standalone PowerShell/Robocopy scripts with a clean GUI and single executable.

## Features

- **Sync Job Management:** Add, edit, enable/disable, reorder (`#1`, `#2`, ...), and delete source/destination folder sync jobs with native folder pickers.
- **Robocopy Engine:** Uses Windows `robocopy` (`/E /XO /Z /MT:8 /R:3 /W:5 /NP /TS /FP`) with `ExcludeDirs` (`/XD`) and `ExcludeFiles` (`/XF`) and hidden console execution (`CREATE_NO_WINDOW`).
- **Live Output & Cancel:** Streams real-time logs to the UI with mid-run cancellation support and persistent run history (last 25 runs).
- **Windows Task Scheduler Integration:** Register, update, or remove a daily `\CloudBackup\CloudBackupTask` task running `--run-backup` silently in the background.
- **System Tray & Notifications:** Minimize to tray on close, optional start-with-Windows (`--minimized`), quick tray actions (**Open**, **Run Backup Now**, **Quit**), and Windows toast notifications on completion or error.
- **Config Compatibility:** Auto-imports existing `config.json` files and supports manual Import/Export.

## Development

```bash
npm install
npm run tauri dev
```

## Build

```bash
npm run tauri build
```

Outputs are generated in `src-tauri/target/release/`:
- `backup-the-backup.exe`
- `bundle/nsis/Backup the Backup_<version>_x64-setup.exe`
- `bundle/msi/Backup the Backup_<version>_x64_en-US.msi`

## License

[MIT](LICENSE)
