@echo off
rem Pembaruan bulanan database LRI, tiga langkah berurutan:
rem   1. ambil data Scopus ke database (ambil_scopus.py)
rem   2. tempelkan publikasi baru ke topik di proyek lri-tm-topik (07_perbarui_otomatis.py scopus)
rem   3. masukkan topik ke database (impor_topik.py)
rem Berhenti di langkah pertama yang gagal. Klik dua kali untuk menjalankan.
rem Pilihan:
rem   /kering    periksa akses tanpa menyimpan apa pun (Scopus 2 peneliti, langkah 2 dilewati)
rem   /otomatis  tanpa jeda di akhir; keluaran ditulis ke folder log (dipakai Task Scheduler)
rem Folder proyek topik: variabel FOLDER_TOPIK, baris FOLDER_TOPIK= di .env, atau
rem D:\Users\Downloads\lri-tm-topik.
setlocal
cd /d "%~dp0"
set "KERING="
set "OTOMATIS="
for %%a in (%*) do (
  if /i "%%~a"=="/kering" set "KERING=1"
  if /i "%%~a"=="/otomatis" set "OTOMATIS=1"
)

rem Mode otomatis: jalankan ulang skrip ini dengan keluaran ke file log
if not defined OTOMATIS goto :mulai
if defined LRI_SUDAH_DICATAT goto :mulai
if not exist log mkdir log
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set "STEMPEL=%%t"
set "LRI_SUDAH_DICATAT=1"
call "%~f0" %* > "log\perbarui-bulanan-%STEMPEL%.txt" 2>&1
exit /b %errorlevel%

:mulai
echo PEMBARUAN BULANAN DATABASE LRI (%date% %time%)
if defined KERING echo Mode periksa: tidak ada yang disimpan.
echo.

if not defined FOLDER_TOPIK if exist .env (
  for /f "usebackq tokens=1,* delims==" %%a in (`findstr /b /c:"FOLDER_TOPIK=" .env`) do set "FOLDER_TOPIK=%%b"
)
if not defined FOLDER_TOPIK set "FOLDER_TOPIK=D:\Users\Downloads\lri-tm-topik"

call :cari_python || goto :gagal
echo Memeriksa paket Python...
%PY% -m pip install --quiet --disable-pip-version-check --no-warn-script-location -r requirements.txt
if errorlevel 1 (
  echo Gagal memasang paket Python. Periksa koneksi internet, lalu coba lagi.
  goto :gagal
)

echo.
echo [1/3] Mengambil data Scopus...
if defined KERING (
  %PY% ambil_scopus.py --kering --batas 2
) else (
  %PY% ambil_scopus.py
)
if errorlevel 1 (
  echo Langkah 1 gagal. Pastikan komputer tersambung ke jaringan atau VPN IPB.
  goto :gagal
)

echo.
echo [2/3] Menempelkan publikasi baru ke topik riset...
if defined KERING (
  echo Dilewati dalam mode periksa.
  goto :langkah3
)
if not exist "%FOLDER_TOPIK%\.venv\Scripts\python.exe" (
  echo Proyek topik tidak ditemukan di %FOLDER_TOPIK%
  echo Isi baris FOLDER_TOPIK= di file .env dengan folder proyek lri-tm-topik.
  goto :gagal
)
pushd "%FOLDER_TOPIK%"
".venv\Scripts\python.exe" src\07_perbarui_otomatis.py scopus
set "KODE=%errorlevel%"
popd
if not "%KODE%"=="0" (
  echo Langkah 2 gagal. Pesan lengkapnya ada di atas.
  goto :gagal
)

:langkah3
echo.
echo [3/3] Memasukkan topik ke database...
if defined KERING (
  %PY% impor_topik.py --kering --folder-topik "%FOLDER_TOPIK%"
) else (
  %PY% impor_topik.py --folder-topik "%FOLDER_TOPIK%"
)
if errorlevel 1 (
  echo Langkah 3 gagal. Pesan lengkapnya ada di atas.
  goto :gagal
)

echo.
if defined KERING (
  echo SELESAI. Pemeriksaan berhasil; tidak ada yang disimpan.
) else (
  echo SELESAI. Publikasi, metrik, dan topik di dashboard LRI sudah terbarui.
)
set "HASIL=0"
goto :akhir

:gagal
echo.
echo GAGAL. Data yang sudah tersimpan tetap aman. Jalankan lagi setelah masalahnya beres.
set "HASIL=1"

:akhir
if not defined OTOMATIS pause
exit /b %HASIL%

:cari_python
set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY ( python --version >nul 2>nul && set "PY=python" )
if defined PY exit /b 0
echo Python tidak ditemukan.
echo Pasang Python dari https://www.python.org/downloads/ dan centang "Add python.exe to PATH".
exit /b 1
