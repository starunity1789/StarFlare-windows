@echo off
cd /d "%~dp0.."
uv run starflare
if errorlevel 1 pause
