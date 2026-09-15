# 打安装版。前提是 dist\StarFlare 已经由 build-windows.ps1 生成并通过检查。
#   powershell -ExecutionPolicy Bypass -File scripts\build-installer.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$exe = 'dist\StarFlare\StarFlare.exe'
if (-not (Test-Path $exe)) {
    Write-Host '找不到 dist\StarFlare，请先运行 scripts\build-windows.ps1。'
    exit 1
}

# 安装包一旦发出去就不好收回，再自检一次，不能省。
Write-Host '正在自检待打包的程序……'
$log = Join-Path $env:TEMP 'starflare-selftest.txt'
$err = Join-Path $env:TEMP 'starflare-selftest.err.txt'
$proc = Start-Process -FilePath $exe -ArgumentList '--selftest' -Wait -PassThru `
    -RedirectStandardOutput $log -RedirectStandardError $err
Get-Content $log -Encoding UTF8 -ErrorAction SilentlyContinue
if ($proc.ExitCode -ne 0) {
    Write-Host '自检没有通过，不要基于这个 dist 打安装包。' -ForegroundColor Red
    Get-Content $err -Encoding UTF8 -ErrorAction SilentlyContinue
    exit 1
}

# Inno Setup 可能装在用户目录，也可能装在系统目录。
$candidates = @(
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
)
$iscc = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) {
    Write-Host ''
    Write-Host '找不到 Inno Setup 6。用下面这条命令安装后重试：'
    Write-Host '  winget install --id JRSoftware.InnoSetup'
    exit 1
}

if (-not (Test-Path 'release')) { New-Item -ItemType Directory 'release' | Out-Null }

Write-Host ''
Write-Host '正在编译安装包……'
& $iscc 'packaging\installer.iss'
if ($LASTEXITCODE -ne 0) {
    Write-Host '安装包编译失败。' -ForegroundColor Red
    exit 1
}

Write-Host ''
Get-ChildItem release\*.exe | ForEach-Object {
    $mb = [math]::Round($_.Length / 1MB, 1)
    Write-Host ("安装包：" + $_.FullName + "（" + $mb + " MB）") -ForegroundColor Green
}
