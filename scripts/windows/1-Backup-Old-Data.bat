@echo off
setlocal
cd /d "%~dp0..\.."
title DAYMARK Step 1 - Back Up Old Data (Read-Only)
echo ==========================================================
echo   DAYMARK Step 1: Safe Read-Only Backup (Old Project)
echo ==========================================================
echo.
echo - Your old project (gen-lang-client-0600964723) is ONLY READ.
echo - Nothing is changed or deleted in either project.
echo - Your password is hidden and never saved anywhere.
echo - Backup is saved privately in data\backups\ on your PC.
echo.
call npx tsx scripts/migrate-firebase.ts --mode=export-client
echo.
pause
