@echo off
chcp 65001 >nul
echo ============================================================
echo  DiaDesk ダイヤ一括更新（PDF解析・検算・SWキャッシュ自動更新）
echo ============================================================
cd /d "%~dp0.."
python tools\extract_pdf.py --out-json data\timetable.json --bump-sw sw.js
if errorlevel 1 (
  echo [ERROR] 更新中にエラーが発生しました。
  pause
  exit /b 1
)
echo.
echo [OK] timetable.json と sw.js のキャッシュバージョンを更新しました。
pause
