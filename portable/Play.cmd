@echo off
setlocal
cd /d "%~dp0"
if not exist "node.exe" (
  echo Extract the entire ZIP before starting the game.
  pause
  exit /b 1
)
set "NODE_OPTIONS="
set "NODE_PATH="
echo Dual Command - Windows x64
echo Keep this window open. Press Ctrl+C to stop.
echo Game:       http://127.0.0.1:5186/
echo Playtest:   http://127.0.0.1:5186/?playtest
echo Review:     http://127.0.0.1:5186/review.html
".\node.exe" launch.mjs
if errorlevel 1 pause
