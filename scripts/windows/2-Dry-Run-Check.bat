@echo off
setlocal
cd /d "%~dp0..\.."
title DAYMARK Step 2 - Dry-Run Preview (Writes Nothing)
echo ==========================================================
echo   DAYMARK Step 2: Dry-Run Preview (Zero Writes)
echo ==========================================================
echo.
echo A file picker will open so you can select your downloaded
echo daymark-store service account JSON key. It stays ONLY on
echo your computer and is never uploaded or saved in the project.
echo.
set "TMP_PICK=%TEMP%\daymark-sa-path.txt"
if exist "%TMP_PICK%" del "%TMP_PICK%" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Sta -File "%~dp0pick-json.ps1" > "%TMP_PICK%"
set "SA_PATH="
if exist "%TMP_PICK%" (
  set /p SA_PATH=<"%TMP_PICK%"
  del "%TMP_PICK%" >nul 2>&1
)
if not defined SA_PATH (
  echo Cancelled: no key file selected. Nothing was done.
  pause
  exit /b 1
)
set "TARGET_SERVICE_ACCOUNT_PATH=%SA_PATH%"
echo.
echo Running safe READ-ONLY dry-run on your newest backup...
echo.
call npx tsx scripts/migrate-firebase.ts --mode=import-backup --skip-existing
echo.
pause
