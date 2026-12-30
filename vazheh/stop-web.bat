@echo off
rem Stops the hidden Vazheh server.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Stop
timeout /t 3 >nul
exit
