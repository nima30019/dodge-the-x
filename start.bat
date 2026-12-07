@echo off
cd /d "%~dp0"
echo Starting Dodge the X! local server...
start "" "http://localhost:8080"
node server.js
pause
