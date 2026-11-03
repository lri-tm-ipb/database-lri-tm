# Prototype database LRI

Prototype ini mengalirkan data ke database Supabase LRI lewat beberapa jalur:

- **A. Form kegiatan.** Staf mengisi Google Form, datanya diperiksa otomatis, lalu
  tersimpan di tabel `kegiatan`. Kalau ada yang salah, staf menerima email berisi hal
  yang perlu diperbaiki.
- **B. Peneliti dan Scopus.** Daftar peneliti tiap unit diimpor dari Excel, lalu skrip
  Python mengambil publikasi dan metrik mereka dari Scopus API ke tabel `publikasi` dan
  `metrik_scopus`.
- **C. Dashboard.** Halaman publik yang membaca data lewat schema `dasbor`.
- **D. Daftar peneliti lewat Google Sheet.** Perubahan daftar peneliti dikirim dari
  Google Sheet dengan satu tombol, tanpa Python atau SQL Editor.
- **E. Indikator kinerja unit.** Isi sheet "Rekap Input LRI-TM" dikirim ke database tiap
  malam oleh skrip terpisah milik admin, lalu capaian dibanding target tampil di dashboard.

```
A. Staf mengisi Google Form
     → jawaban masuk Google Sheets (tetap ada sebagai salinan)
     → Apps Script (Code.gs) mengirim ke Edge Function "terima-kegiatan" + token form
     → database memeriksa token, memvalidasi isian, lalu menyimpan ke tabel kegiatan
     → hasilnya ditulis di kolom Status, Catatan, dan ID data
     → kalau ditolak, pengisi menerima email

B. File Excel peneliti → impor_peneliti.py → tabel peneliti dan peneliti_pusat
   ambil_scopus.py (dari jaringan IPB) → Scopus API → tabel publikasi, penulis_publikasi,
                                                      dan metrik_scopus

D. Google Sheet peneliti → Peneliti.gs ("Kirim ke database") → Edge Function
   "terima-peneliti" + token Sheet → tabel peneliti dan peneliti_pusat

E. Sheet Rekap Input LRI-TM → Rekap.gs (proyek Apps Script admin, tiap malam) → Edge Function
   "terima-rekap" + token rekap → tabel rekap_indikator, rekap_target, rekap_baris
```

## Proyek Supabase

| | |
|---|---|
| Organisasi | LRI-TM Database (paket Free) |
| Proyek | `lri-database`, region Singapura (`ap-southeast-1`) |
| Dashboard | https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb |
| URL Edge Function | `https://jqwuaepryecrlpvarldb.supabase.co/functions/v1/terima-kegiatan` (form kegiatan), `.../functions/v1/terima-peneliti` (Sheet peneliti), `.../functions/v1/terima-rekap` (Rekap Input LRI-TM) |

## Tautan penting

| Untuk | Tautan |
|---|---|
| Dashboard publik | https://dasbor-lri-tm.netlify.app |
| Form kegiatan (bagikan ke staf) | https://docs.google.com/forms/d/1pyCPC8B7UIvbucv94WuqHnKJ37Uj4_Z38jMfkTi1xL8/viewform |
| Form kegiatan (edit) | https://docs.google.com/forms/d/1pyCPC8B7UIvbucv94WuqHnKJ37Uj4_Z38jMfkTi1xL8/edit |
| Google Sheet peneliti (bagian D, khusus admin) | https://docs.google.com/spreadsheets/d/1kgNG8nqHS1rwCR-RO_ecIEsbZoTCVsFAO3bY7zGAuMk/edit |
| Rekap Input LRI-TM (bagian E, PIC unit dengan akun IPB) | https://docs.google.com/spreadsheets/d/1GEKD-lN9xqk0c5nasBqmAMmlf_emwKOcfd6YRXvY1LM/edit |
| Proyek Apps Script (untuk Rekap.gs) | https://script.google.com |
| Supabase: Table Editor | https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/editor |
| Supabase: SQL Editor | https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/sql/new |
| Supabase: Edge Functions | https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/functions |
| Supabase: Security Advisor | https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/advisors/security |
| Supabase: anggota organisasi (undang admin baru) | https://supabase.com/dashboard/org/abxogbqeincxpxhxtngm/team |
| Panduan admin LRI (bahasa sederhana) | https://claude.ai/artifact/W87tNFV1cXMj1pqFZmLaxz |
| Repositori kode ini (privat, organisasi GitHub LRI) | https://github.com/lri-tm-ipb/database-lri-tm |
| Netlify: pengaturan dashboard | https://app.netlify.com/projects/dasbor-lri-tm |
| Kunci dan kuota Scopus API | https://dev.elsevier.com |
| Kebijakan tampilan data Scopus | https://dev.elsevier.com/ir_cris_vivo.html |
| Arsip proyek topik lama (GitHub, privat; tidak dipakai lagi) | https://github.com/lri-tm-ipb/lri-tm-topik |

## Isi paket

| File | Fungsi | Status |
|---|---|---|
| `supabase/migrations/20261019040246_skema_dasar.sql` | Tabel `lembaga`, `pusat`, `jenis_kegiatan`, `kegiatan`, dan pengaturan keamanan | Terpasang di proyek |
| `supabase/migrations/20261019040327_fungsi_form.sql` | Token form dan fungsi validasi | Terpasang di proyek |
| `supabase/migrations/20261019053812_peneliti_scopus.sql` | Unit BRAIN dan LRI-TM, tabel peneliti dan Scopus, role `pengambil_scopus` | Terpasang di proyek |
| `supabase/migrations/20261019055121_keterangan_kolom_scopus.sql` | Keterangan kolom `publikasi` sesuai aturan Elsevier | Terpasang di proyek |
| `supabase/migrations/20261022030959_profil_tambahan_topik.sql` | Profil Scopus kedua per peneliti, tabel topik riset | Terpasang di proyek |
| `supabase/migrations/20261022062437_simpan_topik.sql` | Fungsi `simpan_topik` untuk `perbarui_topik.py` | Terpasang di proyek |
| `supabase/migrations/20261022064922_dasbor.sql` | Schema `dasbor`: fungsi baca publik untuk dashboard (bagian C) | Terpasang; `dasbor` sudah ada di Exposed schemas |
| `supabase/migrations/20261026030004_sheet_peneliti.sql` | Cakupan token, `tanpa_gelar`, dan `sinkron_peneliti` untuk Google Sheet peneliti (bagian D) | Terpasang 26 Oktober 2026 |
| `supabase/functions/terima-peneliti/index.ts` | Edge Function penerima Google Sheet peneliti (bagian D) | Terpasang 26 Oktober 2026 (`verify_jwt = false`) |
| `apps-script/Peneliti.gs` | Kode untuk Google Sheet peneliti: menu "Database LRI" (bagian D) | Terpasang di Sheet "Peneliti LRI-TM" (26 Oktober 2026) |
| `supabase/migrations/20261026043335_rekap_indikator.sql` | Tabel dan aturan hitung indikator kinerja, `sinkron_rekap`, `dasbor.indikator` (bagian E) | Terpasang 26 Oktober 2026 |
| `supabase/functions/terima-rekap/index.ts` | Edge Function penerima Rekap Input LRI-TM (bagian E) | Terpasang 26 Oktober 2026 (`verify_jwt = false`) |
| `apps-script/Rekap.gs` | Pengirim Rekap Input LRI-TM, untuk proyek Apps Script terpisah milik admin (bagian E) | Terpasang di proyek Apps Script Haidar (26 Oktober 2026) |
| `supabase/migrations/20261029065748_daftar_publikasi_topik.sql` | Fungsi `daftar_publikasi_topik` untuk `perbarui_topik.py`: judul dan abstrak publikasi 2023+, hanya untuk role `pengambil_scopus` | Terpasang 29 Oktober 2026 |
| `dasbor/index.html`, `dasbor/logo-lri-ipb.png`, `dasbor/_headers`, `dasbor/netlify.toml` | Halaman dashboard riset LRI-TM, membaca data langsung dari Supabase. Tema situs LRI IPB (biru IPB, aksen emas, Manrope dan Inter), logo IPB University / International Research Institute (salinan dari lri.ipb.ac.id, disembunyikan saat ditempel di situs LRI), ilustrasi garis | Terbit di https://dasbor-lri-tm.netlify.app (tema IPB sejak 2 November 2026) |
| `supabase/functions/terima-kegiatan/index.ts` | Edge Function penerima form | Terpasang di proyek |
| `apps-script/Code.gs` | Kode untuk Google Sheets (langkah A3) | Terpasang di spreadsheet form |
| `skrip/impor_peneliti.py` | Impor daftar peneliti dari Excel | Data 2026 sudah diimpor |
| `skrip/ambil_scopus.py` | Mengambil data Scopus ke database | **Perlu dijalankan dari jaringan IPB (bagian B)** |
| `skrip/perbarui_topik.py`, `topik/` | Menempelkan publikasi ke 27 topik riset dengan model BERTopic di folder `topik/`, lalu menyimpannya ke database | Sejak 29 Oktober 2026 menggantikan `impor_topik.py` dan proyek `lri-tm-topik` di pembaruan bulanan |
| `skrip/latih_topik.py` | Melatih ulang model topik dari publikasi di database, menulis model baru dan tabel nama topik untuk pakar | Diuji 29 Oktober 2026: mereproduksi model 27 topik |
| `skrip/1-uji-coba.bat`, `skrip/2-ambil-semua.bat` | Menjalankan `ambil_scopus.py` di Windows dengan klik dua kali | |
| `skrip/3-perbarui-bulanan.bat` | Pembaruan bulanan sekali klik: ambil Scopus, lalu perbarui topik riset. Pertama kali, memasang Python dan paket di folder `.venv`. `/kering` = periksa tanpa menyimpan, `/otomatis` = tanpa jeda, log ke `skrip/log/`, dilewati kalau bulan itu sudah berhasil (`skrip/log/selesai-<tahun-bulan>.txt`). Di luar jaringan IPB berhenti di peneliti pertama dengan kode 3 | Dipakai sejak 2 November 2026 |
| `skrip/4-pasang-jadwal-bulanan.bat` | Memasang jadwal Task Scheduler: `3-perbarui-bulanan.bat /otomatis` tiap hari pukul 07.00, diulang tiap 3 jam sampai 19.00, sampai pembaruan bulan itu berhasil sekali; jalan begitu komputer menyala kalau terlewat, juga saat memakai baterai. `/hapus` = hapus jadwal | Tidak dipakai di laptop admin (pembaruan manual, keputusan 2 November 2026); masih terpasang di laptop Haidar sampai serah terima |
| `skrip/BACA-SAYA.txt` | Petunjuk singkat untuk staf yang menjalankan pengambilan Scopus | |
| `skrip/.env.contoh`, `skrip/requirements.txt`, `skrip/requirements-topik.txt` | Contoh pengaturan dan daftar paket Python (`requirements-topik.txt`: paket BERTopic dengan versi terkunci, untuk `.venv`) | |
| `tests/` | Uji otomatis lokal, untuk pengembangan lanjutan | Opsional |
| `CLAUDE.md`, `HANDOVER.md`, `.mcp.json`, `.claude/settings.json` | Konteks, status, koneksi Supabase read-only, dan aturan akses untuk Claude Code | Dibaca otomatis oleh Claude Code |

## Yang perlu dilakukan setelah pembaruan 19 Oktober 2026

1. **Perbarui pilihan form.** Selesai: dicek 22 Oktober 2026, form sudah memuat BRAIN dan
   LRI-TM. Kalau isi tabel `pusat` atau `jenis_kegiatan` berubah lagi, buka Apps Script di
   spreadsheet form, pilih fungsi `perbaruiPilihanForm`, lalu klik **Jalankan**.
2. **Isi data Scopus** dengan langkah B1–B5.
3. **Periksa temuan di daftar peneliti** (bagian B, "Temuan di file sumber").

---

## A. Form kegiatan

### Pemasangan (sekali saja, sekitar 15 menit)

#### A1. Buat token form di Supabase

1. Buka [SQL Editor proyek](https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/sql/new).
2. Jalankan perintah ini:
   ```sql
   select private.buat_token_form('form-kegiatan-lri-tm');
   ```
3. Salin hasilnya (64 karakter). Token hanya tampil sekali. Kalau hilang, jalankan
   perintah yang sama untuk membuat token baru; token lama otomatis tidak berlaku.

Database hanya menyimpan hash token, jadi token asli tidak bisa dilihat kembali.

#### A2. Buat spreadsheet

Dengan akun IPB, buat Google Sheets baru di Shared Drive LRI, misalnya
"Database LRI – input kegiatan". Biarkan kosong.

#### A3. Pasang skrip

1. Di spreadsheet tadi, buka **Ekstensi → Apps Script**.
2. Hapus isi file `Code.gs` di editor, lalu tempel seluruh isi `apps-script/Code.gs`.
3. Klik ikon simpan.

#### A4. Isi properti skrip

Di editor Apps Script, buka **Setelan proyek** (ikon roda gigi) → **Properti skrip** →
**Tambahkan properti skrip**:

| Properti | Isi |
|---|---|
| `URL_FUNGSI` | `https://jqwuaepryecrlpvarldb.supabase.co/functions/v1/terima-kegiatan` |
| `TOKEN_FORM` | Token dari langkah A1 |
| `EMAIL_ADMIN` | Email admin yang menerima peringatan (opsional, tapi disarankan) |

#### A5. Jalankan `siapkanSemua`

1. Kembali ke editor, pilih fungsi `siapkanSemua` di daftar fungsi, lalu klik **Jalankan**.
2. Google akan meminta izin. Pilih akun IPB-mu. Kalau muncul peringatan
   "Google belum memverifikasi aplikasi ini", klik **Lanjutan** → **Buka ... (tidak aman)**.
   Peringatan ini normal untuk skrip buatan sendiri.
3. Tunggu sampai selesai, lalu lihat **Log eksekusi**. Isinya link form untuk staf dan
   link untuk mengedit form.

`siapkanSemua` melakukan tiga hal:
- menguji koneksi ke Supabase (berhenti dengan pesan jelas kalau URL atau token salah),
- membuat form dengan 8 pertanyaan. Pilihan pusat dan jenis kegiatan diambil langsung
  dari database, dan form langsung terhubung ke spreadsheet ini,
- memasang dua pemicu: saat form dikirim, dan coba ulang setiap 6 jam.

Fungsi ini aman dijalankan ulang: form tidak dibuat dua kali dan pemicu tidak berlipat.

#### A6. Rapikan dan bagikan

1. Pindahkan file form (ada di My Drive) ke folder Shared Drive LRI.
2. Bagikan link form ke staf.

#### A7. Uji coba

1. Isi form dengan data yang benar. Di sheet jawaban, kolom **Status** akan berisi
   `Masuk` dan kolom **ID data** berisi nomor.
2. Isi form dengan tanggal dua tahun ke depan. Status akan `Ditolak`, dan email
   pengisi menerima penjelasannya.
3. Lihat datanya di Supabase: [Table Editor](https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/editor) → tabel `kegiatan`.

### Pertanyaan di form

Kalau form dibuat manual (bukan lewat `siapkanSemua`), judul pertanyaan harus sama persis:

| Judul | Jenis | Wajib | Catatan |
|---|---|---|---|
| Nama kegiatan | Jawaban singkat | Ya | 3–300 karakter |
| Pusat | Dropdown | Ya | Pilihan sama persis dengan kolom `nama_singkat` di tabel `pusat` |
| Tanggal kegiatan | Tanggal | Ya | Paling lama setahun ke depan, tidak sebelum 2020 |
| Jenis kegiatan | Dropdown | Ya | Pilihan sama persis dengan tabel `jenis_kegiatan` |
| Lokasi | Jawaban singkat | Tidak | Maksimal 200 karakter |
| Deskripsi singkat | Paragraf | Tidak | Maksimal 3.000 karakter |
| Jumlah peserta | Jawaban singkat | Tidak | Angka bulat |
| Link dokumentasi | Jawaban singkat | Tidak | Diawali `https://` |

Form juga harus mengumpulkan alamat email pengisi.

### Arti kolom Status

| Status | Artinya | Yang terjadi selanjutnya |
|---|---|---|
| `Masuk` | Data tersimpan. **ID data** = `id` di tabel `kegiatan` | Selesai |
| `Ditolak` | Data tidak lolos pemeriksaan. Alasannya ada di **Catatan** | Pengisi menerima email dan mengisi ulang form. Baris ini tidak dicoba ulang |
| `Tertunda` | Ada gangguan: token, koneksi, atau pengaturan | Dicoba ulang otomatis setiap 6 jam. Admin menerima peringatan, paling banyak sekali sehari |
| (kosong) | Belum diproses | Diproses saat coba ulang berikutnya |

### Tugas admin

| Kebutuhan | Caranya |
|---|---|
| Menambah atau menyembunyikan pusat dan jenis kegiatan | Ubah tabel `pusat` atau `jenis_kegiatan` di Table Editor (isi `aktif` dengan `false` untuk menyembunyikan), lalu jalankan `perbaruiPilihanForm` di Apps Script |
| Mengganti token | Ulangi langkah A1, perbarui `TOKEN_FORM`, lalu jalankan `ujiKoneksi` |
| Mengirim ulang semua yang tertunda sekarang juga | Jalankan `prosesSemuaTertunda` |
| Memperbaiki data yang sudah masuk | Ubah langsung di Table Editor. Kolom `diperbarui_pada` terisi otomatis |

### Kalau ada masalah

| Gejala | Kemungkinan penyebab | Solusi |
|---|---|---|
| Tertunda: "Token form tidak valid" | Token salah ketik atau sudah diganti | Buat token baru (langkah A1), perbarui `TOKEN_FORM`, jalankan `prosesSemuaTertunda` |
| Tertunda: "Server tidak bisa dihubungi" atau "Server membalas kode 5xx" | Proyek Supabase dijeda, atau ada gangguan sementara | Buka dashboard Supabase. Kalau proyek dijeda, klik **Restore project**. Setelah aktif, jalankan `prosesSemuaTertunda` |
| Tertunda: "Kolom berikut tidak ditemukan" | Judul pertanyaan di form diubah | Kembalikan judulnya, atau sesuaikan `PENGATURAN.JUDUL` di skrip |
| Tidak terjadi apa-apa setelah form dikirim | Pemicu belum terpasang | Jalankan `pasangPemicu`, lalu cek menu **Pemicu** (ikon jam) di editor |
| `siapkanSemua` berhenti: "Koneksi ke Supabase gagal" | `URL_FUNGSI` atau `TOKEN_FORM` salah | Periksa properti skrip. Baca penjelasan lengkapnya di Log eksekusi |
| Izin ditolak, atau skrip tidak boleh menghubungi layanan luar | Kebijakan Google Workspace IPB | Minta DSITD mengizinkan Apps Script mengakses URL di luar Google |
| Staf tidak menerima email penolakan | Masuk folder spam, atau kuota email harian Apps Script habis | Minta staf memeriksa spam. Status dan alasan tetap tercatat di sheet |

---

## B. Peneliti dan data Scopus

### Tabel

| Tabel | Isi |
|---|---|
| `pusat` | 7 unit: lima pusat studi, kelompok riset BRAIN, dan LRI-TM sendiri. Kolom `alias` berisi nama lain unit di file sumber, misalnya "PS Sawit" |
| `peneliti` | Satu baris per orang: nama dengan gelar, nama tanpa gelar, ID Scopus, ID Google Scholar, dan `scopus_diambil_pada` (kapan data Scopus-nya terakhir diambil) |
| `peneliti_pusat` | Keanggotaan peneliti di unit per tahun (`periode`) beserta kategorinya. Satu orang bisa tercatat di lebih dari satu unit |
| `publikasi` | Publikasi terindeks Scopus: judul, tahun, nama jurnal, jenis dokumen, DOI, jumlah sitasi, dan tautan Scopus. Satu baris per publikasi |
| `penulis_publikasi` | Penghubung publikasi dan peneliti LRI. Publikasi yang ditulis bersama beberapa peneliti LRI tetap satu baris di `publikasi` |
| `metrik_scopus` | Jumlah dokumen, jumlah sitasi, dan h-index profil Scopus per peneliti. Satu baris per tanggal pengambilan, jadi perkembangannya bisa dilihat |
| `profil_scopus_tambahan` | Scopus Author ID kedua (dan seterusnya) untuk peneliti yang punya lebih dari satu profil. `ambil_scopus.py` mengambil publikasi dari semua profilnya; metrik tetap dari profil utama. Satu ID hanya boleh dipakai sekali, sebagai ID utama atau tambahan |
| `topik` | Topik riset hasil pemodelan topik. Kolom `model` (yang terbaru `bertopic_lri_tm_scopus_2026_10`), `nomor` topik di model itu, `nama`, `kata_kunci` |
| `topik_publikasi` | Topik tiap publikasi, satu topik per model. Saat menghitung, saring dulu berdasarkan `topik.model` |

### Data yang sudah diimpor

- **Daftar peneliti 2026** dari `Peneliti_Dosen_Pusat_Studi_LRITM_2026.xlsx`: 52 baris
  menjadi 51 peneliti, karena Hendri Wijaya tercatat di SBRC dan BRAIN.
- **Dari proyek topik `lri-tm-topik`** (22 Oktober 2026):
  - ID Scopus Edy Hartulistiyoso dan profil kedua Anas Miftah Fauzi, Wisnu Ananta Kusuma,
    dan Fitriya Nur Annisa Dewi, dari `peneliti_master_scopus.csv` yang diverifikasi lewat
    DOI. Sekarang 35 peneliti punya ID Scopus.
  - 260 publikasi tahun 2023–2026 dari cache Scopus proyek itu (data per 24 September
    2026), terhubung ke 24 peneliti LRI penulisnya. Abstrak, kata kunci, dan metrik belum
    ada; ketiganya terisi saat `ambil_scopus.py` dijalankan.
  - 20 topik BERTopic (model `bertopic_lri_tm_scopus`) beserta topik tiap publikasi.
  - 34 publikasi hanya ditulis Budi Mulyanto atau Supijatno, yang atas keputusan Haidar
    tidak dimasukkan ke daftar peneliti 2026. Publikasinya tetap tersimpan tanpa penulis LRI.
- **Pengambilan Scopus dan topik** (22 Oktober 2026): 50 dari 51 peneliti punya ID Scopus,
  1.964 publikasi, 774 di antaranya sejak 2023. 27 topik model
  `bertopic_lri_tm_scopus_2026_10` menautkan 773 publikasi 2023+ (satu publikasi berjenis
  erratum/editorial dikecualikan proyek topik). Model lama `bertopic_lri_tm_scopus`
  (20 topik, 260 publikasi) masih tersimpan.

### Temuan di file sumber

| Temuan | Yang dilakukan saat impor | Perlu dicek |
|---|---|---|
| Tautan Scopus Miftahudin berisi ID 7409801185, sama dengan ID Antonius Suwanto | Menurut Scopus, ID itu milik Miftahudin. Dibetulkan 22 Oktober 2026: Antonius 6603510946, Miftahudin 7409801185 + profil kedua | Selesai |
| Tautan Scopus 7 pimpinan unit kosong | ID diambil dari halaman LRI Teknologi Maju dan ditandai di kolom `catatan`. Ketujuhnya cocok dengan hasil verifikasi DOI di proyek `lri-tm-topik` | Selesai |
| 16 peneliti tidak punya ID Scopus (tautannya hanya pencarian nama) | 15 ditemukan 22 Oktober 2026 (Miftahudin di baris atas, 14 lewat pencarian nama di Scopus dengan bukti publikasi bersama rekan LRI). Alysa Kamira Kurniani Tirta tidak punya profil Scopus | Empat ID bertanda "perlu dikonfirmasi pusat" di kolom `catatan` |
| Pimpinan unit di situs LRI yang tidak ada di file: I Wayan Budiastra, Budi Mulyanto, Supijatno, Huda Shalahudin Darusman | Tidak diimpor. Budi Mulyanto dan Supijatno sengaja tidak dimasukkan (keputusan 22 Oktober 2026) | Hanya kalau daftar resminya berubah |

Daftar peneliti tanpa ID Scopus bisa dilihat di SQL Editor:

```sql
select p.nama_tanpa_gelar, u.nama_singkat as unit
from public.peneliti p
join public.peneliti_pusat pp on pp.peneliti_id = p.id
join public.pusat u on u.id = pp.pusat_id
where p.scopus_author_id is null
order by u.id, p.nama_tanpa_gelar;
```

### Menjalankan pengambilan Scopus

Syarat:
- Python 3.10 atau lebih baru.
- Komputer terhubung ke jaringan IPB (Wi-Fi atau kabel kampus) atau VPN IPB. Scopus
  mengenali langganan IPB dari alamat IP; di luar jaringan IPB, Scopus menolak akses.
- Kunci API Elsevier (langkah B1).

#### B1. Buat kunci API Elsevier

Buka https://dev.elsevier.com, masuk dengan akun Elsevier (daftar dengan email IPB kalau
belum punya), lalu buat API key di menu **My API Key**. Simpan kuncinya.

#### B2. Buat kata sandi untuk skrip

Di [SQL Editor](https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb/sql/new), jalankan:

```sql
select private.atur_kata_sandi_pengambil_scopus();
```

Salin hasilnya. Kata sandi hanya tampil sekali. Menjalankan perintah ini lagi membuat
kata sandi baru, dan kata sandi lama langsung tidak berlaku.

Kata sandi ini milik role `pengambil_scopus`, yang hanya bisa membaca daftar peneliti
dan menyimpan hasil Scopus. Kata sandi database utama tidak dipakai.

#### B3. Isi file `.env`

1. Di dashboard Supabase, klik **Connect**, lalu lihat bagian **Session pooler**.
   Connection string-nya kira-kira seperti ini:
   ```
   postgresql://postgres.jqwuaepryecrlpvarldb:[YOUR-PASSWORD]@aws-....pooler.supabase.com:5432/postgres
   ```
2. Di folder `skrip`, salin `.env.contoh` menjadi `.env`.
3. Isi `DATABASE_URL` dengan connection string tadi, dengan tiga perubahan:
   - `postgres.` di awal nama pengguna diganti `pengambil_scopus.`
   - `[YOUR-PASSWORD]` diganti kata sandi dari B2
   - tambahkan `?sslmode=require` di akhir
4. Isi `SCOPUS_API_KEY` dengan kunci dari B1.

#### B4. Pasang paket Python

```bash
cd skrip
pip install -r requirements.txt
```

#### B5. Jalankan

Di Windows, cukup klik dua kali `1-uji-coba.bat` (3 peneliti), lalu `2-ambil-semua.bat`.
Untuk pembaruan bulanan lengkap (Scopus, topik, impor topik) pakai `3-perbarui-bulanan.bat`;
lihat `skrip/BACA-SAYA.txt`.
Keduanya memasang paket Python yang dibutuhkan secara otomatis, jadi langkah B4 bisa
dilewati. Di sistem lain, atau lewat terminal:

Uji coba dengan 3 peneliti dulu:

```bash
python ambil_scopus.py --batas 3
```

Setiap peneliti menghasilkan satu baris, misalnya
`[1/3] <nama> (<ID Scopus>): <n> publikasi, <n> baru, h-index <n>`, lalu ringkasan dan
sisa kuota kunci API. Periksa tabel `publikasi` dan `metrik_scopus` di Table Editor.
Kalau sudah sesuai, ambil semuanya:

```bash
python ambil_scopus.py
```

Pilihan lain: `--tahun-mulai 2023` hanya mengambil publikasi sejak 2023, dan `--kering`
mengambil data tanpa menyimpan (untuk memeriksa akses).

**Seberapa sering:** sebulan sekali cukup. Setiap kali dijalankan, publikasi baru
ditambahkan, publikasi lama diperbarui (misalnya jumlah sitasi), dan satu baris baru
dicatat di `metrik_scopus`. Peneliti yang paling lama belum diambil didahulukan, jadi
kalau kuota habis di tengah jalan, pengambilan berikutnya melanjutkan dari situ.

**Kuota:** Elsevier membatasi jumlah permintaan per minggu untuk setiap kunci API.
Satu peneliti butuh sekitar 2 permintaan ditambah 1 permintaan per 25 publikasi, jadi
50 peneliti masih jauh di bawah batas.

### Topik riset (BERTopic)

Topik riset dihitung di proyek ini oleh `skrip/perbarui_topik.py`, dengan model BERTopic
di folder `topik/`:

- `topik/bertopic_lri_tm_scopus_2026_10.pickle`: model 27 topik, dilatih 22 Oktober 2026
  (di proyek `lri-tm-topik`, yang sekarang hanya arsip)
- `topik/bertopic_lri_tm_scopus_2026_10.csv`: nomor, nama, dan kata kunci tiap topik

Skrip membaca judul dan abstrak publikasi berpenulis LRI sejak 2023 lewat
`private.daftar_publikasi_topik`, melewati erratum, editorial, dan jenis sejenisnya, lalu
menempelkan tiap publikasi ke topik yang sudah ada. Model tidak dilatih ulang, jadi nama
topik tetap. Hasilnya disimpan lewat `private.simpan_topik` dengan `DATABASE_URL` yang sama
seperti `ambil_scopus.py`. `3-perbarui-bulanan.bat` menjalankannya setelah pengambilan
Scopus, sehingga publikasi baru langsung bertopik.

Paketnya berat (BERTopic dan PyTorch, sekitar 2 GB) dan versinya dikunci di
`skrip/requirements-topik.txt`, sama dengan saat model dilatih. `3-perbarui-bulanan.bat`
memasangnya di folder `.venv` saat pertama kali. Menjalankan sendiri dari folder proyek:

```bat
.venv\Scripts\python.exe skrip\perbarui_topik.py --kering
.venv\Scripts\python.exe skrip\perbarui_topik.py
```

- `--kering` menempelkan topik dan menampilkan jumlah publikasi per topik tanpa menyimpan.
- Pertama kali, model bahasa `paraphrase-multilingual-MiniLM-L12-v2` (sekitar 460 MB)
  diunduh dan disimpan di komputer.
- Menjalankan ulang aman: tautan yang sudah ada tidak digandakan, dan jumlah publikasi
  yang pindah topik dilaporkan.

#### Melatih ulang model topik

Model tidak perlu dilatih ulang tiap bulan: publikasi baru tetap masuk ke topik terdekat.
Latih ulang kalau muncul bidang riset baru atau korpusnya sudah jauh lebih besar, misalnya
setahun sekali. Hasilnya model baru dengan nomor topik yang artinya berbeda, jadi semua
topik perlu diberi nama ulang bersama pakar. Dashboard tidak berubah sampai langkah 3.

1. Latih model baru (beberapa menit). Nama model bebas, asal belum dipakai:
   ```bat
   .venv\Scripts\python.exe skrip\latih_topik.py --model bertopic_lri_tm_scopus_2027_10
   ```
   Hasilnya `topik/<model>.pickle` dan `topik/<model>.csv`. Tabel berisi jumlah publikasi,
   kata kunci, dan contoh judul tiap topik, serta kolom `mirip_topik_lama`: topik model
   sekarang yang paling banyak berbagi publikasi dengannya, misalnya
   `Produksi Biodiesel & Rekayasa Katalis (85%)`.
2. Isi kolom `nama_topik_disepakati` untuk setiap topik. Kalau memakai Excel, simpan lagi
   sebagai CSV UTF-8 dengan pemisah titik koma. Kalau `mirip_topik_lama` mendekati 100%, nama lama biasanya
   bisa dipakai lagi.
3. Uji lalu simpan, kemudian ganti `MODEL_BAWAAN` di `skrip/perbarui_topik.py` dengan nama
   model baru supaya pembaruan bulanan ikut memakainya:
   ```bat
   .venv\Scripts\python.exe skrip\perbarui_topik.py --model bertopic_lri_tm_scopus_2027_10 --kering
   .venv\Scripts\python.exe skrip\perbarui_topik.py --model bertopic_lri_tm_scopus_2027_10
   ```
   Dashboard memakai model yang paling akhir disimpan. Model lama tetap ada di database
   dan di folder `topik/`.
4. Commit kedua berkas model baru dan perubahan `MODEL_BAWAAN`.

Setelannya sama dengan pelatihan Oktober 2026 (`--n-neighbors 8 --min-topic-size 8
--metode eom`), dipilih dari 32 kombinasi untuk 773 publikasi: 27 topik, topik terbesar
8,7%, terkecil 11 publikasi, dan outlier awal paling sedikit. Kalau topiknya terlalu kasar
atau terpecah kecil-kecil, coba setelan lain dengan nama model percobaan, lalu hapus
berkas percobaan yang tidak dipakai. Diuji 29 Oktober 2026: dengan data dan setelan yang
sama, skrip ini menghasilkan ulang 27 topik yang sama persis (773 dari 773 publikasi, kata
kunci sama).

### Memasang pembaruan bulanan di komputer baru

Untuk memasang alat pembaruan di laptop admin LRI. Keputusan Haidar (2 November 2026):
pembaruan dijalankan **manual** oleh admin tiap bulan, tanpa jadwal otomatis, supaya lebih
terkontrol dan admin mengenal datanya. Tidak ada data yang dipindah: semua data ada di
Supabase, dan laptop hanya alat pengambil. Pakai laptop Windows yang bisa tersambung ke
jaringan atau VPN IPB, dengan sekitar 5 GB ruang kosong. Dikerjakan sekali, sebaiknya
bersama pengembang, dalam satu sesi.

Siapkan dulu:
- Akun GitHub yang sudah menerima undangan organisasi `lri-tm-ipb`.
- Kunci API Elsevier milik admin (B1). Jangan memakai kunci orang lain, karena kunci ikut
  akun pembuatnya.
- Akses Owner Supabase, untuk membuat kata sandi skrip di langkah 3.
- Jadwal otomatis di komputer lama sudah dihapus (`4-pasang-jadwal-bulanan.bat /hapus`).
  Setelah langkah 3, kata sandi di komputer lama tidak berlaku lagi.

Langkah, di Command Prompt:

1. Pasang Python 3.12.10 (Windows installer 64-bit) dari
   https://www.python.org/downloads/release/python-31210/ (centang **Add python.exe to
   PATH**) dan Git dari https://git-scm.com. Harus 3.12: dengan 3.13 ke atas langkah topik
   gagal ("IndexError: pop from empty list"), karena model dilatih dengan 3.12 dan paketnya
   dikunci untuk versi itu. Berhasil kalau `py -3.12 --version` dan
   `git --version` menampilkan versinya.
2. Ambil kode. Perintah ini mengunduh seluruh folder proyek, termasuk model topik; file
   rahasia tidak ikut. Saat pertama kali, jendela login GitHub muncul.
   ```bat
   mkdir C:\LRI
   cd /d C:\LRI
   git clone https://github.com/lri-tm-ipb/database-lri-tm.git
   ```
3. Buat kata sandi skrip (B2): di SQL Editor Supabase jalankan
   `select private.atur_kata_sandi_pengambil_scopus();` dan salin hasilnya. Hanya tampil
   sekali, dan kata sandi lama langsung tidak berlaku, jadi kerjakan langkah 3–5 di hari
   yang sama.
4. Isi pengaturan: `DATABASE_URL` diisi alamat lengkap yang dicontohkan di file itu
   (`postgresql://pengambil_scopus...`), dengan hanya kata `KATA_SANDI` yang diganti kata
   sandi dari langkah 3; `SCOPUS_API_KEY` diisi kunci API. Simpan dengan Ctrl+S.
   ```bat
   cd /d C:\LRI\database-lri-tm\skrip
   copy .env.contoh .env
   notepad .env
   ```
5. Dari jaringan IPB, uji tanpa menyimpan: `3-perbarui-bulanan.bat /kering`. Pertama kali
   butuh 10–20 menit, karena Python dan paket BERTopic dipasang di folder `.venv` (sekitar
   2 GB) dan model bahasa (sekitar 460 MB) diunduh. Berhasil kalau daftar 27 topik muncul
   dan tertulis "SELESAI. Pemeriksaan berhasil".
6. Jalankan sungguhan sekali: klik dua kali `3-perbarui-bulanan.bat`. Berhasil kalau
   tertulis "SELESAI. Publikasi, metrik, dan topik di dashboard LRI sudah terbarui" dan
   "Data Scopus per" di dashboard menunjukkan tanggal hari itu.

Setelah itu hapus `skrip\.env` di komputer lama. Tiap awal bulan admin cukup menyambungkan
laptop ke jaringan atau VPN IPB lalu mengklik dua kali `3-perbarui-bulanan.bat`; pasang
pengingat di kalender, karena tidak ada jadwal otomatis. Perubahan kode di GitHub diambil
dengan `git pull` di `C:\LRI\database-lri-tm`.

Jadwal otomatis tetap tersedia kalau suatu saat dibutuhkan: `4-pasang-jadwal-bulanan.bat`
memasang tugas Task Scheduler "Pembaruan Bulanan Database LRI" yang mencoba tiap hari pukul
07.00 sampai 19.00 (tiap 3 jam) sampai pembaruan bulan itu berhasil, dan hanya berjalan
saat akun Windows itu login. Hanya satu komputer yang boleh terjadwal.

| Pesan | Penyebab | Solusi |
|---|---|---|
| `'py' is not recognized` atau `Python 3.12 tidak ditemukan` | Python 3.12 belum terpasang atau tidak masuk PATH | Pasang ulang Python 3.12.10 dan centang **Add python.exe to PATH** |
| `IndexError: pop from empty list` di langkah topik (dari `numba`) | Folder `.venv` dibuat dengan Python 3.13 ke atas | Pasang Python 3.12.10, lalu jalankan lagi; `.venv` versi lain kini dibuat ulang otomatis |
| `Repository not found` saat clone | Akun GitHub belum anggota `lri-tm-ipb` | Terima undangan di https://github.com/orgs/lri-tm-ipb/invitation |
| `Gagal memasang paket Python` | Internet putus saat memasang paket | Jalankan lagi; paket yang sudah terpasang tidak diunduh ulang |
| `File model topik tidak ditemukan` | Folder `topik` tidak lengkap | Jalankan `git pull` di `C:\LRI\database-lri-tm` |
| `password authentication failed` | Kata sandi di `DATABASE_URL` salah atau sudah diganti | Salin ulang, atau buat kata sandi baru (B2) |
| `DATABASE_URL di file .env bukan alamat database yang lengkap` | Yang ditempel hanya kata sandinya | Pakai alamat lengkap dari `.env.contoh`, ganti hanya bagian `KATA_SANDI` |

**Catatan di `skrip\log`.** Hasil tiap pembaruan lewat jadwal (`/otomatis`) ada di folder ini. Percobaan di luar jaringan
IPB tidak mengubah data: catatannya hanya disimpan sebagai
`skrip\log\di-luar-jaringan-ipb-terakhir.txt`, lalu jadwal mencoba lagi 3 jam kemudian.
Pembaruan bulan itu sudah berhasil kalau ada `skrip\log\selesai-<tahun-bulan>.txt`, misalnya
`selesai-2026-11.txt`. Untuk menjalankannya lagi bulan itu, klik dua kali
`3-perbarui-bulanan.bat`; penanda tidak menghalangi jalan manual.

Pesan lain ada di "Kalau ada masalah (skrip Scopus)" di bawah.

### Mengubah daftar peneliti

| Kebutuhan | Caranya |
|---|---|
| Menambah peneliti, memindah unit, atau mengeluarkan peneliti | Lewat Google Sheet peneliti (bagian D), setelah Sheet itu terpasang |
| Mengisi ID Scopus yang kosong | Table Editor → `peneliti` → kolom `scopus_author_id` (angka saja; format lain ditolak database). Peneliti itu didahulukan pada pengambilan berikutnya |
| Mencatat profil Scopus kedua | Table Editor → `profil_scopus_tambahan` → tambah baris berisi `scopus_author_id` dan `peneliti_id`. Database menolak ID yang sudah dipakai sebagai ID utama atau tambahan |
| Mengganti ID Scopus yang salah setelah publikasinya terambil | Ganti `scopus_author_id`, kosongkan `scopus_diambil_pada`, lalu hapus baris peneliti itu di `penulis_publikasi` supaya publikasi dari profil yang salah tidak ikut terhitung |
| Peneliti keluar dari unit | Ubah `aktif` menjadi `false`. Datanya tetap ada, tetapi tidak diambil lagi dari Scopus |
| Memeriksa file Excel sebelum impor | `python impor_peneliti.py file.xlsx --periode 2027`. Temuan seperti ID ganda dicetak di layar; database tidak diubah |
| Daftar induk untuk menambah peneliti | Google Sheet "Peneliti LRI-TM" (bagian D). Isinya sama dengan `Peneliti_LRITM_2026_terkini.xlsx` (22 Oktober), ditambah kolom Aktif dan Status. Jangan memakai `Peneliti_Dosen_Pusat_Studi_LRITM_2026.xlsx` yang lama: file lama masih memuat ID dan ejaan yang salah, sehingga impor ulang bisa membuat peneliti ganda |
| Mengimpor daftar tahun baru | `python impor_peneliti.py file.xlsx --periode 2027 --sql impor_2027.sql`, lalu buka `impor_2027.sql`, tempel seluruh isinya di SQL Editor, dan klik **Run**. Hasilnya menunjukkan jumlah peneliti baru, yang diperbarui, dan baris yang dilewati beserta alasannya. Peneliti lama dikenali lewat ID Scopus, ID Google Scholar, lalu nama, jadi tidak dobel |
| Mengimpor tanpa SQL Editor | `python impor_peneliti.py file.xlsx --periode 2027 --kirim`. Butuh `DATABASE_URL_ADMIN` di `.env`: connection string Session pooler untuk role `postgres` dengan kata sandi database. Hanya untuk admin yang sudah memegang kata sandi itu |

### Aturan Elsevier untuk dashboard

Institusi pelanggan Scopus boleh menyimpan metadata yang diambil lewat API selamanya dan
menampilkannya, dengan syarat:

- Cantumkan "Sumber: Scopus" dan tautan ke halaman Scopus tiap publikasi (kolom `tautan_scopus`).
- **Abstrak tidak boleh ditampilkan publik.** Kolom `abstrak` hanya untuk analisis
  internal, misalnya pemodelan topik. Kata kunci penulis (`kata_kunci`) tidak disebut
  sebagai kolom yang boleh ditampilkan, jadi perlakukan sama.
- **Jumlah sitasi per publikasi boleh ditampilkan, tetapi jangan dijumlahkan untuk
  tampilan publik**, misalnya total sitasi per pusat. Penjumlahan seperti itu hanya
  untuk analisis internal.
- h-index, jumlah dokumen, dan jumlah sitasi profil penulis termasuk metrik penulis yang
  boleh ditampilkan.

Sumber: [Elsevier, kebijakan IR/CRIS/VIVO](https://dev.elsevier.com/ir_cris_vivo.html).
Kebijakan ini ditulis untuk repositori dan sistem informasi riset institusi. Sebelum
dashboard dipasang di situs publik LRI, konfirmasikan dulu ke Perpustakaan IPB sebagai
pengelola langganan Scopus.

### Kalau ada masalah (skrip Scopus)

| Pesan | Penyebab | Solusi |
|---|---|---|
| `Scopus menolak akses (401)` | Komputer tidak di jaringan atau VPN IPB, atau kunci API salah | Sambungkan ke jaringan atau VPN IPB, lalu periksa `SCOPUS_API_KEY`. Kalau tetap ditolak, tanyakan InstToken ke Perpustakaan IPB atau Elsevier, lalu isi `SCOPUS_INSTTOKEN` |
| `Kuota mingguan kunci API habis` | Batas mingguan kunci API tercapai | Jalankan lagi minggu depan. Hasil yang sudah diambil tetap tersimpan |
| `(tanpa abstrak)` di akhir baris | Kunci API tidak berhak atas tampilan lengkap | Normal. Data lain tetap tersimpan; abstrak hanya dibutuhkan untuk pemodelan topik |
| `Scopus menolak permintaan metrik profil` | Kunci API tidak berhak atas Author Retrieval API | Publikasi tetap diambil, tetapi h-index tidak. Jalankan dari jaringan atau VPN IPB untuk melengkapinya |
| `Tenant or user not found` | Nama pengguna di `DATABASE_URL` tidak memuat ID proyek | Nama pengguna harus `pengambil_scopus.jqwuaepryecrlpvarldb` |
| `password authentication failed` | Kata sandi salah, B2 belum dijalankan, atau kata sandi baru dibuat beberapa saat lalu | Tunggu satu menit lalu coba lagi. Kalau tetap gagal, jalankan B2 lagi dan perbarui `.env` |
| Koneksi ke database lama sekali lalu `timeout` | Jaringan memblokir port 5432 | Pakai connection string **Transaction pooler** (port 6543) |
| `DATABASE_URL dan SCOPUS_API_KEY wajib diisi` | File `.env` belum ada atau kosong | Ulangi B3 |
| `ModuleNotFoundError` | Paket Python belum terpasang | Ulangi B4 |

---

## C. Dashboard publik

Halaman `dasbor/index.html` menampilkan peneliti, publikasi, topik riset, dan kegiatan
tiap unit. Datanya dibaca langsung dari Supabase setiap kali halaman dibuka, jadi
dashboard ikut berubah setelah `ambil_scopus.py` atau `perbarui_topik.py` dijalankan,
setelah daftar peneliti tahun baru diimpor, atau setelah ada kiriman form kegiatan.

### Cara kerjanya

- Halaman memanggil fungsi di schema `dasbor` lewat Data API dengan **publishable key**
  (kunci untuk halaman publik, bukan secret key). Kunci ini hanya bisa menjalankan
  fungsi di schema `dasbor`; tabel tetap tertutup.
- Schema `dasbor` harus tercantum di Supabase: Settings → Data API → *Exposed schemas*.
- Keanggotaan peneliti memakai periode terbaru di `peneliti_pusat`, dan topik memakai
  model yang paling akhir disimpan `perbarui_topik.py`.

| Fungsi | Isi |
|---|---|
| `ringkasan()` | Angka utama: peneliti, peneliti berprofil Scopus, publikasi, rentang tahun, tanggal data, topik, kegiatan |
| `unit()` | Per unit: peneliti, peneliti berprofil Scopus, publikasi, kegiatan |
| `publikasi_per_tahun()` | Jumlah publikasi per unit per tahun, plus baris `SEMUA` |
| `publikasi(p_unit, p_tahun, p_topik, p_cari, p_batas, p_mulai, p_peneliti, p_urutan)` | Daftar publikasi dengan tautan Scopus dan sitasi per publikasi, maksimal 100 baris per panggilan. `p_peneliti` = nama tanpa gelar; `p_urutan` = `judul` (A–Z), `sitasi` (terbanyak dulu), atau kosong (terbaru dulu) |
| `peneliti(p_unit)` | Semua peneliti periode itu, dengan metrik profil Scopus terbaru |
| `topik(p_unit)`, `tren_topik(p_unit)` | Topik riset dan trennya per tahun |
| `kegiatan(p_unit, p_jenis, p_tahun, p_cari, p_batas, p_mulai)`, `kegiatan_per_bulan(p_unit)` | Kegiatan dari form dan rekap per bulan |
| `indikator(p_periode)`, `indikator_unit(p_periode)` | Indikator kinerja unit (bagian E): capaian, target, persentase, dan status; capaian per unit. Tanpa dana kerja sama |

Contoh memanggil dari luar (yang dilakukan halaman dashboard):

```bash
curl -H "apikey: <publishable key>" -H "Accept-Profile: dasbor" \
  "https://jqwuaepryecrlpvarldb.supabase.co/rest/v1/rpc/publikasi?p_unit=SBRC&p_batas=5"
```

### Yang sengaja tidak ditampilkan

- Abstrak dan kata kunci penulis (aturan Elsevier).
- Jumlah sitasi yang dijumlahkan, misalnya total per unit. Sitasi hanya per publikasi
  dan metrik profil tiap peneliti.
- Dari form kegiatan: email pengisi, ID kiriman, dan tautan dokumentasi. Folder Drive
  bisa terbuka untuk siapa pun yang memegang tautannya.
- Kolom `catatan` peneliti dan ID Google Scholar.
- Dari Rekap Input LRI-TM: semua rincian (nama mitra, nama orang, judul, nomor dokumen)
  dan indikator dana kerja sama dalam bentuk apa pun. NIP/NIDN bahkan tidak disimpan.

Uji `node uji_sql.mjs` memastikan tidak ada fungsi `dasbor` yang mengeluarkan kolom
di atas. Menambah fungsi ke schema `dasbor` berarti membukanya untuk publik.

Supabase Security Advisor menampilkan peringatan bahwa fungsi `dasbor` (security definer)
bisa dijalankan `anon` dan `authenticated`. Itu memang disengaja.

### Melihat dan memasang halaman

- **Alamat publik:** https://dasbor-lri-tm.netlify.app (situs Netlify `dasbor-lri-tm`).
- Lihat di komputer: `python -m http.server 8766 --directory dasbor`, lalu buka
  `http://localhost:8766`. Datanya tetap data asli dari Supabase.
- `dasbor/_headers` hanya mengizinkan halaman ditempel (iframe) di `lri.ipb.ac.id` dan
  `*.ipb.ac.id`. Di situs lain iframe-nya akan kosong.
- **Mengubah tampilan** berarti mengunggah ulang isi folder `dasbor/` ke Netlify: lewat
  konektor Netlify di Claude (unggah dari dalam folder `dasbor/`, jangan dari folder
  proyek), atau seret folder `dasbor` ke halaman *Deploys* situs `dasbor-lri-tm` di
  app.netlify.com. Perubahan data tidak perlu unggah ulang.

#### Menempel di situs LRI (WordPress + Elementor)

Tambahkan widget **HTML** di halaman yang diinginkan, lalu tempel:

```html
<iframe id="dasbor-lri" src="https://dasbor-lri-tm.netlify.app/" title="Dashboard Riset LRI Teknologi Maju"
        style="width:100%;border:0;min-height:900px" loading="lazy"></iframe>
<script>
window.addEventListener('message', function (e) {
  if (e.origin === 'https://dasbor-lri-tm.netlify.app' && e.data && e.data.jenis === 'tinggi-dashboard-lri') {
    document.getElementById('dasbor-lri').style.height = e.data.tinggi + 'px';
  }
});
</script>
```

Skripnya menyesuaikan tinggi iframe dengan isi dashboard, jadi tidak ada batang gulir
ganda. Kalau WordPress membuang tag `<script>`, iframe tetap tampil dengan tinggi
`min-height`.

---

## D. Daftar peneliti lewat Google Sheet

Google Sheet "Peneliti LRI-TM" adalah daftar induk peneliti yang tersambung ke database:
https://docs.google.com/spreadsheets/d/1kgNG8nqHS1rwCR-RO_ecIEsbZoTCVsFAO3bY7zGAuMk/edit
(milik akun IPB Haidar, mhd-haidarabd@apps.ipb.ac.id, sejak 27 Oktober 2026; 52 baris).
Akses "Dibatasi": Editor hanya admin, satu per satu, karena editor bisa melihat token di
Apps Script sheet ini.
Setelah isian diperiksa, admin menekan **Database LRI → Kirim ke database**; beberapa
detik kemudian nama, unit, dan kategori peneliti tampil di dashboard. Publikasi dan
metrik peneliti baru tampil setelah `ambil_scopus.py` dijalankan berikutnya (butuh
jaringan IPB).

```
Google Sheet "Peneliti LRI-TM"  --(Kirim ke database)-->  Edge Function terima-peneliti
     ^  kolom Status terisi                                     | token cakupan "peneliti"
     +----------------------------------------------------------+  private.sinkron_peneliti
```

Data tidak dikirim otomatis saat diketik, supaya salah ketik tidak langsung tampil di
dashboard publik. Batasi hak edit Sheet hanya untuk admin LRI-TM.

### Kolom

| Kolom | Isi |
|---|---|
| No | Nomor urut (bebas) |
| Nama (sesuai data) | Nama lengkap dengan gelar |
| Pusat Studi | Kode unit: BIOTECH, BRAIN, CREATA, LRI-TM, PSSP, SAWIT, SBRC (nama singkat dan alias juga dikenali) |
| Kategori | Misalnya Peneliti Dosen ASN, Dosen Tetap IPB, Tendik ASN Peneliti, Peneliti Kontrak Pusat |
| Link Scopus | Tautan profil (`...authorId=...`) atau ID-nya saja; boleh kosong |
| Link Google Scholar | Tautan profil (`...user=...`) atau ID-nya saja; boleh kosong |
| Aktif | **Ya** (atau kosong): dicatat di unit itu untuk periode yang diatur. **Tidak**: dikeluarkan dari unit itu |
| Status | Diisi skrip, jangan diketik |

Peneliti di dua unit ditulis dua baris. Judul kolom tidak boleh diubah.

### Arti Status

| Status | Artinya |
|---|---|
| Baru | Peneliti baru masuk database |
| Diperbarui | Gelar, kategori, ID yang tadinya kosong, unit baru, atau diaktifkan kembali |
| Sesuai | Sudah sama dengan database, tidak ada yang diubah |
| Dikeluarkan | Keanggotaan di unit itu untuk periode ini dihapus. Kalau tidak ada unit lain, pengambilan Scopus peneliti itu berhenti. Publikasinya tetap tersimpan, dan mengubah Aktif kembali ke Ya mengembalikannya |
| Dilewati | Ada yang perlu diperbaiki; alasannya tertulis. Baris lain tetap diproses |

Sheet sengaja tidak bisa mengganti data yang sudah ada secara diam-diam:
- ID Scopus atau Google Scholar yang sudah milik peneliti lain: dilewati.
- ID Scopus yang berbeda dengan database untuk orang yang sama: dilewati. Penggantian ID
  dikerjakan admin database.
- Nama tanpa gelar dipakai untuk mengenali orang; mengubah gelar boleh, mengganti nama
  orang yang sudah ber-ID akan dilewati.

### Pemasangan (sekali saja)

1. Pasang migrasi `20261026030004_sheet_peneliti.sql` dan Edge Function `terima-peneliti`
   (dengan `verify_jwt = false`, sama seperti `terima-kegiatan`). Sudah dikerjakan
   26 Oktober 2026.
2. Buat token di SQL Editor (hasilnya hanya tampil sekali, simpan sebentar):
   ```sql
   select private.buat_token('sheet-peneliti-lri-tm', 'peneliti');
   ```
3. Buka Sheet → **Ekstensi → Apps Script**, hapus isi `Code.gs` bawaan, tempel seluruh isi
   `apps-script/Peneliti.gs`, lalu simpan. Muat ulang Sheet; menu **Database LRI** muncul.
4. **Database LRI → Atur koneksi**: isi alamat
   `https://jqwuaepryecrlpvarldb.supabase.co/functions/v1/terima-peneliti`, token dari
   langkah 2, dan periode (misalnya 2026). Saat pertama kali, Google meminta izin skrip.
5. **Database LRI → Uji koneksi**, lalu **Kirim ke database**.

Token form kegiatan tidak berlaku untuk Sheet ini, dan token Sheet tidak berlaku untuk
form kegiatan. Kalau token bocor, jalankan lagi langkah 2 (token lama langsung tidak
berlaku) lalu langkah 4.

---

## E. Indikator kinerja unit (Rekap Input LRI-TM)

PIC tiap unit tetap mengisi sheet "Rekap Input LRI-TM" seperti biasa. Tiap malam sekitar
pukul 01.00, skrip `Rekap.gs` membaca sheet itu dan mengirimnya ke database. Dashboard lalu
menampilkan capaian tiap indikator dibanding target, beserta statusnya.

```
Sheet Rekap Input LRI-TM (diisi PIC unit)
   → Rekap.gs di proyek Apps Script milik admin (tiap malam, atau dijalankan manual)
   → Edge Function terima-rekap (token cakupan "rekap")
   → rekap_baris, rekap_target, rekap_indikator → dasbor.indikator → dashboard
```

Skripnya sengaja tidak dipasang di sheet Rekap itu sendiri. Semua editor sheet bisa
membuka Apps Script milik sheet, jadi token akan terlihat oleh semua PIC.

### Aturan hitung

Sama dengan rumus di lembar `agg_indikator`, jadi angka di dashboard cocok dengan rekap
di sheet:
- Satu baris di lembar rincian dihitung satu capaian kalau kolom C (isian pertama: nama
  mitra, judul, atau nama orang) terisi, untuk unit dan periode itu. Kolom "Cek sistem"
  tidak ikut menentukan.
- 7b, 7c, 7d: publikasi dengan Top tier = Ya, Q ranking = Q1, dan Kolaborasi
  internasional = Ya.
- Dana kerja sama: jumlah kolom rupiah. Angka yang diketik sebagai teks tidak ikut
  dijumlahkan, sama seperti SUMIFS di sheet.
- Target diambil dari kolom `target` di `agg_indikator`, satu angka per indikator per
  periode untuk seluruh LRI TM.
- Status: Tercapai bila capaian ≥ target, Sedang bila ≥ separuh target, Kritis bila
  kurang dari separuh.
- Rata-rata di dashboard dihitung dari 13 indikator tanpa dana, jadi berbeda dengan
  rata-rata di sheet yang ikut menghitung dana.

Aturan hitung tiap indikator disimpan di tabel `rekap_indikator`. Indikator baru di sheet
perlu ditambahkan dulu lewat migrasi; sampai saat itu kodenya dilaporkan di log sebagai
"belum dikenal database".

### Yang disimpan dan yang tampil

| Data | Disimpan di database | Tampil di dashboard |
|---|---|---|
| Capaian, target, persentase, status per indikator; capaian per unit | Ya | Ya |
| Rincian baris (nama mitra, nama orang, judul, nomor dokumen, tanggal) | Ya (`rekap_baris`) | Tidak |
| Dana kerja sama | Ya | Tidak, dalam bentuk apa pun |
| NIP/NIDN | Tidak; `Rekap.gs` tidak membacanya dan database membuang kunci yang mirip | Tidak |

Setiap kiriman menyamakan isi database persis dengan sheet: baris yang diubah atau
dihapus di sheet ikut berubah. Kalau jumlah baris suatu lembar turun lebih dari separuh,
misalnya lembar mendadak kosong karena strukturnya berubah, kiriman ditolak, tidak ada
yang diubah, dan admin menerima email. Jalankan `kirimRekapPaksa()` kalau penurunan itu
memang benar.

Nama lembar dan judul kolom jangan diubah. Kalau lembar atau kolom yang dipakai aturan
hitung (Top tier, Q ranking, Kolaborasi internasional, Jumlah dana) tidak ditemukan,
pengiriman dibatalkan dan admin menerima email.

### Pemasangan (sekali saja)

1. Pasang migrasi `20261026043335_rekap_indikator.sql` dan Edge Function `terima-rekap`
   (dengan `verify_jwt = false`). Sudah dikerjakan 26 Oktober 2026.
2. Buat token di SQL Editor (hasilnya hanya tampil sekali):
   ```sql
   select private.buat_token('rekap-input-lri-tm', 'rekap');
   ```
3. Buka https://script.google.com dengan akun admin, klik **Proyek baru**, beri nama
   "Pengirim Rekap LRI-TM". Hapus isi bawaannya, tempel seluruh isi `apps-script/Rekap.gs`,
   lalu simpan.
4. **Setelan proyek** (ikon roda gigi) → **Properti skrip** → tambahkan:
   - `ID_REKAP`: `1GEKD-lN9xqk0c5nasBqmAMmlf_emwKOcfd6YRXvY1LM` (sheet milik akun IPB
     sejak 27 Oktober 2026)
   - `URL_FUNGSI_REKAP`: `https://jqwuaepryecrlpvarldb.supabase.co/functions/v1/terima-rekap`
   - `TOKEN_REKAP`: token dari langkah 2
5. Kembali ke editor. Pilih fungsi `ujiKoneksiRekap` di bilah atas, klik **Jalankan**, dan
   izinkan akses saat diminta. Log harus berbunyi "Koneksi ke database berhasil."
6. Jalankan `kirimRekap`. Log menampilkan jumlah baris tiap lembar dan capaian tiap
   indikator. Bandingkan dengan `agg_indikator` di sheet; angkanya harus sama.
7. Jalankan `pasangPemicuRekap` supaya pengiriman berjalan otomatis tiap malam.

Hasil kiriman terakhir tersimpan di Properti skrip `HASIL_TERAKHIR`. Riwayat lengkapnya
ada di menu **Eksekusi** di proyek Apps Script.

---

## Keamanan

- Tabel tidak bisa dibaca maupun diubah lewat Data API dengan publishable key: RLS
  aktif dan hak akses role publik dicabut. Tabel baru di schema `public` juga otomatis
  tertutup untuk role publik.
- Satu-satunya yang terbuka untuk publik adalah fungsi baca di schema `dasbor`
  (bagian C), atas persetujuan Haidar 22 Oktober 2026.
- Token Apps Script punya cakupan: `kegiatan` untuk form kegiatan (`terima-kegiatan`),
  `peneliti` untuk Sheet peneliti (`terima-peneliti`), dan `rekap` untuk pengirim Rekap
  Input LRI-TM (`terima-rekap`). Token yang satu tidak berlaku di fungsi yang lain.
- Token rekap disimpan di proyek Apps Script milik admin, bukan di sheet Rekap, karena
  sheet Rekap diedit banyak PIC.
- Fungsi validasi, fungsi impor, dan tabel token ada di schema `private`, yang tidak
  terekspos ke Data API.
- Apps Script tidak memegang secret key Supabase. Token form hanya bisa menjalankan
  tiga aksi: `kirim`, `daftar`, dan `ping`. Jangan bagikan `TOKEN_FORM`; kalau bocor,
  buat token baru (langkah A1).
- Skrip Scopus dan `perbarui_topik.py` memakai role `pengambil_scopus`, bukan `postgres`.
  Role ini hanya bisa menjalankan lima fungsi: membaca daftar peneliti (ID, nama, ID
  Scopus), membaca profil Scopus tambahan, menyimpan hasil Scopus, membaca judul dan
  abstrak publikasi berpenulis LRI sejak 2023 (untuk topik), dan menyimpan topik. Ia tidak
  bisa membaca tabel secara langsung, token form, atau mengubah daftar peneliti.
- Jangan bagikan atau unggah file `.env` (GitHub, Drive bersama, chat). Kalau bocor,
  jalankan B2 lagi.
- `DATABASE_URL_ADMIN` berisi kata sandi database utama. Isi hanya saat dibutuhkan di
  komputer admin, lalu hapus lagi.

## Batasan prototype

Form kegiatan:
- Satu form untuk LRI Teknologi Maju. Pilihan pusat di form berisi semua unit yang aktif.
- Kiriman yang sudah ditolak tidak bisa diedit; staf mengisi ulang form.
- Email penolakan dikirim dari akun yang memasang pemicu, dan dibatasi kuota harian
  Apps Script.
- Pemicu coba ulang setiap 6 jam sekaligus menjaga proyek Supabase gratis tetap aktif.

Peneliti dan Scopus:
- Publikasi diambil berdasarkan ID Scopus, termasuk profil tambahan. Peneliti tanpa ID
  belum ikut.
- Topik riset memakai model yang dilatih Oktober 2026. Bidang riset baru di luar 27 topik
  itu baru muncul sebagai topik setelah model dilatih ulang (`latih_topik.py`) dan
  topiknya diberi nama; sementara itu publikasinya masuk ke topik terdekat.
- Semua publikasi di profil ikut terambil, termasuk yang terbit sebelum bergabung dengan
  LRI. Afiliasi penulis belum disimpan, jadi publikasi belum bisa dipilah menurut afiliasi
  IPB; pemilahan menurut tahun bisa lewat kolom `tahun` atau `--tahun-mulai`.
- Pembaruan bulanan sekali klik (`skrip/3-perbarui-bulanan.bat`) dijalankan manual oleh
  admin dari jaringan IPB. Tidak ada jadwal otomatis di laptop admin, jadi data hanya
  diperbarui kalau admin menjalankannya.

Dashboard (bagian C):
- Unit tiap publikasi mengikuti keanggotaan peneliti periode terbaru, bukan unit saat
  publikasi terbit.
- Sudah terbit di Netlify; belum ditempel di halaman situs LRI.

Sheet peneliti (bagian D):
- Satu periode per pengiriman (diatur lewat "Atur koneksi"). Peneliti yang barisnya
  dihapus dari Sheet tidak ikut keluar; ubah Aktif menjadi Tidak.
- Penggantian ID Scopus, penggabungan dua data orang yang sama, dan penghapusan peneliti
  tetap dikerjakan admin database.

Indikator kinerja (bagian E):
- Terpasang dan tampil di dashboard sejak 26 Oktober 2026 (kiriman pertama 380 baris).
- Data di dashboard paling lambat sehari di belakang sheet (dikirim tiap malam), kecuali
  admin menjalankan `kirimRekap` manual.
- Indikator baru, atau perubahan aturan hitung di `agg_indikator`, perlu migrasi.

Belum termasuk: backup otomatis.

## Uji otomatis (untuk pengembangan lanjutan)

Membutuhkan Node.js 22 atau lebih baru, dan Python 3.10 atau lebih baru.

```bash
cd tests
npm install
npm run uji                  # keempat uji Node di bawah
node uji_sql.mjs             # 83 uji: tabel, keamanan, token, validasi, peneliti, Scopus, topik, dasbor, Sheet peneliti, rekap
node uji_apps_script.mjs     # 19 uji: Code.gs → Edge Function → database, semuanya lokal
node uji_sheet_peneliti.mjs  # 10 uji: Peneliti.gs → terima-peneliti → database
node uji_rekap.mjs           # 7 uji: Rekap.gs → terima-rekap → database
pip install -r ../skrip/requirements.txt
python uji_skrip.py       # 29 uji: impor_peneliti.py, ambil_scopus.py, perbarui_topik.py, latih_topik.py (model tiruan)
```

`uji_apps_script.mjs`, `uji_sheet_peneliti.mjs`, dan `uji_rekap.mjs` menjalankan `Code.gs`,
`Peneliti.gs`, dan `Rekap.gs` dengan tiruan layanan Google, Edge Function asli di Node, dan
PostgreSQL lokal (PGlite) dengan migrasi yang sama seperti di Supabase.
`uji_skrip.py` memakai server Scopus tiruan, jadi tidak butuh kunci API maupun jaringan IPB.
