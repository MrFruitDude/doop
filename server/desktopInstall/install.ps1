# Installs the Doop desktop app that __DOOP_SERVER__ releases, on Windows:
#
#   irm __DOOP_SERVER__/install.ps1 | iex
#
# A per-user install, so it needs no administrator. The app opens that server and updates itself from its
# releases, so this runs once. Served by server/desktopDownloads.ts, which fills in the server's address.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$server = '__DOOP_SERVER__'

if (-not [Environment]::Is64BitOperatingSystem) { throw 'Doop for Windows is built for x64 only.' }

$setup = Join-Path ([IO.Path]::GetTempPath()) "doop-setup-$([guid]::NewGuid()).exe"
try {
  Write-Host 'Downloading Doop...'
  Invoke-WebRequest -UseBasicParsing -Uri "$server/download/windows" -OutFile $setup

  # the app, wherever an earlier install put it (its file is doop.exe or doop-desktop.exe)
  $dirs = @((Join-Path $env:LOCALAPPDATA 'doop'), (Join-Path $env:ProgramFiles 'doop'))
  Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $path = $_.Path; $path -and ($dirs | Where-Object { $path.StartsWith("$_\", 'OrdinalIgnoreCase') })
  } | ForEach-Object {
    Write-Host 'Closing the running Doop app...'
    $_.CloseMainWindow() | Out-Null
    if (-not $_.WaitForExit(15000)) { $_.Kill() }
  }

  Write-Host 'Installing...'
  # the NSIS installer Tauri builds: /S is silent, per user unless the app was installed for everyone before
  $run = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
  if ($run.ExitCode -ne 0) { throw "the installer exited with code $($run.ExitCode)" }
} finally {
  Remove-Item $setup -Force -ErrorAction SilentlyContinue
}

# where the installer put it: per user, or for everyone if an earlier install was
$exe = $dirs | Where-Object { Test-Path $_ } | ForEach-Object {
  Get-ChildItem -Path $_ -Filter '*.exe' | Where-Object { $_.Name -notmatch '^uninstall' }
} | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'the installer finished, but the app was not found' }

Write-Host "Installed $exe"
Start-Process -FilePath $exe
Write-Host 'Doop updates itself from now on.'
