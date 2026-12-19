$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path ".\data\cafe_roster.sqlite3")) { Write-Host "首次启动，将创建 SQLite 数据库与 20 位虚构员工。" -ForegroundColor Cyan }
python .\app.py
