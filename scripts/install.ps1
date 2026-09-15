# 安装闪星者的运行环境。右键「使用 PowerShell 运行」，或在终端里执行：
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host "没有找到 uv。请先安装：https://docs.astral.sh/uv/" -ForegroundColor Red
    Read-Host "按回车退出"
    exit 1
}

Write-Host "正在安装依赖..." -ForegroundColor Cyan
uv sync
Write-Host ""
Write-Host "装好了。双击 scripts\run.bat 启动闪星者。" -ForegroundColor Green
Read-Host "按回车退出"
