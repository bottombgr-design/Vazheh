@echo off
rem Starts Vazheh in the background and opens it in the browser. This window closes by itself.
start "" powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
exit
