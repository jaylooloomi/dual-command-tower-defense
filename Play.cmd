@echo off
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
set "PORT=5186"
set "TEST_SPEED=1"
set "GAME_AGENT="
echo Open http://127.0.0.1:5186 after startup. Keep this window open.
if not exist node_modules\vite\package.json (
 echo Run npm ci in this folder first.
 pause
 exit /b 1
)
call npm.cmd run dev
pause
