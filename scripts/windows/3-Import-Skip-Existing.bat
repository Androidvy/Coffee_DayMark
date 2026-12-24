@echo off
setlocal
cd /d "%~dp0..\.."
title DAYMARK Step 3 - Import Into daymark-store (Skip Existing)
echo ==========================================================
echo   DAYMARK Step 3: Safe Import (Never Overwrites Existing)
echo ==========================================================
echo.
echo - Existing documents in daymark-store are SKIPPED untouched.
echo - Your old project (gen-lang-client-0600964723) is NOT touched.
echo - Make sure you already ran Step 2 and checked the counts!
echo.
set /p CONFIRM="Type YES (all caps) to continue, or anything else to cancel: "
if not "%CONFIRM%"=="YES" (
  echo Cancelled. Nothing was written.
  pause
  exit /b 0
)
echo.
echo Pick your downloaded daymark-store service account JSON key...
set "TMP_PICK=%TEMP%\daymark-sa-path.txt"
if exist "%TMP_PICK%" del "%TMP_PICK%" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Sta -File "%~dp0pick-json.ps1" > "%TMP_PICK%"
set "SA_PATH="
if exist "%TMP_PICK%" (
  set /p SA_PATH=<"%TMP_PICK%"
  del "%TMP_PICK%" >nul 2>&1
)
if not defined SA_PATH (
  echo Cancelled: no key file selected. Nothing was written.
  pause
  exit /b 1
)
set "TARGET_SERVICE_ACCOUNT_PATH=%SA_PATH%"
echo.
call npx tsx scripts/migrate-firebase.ts --mode=import-backup --skip-existing --execute
echo.
pause
