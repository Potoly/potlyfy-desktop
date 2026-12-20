# Potlyfy Desktop - Configuration & Upgrade Helper
# Invoked by Potlyfy-Setup.exe after copying application files.
# Preserves existing login, cookies, session data, and user preferences in %APPDATA%\YouTube Music.

param(
    [Parameter(Mandatory = $true)]
    [string]$InstallDir
)

$ErrorActionPreference = 'Stop'
$Utf8NoBom  = [Text.UTF8Encoding]::new($false)
$AppDataDir = Join-Path $env:APPDATA 'YouTube Music'
$ConfigPath = Join-Path $AppDataDir 'config.json'
$CssPath    = Join-Path $InstallDir 'Potlyfy-2.css'

if (-not (Test-Path -LiteralPath $AppDataDir)) {
    New-Item -ItemType Directory -Path $AppDataDir -Force | Out-Null
}

function Set-Prop($obj, [string]$name, $value) {
    $obj | Add-Member -NotePropertyName $name -NotePropertyValue $value -Force
}

function Set-PluginFlag($pluginsObj, [string]$pluginName, [hashtable]$props) {
    if (-not ($pluginsObj.PSObject.Properties.Name -contains $pluginName)) {
        Set-Prop $pluginsObj $pluginName ([pscustomobject]$props)
    } else {
        foreach ($k in $props.Keys) {
            Set-Prop $pluginsObj.$pluginName $k $props[$k]
        }
    }
}

$cfg = $null
if (Test-Path -LiteralPath $ConfigPath) {
    # Back up existing config once per update run (safe overwrite of previous .bak)
    try {
        Copy-Item -LiteralPath $ConfigPath -Destination "$ConfigPath.potlyfy.bak" -Force
    } catch { }
    try {
        $cfg = [IO.File]::ReadAllText($ConfigPath, $Utf8NoBom) | ConvertFrom-Json
    } catch {
        $cfg = $null
    }
}

$isFreshConfig = ($null -eq $cfg)
if ($isFreshConfig) {
    $uiLang = if ([Globalization.CultureInfo]::CurrentUICulture.Name -like 'pt*') { 'pt-BR' } else { 'en' }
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
            themes = @($CssPath)
            language = $uiLang
            potlyfyLinearVolumeV1 = $true
            potlyfyLinearVolumeV2 = $true
        }
        plugins = [pscustomobject]@{}
    }
}

if (-not $cfg.options) { Set-Prop $cfg 'options' ([pscustomobject]@{}) }
if (-not $cfg.plugins) { Set-Prop $cfg 'plugins' ([pscustomobject]@{}) }

# Preserve any other custom themes the user added while ensuring Potlyfy-2.css is active
$themes = @()
if ($cfg.options.PSObject.Properties.Name -contains 'themes' -and $cfg.options.themes) {
    foreach ($t in @($cfg.options.themes)) {
        if ($t -and ($t -notlike '*Potlyfy-2.css')) {
            $themes += $t
        }
    }
}
$themes = @($CssPath) + $themes
Set-Prop $cfg.options 'themes' $themes

# Enforce Potlyfy-required options without overwriting unrelated user preferences (e.g. language, proxy, tray)
Set-Prop $cfg.options 'removeUpgradeButton' $true
Set-Prop $cfg.options 'autoUpdates' $false
Set-Prop $cfg.options 'disableHardwareAcceleration' $false
Set-Prop $cfg.options 'potlyfyLinearVolumeV1' $true
Set-Prop $cfg.options 'potlyfyLinearVolumeV2' $true

# Disable plugins that conflict with Potlyfy visuals/volume; enable 1% linear precise volume
Set-PluginFlag $cfg.plugins 'exponential-volume' @{ enabled = $false }
Set-PluginFlag $cfg.plugins 'precise-volume'     @{ enabled = $true; steps = 1; arrowsShortcut = $true }
Set-PluginFlag $cfg.plugins 'ambient-mode'       @{ enabled = $false }
Set-PluginFlag $cfg.plugins 'blur-nav-bar'       @{ enabled = $false }
Set-PluginFlag $cfg.plugins 'video-toggle'       @{ enabled = $false }

$json = ConvertTo-Json -InputObject $cfg -Depth 30
$tmpCfg = "$ConfigPath.tmp"
[IO.File]::WriteAllText($tmpCfg, $json, $Utf8NoBom)
Move-Item -LiteralPath $tmpCfg -Destination $ConfigPath -Force
