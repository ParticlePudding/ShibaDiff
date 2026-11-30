@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0OfficeToPDF.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
