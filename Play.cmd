@echo off
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
set "PORT=5186"
set "TEST_SPEED=1"
set "GAME_AGENT="
set "RULES_ONLY=1"
echo Station 07 / 08 - local rules mode
echo Open http://127.0.0.1:5186 after startup. Keep this window open.
echo Optional local test log: http://127.0.0.1:5186/?playtest
echo Phone test: http://127.0.0.1:5186/?playtest=phone
echo Results: http://127.0.0.1:5186/review.html
if not exist node_modules\vite\package.json (
 echo Run npm ci in this folder first.
 pause
 exit /b 1
)
call npm.cmd run dev
pause
