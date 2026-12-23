# Build & sign a Windows release installer + latest.json for GitHub Releases
param(
  [string]$Notes = "Verbesserungen und Fehlerbehebungen",
  [string]$Repo = "julian006005-hub/planer"
)

$ErrorActionPreference = "Stop"

$KeyPath = Join-Path $env:USERPROFILE ".planer-updater\planer.key"
if (!(Test-Path $KeyPath)) {
  throw "Signierschlüssel nicht gefunden: $KeyPath"
}

$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $KeyPath -Raw).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""

# Optional: Google OAuth Build-Time-Client aus lokalem APPDATA injizieren (liegt NIE im Git-Repo!)
$googleCredsPath = Join-Path $env:APPDATA "de.planer.app\google_credentials.json"
if (Test-Path $googleCredsPath) {
  $gc = Get-Content $googleCredsPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $oauth = if ($gc.installed) { $gc.installed } else { $gc.web }
  if ($oauth.client_id -and $oauth.client_secret) {
    $env:GOOGLE_OAUTH_CLIENT_ID = $oauth.client_id
    $env:GOOGLE_OAUTH_CLIENT_SECRET = $oauth.client_secret
    Write-Host "Google OAuth Build-Time-Konfiguration geladen (1-Klick-Login aktiv)." -ForegroundColor DarkGray
  }
}

$conf = Get-Content "src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json
$version = $conf.version

Write-Host "Baue signiertes Release v$version..." -ForegroundColor Cyan
npx tauri build --bundles nsis

$nsisDir = "src-tauri/target/release/bundle/nsis"
$setupExe = Get-ChildItem $nsisDir -Filter "*-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (!$setupExe) {
  throw "Setup-Installer in $nsisDir nicht gefunden."
}

$sigPath = "$($setupExe.FullName).sig"
if (!(Test-Path $sigPath)) {
  throw "Signaturdatei nicht gefunden: $sigPath"
}

$signature = (Get-Content $sigPath -Raw).Trim()
$pubDate = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$fileName = $setupExe.Name
$downloadUrl = "https://github.com/$Repo/releases/download/v$version/$fileName"

$latest = [ordered]@{
  version   = $version
  notes     = $Notes
  pub_date  = $pubDate
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      signature = $signature
      url       = $downloadUrl
    }
  }
}

$latestPath = Join-Path $nsisDir "latest.json"
$latestJson = $latest | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($latestPath, $latestJson, [System.Text.UTF8Encoding]::new($false))

Write-Host ""
Write-Host "Fertig! Lade diese 3 Dateien in dein GitHub-Release 'v$version' hoch:" -ForegroundColor Green
Write-Host "  1. $($setupExe.FullName)"
Write-Host "  2. $sigPath"
Write-Host "  3. $latestPath"
