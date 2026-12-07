; 闪星者 Windows 安装包
;
; 用 Inno Setup 6 编译：
;   "%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe" packaging\installer.iss
; 一般不要直接调用，走 scripts\build-installer.ps1，那里会先确认 dist 存在、
; 没有网络库、并且通过自检。
;
; 本文件必须保存为带 BOM 的 UTF-8。没有 BOM 时 ISCC 会按系统 ANSI 代码页读，
; 中文会全部变成乱码。

#define AppName "闪星者"
#define AppVersion "2.3.1"
#define AppPublisher "星見"
#define AppExeName "StarFlare.exe"

[Setup]
; AppId 决定升级和卸载的身份，一旦发布就不要再改。
AppId={{2278D01F-981C-4ECF-8B8C-108EB360EC27}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
VersionInfoVersion={#AppVersion}
VersionInfoDescription={#AppName} 安装程序

; 装到当前用户目录，不需要管理员权限，装的时候不会弹 UAC。
PrivilegesRequired=lowest
DefaultDirName={autopf}\StarFlare
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
AllowNoIcons=yes

Compression=lzma2/max
SolidCompression=yes

OutputDir=..\release
OutputBaseFilename=闪星者-安装版-{#AppVersion}
SetupIconFile=..\src\starflare\assets\logo.ico
UninstallDisplayIcon={app}\{#AppExeName}
UninstallDisplayName={#AppName}
WizardStyle=modern

ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0

InfoAfterFile=installer-info.txt

[Languages]
; 官方安装包不带简体中文，语言文件随项目一起提交，保证换机器也能编译。
Name: "chinese"; MessagesFile: "ChineseSimplified.isl"

[CustomMessages]
chinese.CreateDesktopIcon=创建桌面快捷方式
chinese.AdditionalIcons=附加快捷方式：
chinese.LaunchProgram=立即运行 {#AppName}
chinese.KeepData=你的工作区和草稿保存在下面这个文件夹里，卸载不会删除它：%n%n%1%n%n如果以后还要重装，它会被自动读回来。

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\dist\StarFlare\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\docs\使用说明.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.txt"
Name: "{group}\{cm:UninstallProgram,{#AppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExeName}"; Description: "{cm:LaunchProgram}"; Flags: nowait postinstall skipifsilent

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Path: String;
begin
  { 数据在 %APPDATA%\StarFlare，卸载时绝对不碰。
    用户的工作区、草稿和发布记录都在里面，删掉就没了。
    这里只在卸载完成后告诉他一声文件夹在哪。 }
  { 静默卸载时不能弹框，否则会一直卡在那里等人点确定。 }
  if (CurUninstallStep = usPostUninstall) and (not UninstallSilent) then
  begin
    Path := ExpandConstant('{userappdata}\StarFlare');
    MsgBox(FmtMessage(CustomMessage('KeepData'), [Path]), mbInformation, MB_OK);
  end;
end;
