@echo off
setlocal EnableExtensions
REM Link the Microsoft C runtime statically so target PCs do not need VCRUNTIME140.dll.
set "RUSTFLAGS=-C target-feature=+crt-static"

REM Reduce the chance of Windows locking Rust build scripts during parallel compilation.
set "CARGO_BUILD_JOBS=1"
set "CARGO_INCREMENTAL=0"
cd /d "%~dp0"
echo ============================================================
echo Klark.QuizMaster - TAURI 2 DESKTOP BUILD
echo ============================================================
where node >nul 2>nul || (echo [ERROR] Install Node.js 22+ from https://nodejs.org/ & pause & exit /b 1)
where pnpm >nul 2>nul && goto PNPM_READY
echo [!] pnpm was not found. Installing pnpm 11.9.0...
call npm install --global pnpm@11.9.0
if errorlevel 1 goto FAIL
REM A freshly installed global package is not on PATH of this CMD window yet: add the npm global folder.
for /f "delims=" %%P in ('npm prefix -g') do set "NPM_GLOBAL_PREFIX=%%P"
if exist "%NPM_GLOBAL_PREFIX%\pnpm.cmd" set "PATH=%NPM_GLOBAL_PREFIX%;%PATH%"
if not exist "%NPM_GLOBAL_PREFIX%\pnpm.cmd" if exist "%APPDATA%\npm\pnpm.cmd" set "PATH=%APPDATA%\npm;%PATH%"
where pnpm >nul 2>nul || (echo [ERROR] pnpm was installed but is not on PATH in this window. Open a new CMD and run again. & pause & exit /b 1)
:PNPM_READY
where cargo >nul 2>nul || (echo [ERROR] Install Rust using https://rustup.rs/ & pause & exit /b 1)
where cargo-tauri >nul 2>nul || cargo install tauri-cli --version "^2" --locked
if errorlevel 1 goto FAIL

echo.
echo [1/3] Building frontend...
cd /d "%~dp0frontend"
call pnpm install --no-frozen-lockfile
if errorlevel 1 goto FAIL
call pnpm run dist
if errorlevel 1 goto FAIL

echo.
echo [2/3] Building local game server...
cd /d "%~dp0backend"
cargo build --release
if errorlevel 1 goto FAIL
cd /d "%~dp0"
if not exist "src-tauri\binaries" mkdir "src-tauri\binaries"
copy /Y "backend\target\release\quizler.exe" "src-tauri\binaries\quizler.exe" >nul
if errorlevel 1 goto FAIL

echo.
echo [3/3] Building desktop installer...
cd /d "%~dp0src-tauri"
REM The frontend is already built above. tauri.conf.json intentionally has no beforeBuildCommand.
REM Windows security scanners can temporarily lock freshly built Rust build-script executables.
echo [INFO] First build attempt...
cargo tauri build --bundles nsis
if not errorlevel 1 goto SUCCESS

set "RETRY_NO=0"
:RETRY_LOOP
set /a RETRY_NO+=1
if %RETRY_NO% GTR 3 goto RETRY_FAILED
call :RETRY_BUILD %RETRY_NO%
if not errorlevel 1 goto SUCCESS
goto RETRY_LOOP

:RETRY_FAILED
echo.
echo [ERROR] Build still fails after three isolated retries.
echo [INFO] This points to an external Windows process locking generated executables.
echo [INFO] Close other cargo/rustc/build-desktop processes and check Windows Security Protection History.
echo [INFO] If allowed by your administrator, add a temporary exclusion for this project and its build target folder, then retry.
goto FAIL_RETRY

:RETRY_BUILD
echo.
echo [WARN] Build attempt failed. Waiting before retrying in a fresh target directory (retry %1 of 3)...
timeout /t 8 /nobreak >nul
set "CARGO_TARGET_DIR=%TEMP%\KlarkQuizMaster-TauriTarget-%RANDOM%-%RANDOM%"
echo [INFO] Retry target: %CARGO_TARGET_DIR%
cargo tauri build --bundles nsis
exit /b %errorlevel%

:SUCCESS
echo.
echo ============================================================
echo DESKTOP BUILD SUCCESSFUL
echo ============================================================
echo Installer: look for the NSIS setup file in the bundle\nsis folder of the Tauri target directory
echo (src-tauri\target\release\bundle\nsis, or the %%CARGO_TARGET_DIR%% folder shown above after a retry).
echo.
pause
exit /b 0

:FAIL_RETRY
echo.
echo [ERROR] All build attempts failed. Copy the complete console output for diagnosis.
pause
exit /b 1

:FAIL
echo.
echo [ERROR] Desktop build failed. Read the messages above.
pause
exit /b 1
