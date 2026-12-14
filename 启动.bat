@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
if "%ERRORLEVEL%"=="2" (
  timeout /t 2 /nobreak >nul
  goto :eof
)
pause
