@echo off
chcp 65001 >nul
echo DiaDesk ローカルサーバーを起動します (http://localhost:8000/) ...
start "" "http://localhost:8000/"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\local_server.ps1" -Port 8000
