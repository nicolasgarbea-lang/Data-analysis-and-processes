@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (echo Run setup.bat first. & pause & exit /b 1)
echo Open http://localhost:8000 in your browser (Ctrl+C to stop).
start "" cmd /c "timeout /t 5 >nul & start http://localhost:8000"
.venv\Scripts\python -m uvicorn api.server:app --host 127.0.0.1 --port 8000
