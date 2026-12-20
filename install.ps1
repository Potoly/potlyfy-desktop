# Potlyfy Native - Windows Installer Script
$ErrorActionPreference = 'Stop'

$installDir = Join-Path $env:LOCALAPPDATA 'PotlyfyNative'
Write-Host "Installing Potlyfy Native to $installDir ..." -ForegroundColor Cyan

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw 'Git is required. Install it from https://git-scm.com/download/win'
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js (18+) is required. Install it from https://nodejs.org/'
}

if (Test-Path (Join-Path $installDir '.git')) {
  Write-Host 'Updating existing installation...' -ForegroundColor Yellow
  git -C $installDir pull --ff-only origin main
} else {
  if (Test-Path $installDir) { Remove-Item -Recurse -Force $installDir }
  git clone https://github.com/Potoly/potlyfy-desktop.git $installDir
}

Push-Location $installDir
try {
  Write-Host 'Installing dependencies...' -ForegroundColor Cyan
  npm.cmd install --no-audit --no-fund
  $electronExe = Join-Path $installDir 'node_modules\electron\dist\electron.exe'
  if (-not (Test-Path $electronExe)) {
    Write-Host 'Downloading Electron runtime...' -ForegroundColor Cyan
    node (Join-Path $installDir 'node_modules\electron\install.js')
  }
  Write-Host 'Building app...' -ForegroundColor Cyan
  npm.cmd run build
} finally {
  Pop-Location
}

# Create Desktop shortcut
$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktop 'Potlyfy Native.lnk'
$sh = New-Object -ComObject WScript.Shell
$sc = $sh.CreateShortcut($shortcutPath)
$sc.TargetPath = Join-Path $installDir 'node_modules\electron\dist\electron.exe'
$sc.Arguments = '.'
$sc.WorkingDirectory = $installDir
$sc.IconLocation = (Join-Path $installDir 'assets\Potlyfy-Red.ico') + ',0'
$sc.Description = 'Potlyfy Native'
$sc.Save()

Write-Host 'Potlyfy Native installed successfully!' -ForegroundColor Green
Write-Host "Desktop shortcut created: $shortcutPath" -ForegroundColor Green
Start-Process -FilePath $sc.TargetPath -ArgumentList '.' -WorkingDirectory $installDir
