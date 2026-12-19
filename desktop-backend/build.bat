@echo off
setlocal enabledelayedexpansion

set CONFIG=build/config.json
set TRAY_ONLY=false

if "%1"=="--tray-only" (
    set TRAY_ONLY=true
    shift
)

if "%1"=="--config" (
    set CONFIG=%2
    shift
    shift
)

pip install -r requirements.txt --quiet
if errorlevel 1 exit /b 1

cd "%~dp0..\desktop-ui"
call npm run build
if errorlevel 1 exit /b 1
cd "%~dp0"

if not exist "%~dp0build\dist" mkdir "%~dp0build\dist"
if exist "%~dp0build\work" rmdir /s /q "%~dp0build\work" 2>nul
xcopy "%~dp0..\desktop-ui\dist" "%~dp0build\work\ui" /E /I /Y /Q >nul

set PYSETUP_ARGS=--onefile --noconsole --windowed
python -m PyInstaller !PYSETUP_ARGS! --icon="%~dp0assets\icon.ico" --hidden-import=fastapi --hidden-import=uvicorn --hidden-import=websockets --hidden-import=httpx --hidden-import=psutil --hidden-import=pywebview --hidden-import=PIL --hidden-import=PIL.Image --hidden-import=pystray --hidden-import=cv2 --collect-all=webview --distpath "%~dp0build\dist" --workpath "%~dp0build\work" --add-data "%~dp0build\work\ui;ui" --add-data "%~dp0assets;assets" --name ProxShare main.py
if errorlevel 1 exit /b 1

echo Built: %~dp0build\dist\ProxShare.exe
