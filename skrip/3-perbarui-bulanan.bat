@echo off
rem Pembaruan bulanan database LRI, dua langkah berurutan:
rem   1. ambil data Scopus ke database (ambil_scopus.py)
rem   2. tempelkan publikasi ke topik riset dan simpan ke database (perbarui_topik.py)
rem Berhenti di langkah pertama yang gagal. Klik dua kali untuk menjalankan.
rem Pilihan:
rem   /kering    periksa akses tanpa menyimpan apa pun (Scopus 2 peneliti, topik tidak disimpan)
rem   /otomatis  untuk Task Scheduler: tanpa jeda di akhir, keluaran ke folder log, dan
rem              langsung selesai kalau pembaruan bulan ini sudah berhasil
rem              (penanda log\selesai-<tahun-bulan>.txt, dibuat setiap pembaruan yang berhasil)
rem Kode keluar: 0 berhasil, 3 komputer belum di jaringan IPB (tidak ada yang berubah), 1 gagal.
rem Python dan paket BERTopic dipasang di folder .venv proyek ini saat pertama kali
rem dijalankan (unduhan sekitar 2 GB, sekali saja).
setlocal
cd /d "%~dp0"
set "VENV=%~dp0..\.venv"
set "KERING="
set "OTOMATIS="
for %%a in (%*) do (
  if /i "%%~a"=="/kering" set "KERING=1"
  if /i "%%~a"=="/otomatis" set "OTOMATIS=1"
)
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set "STEMPEL=%%t"
set "BULAN=%STEMPEL:~0,7%"

rem Mode otomatis: lewati kalau bulan ini sudah berhasil, lalu jalankan ulang skrip ini
rem dengan keluaran ke file log
if not defined OTOMATIS goto :mulai
if defined LRI_SUDAH_DICATAT goto :mulai
if not defined KERING if exist "log\selesai-%BULAN%.txt" exit /b 0
if not exist log mkdir log
set "LRI_SUDAH_DICATAT=1"
call "%~f0" %* > "log\perbarui-bulanan-%STEMPEL%.txt" 2>&1
set "KODE=%errorlevel%"
rem Di luar jaringan IPB jadwal mencoba lagi beberapa jam kemudian; cukup simpan catatan terakhir
if "%KODE%"=="3" move /y "log\perbarui-bulanan-%STEMPEL%.txt" "log\di-luar-jaringan-ipb-terakhir.txt" >nul
exit /b %KODE%

:mulai
echo PEMBARUAN BULANAN DATABASE LRI (%date% %time%)
if defined KERING echo Mode periksa: tidak ada yang disimpan.
echo.

call :siapkan_python || goto :gagal

echo.
echo [1/2] Mengambil data Scopus...
if defined KERING (
  %PY% ambil_scopus.py --kering --batas 2
) else (
  %PY% ambil_scopus.py
)
if errorlevel 3 if not errorlevel 4 goto :di_luar_jaringan
if errorlevel 1 (
  echo Langkah 1 gagal. Pesan lengkapnya ada di atas.
  goto :gagal
)

echo.
echo [2/2] Menempelkan publikasi ke topik riset...
if defined KERING (
  %PY% perbarui_topik.py --kering
) else (
  %PY% perbarui_topik.py
)
if errorlevel 1 (
  echo Langkah 2 gagal. Pesan lengkapnya ada di atas.
  goto :gagal
)

echo.
if defined KERING (
  echo SELESAI. Pemeriksaan berhasil; tidak ada yang disimpan.
) else (
  if not exist log mkdir log
  > "log\selesai-%BULAN%.txt" echo %STEMPEL%
  echo SELESAI. Publikasi, metrik, dan topik di dashboard LRI sudah terbarui.
)
set "HASIL=0"
goto :akhir

:di_luar_jaringan
echo.
echo BELUM BISA. Komputer ini belum tersambung ke jaringan atau VPN IPB, jadi Scopus menolak.
echo Tidak ada data yang berubah. Sambungkan VPN IPB lalu jalankan lagi; jadwal otomatis
echo juga mencoba lagi beberapa jam kemudian.
set "HASIL=3"
goto :akhir

:gagal
echo.
echo GAGAL. Data yang sudah tersimpan tetap aman. Jalankan lagi setelah masalahnya beres.
set "HASIL=1"

:akhir
if not defined OTOMATIS pause
exit /b %HASIL%

:siapkan_python
rem Model topik dilatih dengan Python 3.12. Dengan Python 3.13 ke atas, numba (dipakai UMAP)
rem gagal saat menempelkan topik ("IndexError: pop from empty list"), jadi .venv harus 3.12.
set PY="%VENV%\Scripts\python.exe"
if exist "%VENV%\Scripts\python.exe" (
  %PY% -c "import sys; sys.exit(sys.version_info[:2] != (3, 12))" >nul 2>nul
  if errorlevel 1 (
    echo Folder .venv memakai Python selain 3.12, jadi dibuat ulang...
    rmdir /s /q "%VENV%"
  )
)
if exist "%VENV%\Scripts\python.exe" goto :pasang_paket
echo Menyiapkan Python 3.12 di folder .venv (sekali saja)...
py -3.12 -m venv "%VENV%" >nul 2>nul
if not exist "%VENV%\Scripts\python.exe" (
  python -c "import sys; sys.exit(sys.version_info[:2] != (3, 12))" >nul 2>nul && python -m venv "%VENV%" >nul 2>nul
)
if not exist "%VENV%\Scripts\python.exe" (
  echo Python 3.12 tidak ditemukan. Versi lain, misalnya 3.13 atau 3.14, tidak bisa dipakai.
  echo Pasang Python 3.12.10 ^(Windows installer 64-bit^) dari
  echo https://www.python.org/downloads/release/python-31210/ dan centang "Add python.exe to PATH".
  exit /b 1
)
:pasang_paket
echo Memeriksa paket Python (pertama kali bisa 10-20 menit)...
%PY% -m pip install --quiet --disable-pip-version-check --no-warn-script-location -r requirements-topik.txt
if errorlevel 1 (
  echo Gagal memasang paket Python. Periksa koneksi internet, lalu coba lagi.
  exit /b 1
)
exit /b 0
