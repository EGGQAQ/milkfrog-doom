@echo off
chcp 65001 >nul
title Web-DOOM HD 本地一键启动器
cd /d "%~dp0"

echo ========================================================
echo   Web-DOOM HD (奶蛙魔改高清复刻版) - 本地静态服务启动中
echo ========================================================
echo.

set PORT=8080
set URL=http://localhost:%PORT%/

where python >nul 2>nul
if %errorlevel%==0 (
    echo [OK] 检测到 Python，正在启动本地服务 %URL% ...
    start "" "%URL%"
    python -m http.server %PORT% --bind 0.0.0.0 --directory website
    goto :end
)

where py >nul 2>nul
if %errorlevel%==0 (
    echo [OK] 检测到 Python Launcher (py)，正在启动本地服务 %URL% ...
    start "" "%URL%"
    py -m http.server %PORT% --bind 0.0.0.0 --directory website
    goto :end
)

where npx >nul 2>nul
if %errorlevel%==0 (
    echo [OK] 检测到 Node.js，正在通过 npx serve 启动 %URL% ...
    start "" "%URL%"
    npx --yes serve -l %PORT% website
    goto :end
)

echo [提示] 本机未检测到 Python 或 Node.js，请安装任意一个后双击重试。
pause

:end
