@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || (echo Install Node.js 24 LTS from https://nodejs.org/ first. & goto fail)
node -e "const [m,n]=process.versions.node.split('.').map(Number);if(m<22||(m===22&&n<12))process.exit(1)" || (echo Node.js 22.12 or newer is required. Node.js 24 LTS is recommended. & goto fail)
call npm.cmd ci || goto fail
call npm.cmd run build || goto fail
if not exist "chronicler-collab.env" (
  copy "chronicler-collab.windows.env.example" "chronicler-collab.env" >nul || goto fail
)
if not exist ".env" (
  copy ".env.example" ".env" >nul || goto fail
)
echo Build complete. Edit your vault path and credentials before starting.
echo Edit chronicler-collab.env and .env in Notepad before launching.
echo Next, double-click start-windows.cmd.
pause
exit /b 0
:fail
echo Setup failed. Review the error above.
pause
exit /b 1
