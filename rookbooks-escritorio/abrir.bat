@echo off
cd /d "%~dp0"
start "RookBooks Escritorio" cmd /k python servidor.py
timeout /t 2 /nobreak >nul
if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
  start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --app=http://127.0.0.1:8777/
) else (
  start "" msedge --app=http://127.0.0.1:8777/
)
