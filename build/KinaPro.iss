; Kina Pro: skrip Inno Setup. Dikompilasi oleh build/make-installer.js (jangan jalankan manual sebelum dist\KinaPro dirakit).
#ifndef AppVersion
  #define AppVersion "1.5.0"
#endif
#define DistDir "..\dist\KinaPro"

[Setup]
AppId={{B27D5E90-3A4C-4F18-A6D2-5C91E80F7B34}
AppName=Kina Pro
AppVersion={#AppVersion}
AppVerName=Kina Pro {#AppVersion}
AppPublisher=Player & Kina
DefaultDirName={localappdata}\Programs\Kina Pro
DefaultGroupName=Kina Pro
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=KinaPro-Setup
SetupIconFile=..\src\kina_neko.ico
UninstallDisplayIcon={app}\KinaPro.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
CloseApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "default"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "startup"; Description: "Jalankan Kina Pro saat Windows menyala"; GroupDescription: "Opsi lain:"

[InstallDelete]
; Buang kode versi lama supaya tidak ada berkas yatim; data pengguna ada di %APPDATA%\KinaProData dan tidak tersentuh
Type: filesandordirs; Name: "{app}\resources\app"

[Files]
Source: "{#DistDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Kina Pro"; Filename: "{app}\KinaPro.exe"; AppUserModelID: "KinaPro"
Name: "{autodesktop}\Kina Pro"; Filename: "{app}\KinaPro.exe"; AppUserModelID: "KinaPro"; Tasks: desktopicon

[Registry]
; Identitas untuk notifikasi Windows: tanpa ini pengirimnya tertulis "electron.app.Kina Pro" (lihat NOTIFY_ID di main.js)
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\KinaPro"; ValueType: string; ValueName: "DisplayName"; ValueData: "Kina Pro"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\KinaPro"; ValueType: string; ValueName: "IconUri"; ValueData: "{app}\resources\app\src\kina_neko.png"
; Startup hanya bila dipilih di installer; bisa diubah lagi di Pengaturan Kina Pro
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "KinaPro"; ValueData: """{app}\KinaPro.exe"""; Flags: uninsdeletevalue; Tasks: startup

[Run]
Filename: "{app}\KinaPro.exe"; Description: "Jalankan Kina Pro sekarang (Ctrl+Alt+P)"; Flags: nowait postinstall skipifsilent
; Update dari dalam app: jendela progres kecil, lalu Kina Pro dibuka lagi dan keluar dari kardus
Filename: "{app}\KinaPro.exe"; Parameters: "--updated"; Flags: nowait; Check: IsAppUpdate

[UninstallRun]
Filename: "taskkill.exe"; Parameters: "/F /IM KinaPro.exe"; Flags: runhidden; RunOnceId: "KillRunningKinaPro"

[Code]
function IsAppUpdate: Boolean;
begin
  Result := ExpandConstant('{param:KINAUPDATE|0}') = '1';
end;

// Tutup Kina Pro yang sedang berjalan sebelum menimpa berkasnya (taskkill hanya menyasar KinaPro.exe, bukan Kina lama)
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec('taskkill.exe', '/F /IM KinaPro.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(600);
  Result := '';
end;
