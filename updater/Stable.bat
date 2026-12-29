@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0Update.ps1" -Channel stable
set "rc=%errorlevel%"
pause
exit /b %rc%
