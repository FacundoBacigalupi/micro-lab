@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.12 or later is needed ^(22, 24, or 26 and up^): https://nodejs.org
  pause
  exit /b 1
)
node scripts\check-node.cjs
if errorlevel 1 (
  pause
  exit /b 1
)
node scripts\start.mjs %*
pause
