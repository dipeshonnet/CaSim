@echo off
setlocal
title CaSim
pushd "%~dp0" || exit /b 1

node -e "process.exit(Number(process.versions.node.split('.')[0]) < 24 ? 1 : 0)" >nul 2>&1
if errorlevel 1 (
    echo Install Node.js 24 or newer, then run this launcher again.
    pause
    popd
    exit /b 1
)

if not exist "node_modules\.package-lock.json" (
    echo Installing CaSim dependencies...
    call npm.cmd ci
    if errorlevel 1 (
        pause
        popd
        exit /b 1
    )
)

node scripts\local.mjs --demo --signal --open
set "casimExit=%errorlevel%"
if not "%casimExit%"=="0" pause
popd
exit /b %casimExit%
