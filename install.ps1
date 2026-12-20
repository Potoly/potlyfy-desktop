# Potlyfy Desktop — Instalador Oficial de 1 Comando (Windows 10/11)
# Uso no CMD:
#   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/Potoly/potlyfy-desktop/main/install.ps1 | iex"

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo       = 'Potoly/potlyfy-desktop'
$ZipUrl     = "https://github.com/$Repo/releases/latest/download/Potlyfy-Desktop-v1.0.0-portable.zip"
$InstallDir = Join-Path $env:LOCALAPPDATA 'Potlyfy-Desktop'
$TempZip    = Join-Path $env:TEMP ('Potlyfy-Desktop-' + [guid]::NewGuid().ToString('N') + '.zip')
$StageDir   = Join-Path $env:TEMP ('Potlyfy-Stage-' + [guid]::NewGuid().ToString('N'))
$AppDataDir = Join-Path $env:APPDATA 'YouTube Music'
$ConfigPath = Join-Path $AppDataDir 'config.json'
$Utf8NoBom  = [Text.UTF8Encoding]::new($false)

Write-Host ''
Write-Host '=============================================' -ForegroundColor Cyan
Write-Host '        Instalador Potlyfy Desktop           ' -ForegroundColor Cyan
Write-Host '=============================================' -ForegroundColor Cyan
Write-Host ''

# 1. Fechar instancias abertas
$running = Get-Process -Name 'YouTube Music' -ErrorAction SilentlyContinue
if ($running) {
    Write-Host '[1/5] Fechando instancias abertas do app...' -ForegroundColor Yellow
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
} else {
    Write-Host '[1/5] Verificando processos...' -ForegroundColor Gray
}

try {
    # 2. Baixar pacote oficial
    Write-Host '[2/5] Baixando Potlyfy Desktop (aguarde alguns segundos)...' -ForegroundColor Cyan
    $downloaded = $false
    if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
        & curl.exe -fL --retry 3 --retry-delay 2 --progress-bar $ZipUrl -o $TempZip
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $TempZip) -and ((Get-Item -LiteralPath $TempZip).Length -gt 10MB)) {
            $downloaded = $true
        }
    }
    if (-not $downloaded) {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $ZipUrl -OutFile $TempZip -UseBasicParsing
    }

    if (-not (Test-Path -LiteralPath $TempZip) -or ((Get-Item -LiteralPath $TempZip).Length -lt 10MB)) {
        throw 'Download incompleto do pacote Potlyfy-Desktop.zip.'
    }

    # 3. Extrair para pasta temporaria e mover para %LOCALAPPDATA%\Potlyfy-Desktop
    Write-Host '[3/5] Extraindo arquivos...' -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

    $extracted = $false
    if (Get-Command tar.exe -ErrorAction SilentlyContinue) {
        & tar.exe -xf $TempZip -C $StageDir
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath (Join-Path $StageDir 'YouTube Music.exe'))) {
            $extracted = $true
        }
    }
    if (-not $extracted) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($TempZip, $StageDir)
    }

    if (-not (Test-Path -LiteralPath (Join-Path $StageDir 'YouTube Music.exe'))) {
        throw 'Arquivo YouTube Music.exe nao encontrado no pacote extraido.'
    }

    if (Test-Path -LiteralPath $InstallDir) {
        Remove-Item -LiteralPath $InstallDir -Recurse -Force
    }
    Move-Item -LiteralPath $StageDir -Destination $InstallDir -Force

    # 4. Configurar %APPDATA%\YouTube Music\config.json identico ao Potlyfy
    Write-Host '[4/5] Aplicando configuracoes One UI + Liquid Glass...' -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $AppDataDir -Force | Out-Null

    $cssPath = Join-Path $InstallDir 'Potlyfy-2.css'
    $cfg = $null
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $cfg = [IO.File]::ReadAllText($ConfigPath, $Utf8NoBom) | ConvertFrom-Json
        } catch {
            $cfg = $null
        }
    }
    if ($null -eq $cfg) {
        $cfg = [pscustomobject]@{
            'window-maximized' = $true
            options = [pscustomobject]@{
                tray = $false
                appVisible = $true
                autoUpdates = $false
                alwaysOnTop = $false
                hideMenu = $false
                hideMenuWarned = $false
                startAtLogin = $false
                disableHardwareAcceleration = $false
                removeUpgradeButton = $true
                restartOnConfigChanges = $false
                trayClickPlayPause = $false
                autoResetAppCache = $false
                resumeOnStart = $true
                likeButtons = ''
                proxy = ''
                startingPage = ''
                overrideUserAgent = $false
                usePodcastParticipantAsArtist = $false
                themes = @($cssPath)
                language = 'pt-BR'
                potlyfyLinearVolumeV1 = $true
                potlyfyLinearVolumeV2 = $true
            }
            plugins = [pscustomobject]@{}
        }
    }

    function Set-Prop($obj, [string]$name, $value) {
        $obj | Add-Member -NotePropertyName $name -NotePropertyValue $value -Force
    }

    if (-not $cfg.options) { Set-Prop $cfg 'options' ([pscustomobject]@{}) }
    if (-not $cfg.plugins) { Set-Prop $cfg 'plugins' ([pscustomobject]@{}) }

    Set-Prop $cfg.options 'themes' @($cssPath)
    Set-Prop $cfg.options 'removeUpgradeButton' $true
    Set-Prop $cfg.options 'autoUpdates' $false
    Set-Prop $cfg.options 'disableHardwareAcceleration' $false
    Set-Prop $cfg.options 'language' 'pt-BR'
    Set-Prop $cfg.options 'potlyfyLinearVolumeV1' $true
    Set-Prop $cfg.options 'potlyfyLinearVolumeV2' $true

    function Set-PluginFlag($pluginsObj, [string]$pluginName, [hashtable]$props) {
        if (-not ($pluginsObj.PSObject.Properties.Name -contains $pluginName)) {
            Set-Prop $pluginsObj $pluginName ([pscustomobject]$props)
        } else {
            foreach ($k in $props.Keys) {
                Set-Prop $pluginsObj.$pluginName $k $props[$k]
            }
        }
    }

    Set-PluginFlag $cfg.plugins 'exponential-volume' @{ enabled = $false }
    Set-PluginFlag $cfg.plugins 'precise-volume'     @{ enabled = $true; steps = 1; arrowsShortcut = $true }
    Set-PluginFlag $cfg.plugins 'ambient-mode'       @{ enabled = $false }
    Set-PluginFlag $cfg.plugins 'blur-nav-bar'       @{ enabled = $false }
    Set-PluginFlag $cfg.plugins 'video-toggle'       @{ enabled = $false }

    $json = ConvertTo-Json -InputObject $cfg -Depth 30
    $tmpCfg = "$ConfigPath.tmp"
    [IO.File]::WriteAllText($tmpCfg, $json, $Utf8NoBom)
    Move-Item -LiteralPath $tmpCfg -Destination $ConfigPath -Force

    # 5. Criar atalhos com icone personalizado do Potlyfy
    Write-Host '[5/5] Criando atalhos na Area de Trabalho e Menu Iniciar...' -ForegroundColor Cyan
    $exePath = Join-Path $InstallDir 'YouTube Music.exe'
    $icoPath = Join-Path $InstallDir 'Potlyfy.ico'
    $wsh = New-Object -ComObject WScript.Shell

    $desktopDir   = [Environment]::GetFolderPath('Desktop')
    $startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'

    foreach ($lnkPath in @(
        (Join-Path $desktopDir 'Potlyfy.lnk'),
        (Join-Path $startMenuDir 'Potlyfy.lnk')
    )) {
        try {
            $sc = $wsh.CreateShortcut($lnkPath)
            $sc.TargetPath = $exePath
            $sc.WorkingDirectory = $InstallDir
            $sc.Description = 'Potlyfy Desktop'
            if (Test-Path -LiteralPath $icoPath) {
                $sc.IconLocation = "$icoPath,0"
            }
            $sc.Save()
        } catch {
            Write-Warning "Nao foi possivel criar atalho em ${lnkPath}: $_"
        }
    }

    Write-Host ''
    Write-Host 'Potlyfy Desktop instalado com sucesso!' -ForegroundColor Green
    Write-Host "Pasta: $InstallDir" -ForegroundColor Gray
    Write-Host 'Abrindo o aplicativo...' -ForegroundColor Cyan
    Write-Host ''
    Start-Process -FilePath $exePath -WorkingDirectory $InstallDir
} finally {
    if (Test-Path -LiteralPath $TempZip)  { Remove-Item -LiteralPath $TempZip  -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $StageDir) { Remove-Item -LiteralPath $StageDir -Recurse -Force -ErrorAction SilentlyContinue }
}
