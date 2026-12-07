@echo off
cd /d "%~dp0..\.."
"C:\Program Files\nodejs\node.exe" --import tsx scripts\dev\local-server.ts
