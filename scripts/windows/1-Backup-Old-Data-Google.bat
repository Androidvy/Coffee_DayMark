@echo off
setlocal
cd /d "%~dp0..\.."
title DAYMARK Step 1 (Google) - Back Up Old Data (Read-Only)
echo ==========================================================
echo   DAYMARK Step 1: Read-Only Backup via Google Sign-In
echo ==========================================================
echo.
echo - NO password needed (opens Google Sign-In in your browser).
echo - Your old project (gen-lang-client-0600964723) is ONLY READ.
echo - Nothing is changed or deleted in either project.
echo - Backup is saved privately in data\backups\ on your PC.
echo.
call npx tsx scripts/migrate-firebase.ts --mode=export-google
echo.
pause
