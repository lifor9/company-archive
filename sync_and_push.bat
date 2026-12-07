@echo off
chcp 65001 >nul
echo ==========================================================
echo  단일 기업 분석 아카이브 동기화 및 GitHub Pages 배포 스크립트
echo ==========================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sync_and_push.ps1"
echo.
pause
