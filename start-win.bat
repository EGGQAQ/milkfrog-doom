@echo off
chcp 65001 >nul
title Web-DOOM HD 本地一键启动器
cd /d "%~dp0"

echo ========================================================
echo   Web-DOOM HD (奶蛙魔改高清复刻版) - 本地一键启动中
echo ========================================================
echo.

set PORT=8080
set URL=http://localhost:%PORT%/

:: 1. 优先使用 Python（若 8080 端口冲突或未安装，自动落回零依赖内置服务）
where python >nul 2>nul
if %errorlevel%==0 (
    python -c "import http.server, socket; s=socket.socket(); s.bind(('127.0.0.1', %PORT%)); s.close()" >nul 2>nul
    if %errorlevel%==0 (
        echo [OK] 检测到 Python，正在启动本地服务 %URL% ...
        start "" "%URL%"
        python -m http.server %PORT% --bind 127.0.0.1 --directory website
        goto :end
    )
)

where py >nul 2>nul
if %errorlevel%==0 (
    py -3 -c "import http.server, socket; s=socket.socket(); s.bind(('127.0.0.1', %PORT%)); s.close()" >nul 2>nul
    if %errorlevel%==0 (
        echo [OK] 检测到 Python Launcher (py)，正在启动本地服务 %URL% ...
        start "" "%URL%"
        py -3 -m http.server %PORT% --bind 127.0.0.1 --directory website
        goto :end
    )
)

:: 2. 零依赖终极兜底：Windows 原生 PowerShell 内置 HTTP 服务（无需 Python / Node / 管理员权限）
echo [OK] 正在启用 Windows 原生零依赖内置服务（无需安装任何运行环境）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\win-static-server.ps1" -Root "%~dp0website" -StartPort %PORT%

:end
echo.
pause
