@echo off
setlocal
title Clubertool
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js no esta instalado. Descargalo en https://nodejs.org/
  pause
  exit /b 1
)

node server.js
if errorlevel 1 pause
