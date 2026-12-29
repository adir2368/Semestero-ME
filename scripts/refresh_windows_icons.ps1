# Windows keeps copies of icons by file path. The app has the same path in every version, so after an update the taskbar can go on
# showing the old icon. This tells Windows to read them again. It closes nothing, deletes nothing and changes no shortcut.
param([Parameter(Mandatory = $true)][string]$Exe)
$ErrorActionPreference = "Stop"

Add-Type -Namespace Semestero -Name Shell -MemberDefinition @'
[DllImport("shell32.dll", CharSet = CharSet.Unicode)]
public static extern void SHChangeNotify(int eventId, uint flags, string item1, IntPtr item2);
[DllImport("shell32.dll", EntryPoint = "SHChangeNotify")]
public static extern void SHChangeNotifyAll(int eventId, uint flags, IntPtr item1, IntPtr item2);
'@
$UpdateItem = 0x00002000; $AssocChanged = 0x08000000
$PathAndFlush = 0x0005 -bor 0x1000 # the item is a path; come back when Windows has handled it

$Folders = @(
    (Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
    [Environment]::GetFolderPath("Programs"),
    [Environment]::GetFolderPath("Desktop")
)
$Shell = New-Object -ComObject WScript.Shell
$Items = @($Exe)
foreach ($Link in Get-ChildItem -Path $Folders -Filter "*.lnk" -ErrorAction SilentlyContinue) {
    $Shortcut = $Shell.CreateShortcut($Link.FullName) # only opens it: nothing is written without Save()
    if ($Shortcut.TargetPath -ne $Exe) { continue }
    $Items += $Link.FullName
    $Icon = ($Shortcut.IconLocation -replace ",-?\d+$", "")
    if ($Icon) { $Items += $Icon }
}
foreach ($Item in $Items | Select-Object -Unique) { [Semestero.Shell]::SHChangeNotify($UpdateItem, $PathAndFlush, $Item, [IntPtr]::Zero) }
[Semestero.Shell]::SHChangeNotifyAll($AssocChanged, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)
$Refresh = Join-Path $env:SystemRoot "System32\ie4uinit.exe"
if (Test-Path $Refresh) { Start-Process -FilePath $Refresh -ArgumentList "-show" -Wait -WindowStyle Hidden }
Write-Host "Windows was asked to show the new icon. If the taskbar still has the old one, sign out of Windows and in again."
