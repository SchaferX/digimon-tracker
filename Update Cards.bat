@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is needed. Install it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
node update.mjs
set RESULT=%errorlevel%
python compress.py 2>nul
node prices.mjs
start "" "%~dp0index.html"
if not "%RESULT%"=="0" pause
exit /b %RESULT%
