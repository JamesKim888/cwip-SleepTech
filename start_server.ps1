# Windows 단일 포트(7000) 즉시 실행 스크립트 (portal.esgmi.com:7000 / localhost:7000)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Test-Path "$root\.env")) {
    Copy-Item "$root\.env.example" "$root\.env"
}

$port = 7000
Get-Content "$root\.env" | ForEach-Object {
    if ($_ -match '^APP_PORT=(\d+)') {
        $port = [int]$Matches[1]
    }
}

Write-Host "Starting SleepTech Portal on 0.0.0.0:$port (http://portal.esgmi.com:$port)..." -ForegroundColor Cyan
Set-Location "$root\backend"
& ".\.venv\Scripts\uvicorn.exe" app.main:app --host 0.0.0.0 --port $port
