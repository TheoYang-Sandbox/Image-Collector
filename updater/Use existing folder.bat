@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0Update.ps1" -Adopt
set "rc=%errorlevel%"
pause
exit /b %rc%
