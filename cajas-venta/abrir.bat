@echo off
cd /d "%~dp0"
if not exist "..\cajas-generador\node_modules\@napi-rs\canvas" (
  pushd ..\cajas-generador
  call npm ci
  popd
)
start "Cajas para vender" cmd /k python servidor.py
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8091/
