#!/bin/bash
cd "$(dirname "$0")"
PORT=8080
URL="http://localhost:${PORT}/"

echo "========================================================"
echo "  Web-DOOM HD (奶蛙魔改高清复刻版) - 本地静态服务启动中"
echo "========================================================"
echo ""

if command -v python3 >/dev/null 2>&1; then
    echo "[OK] 检测到 python3，正在启动 ${URL} ..."
    (sleep 1.5 && (open "$URL" 2>/dev/null || xdg-open "$URL" 2>/dev/null || true)) &
    python3 -m http.server "$PORT" --bind 0.0.0.0 --directory website
elif command -v npx >/dev/null 2>&1; then
    echo "[OK] 检测到 Node.js，正在启动 ${URL} ..."
    (sleep 2 && (open "$URL" 2>/dev/null || xdg-open "$URL" 2>/dev/null || true)) &
    npx --yes serve -l "$PORT" website
else
    echo "[提示] 未检测到 python3 或 Node.js，请先安装后再运行本脚本。"
    read -r -p "按回车键退出..."
fi
