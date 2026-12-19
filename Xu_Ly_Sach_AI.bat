@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
set "STATION_PYTHON=C:\Users\ACER\AppData\Local\Programs\Python\Python315\python.exe"
if not exist "%STATION_PYTHON%" set "STATION_PYTHON=python"
echo ============================================================
echo   SO TAY AI THUC CHIEN - TRAM XU LY WINDOWS
echo ============================================================
"%STATION_PYTHON%" "station\pipeline.py" %*
set "STATION_EXIT=%ERRORLEVEL%"
echo.
if "%STATION_EXIT%"=="0" (
    echo Hoan tat! Xem nhat ky tai: station\logs
) else (
    echo Xu ly gap loi. Xem thong bao phia tren va thu muc station\logs
)
popd
pause
exit /b %STATION_EXIT%
