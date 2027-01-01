# Installs the finished package for the current user and proves that it works: shortcuts, version,
# a responding window, an upgrade that keeps the scan history, and a clean removal.
param([string]$Setup)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Setup) {
  $found = @(Get-ChildItem (Join-Path $root "target") -Recurse -Filter "*-setup.exe" | Where-Object FullName -Match "bundle[\\/]nsis")
  if ($found.Count -ne 1) { throw "Expected one installer, found $($found.Count)" }
  $Setup = $found[0].FullName
}
function Check([bool]$ok, [string]$what) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok   $what" }
function Running { @(Get-Process -Name "DiskVerse", "diskverse" -ErrorAction SilentlyContinue) }
function Install { $p = Start-Process $Setup -ArgumentList "/S" -Wait -PassThru; Check ($p.ExitCode -eq 0) "the installer finishes (exit $($p.ExitCode))" }
function Launch {
  $app = Start-Process $exe -PassThru
  foreach ($i in 1..60) {
    Start-Sleep -Seconds 1; $app.Refresh()
    if ($app.HasExited) { throw "DiskVerse ended early with $($app.ExitCode)" }
    if ($app.MainWindowHandle -ne 0 -and $app.Responding) { break }
  }
  Check ($app.MainWindowHandle -ne 0) "a window opens"
  Check ($app.MainWindowTitle -eq "DiskVerse") "its title is DiskVerse"
  Start-Sleep -Seconds 5; $app.Refresh()
  Check (-not $app.HasExited -and $app.Responding) "it keeps responding"
  $app
}
function Close($app) {
  [void]$app.CloseMainWindow()
  foreach ($i in 1..30) { if ((Running).Count -eq 0) { break }; Start-Sleep -Milliseconds 500 }
  Check ((Running).Count -eq 0) "closing the window ends the program"
}

$version = (Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json).version
Check ((Split-Path -Leaf $Setup) -eq "DiskVerse_${version}_x64-setup.exe") "the file name carries the version $version"
Check ((Get-Item $Setup).Length -gt 1MB) "the installer has contents"
$dir = Join-Path $env:LOCALAPPDATA "DiskVerse"
$data = Join-Path $env:LOCALAPPDATA "app.diskverse.desktop"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DiskVerse"
Check (-not (Test-Path $data)) "no data from an earlier run"

Install
$exe = Get-ChildItem $dir -Filter "*.exe" | Where-Object Name -NotMatch "uninstall" | Select-Object -First 1 -ExpandProperty FullName
Check ([bool]$exe) "the program is in the folder of this account"
$info = (Get-Item $exe).VersionInfo
Check ($info.ProductName -eq "DiskVerse") "the product name is DiskVerse"
Check ($info.ProductVersion -like "$version*") "the product version is $version"
Add-Type -AssemblyName System.Drawing
Check ([System.Drawing.Icon]::ExtractAssociatedIcon($exe).Width -gt 0) "it has an icon"
$reg = Get-ItemProperty $key
Check ($reg.DisplayName -eq "DiskVerse" -and $reg.DisplayVersion -eq $version) "Installed apps lists DiskVerse $version"
Check ($reg.Publisher -eq "Loganth P") "the publisher is named"
$menu = @(Get-ChildItem (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs") -Recurse -Filter "DiskVerse.lnk")
Check ($menu.Count -eq 1) "there is one Start menu shortcut"
$to = (New-Object -ComObject WScript.Shell).CreateShortcut($menu[0].FullName).TargetPath
Check ($to -eq $exe) "the shortcut starts the installed program"

Close (Launch)
$db = Join-Path $data "diskverse.db"
Check (Test-Path $db) "the history database exists"
$marker = Join-Path $data "kept-by-upgrade.txt"
Set-Content $marker "1"

Install
Check ((Test-Path $db) -and (Test-Path $marker)) "installing again keeps the history"
Close (Launch)

Start-Process (Join-Path $dir "uninstall.exe") -ArgumentList "/S" -Wait
foreach ($i in 1..30) { if (-not (Test-Path $exe)) { break }; Start-Sleep -Seconds 1 }
Check (-not (Test-Path $exe)) "removing takes the program away"
Check (-not (Test-Path $key)) "and its entry in Installed apps"
Check (@(Get-ChildItem (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs") -Recurse -Filter "DiskVerse.lnk").Count -eq 0) "and the shortcut"
Check (Test-Path $db) "the history stays unless the user ticks the box to delete it"
Write-Host "`nInstaller verified: $Setup"
