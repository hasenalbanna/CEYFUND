@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo   CeyFund 3D - InvoiceChain on Cardano
echo ============================================
echo.

if not exist "node_modules" (
    echo Installing dependencies...
    call npm install
    if errorlevel 1 (
        echo Failed to install dependencies.
        pause
        exit /b 1
    )
)

echo Starting CeyFund 3D servers...
echo Frontend: http://localhost:5173
echo Backend:  http://localhost:3001
echo.
echo Opening browser in 3 seconds...
start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:5173"

call npm run dev
pause
