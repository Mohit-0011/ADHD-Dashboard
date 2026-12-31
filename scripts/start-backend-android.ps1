param([switch]$Lan)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Allow Capacitor Android WebView origin (https://localhost) against common local backend.
$env:CORS_ALLOWED_ORIGINS = "http://127.0.0.1:8765,http://localhost:8765,https://localhost,capacitor://localhost"
$env:PORT = "8765"

if ($Lan) {
  $env:HOST = "0.0.0.0"
  Write-Host "Starting Life OS common backend on LAN: http://192.168.1.3:8765 (allow Private TCP 8765 in firewall if using physical phone)."
} else {
  $env:HOST = "127.0.0.1"
  $adb = "C:\Android\Sdk\platform-tools\adb.exe"
  if (-not (Test-Path $adb)) { $adb = "C:\Android\platform-tools\adb.exe" }
  if (Test-Path $adb) {
    & $adb reverse tcp:8765 tcp:8765 2>$null | Out-Null
    Write-Host "Configured adb reverse tcp:8765 tcp:8765 (Android emulator/USB -> http://127.0.0.1:8765)."
  }
  Write-Host "Starting Life OS common backend on http://127.0.0.1:8765"
}

python server.py
