@echo off
rem Repairs "access denied" inside this Vazheh folder only, then lists anything still blocked.
set "VAZHEH=%~dp0"
call powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Stop
attrib -r "%~dp0*" /s /d
icacls "%~dp0." /reset /t /c /q
powershell.exe -NoProfile -Command "$f = Get-ChildItem -LiteralPath $env:VAZHEH -Recurse -File; $f | Unblock-File -ErrorAction SilentlyContinue; $bad = @($f | Where-Object { try { [IO.File]::OpenRead($_.FullName).Dispose(); $false } catch { $true } }); if ($bad.Count) { 'STILL BLOCKED:'; $bad.FullName; 'Check your antivirus history for these files.' } else { 'All files can be read. Now start run-web.bat.' }"
pause
