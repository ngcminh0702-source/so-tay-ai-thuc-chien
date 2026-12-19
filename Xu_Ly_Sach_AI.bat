@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
set "STATION_PYTHON=%LOCALAPPDATA%\Programs\Python\Python315\python.exe"
if exist "C:\Users\ACER\AppData\Local\Programs\Python\Python315\python.exe" set "STATION_PYTHON=C:\Users\ACER\AppData\Local\Programs\Python\Python315\python.exe"
if not exist "%STATION_PYTHON%" (
    for /f "usebackq delims=" %%P in (`powershell.exe -NoProfile -Command "[Environment]::ExpandEnvironmentVariables(([Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')))"`) do set "STATION_REGISTRY_PATH=%%P"
    call :find_python
)

echo ============================================================
echo   SỔ TAY AI THỰC CHIẾN - TRẠM XỬ LÝ WINDOWS
echo ============================================================
"%STATION_PYTHON%" "station\pipeline.py" %*
set "STATION_EXIT=%ERRORLEVEL%"
if "%STATION_EXIT%"=="0" (
    echo Đã hoàn tất. Nhật ký nằm trong station\logs.
) else (
    echo Xử lý gặp lỗi. Xem thông báo phía trên và nhật ký trong station\logs.
)
popd
pause
exit /b %STATION_EXIT%

:find_python
if defined STATION_REGISTRY_PATH set "PATH=%PATH%;%STATION_REGISTRY_PATH%"
set "STATION_PYTHON=python"
exit /b 0
