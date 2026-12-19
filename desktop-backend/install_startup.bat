@echo off
REM Install LogoSync to start on Windows login (silent tray mode)
REM Usage: install_startup.bat [--exe PATH] [--delay SECONDS]

setlocal enabledelayedexpansion

set TRAY_ONLY=true
set EXE_PATH=
set STARTUP_DELAY=5

REM Parse arguments
:PARSE_ARGS
if "%~1"=="" goto PARSE_DONE
if "%~1"=="--exe" (
    set EXE_PATH=%~2
    shift
    shift
    goto PARSE_ARGS
)
if "%~1"=="--delay" (
    set STARTUP_DELAY=%~2
    shift
    shift
    goto PARSE_ARGS
)
shift
goto PARSE_ARGS
:PARSE_DONE

REM Default to build output if not specified
if "%EXE_PATH%"=="" (
    set EXE_PATH=%~dp0build\dist\LogoSync.exe
)

if not exist "%EXE_PATH%" (
    echo ERROR: LogoSync.exe not found at: %EXE_PATH%
    echo Please run build.bat first to create the executable.
    echo.
    pause
    exit /b 1
)

echo.
echo ========================================
echo LogoSync Startup Installation (Silent Tray Mode)
echo ========================================
echo.
echo Executable: %EXE_PATH%
echo Mode: Silent tray (--tray)
echo Startup delay: %STARTUP_DELAY% seconds
echo.

REM Check if running
echo Checking if LogoSync is currently running...
tasklist /FI "IMAGENAME eq LogoSync.exe" 2>nul | find /I "LogoSync.exe" >nul
if !errorlevel! equ 0 (
    echo WARNING: LogoSync is already running
    echo Please close it before installing startup registration.
    echo.
    pause
    exit /b 1
)

REM Add to Windows Registry (Run key)
echo Registering in Windows Registry (HKCU\Software\Microsoft\Windows\CurrentVersion\Run)...

set REG_PATH=HKCU\Software\Microsoft\Windows\CurrentVersion\Run
set LAUNCH_CMD="%EXE_PATH%" --tray

reg add "%REG_PATH%" /v LogoSync /f /t REG_SZ /d "%LAUNCH_CMD%"

if errorlevel 1 (
    echo ERROR: Failed to add registry entry
    exit /b 1
)

echo Registry entry set: LogoSync = %LAUNCH_CMD%

REM Also add to Startup folder as fallback
echo Adding to Windows Startup folder...

set STARTMENU=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
mkdir "%STARTMENU%" 2>nul

set SHORTCUT_NAME=LogoSync (Daemon)

REM Create shortcut using PowerShell
powershell -Command ^
    "$WShell = New-Object -COM WScript.Shell; " ^
    "$Shortcut = $WShell.CreateShortcut('%STARTMENU%\%SHORTCUT_NAME%.lnk'); " ^
    "$Shortcut.TargetPath = '%EXE_PATH%'; " ^
    "$Shortcut.Arguments = '--tray'; " ^
    "$Shortcut.WorkingDirectory = '%~dp0build\dist'; " ^
    "$Shortcut.Description = 'LogoSync file sync daemon (silent tray mode)'; " ^
    "$Shortcut.Save()"

if errorlevel 1 (
    echo WARNING: Could not create Startup folder shortcut
) else (
    echo Startup folder shortcut created: %STARTMENU%\%SHORTCUT_NAME%.lnk
)

REM Create delayed startup script if delay > 0
if %STARTUP_DELAY% GTR 0 (
    echo.
    echo Creating delayed startup script (%STARTUP_DELAY% seconds)...

    set DELAYED_BAT=%APPDATA%\LogoSync_DelayedStart.bat

    echo @echo off > "%DELAYED_BAT%"
    echo REM Auto-generated delayed startup for LogoSync >> "%DELAYED_BAT%"
    echo timeout /t %STARTUP_DELAY% /nobreak >nul >> "%DELAYED_BAT%"
    echo start "" "%EXE_PATH%" --tray >> "%DELAYED_BAT%"

    REM Update registry to use delayed launcher
    set DELAYED_CMD=cmd /c "%DELAYED_BAT%"
    reg add "%REG_PATH%" /v LogoSync /f /t REG_SZ /d "%DELAYED_CMD%"

    echo Delayed launcher created: %DELAYED_BAT%
    echo Registry updated to use delayed startup.
)

REM Display final status
echo.
echo ========================================
echo Installation Complete!
echo ========================================
echo.
echo LogoSync is now set to start silently in system tray on Windows login.
echo.
echo Registry: HKCU\Software\Microsoft\Windows\CurrentVersion\Run\LogoSync
echo Startup folder: %STARTMENU%\%SHORTCUT_NAME%.lnk
if %STARTUP_DELAY% GTR 0 (
    echo Delayed launcher: %APPDATA%\LogoSync_DelayedStart.bat (%STARTUP_DELAY% sec delay)
)
echo.
echo To test now: start "" "%EXE_PATH%" --tray
echo.
echo To uninstall:
echo   reg delete "%REG_PATH%" /v LogoSync /f
echo   del "%STARTMENU%\%SHORTCUT_NAME%.lnk"
if %STARTUP_DELAY% GTR 0 (
    echo   del "%APPDATA%\LogoSync_DelayedStart.bat"
)
echo.

pause
