@echo off
rem Uji coba: ambil data Scopus untuk 3 peneliti, lalu simpan ke database LRI.
setlocal
cd /d "%~dp0"
call :cari_python || goto :selesai
echo Memeriksa paket Python...
%PY% -m pip install --quiet --disable-pip-version-check -r requirements.txt || (
  echo Gagal memasang paket Python. Periksa koneksi internet, lalu coba lagi.
  goto :selesai
)
echo.
%PY% ambil_scopus.py --batas 3
:selesai
echo.
pause
exit /b

:cari_python
set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY ( python --version >nul 2>nul && set "PY=python" )
if defined PY exit /b 0
echo Python tidak ditemukan.
echo Pasang Python dari https://www.python.org/downloads/ dan centang "Add python.exe to PATH",
echo atau jalankan perintah di BACA-SAYA.txt lewat Anaconda Prompt.
exit /b 1
