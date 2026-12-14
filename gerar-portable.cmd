@echo off
setlocal
cd /d "%~dp0"
call npm run build:win:portable
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo Falha ao gerar a versao portable. Codigo: %EXIT_CODE%
  pause
)
exit /b %EXIT_CODE%
