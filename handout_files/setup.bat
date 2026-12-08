@echo off
REM One-time setup (Windows): creates .venv with Python 3.11 and installs the pinned packages.
cd /d "%~dp0"
where uv >nul 2>nul
if %errorlevel%==0 (
  uv venv --python 3.11 .venv || goto :fail
  uv pip install --python .venv -r requirements.txt || goto :fail
) else (
  py -3.11 -m venv .venv || goto :nopy
  .venv\Scripts\python -m pip install --upgrade pip
  .venv\Scripts\python -m pip install -r requirements.txt || goto :fail
)
.venv\Scripts\python -c "import lightgbm, scipy, fastapi; print('Setup OK - now run run_app.bat')"
pause
exit /b 0
:nopy
echo Python 3.11 not found. Install it from https://www.python.org/downloads/ (tick "Add to PATH") and run this again.
:fail
pause
exit /b 1
