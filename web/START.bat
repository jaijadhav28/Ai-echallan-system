@echo off
title AI E-Challan (local)
cd /d "%~dp0"
echo.
echo  AI E-Challan - starting...
echo.

rem "python --version" (not "where python") so the Microsoft Store placeholder
rem that only opens the Store is not mistaken for a real Python install.
python --version >nul 2>&1
if not errorlevel 1 (
  python serve.py --open
  goto end
)
py --version >nul 2>&1
if not errorlevel 1 (
  py serve.py --open
  goto end
)
node --version >nul 2>&1
if not errorlevel 1 (
  start "" /b cmd /c "timeout /t 5 /nobreak >nul && start http://localhost:5500"
  npx --yes serve -l 5500 .
  goto end
)

echo  Python is not installed, so the app cannot start.
echo  Install Python from https://www.python.org/downloads/
echo  and tick "Add python.exe to PATH" during setup, then run START.bat again.

:end
echo.
pause
