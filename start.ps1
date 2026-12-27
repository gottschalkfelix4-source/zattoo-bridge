[CmdletBinding()]
param(
  [switch]$Demo
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js 22 oder neuer wird benötigt: https://nodejs.org/' -ForegroundColor Red
  exit 1
}
$nodeVersion = (& node --version).Trim()
$nodeMajor = [int]($nodeVersion.TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 22) {
  Write-Host "Node.js 22 oder neuer wird benötigt (gefunden: $nodeVersion)." -ForegroundColor Red
  exit 1
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Host 'Hinweis: FFmpeg wurde nicht im PATH gefunden. Sender lassen sich erst nach Installation oder korrektem FFmpeg-Pfad in den Einstellungen abspielen.' -ForegroundColor Yellow
}

if (-not (Test-Path -LiteralPath 'node_modules')) {
  Write-Host 'Installiere Abhängigkeiten ...' -ForegroundColor Cyan
  & npm.cmd install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host 'Baue Anwendung ...' -ForegroundColor Cyan
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not (Test-Path -LiteralPath '.env')) {
  Copy-Item -LiteralPath '.env.example' -Destination '.env'
}

if ($Demo) {
  $env:TVPROXY_SOURCE = 'demo'
  Write-Host 'Starte Zattoo Bridge im Demo-Modus. Öffne danach http://localhost:<PORT> (Standard: 8300; PORT ggf. in .env oder der Umgebung).' -ForegroundColor Yellow
} else {
  Write-Host 'Starte Zattoo Bridge. Öffne danach http://localhost:<PORT> (Standard: 8300; PORT ggf. in .env oder der Umgebung).' -ForegroundColor Green
}
& npm.cmd start
exit $LASTEXITCODE
