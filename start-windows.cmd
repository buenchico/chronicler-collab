@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || (echo Install Node.js first. & goto fail)
if not exist "server\dist\index.js" (echo Run setup-windows.cmd first. & goto fail)
if not exist "chronicler-collab.env" (echo Missing chronicler-collab.env. & goto fail)
if not exist ".env" (echo Missing .env. & goto fail)
node --env-file=chronicler-collab.env --env-file=.env -e "const fs=require('node:fs');const p=process.env.CHRONICLER_VAULT;if(!p||!fs.existsSync(p)||!fs.statSync(p).isDirectory()){console.error('Set CHRONICLER_VAULT to an existing vault folder.');process.exit(1)}if(!process.env.CHRONICLER_USERS||process.env.CHRONICLER_USERS.includes('CHANGE_ME')){console.error('Set real passwords in .env.');process.exit(1)}" || goto fail
echo Starting Chronicler Collab. Open http://localhost:8080/ unless you changed PORT.
echo Keep this window open. Press Ctrl+C to stop the server.
call npm.cmd start
if errorlevel 1 goto fail
exit /b 0
:fail
pause
exit /b 1
