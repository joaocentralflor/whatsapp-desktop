@echo off
setlocal
cd /d "%~dp0"
call npm run build:win:installer
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo Falha ao gerar o instalador NSIS. Codigo: %EXIT_CODE%
  pause
)
exit /b %EXIT_CODE%
