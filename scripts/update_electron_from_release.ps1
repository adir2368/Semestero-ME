$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $PSScriptRoot
$ZipUrl = "https://github.com/adir2368/Semestero-ME/releases/latest/download/Semestero-ME-Windows-x64.zip"
$TempZip = Join-Path $env:TEMP "Semestero-ME-Windows-x64.zip"
$DistDir = Join-Path $RepoDir "dist"

Write-Host "Downloading latest Electron Windows x64 build from GitHub Releases..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $ZipUrl -OutFile $TempZip -UseBasicParsing

# Closes it completely, also when only the icon by the clock is left. It saves first, so it is stopped by force only if that fails
$Names = "Semestero ME", "Semestero-ME"
$Running = Get-Process -Name $Names -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
if ($Running) {
    Write-Host "Closing Semestero ME..." -ForegroundColor Cyan
    $Quit = Start-Process -FilePath $Running.Path -ArgumentList "--quit" -PassThru
    [void]$Quit.WaitForExit(25000)
    # Versions up to 4.0.0 don't know --quit: they show the window, and closing that one closes them
    $Left = Get-Process -Name $Names -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
    if ($Left) { $Left | ForEach-Object { [void]$_.CloseMainWindow() }; Start-Sleep -Seconds 5 }
}
Stop-Process -Name ($Names + "electron") -Force -ErrorAction SilentlyContinue

if (-not (Test-Path $DistDir)) { New-Item -ItemType Directory -Path $DistDir | Out-Null }
$TargetDir = Join-Path $DistDir "Semestero ME-win32-x64"
if (Test-Path $TargetDir) { Remove-Item -Recurse -Force $TargetDir }

Write-Host "Extracting to $DistDir..." -ForegroundColor Cyan
Expand-Archive -Path $TempZip -DestinationPath $DistDir -Force
Copy-Item -Path (Join-Path $TargetDir "Semestero ME.exe") -Destination (Join-Path $RepoDir "Semestero-ME.exe") -Force
Remove-Item -Path $TempZip -Force -ErrorAction SilentlyContinue

Write-Host "Electron desktop app updated successfully!" -ForegroundColor Green
