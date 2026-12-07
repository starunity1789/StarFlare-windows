# 打免安装版。在终端里执行：
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

uv sync --extra build
# 用 python -m 调 PyInstaller，不走 uv 生成的 pyinstaller.exe 启动器：路径里
# 有中文或桌面重定向时那个启动器会报 "uv trampoline failed"。
# PowerShell 不会因为外部命令失败而停下，所以要自己看退出码，否则会拿着
# 上一次的旧 dist 继续往下走、照样"打包成功"。
uv run python -m PyInstaller --noconfirm --clean packaging\starflare.spec
if ($LASTEXITCODE -ne 0) { Write-Host '打包失败：PyInstaller 出错'; exit 1 }

$root = 'dist\StarFlare'
$exe = Join-Path $root 'StarFlare.exe'
if (-not (Test-Path $exe)) { Write-Host '打包失败：没有生成 exe'; exit 1 }

# 1. 复查有没有网络库漏进来。这是这个软件的底线，比能不能跑还重要。
Write-Host ''
Write-Host '正在复查安装包里有没有网络库……'
# 用前缀匹配，不要写死完整文件名——libcrypto-3-x64.dll 这种带架构后缀的
# 会从精确匹配里溜过去。
$bannedPrefix = @(
    'qt6network', 'qt6websockets', 'qt6webchannel', 'qt6webengine',
    'qt6bluetooth', 'qt6serialport', 'qt6nfc', 'qt6positioning',
    'qt6remoteobjects', 'qt6sql',
    '_socket', '_ssl', '_hashlib', 'libssl', 'libcrypto'
)
$found = Get-ChildItem -Path $root -Recurse -File |
    Where-Object { $n = $_.Name.ToLower(); $bannedPrefix | Where-Object { $n.StartsWith($_) } } |
    ForEach-Object { $_.FullName.Substring((Resolve-Path $root).Path.Length + 1) }
if ($found) {
    Write-Host ''
    Write-Host '这些文件不该出现在安装包里：' -ForegroundColor Red
    $found | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
    Write-Host '检查 packaging\starflare.spec 的 DENY 列表。'
    exit 1
}
Write-Host '  没有网络库。' -ForegroundColor Green

# 2. 自检：程序是无控制台的窗口程序，输出必须重定向才看得到。
Write-Host ''
Write-Host '正在自检打包结果……'
$log = Join-Path $env:TEMP 'starflare-selftest.txt'
$err = Join-Path $env:TEMP 'starflare-selftest.err.txt'
$proc = Start-Process -FilePath $exe -ArgumentList '--selftest' -Wait -PassThru `
    -RedirectStandardOutput $log -RedirectStandardError $err
Get-Content $log -Encoding UTF8 -ErrorAction SilentlyContinue
if ($proc.ExitCode -ne 0) {
    Write-Host ''
    Write-Host '自检没有通过，这个包不要发出去。' -ForegroundColor Red
    Get-Content $err -Encoding UTF8 -ErrorAction SilentlyContinue
    exit 1
}

$size = [math]::Round(((Get-ChildItem $root -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host ''
Write-Host "免安装版已输出到 $root（$size MB）。" -ForegroundColor Green
Write-Host '发布前请再双击一次 StarFlare.exe，确认界面能打开。'
