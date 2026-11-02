@echo off
rem Memasang jadwal pembaruan bulanan di komputer ini: 3-perbarui-bulanan.bat /otomatis
rem dicoba tiap hari pukul 07.00, diulang tiap 3 jam sampai 19.00. Begitu pembaruan bulan
rem itu berhasil, percobaan berikutnya langsung selesai sampai bulan depan. Jadi kalau
rem komputer mati atau di luar jaringan IPB, pembaruan berjalan di kesempatan berikutnya.
rem Juga jalan saat memakai baterai. Batas waktu 2 jam.
rem Jadwal berjalan saat pengguna Windows ini sedang login.
rem Untuk menghapus jadwal: 4-pasang-jadwal-bulanan.bat /hapus
setlocal
set "TUGAS=Pembaruan Bulanan Database LRI"
set "HASIL=0"
if /i "%~1"=="/hapus" goto :hapus

schtasks /create /tn "%TUGAS%" /tr "\"%~dp03-perbarui-bulanan.bat\" /otomatis" /sc daily /st 07:00 /ri 180 /du 12:00 /f
if errorlevel 1 goto :gagal
rem Hanya pengaturannya yang diubah, pemicunya tetap seperti dibuat schtasks
powershell -NoProfile -Command "$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2); Set-ScheduledTask -TaskName '%TUGAS%' -Settings $s -ErrorAction Stop | Out-Null"
if errorlevel 1 goto :gagal
echo.
echo Jadwal terpasang: "%TUGAS%". Dicoba tiap hari pukul 07.00 sampai 19.00, tiap 3 jam,
echo sampai pembaruan bulan itu berhasil sekali.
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
set "HASIL=1"

:akhir
echo.
pause
exit /b %HASIL%
