@echo off
title Web-DOOM HD Launcher
pushd "%~dp0"

echo ========================================================
echo   Web-DOOM HD - Local Server Starting...
echo ========================================================
echo.

where python >nul 2>nul
if errorlevel 1 goto try_py
python -c "import http.server, socket; s = socket.socket(); s.bind(('127.0.0.1', 8080)); s.close()" >nul 2>nul
if errorlevel 1 goto try_py
echo [OK] Python detected. Starting http://localhost:8080/ ...
if not defined WDOOM_NO_BROWSER start "" "http://localhost:8080/"
python -m http.server 8080 --bind 127.0.0.1 --directory website
goto done

:try_py
where py >nul 2>nul
if errorlevel 1 goto try_ps1
py -3 -c "import http.server, socket; s = socket.socket(); s.bind(('127.0.0.1', 8080)); s.close()" >nul 2>nul
if errorlevel 1 goto try_ps1
echo [OK] Python Launcher detected. Starting http://localhost:8080/ ...
if not defined WDOOM_NO_BROWSER start "" "http://localhost:8080/"
py -3 -m http.server 8080 --bind 127.0.0.1 --directory website
goto done

:try_ps1
echo [OK] Starting built-in Windows zero-dependency server...
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\win-static-server.ps1" -StartPort 8080

:done
popd
echo.
pause
