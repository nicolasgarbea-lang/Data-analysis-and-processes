@echo off
REM Re-runs the full analysis from the included raw data (no internet needed). Roughly 15-25 minutes.
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (echo Run setup.bat first. & pause & exit /b 1)
.venv\Scripts\python -m src.pipeline --all --skip-download %* || (pause & exit /b 1)
.venv\Scripts\python -m src.export.export_web
echo Done. Results are in reports\. Start the app with run_app.bat
pause
