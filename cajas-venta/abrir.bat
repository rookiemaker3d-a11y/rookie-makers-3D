@echo off
cd /d "%~dp0"
start "Cajas para vender" cmd /k python servidor.py
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8091/
