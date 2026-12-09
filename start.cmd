@echo off
rem Windows launcher. Options pass through, e.g.  start.cmd --port 9000 --lan
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 18+ is needed: https://nodejs.org/ & pause & exit /b 1)
if not exist node_modules (call npm install --omit=dev || (pause & exit /b 1))
node server\server.js %*
if errorlevel 1 pause
