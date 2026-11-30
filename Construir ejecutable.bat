@echo off
setlocal
title Construir Clubertool
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build\build-exe.ps1"
if errorlevel 1 pause
