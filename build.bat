@echo off
setlocal EnableExtensions
REM Link the Microsoft C runtime statically so target PCs do not need VCRUNTIME140.dll.
set "RUSTFLAGS=-C target-feature=+crt-static"

cd /d "%~dp0"

REM Klark.QuizMaster - Windows build script
REM This file intentionally contains ASCII-only text to avoid Windows CMD code-page issues.

set "PNPM_VERSION=11.9.0"

echo ============================================================
echo Klark.QuizMaster - WINDOWS BUILD
echo ============================================================
echo.
echo Project folder: %CD%
echo.

REM ------------------------------------------------------------
REM 1. Node.js
REM ------------------------------------------------------------
where node >nul 2>nul
if errorlevel 1 goto INSTALL_NODE
for /f "delims=" %%V in ('node --version') do set "NODE_VERSION=%%V"
echo [OK] Node.js: %NODE_VERSION%
goto CHECK_CARGO

:INSTALL_NODE
echo [!] Node.js was not found.
where winget >nul 2>nul
if errorlevel 1 goto NO_WINGET_NODE

echo Installing Node.js LTS with winget...
winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
if errorlevel 1 goto FAIL

echo.
echo Node.js was installed. Close this window and run build.bat again.
goto PAUSE_FAIL

:NO_WINGET_NODE
echo [ERROR] winget was not found.
echo Install Node.js 22+ manually, then run build.bat again.
echo https://nodejs.org/
goto PAUSE_FAIL

REM ------------------------------------------------------------
REM 2. Rust / Cargo
REM ------------------------------------------------------------
:CHECK_CARGO
where cargo >nul 2>nul
if errorlevel 1 goto INSTALL_RUST
for /f "delims=" %%V in ('cargo --version') do set "CARGO_VERSION=%%V"
echo [OK] Cargo: %CARGO_VERSION%
goto CHECK_PNPM

:INSTALL_RUST
where winget >nul 2>nul
if errorlevel 1 goto NO_WINGET_RUST

echo [!] Rust/Cargo was not found.
echo Installing Rustup with winget...
winget install --id Rustlang.Rustup -e --accept-source-agreements --accept-package-agreements
if errorlevel 1 goto FAIL

echo.
echo Rust was installed. Close this window and run build.bat again.
goto PAUSE_FAIL

:NO_WINGET_RUST
echo [ERROR] winget was not found.
echo Install Rust with rustup, then run build.bat again.
echo https://rustup.rs/
goto PAUSE_FAIL

REM ------------------------------------------------------------
REM 3. pnpm
REM ------------------------------------------------------------
:CHECK_PNPM
where pnpm >nul 2>nul
if errorlevel 1 goto INSTALL_PNPM
for /f "delims=" %%V in ('pnpm --version') do set "PNPM_CURRENT=%%V"
echo [OK] pnpm: %PNPM_CURRENT%
goto BUILD_FRONTEND

:INSTALL_PNPM
echo [!] pnpm was not found. Installing pnpm %PNPM_VERSION%...
call npm install --global pnpm@%PNPM_VERSION%
if errorlevel 1 goto FAIL

REM Refresh PATH using npm global installation directory.
for /f "delims=" %%P in ('npm prefix -g') do set "NPM_GLOBAL_PREFIX=%%P"

if exist "%NPM_GLOBAL_PREFIX%\pnpm.cmd" (
    set "PATH=%NPM_GLOBAL_PREFIX%;%PATH%"
)

where pnpm >nul 2>nul
if errorlevel 1 goto PNPM_NOT_ON_PATH

for /f "delims=" %%V in ('pnpm --version') do set "PNPM_CURRENT=%%V"
echo [OK] pnpm: %PNPM_CURRENT%
goto BUILD_FRONTEND

:BUILD_FRONTEND
echo.
echo [1/3] Installing frontend dependencies...
echo Lockfile will be updated automatically if package.json changed.
cd /d "%~dp0frontend"
call pnpm install --no-frozen-lockfile
if errorlevel 1 goto FAIL_FRONTEND

echo.
echo [2/3] Building frontend and preparing backend/public...
REM Build to a fresh directory so a locked old frontend\dist\media cannot stop Vite cleanup.
if exist "dist-build" rmdir /s /q "dist-build"
set "KLARK_BUILD_OUT_DIR=dist-build"
call pnpm run dist
set "DIST_RC=%ERRORLEVEL%"
set "KLARK_BUILD_OUT_DIR="
if not "%DIST_RC%"=="0" goto FAIL_FRONTEND
cd /d "%~dp0"

REM ------------------------------------------------------------
REM 4. Rust release build
REM ------------------------------------------------------------
echo.
echo [3/3] Building Windows EXE...
cd /d "%~dp0backend"
call cargo build --release
if errorlevel 1 goto FAIL_BACKEND
cd /d "%~dp0"

if not exist "backend\target\release\quizler.exe" goto NO_EXE

REM ------------------------------------------------------------
REM 5. Package the result
REM ------------------------------------------------------------
echo.
echo Preparing build-output...
if exist "build-output" rmdir /s /q "build-output"
mkdir "build-output"
copy /Y "backend\target\release\quizler.exe" "build-output\Klark.QuizMaster.exe" >nul
if errorlevel 1 goto FAIL
REM Embed the quiz icon without requiring rc.exe / Windows SDK.
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\embed-icon.ps1" -Exe "build-output\Klark.QuizMaster.exe" -Ico "frontend\src\assets\Klark.QuizMaster.ico"
if errorlevel 1 echo [WARNING] Could not embed the EXE icon. The build itself is still valid.
copy /Y "README.md" "build-output\README.md" >nul
copy /Y "TEAM_MODE_RU.md" "build-output\TEAM_MODE_RU.md" >nul
copy /Y "LICENSE.md" "build-output\LICENSE.md" >nul
if exist "THIRD_PARTY_NOTICES.md" copy /Y "THIRD_PARTY_NOTICES.md" "build-output\THIRD_PARTY_NOTICES.md" >nul
mkdir "build-output\quizzes" 2>nul

>"build-output\README-START.txt" echo Klark.QuizMaster - Windows build
>>"build-output\README-START.txt" echo.
>>"build-output\README-START.txt" echo 1. Run Klark.QuizMaster.exe.
>>"build-output\README-START.txt" echo 2. The default browser opens automatically.
>>"build-output\README-START.txt" echo 3. The server runs in the background; no command window is required.
>>"build-output\README-START.txt" echo 4. Team mode works locally without phones or Internet.

if not exist "build-output\Klark.QuizMaster.exe" goto NO_EXE

echo.
echo ============================================================
echo BUILD SUCCESSFUL
echo ============================================================
echo.
echo EXE: %CD%\build-output\Klark.QuizMaster.exe
echo.
pause
exit /b 0

:PNPM_NOT_ON_PATH
echo [ERROR] pnpm was installed but is not available in this CMD session.
echo Close this window, open a new CMD, and run build.bat again.
goto PAUSE_FAIL

:FAIL_FRONTEND
cd /d "%~dp0"
echo.
echo [ERROR] Frontend build failed.
echo Read the error messages above.
goto PAUSE_FAIL

:FAIL_BACKEND
cd /d "%~dp0"
echo.
echo [ERROR] Backend build failed.
echo Read the error messages above.
goto PAUSE_FAIL

:NO_EXE
echo.
echo [ERROR] Build finished but quizler.exe was not created.
goto PAUSE_FAIL

:FAIL
echo.
echo [ERROR] Build was not completed.

:PAUSE_FAIL
pause
exit /b 1
