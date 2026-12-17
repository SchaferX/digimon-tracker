@echo off
rem Uploads new pictures from this PC to Cloudflare R2. The keys are only kept until this window closes.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is needed. Install it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
echo Paste each value from Cloudflare and press Enter. The last one stays hidden.
echo.
powershell -NoProfile -Command "$env:R2_ACCOUNT_ID = (Read-Host 'Account ID').Trim(); $env:R2_ACCESS_KEY_ID = (Read-Host 'Access Key ID').Trim(); $s = Read-Host 'Secret Access Key' -AsSecureString; $env:R2_SECRET_ACCESS_KEY = (New-Object Net.NetworkCredential('', $s)).Password.Trim(); node storage.mjs --ask --max 10000; exit $LASTEXITCODE"
echo.
pause
