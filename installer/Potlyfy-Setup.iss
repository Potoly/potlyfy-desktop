; Potlyfy Desktop - Inno Setup 6 Installer Script
; Builds a self-contained Potlyfy-Setup.exe with all Electron & runtime dependencies included.
; Usage:
;   ISCC.exe /DSourceDir="C:\path\to\unpacked" /DAppVersion="1.0.0" installer\Potlyfy-Setup.iss

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

#ifndef SourceDir
  #define SourceDir "..\..\build-desktop\unpacked"
#endif

#define AppName "Potlyfy Desktop"
#define AppPublisher "Potoly"
#define AppURL "https://github.com/Potoly/potlyfy-desktop"
#define AppExeName "YouTube Music.exe"
#define AppId "{{A9F4C6E2-3B7D-4C81-9E15-7D2B0A4C8F10}"

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}/issues
AppUpdatesURL={#AppURL}/releases
DefaultDirName={localappdata}\Potlyfy-Desktop
DefaultGroupName=Potlyfy
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\build-desktop\out
OutputBaseFilename=Potlyfy-Setup
SetupIconFile=..\Potlyfy.ico
UninstallDisplayIcon={app}\Potlyfy.ico
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
CloseApplicationsFilter=YouTube Music.exe
RestartApplications=no
VersionInfoVersion={#AppVersion}.0
VersionInfoCompany={#AppPublisher}
VersionInfoDescription={#AppName} Setup
VersionInfoProductName={#AppName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "configure-potlyfy.ps1"; DestDir: "{app}\installer"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Potlyfy"; Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\Potlyfy.ico"; Comment: "Potlyfy Desktop"
Name: "{autodesktop}\Potlyfy"; Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\Potlyfy.ico"; Comment: "Potlyfy Desktop"; Tasks: desktopicon

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\installer\configure-potlyfy.ps1"" -InstallDir ""{app}"""; StatusMsg: "Configuring Potlyfy Desktop..."; Flags: runhidden waituntilterminated
Filename: "{app}\{#AppExeName}"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,Potlyfy Desktop}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: files; Name: "{autodesktop}\Potlyfy.lnk"
Type: files; Name: "{autoprograms}\Potlyfy.lnk"

[Code]
// Gracefully close running YouTube Music / Potlyfy instances before installing or updating
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec('taskkill.exe', '/F /IM "YouTube Music.exe"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(500);
  Result := '';
end;

function InitializeUninstall(): Boolean;
var
  ResultCode: Integer;
begin
  Exec('taskkill.exe', '/F /IM "YouTube Music.exe"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(300);
  Result := True;
end;
