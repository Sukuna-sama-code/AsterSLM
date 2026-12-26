@echo off
set OLLAMA_HOST=127.0.0.1:11434
set OLLAMA_MODELS=E:\AsterRuntime\models
set OLLAMA_ORIGINS=*
set OLLAMA_FLASH_ATTENTION=1
set OLLAMA_KV_CACHE_TYPE=q8_0

tasklist /FI "IMAGENAME eq ollama.exe" 2>NUL | find /I "ollama.exe" >NUL
if errorlevel 1 start "" /B "E:\AsterRuntime\ollama.exe" serve

netstat -ano | findstr ":8787 " | findstr "LISTENING" >NUL
if errorlevel 1 start "Aster Auditor Bridge" /MIN "C:\Users\HP\Documents\Qoder\2026-10-27\102291e5\.venv\Scripts\python.exe" "E:\AsterV3_App\aster_auditor_bridge.py"

cd /d "E:\AsterV3_App"
netstat -ano | findstr ":3000 " | findstr "LISTENING" >NUL
if errorlevel 1 start "Aster v3.0 Server" /MIN cmd /c "npm run dev"
timeout /t 3 /nobreak >NUL

start "" msedge.exe --app=http://localhost:3000
