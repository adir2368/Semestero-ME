# Updates the desktop app in dist/ to the latest release. The app is replaced only once the new one is downloaded, checked and unpacked.
# If something fails before that, the installed app stays as it is. The replaced version stays next to it as "<folder>.old".
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue" # the progress bar makes downloads very slow in Windows PowerShell
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$RepoDir = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $RepoDir "dist"
$ZipName = "Semestero-ME-Windows-x64.zip"
$AppName = "Semestero ME-win32-x64"
$TargetDir = Join-Path $DistDir $AppName
$OldDir = "$TargetDir.old"
$Names = "Semestero ME", "Semestero-ME"

if (-not (Test-Path $DistDir)) { New-Item -ItemType Directory -Path $DistDir | Out-Null }
$WorkDir = Join-Path $DistDir ("new-" + [Guid]::NewGuid().ToString("N").Substring(0, 6)) # on the same drive as the app, so the swap is only a rename. Short, because Windows limits the length of a path
New-Item -ItemType Directory -Path $WorkDir | Out-Null

try {
    $Release = Invoke-RestMethod -Uri "https://api.github.com/repos/adir2368/Semestero-ME/releases/latest" -UseBasicParsing
    $Asset = $Release.assets | Where-Object { $_.name -eq $ZipName } | Select-Object -First 1
    if (-not $Asset) { throw "Release $($Release.tag_name) has no $ZipName." }
    if ("$($Asset.digest)" -notmatch "^sha256:[0-9a-f]{64}$") { throw "GitHub gives no SHA-256 for $ZipName." }

    Write-Host "Downloading $($Release.tag_name)..." -ForegroundColor Cyan
    $Zip = Join-Path $WorkDir $ZipName
    Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $Zip -UseBasicParsing
    $Hash = (Get-FileHash -Path $Zip -Algorithm SHA256).Hash
    if ("sha256:$Hash" -ne $Asset.digest) { throw "The downloaded file does not match the release (SHA-256 $Hash)." }

    Write-Host "Unpacking..." -ForegroundColor Cyan
    Expand-Archive -Path $Zip -DestinationPath $WorkDir -Force
    $NewDir = Join-Path $WorkDir $AppName
    if (-not (Test-Path (Join-Path $NewDir "Semestero ME.exe"))) { throw "The zip does not hold the app." }

    # Closes it completely, also when only the icon by the clock is left. It saves first. It is never stopped by force
    $Running = Get-Process -Name $Names -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
    if ($Running) {
        Write-Host "Closing Semestero ME..." -ForegroundColor Cyan
        $Quit = Start-Process -FilePath $Running.Path -ArgumentList "--quit" -PassThru
        [void]$Quit.WaitForExit(25000)
        # Versions up to 4.0.0 don't know --quit: they show the window, and closing that one closes them
        Get-Process -Name $Names -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }
        $Until = (Get-Date).AddSeconds(10)
        while ((Get-Process -Name $Names -ErrorAction SilentlyContinue) -and (Get-Date) -lt $Until) { Start-Sleep -Milliseconds 300 }
    }
    if (Get-Process -Name $Names -ErrorAction SilentlyContinue) { throw "Semestero ME is still open. Close it with a right click on its icon by the clock, then run this again." }

    if (Test-Path $TargetDir) {
        if (Test-Path $OldDir) { Remove-Item -Path $OldDir -Recurse -Force }
        Move-Item -Path $TargetDir -Destination $OldDir
    }
    try { Move-Item -Path $NewDir -Destination $TargetDir } catch {
        if ((Test-Path $OldDir) -and -not (Test-Path $TargetDir)) { Move-Item -Path $OldDir -Destination $TargetDir }
        throw
    }
    Copy-Item -Path (Join-Path $TargetDir "Semestero ME.exe") -Destination (Join-Path $RepoDir "Semestero-ME.exe") -Force
    try { & (Join-Path $PSScriptRoot "refresh_windows_icons.ps1") -Exe (Join-Path $TargetDir "Semestero ME.exe") } catch { Write-Host "The icons were not refreshed: $($_.Exception.Message)" }
    Write-Host "Semestero ME is now $($Release.tag_name)." -ForegroundColor Green
    if (Test-Path $OldDir) { Write-Host "The version before it is in $OldDir" }
} catch {
    Write-Host "Not updated: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    Remove-Item -Path $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
}
