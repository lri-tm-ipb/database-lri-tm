@echo off
rem Memasang jadwal pembaruan bulanan di komputer ini: 3-perbarui-bulanan.bat /otomatis
rem tiap tanggal 1 pukul 07.00. Kalau komputer mati pada jam itu, pembaruan dijalankan
rem begitu komputer menyala lagi. Jadwal berjalan saat pengguna Windows ini sedang login.
rem Untuk menghapus jadwal: 4-pasang-jadwal-bulanan.bat /hapus
setlocal
set "TUGAS=Pembaruan Bulanan Database LRI"
if /i "%~1"=="/hapus" goto :hapus

schtasks /create /tn "%TUGAS%" /tr "\"%~dp03-perbarui-bulanan.bat\" /otomatis" /sc monthly /d 1 /st 07:00 /f
if errorlevel 1 goto :gagal
powershell -NoProfile -Command "$t = Get-ScheduledTask -TaskName '%TUGAS%'; $t.Settings.StartWhenAvailable = $true; $t.Settings.ExecutionTimeLimit = 'PT2H'; Set-ScheduledTask -InputObject $t | Out-Null"
if errorlevel 1 goto :gagal
echo.
echo Jadwal terpasang: "%TUGAS%", tiap tanggal 1 pukul 07.00.
echo Hasil tiap pembaruan tersimpan di folder %~dp0log
goto :akhir

:hapus
schtasks /delete /tn "%TUGAS%" /f
if errorlevel 1 goto :gagal
echo Jadwal "%TUGAS%" sudah dihapus.
goto :akhir

:gagal
echo.
echo Jadwal gagal dipasang atau dihapus. Pesan lengkapnya ada di atas.

:akhir
echo.
pause
