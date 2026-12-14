@echo off
setlocal
cd /d "%~dp0"
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo Falha ao iniciar o aplicativo. Codigo: %EXIT_CODE%
  pause
)
exit /b %EXIT_CODE%
