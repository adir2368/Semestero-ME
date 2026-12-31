# Updates the desktop app in dist/ to the latest release. The app is replaced only once the new one is downloaded, checked and unpacked.
# If something fails before that, the installed app stays as it is. An app that was running is opened again at the end: in a window, or as the icon by the clock. The replaced version stays next to it as "<folder>.old".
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

# GitHub answers only 60 questions an hour per internet address when nobody is signed in. So the signed-in "gh" asks if it is there
function Get-LatestRelease {
    $Path = "repos/adir2368/Semestero-ME/releases/latest"
    if (Get-Command gh -ErrorAction SilentlyContinue) {
        $ErrorActionPreference = "Continue" # only in this function: otherwise Windows PowerShell stops at any message from gh
        $Json = gh api --hostname github.com $Path --jq "{tag_name, assets: [.assets[] | {name, digest, browser_download_url}]}" 2>$null
        if ($LASTEXITCODE -eq 0 -and $Json) { return ($Json | Out-String | ConvertFrom-Json) }
        Write-Host "gh gives no answer (is it signed in?). Asking GitHub without it..."
    }
    try { return Invoke-RestMethod -Uri "https://api.github.com/$Path" -UseBasicParsing -ErrorAction Stop } catch {
        $Response = $_.Exception.Response
        if (-not $Response -or [int]$Response.StatusCode -notin 403, 429) { throw }
        $Headers = @{}
        foreach ($Name in "X-RateLimit-Remaining", "X-RateLimit-Reset", "Retry-After") {
            # Windows PowerShell and PowerShell 7 keep the headers in different kinds of lists
            $Headers[$Name] = if ($Response.Headers -is [Net.WebHeaderCollection]) { $Response.Headers[$Name] } else { try { @($Response.Headers.GetValues($Name))[0] } catch { $null } }
        }
        $Again = if ($Headers["Retry-After"] -match "^\d+$") { (Get-Date).AddSeconds([int]$Headers["Retry-After"]) }
            elseif ($Headers["X-RateLimit-Remaining"] -eq "0" -and $Headers["X-RateLimit-Reset"] -match "^\d+$") { [DateTimeOffset]::FromUnixTimeSeconds([long]$Headers["X-RateLimit-Reset"]).LocalDateTime }
        if (-not $Again) { throw }
        throw "GitHub's limit for this internet address is used up. Try again after $($Again.AddMinutes(1).ToString('HH:mm')), or sign in with 'gh auth login' and run this again now."
    }
}

if (-not (Test-Path $DistDir)) { New-Item -ItemType Directory -Path $DistDir | Out-Null }
$WorkDir = Join-Path $DistDir ("new-" + [Guid]::NewGuid().ToString("N").Substring(0, 6)) # on the same drive as the app, so the swap is only a rename. Short, because Windows limits the length of a path
New-Item -ItemType Directory -Path $WorkDir | Out-Null
$OpenAgain = $null # "window" or "clock", once this script closes a running app

try {
    $Release = Get-LatestRelease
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
        $OpenAgain = if (Get-Process -Name $Names -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) { "window" } else { "clock" }
        $Quit = Start-Process -FilePath $Running.Path -ArgumentList "--quit" -PassThru
        [void]$Quit.WaitForExit(25000)
        # Versions up to 4.0.0 don't know --quit: they show the window, and closing that one closes them
        Get-Process -Name $Names -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }
        $Until = (Get-Date).AddSeconds(10)
        while ((Get-Process -Name $Names -ErrorAction SilentlyContinue) -and (Get-Date) -lt $Until) { Start-Sleep -Milliseconds 300 }
    }
    if (Get-Process -Name $Names -ErrorAction SilentlyContinue) { throw "Semestero ME is still running. Open it and close it completely, or, if no window or icon by the clock shows, end it in the Task Manager. Then run this again." }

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
    $Exe = Join-Path $TargetDir "Semestero ME.exe"
    if ($OpenAgain -and (Test-Path $Exe) -and -not (Get-Process -Name $Names -ErrorAction SilentlyContinue)) {
        try { if ($OpenAgain -eq "clock") { Start-Process -FilePath $Exe -ArgumentList "--by-the-clock" } else { Start-Process -FilePath $Exe } } catch { Write-Host "Semestero ME was not opened again: $($_.Exception.Message)" }
    }
}
exit 0 # otherwise the last answer of gh would be the result
