# Handover: data peneliti tiap pusat → Scopus → Supabase

Diperbarui 9 November 2026 oleh sesi Claude Code di laptop Haidar. **Proyek sudah
diserahkan ke admin LRI** (`lri_tech@apps.ipb.ac.id`) dan berjalan dari laptop admin: admin
memiliki Supabase, GitHub, form kegiatan, sheet Peneliti, dan sheet Rekap, dan pembaruan
bulanan Scopus dan topik dijalankan manual dari laptop admin (pertama 3 November). Tugas 0–3
selesai. Tugas 4 tinggal konfirmasi empat ID ke pusat. Tugas 5 selesai: dashboard live di
https://dasbor-lri-tm.netlify.app; tinggal ditempel di situs LRI. Tugas 7 (Google Sheet
peneliti) dan Tugas 8 (Rekap Input LRI-TM, kiriman otomatis tiap malam) berjalan. Sisa
serah terima (pemicu Apps Script masih dari akun IPB Haidar, token dibuat ulang, Netlify)
ada di "6. Berikutnya".

## Tujuan

Data Scopus peneliti tiap pusat LRI-TM tampil di dashboard. Syaratnya, data itu masuk
dulu sebagai tabel di Supabase. Dashboard dibuat setelahnya.

## Sudah selesai

- **Database.** 11 migrasi terpasang (ke-6 dan ke-7 dibuat 22 Oktober: `simpan_topik` dan
  `dasbor`; ke-8 `sheet_peneliti` dan ke-9 `rekap_indikator` 26 Oktober; ke-10
  `daftar_publikasi_topik` 29 Oktober; ke-11 `publikasi_peneliti_urutan` 3 November).
  Advisor keamanan (dicek 26 dan 29 Oktober, 3 November) hanya berisi INFO `rls_enabled_no_policy` (disengaja) dan
  WARN `anon/authenticated_security_definer_function_executable` untuk 11 fungsi `dasbor`
  (pengecualian publik yang disetujui). WARN `pg_net` sudah hilang.
- **Peneliti 2026.** 51 peneliti diimpor dari `Peneliti_Dosen_Pusat_Studi_LRITM_2026.xlsx`
  (Hendri Wijaya tercatat di SBRC dan BRAIN). Per unit: BIOTECH 15, PSSP 13, SBRC 10,
  BRAIN 8, CREATA 2, SAWIT 2, LRI-TM 2.
- **Data dari proyek topik lama** (`D:\Users\Downloads\lri-tm-topik`), dimuat 22 Oktober:
  - Dari `data/reference/peneliti_master_scopus.csv` (diverifikasi lewat DOI):
    - ID Scopus Edy Hartulistiyoso: 16067138300.
    - Profil kedua di `profil_scopus_tambahan`: Anas 59676254400, Wisnu 59727946300,
      Fitriya 59557524100.
    - Sekarang 35 peneliti punya ID Scopus.
  - 260 publikasi 2023–2026 dari `data/raw/scopus_cache/ScopusSearch/COMPLETE`,
    dipetakan dengan `ambil_scopus.ubah_entri`. `diambil_pada` = 24 September 2026, yaitu
    tanggal cache. Penulisnya dicocokkan lewat authid Scopus ke semua ID di database:
    270 tautan ke 24 peneliti. Per unit: LRI-TM 74, BIOTECH 46, CREATA 37, PSSP 36,
    SBRC 31, BRAIN 5, SAWIT 4. Abstrak, kata kunci, dan metrik sengaja belum dimuat.
  - 20 topik dari `output/tabel_validasi_topik_scopus.csv` ke tabel `topik` (model
    `bertopic_lri_tm_scopus`), plus topik tiap publikasi dari
    `data/processed/publikasi_scopus_topik.parquet`.
  - 34 publikasi hanya ditulis Budi Mulyanto atau Supijatno. Haidar memutuskan keduanya
    tidak masuk daftar peneliti 2026, jadi publikasi itu tersimpan tanpa penulis LRI.
  - Semua isi sudah dicek dengan checksum terhadap file sumber dan cocok.
- **`skrip/ambil_scopus.py`** mengambil dari semua profil (kueri `AU-ID(a) OR AU-ID(b)`),
  membersihkan tag `<inf>` dan `<sup>` di judul dan abstrak, dan tetap berjalan kalau
  metrik ditolak. Lulus 13 uji Python.
- **`skrip/.env`** berisi `DATABASE_URL` untuk role `pengambil_scopus` (Session pooler,
  host `aws-0-ap-southeast-1`; host `aws-1-` tidak mengenali proyek ini) dan
  `SCOPUS_API_KEY`. Kata sandi dibuat di laptop ini dan tidak pernah lewat chat.
  - Jangan menyarankan `private.atur_kata_sandi_pengambil_scopus()` untuk laptop ini,
    karena fungsi itu mengganti kata sandi sehingga `.env` tidak cocok lagi.
- **Konfigurasi Claude Code (Tugas 0).** `.claude/settings.json` melarang Claude membaca
  atau mengubah `.env`. `.mcp.json` berisi server `supabase` (read-only, hanya proyek
  ini). Server itu aktif setelah Claude Code dibuka ulang di folder ini, disetujui, dan
  login ke organisasi "LRI-TM Database" (`/mcp` dari terminal `claude`).
- **Pengambilan Scopus pertama (Tugas 1–2), 22 Oktober**, dari jaringan Haidar:
  - Uji coba `--batas 3` lalu pengambilan penuh: 35 dari 35 peneliti berhasil, 0 gagal,
    semua dengan view COMPLETE (berabstrak). `metrik_scopus` berisi 35 baris.
  - 1.449 publikasi (1.415 dengan penulis LRI, 34 tanpa), 1.559 tautan penulis.
    Publikasi tertaut tiap peneliti sama dengan jumlah dokumen profil Scopus-nya
    (+1 untuk Anas, Wisnu, Fitriya karena profil kedua).
  - 551 publikasi 2023–2026 lama diperbarui. Yang tidak diperbarui hanya 34 publikasi
    tanpa penulis LRI, sehingga abstrak dan kata kuncinya masih kosong.
  - 18 publikasi memang tanpa abstrak di Scopus (editorial, erratum, note, dan
    sebagian artikel). 1 publikasi bertahun 2027 (BIOTECH, terbit 15 Januari 2027).
  - Sisa kuota Scopus Search minggu itu: 19.909.

  | Unit | ≤2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 | 2027 | Total | Ber-ID / peneliti |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|
  | BIOTECH | 243 | 50 | 58 | 49 | 54 | 57 | 44 | 67 | 67 | 1 | 690 | 10 / 15 |
  | BRAIN | 39 | 12 | 16 | 15 | 30 | 17 | 18 | 15 | 11 | 0 | 173 | 7 / 8 |
  | CREATA | 8 | 4 | 6 | 2 | 10 | 9 | 15 | 7 | 6 | 0 | 67 | 2 / 2 |
  | LRI-TM | 44 | 14 | 10 | 5 | 13 | 13 | 20 | 23 | 21 | 0 | 163 | 2 / 2 |
  | PSSP | 22 | 9 | 16 | 8 | 8 | 22 | 18 | 23 | 18 | 0 | 144 | 10 / 13 |
  | SAWIT | 32 | 11 | 13 | 16 | 8 | 9 | 9 | 15 | 7 | 0 | 120 | 2 / 2 |
  | SBRC | 13 | 6 | 10 | 11 | 13 | 10 | 14 | 2 | 8 | 0 | 87 | 3 / 10 |
  | Semua (unik) | 398 | 103 | 127 | 103 | 132 | 132 | 132 | 151 | 136 | 1 | 1.415 | 35 / 51 |

  Angka per unit dihitung lewat keanggotaan `peneliti_pusat` periode 2026. Tabel di atas
  dari pengambilan pertama (35 peneliti); angka sekarang lebih besar, lihat di bawah.
- **Pengambilan susulan, 22 Oktober** (lihat Tugas 4): Antonius dan Miftahudin dengan ID
  yang benar, lalu 14 peneliti yang ID-nya dicari lewat nama. Sekarang **50 dari 51
  peneliti** punya ID Scopus (56 ID termasuk profil tambahan), `metrik_scopus` 50 baris,
  1.964 publikasi, 774 di antaranya 2023+ dengan penulis LRI. Semua berhasil, 0 gagal.

## Menjalankan ulang pengambilan

Syarat: laptop di jaringan IPB atau VPN IPB, dan role `pengambil_scopus` bisa login
(`select rolcanlogin from pg_roles where rolname = 'pengambil_scopus'` harus `true`).
Jalankan `python skrip/ambil_scopus.py`; peneliti yang paling lama belum diambil
didahulukan. Rekap per unit per tahun:

```sql
select u.kode, p.tahun, count(distinct p.id) as publikasi
from public.publikasi p
join public.penulis_publikasi pp on pp.publikasi_id = p.id
join public.peneliti_pusat ps on ps.peneliti_id = pp.peneliti_id and ps.periode = 2026
join public.pusat u on u.id = ps.pusat_id
group by u.kode, p.tahun
order by u.kode, p.tahun;
```

## Tugas

Tugas 0 (konfigurasi Claude Code), 1 (uji coba), dan 2 (ambil semua) selesai; lihat
"Sudah selesai" di atas.

### 3. Topik untuk publikasi baru

Keputusan Haidar: cakupan 2023 ke atas saja, model dilatih ulang, dan jalur "skrip di
proyek ini" (proyek topik menghasilkan topik, proyek ini mengimpornya ke Supabase).
Proyek `lri-tm-topik` punya `CLAUDE.md` sendiri: jelaskan rencana, tunggu persetujuan,
satu tahap per waktu.

Selesai di `lri-tm-topik` (8 commit, **sudah di-push** 22 Oktober, `238fc50..1ac361a`):

1. Daftar peneliti disamakan dengan daftar 2026: 50 peneliti, 56 Author ID. Budi
   Mulyanto dan Supijatno dikeluarkan.
2. `02_tarik_publikasi_scopus.py` kini memakai `refresh=7` hari. Sebelumnya cache
   pybliometrics dipakai selamanya, sehingga pembaruan bulanan di laptop tidak pernah
   menarik data baru. Cache lama diarsipkan di `data/raw/scopus_cache_arsip_20261022`.
3. Model dilatih ulang: **27 topik dari 773 publikasi** (2023–2027), setelan
   `n_neighbors=8`, `min_topic_size=8`, `eom`. Nama 27 topik disetujui Haidar. Tabel
   model sebelumnya diarsipkan di `output/arsip/`.

Selesai di proyek ini (tahap 5):

- Migrasi `20261022062437_simpan_topik.sql` (dipasang lewat konektor Supabase atas izin
  Haidar): `private.simpan_topik(model, data)` untuk `pengambil_scopus`.
- `skrip/impor_topik.py` (butuh `pyarrow`, sudah di `requirements.txt`). Dihapus 29 Oktober,
  digantikan `skrip/perbarui_topik.py` (lihat Tugas 9, "Penyatuan BERTopic").
- Diimpor sebagai model `bertopic_lri_tm_scopus_2026_10`: 27 topik, 773 publikasi, 0 EID
  tidak dikenal, 0 publikasi bertopik ganda. Jumlah per topik sama persis dengan hasil
  proyek topik. Model lama `bertopic_lri_tm_scopus` (20 topik, 260 tautan) **dibiarkan
  sebagai arsip** (22 Oktober): dashboard memakai model yang paling akhir diimpor, jadi
  model lama tidak tampil. Kalau ingin dihapus, Haidar menjalankan di SQL Editor:
  `delete from public.topik where model = 'bertopic_lri_tm_scopus';` (tautannya ikut
  terhapus lewat `on delete cascade`).
- Uji: 55 SQL + 19 Apps Script + 19 Python, semua lulus. Node.js 24 LTS dipasang (winget)
  karena sebelumnya belum ada di laptop ini.

**Alur bulanan sekarang** (sejak 29 Oktober, sekali klik `skrip/3-perbarui-bulanan.bat`):
`ambil_scopus.py` → `perbarui_topik.py` (model di folder `topik/`). Proyek topik tidak
dipakai lagi tiap bulan, hanya untuk melatih ulang model.

### 4. Temuan data untuk dicek bersama pusat

- ~~Miftahudin/Antonius~~ Selesai 22 Oktober: ID 7409801185 ternyata milik M. Miftahudin
  (dicek ke Scopus). Haidar membetulkannya lewat SQL Editor: Antonius → 6603510946,
  Miftahudin → 7409801185 + profil kedua 57323986300; 74 tautan publikasi dan metriknya
  dipindah ke Miftahudin, lalu keduanya diambil ulang. Sekarang 36 peneliti ber-ID.
- ~~15 peneliti tanpa ID~~ 14 ditemukan 22 Oktober lewat nama di Scopus, dibuktikan
  lewat afiliasi, bidang, dan publikasi bersama rekan LRI; Haidar menyimpannya lewat SQL
  Editor. Ejaan di daftar 2026 dibetulkan untuk Nisa Rachmania Mubarik dan Wilhelmus
  Terang Arga Sanjaya. Moh. Yani punya dua profil tambahan.
  - **Perlu dikonfirmasi ke pusat** (tercatat di kolom `catatan`): Moh. Yani (profil
    hanya "Yani, M."), Deasy Kuncoro (profil "Kuncoro, D. K.R."), Indika Mansur (di
    Scopus "Irdika Mansur"; nama di database belum diubah), Puspita Lisdiyanti
    (afiliasi BRIN/UGM, belum pernah menulis bersama rekan LRI).
  - Alysa Kamira Kurniani Tirta tidak punya profil Scopus.
  - Maryati Surya punya profil (1 publikasi, 2020), jadi tidak muncul di peta topik 2023+.
- Afiliasi terkini di Scopus bukan IPB (orangnya sudah benar menurut publikasinya):
  Siti Nikmatin (Universitas Halu Oleo), Nizmah Jatisari Hidayah (Indonesian
  Agricultural Engineering Polytechnic), Verry Surya Hendrawan (UMCI).
- `lri-tm-topik/data/reference/bukti_kandidat_scopus.csv` berisi kandidat ID dengan
  bukti DOI, tetapi hanya untuk 12 peneliti proyek lama.
- **Daftar induk peneliti baru** (22 Oktober; sejak 26 Oktober digantikan Google Sheet
  "Peneliti LRI-TM", lihat Tugas 7): `Peneliti_LRITM_2026_terkini.xlsx` di Drive
  haidarmuhammad15@gmail.com, id `1wCQMZH8LVmNAcEYn8X524acxzAiR3gVx`. Dibuat dari database
  (52 baris), format sama dengan file 2026 lama sehingga bisa langsung dibaca
  `impor_peneliti.py`; dicek: 0 beda dengan database. File lama
  `Peneliti_Dosen_Pusat_Studi_LRITM_2026.xlsx` (milik lri_tech@apps.ipb.ac.id) jangan
  diimpor ulang karena masih memuat ID Antonius yang salah dan ejaan lama Nisa/Wilhelmus.

### 5. Dashboard live dari Supabase

Keputusan Haidar (22 Oktober): dashboard membaca langsung dari Supabase lewat schema
`dasbor` + publishable key; menampilkan publikasi (daftar dengan tautan Scopus), metrik
profil peneliti, topik, dan kegiatan dari form. Haidar memutuskan menerbitkan tanpa
menunggu konfirmasi Perpustakaan IPB (README bagian B menyarankan konfirmasi).

Selesai:
- Migrasi `20261022064922_dasbor.sql` (lewat konektor atas izin Haidar). Haidar menambahkan
  `dasbor` di Settings → Data API → Exposed schemas. Diuji dari luar dengan publishable
  key: 9 fungsi jalan; tabel `public`, schema `private`, dan permintaan tanpa kunci
  ditolak. Security Advisor tidak bertambah.
- `dasbor/index.html`: angka utama, tabel unit (bisa diklik), publikasi per tahun,
  kegiatan per bulan, topik (klik batang = saring publikasi), tabel peneliti (bisa
  diurutkan), daftar publikasi (cari, tahun, topik, halaman), daftar kegiatan. Dicek di
  browser (lebar desktop dan ponsel, terang/gelap); tidak ada galat di konsol. Server
  lokal: konfigurasi `dasbor-lri` di `.claude/launch.json`.
- Uji: 63 SQL (+8 untuk `dasbor`), 19 Apps Script, 19 Python, semua lulus.

- **Terbit di Netlify (22 Oktober):** situs terpisah `dasbor-lri-tm` di tim Netlify
  Haidar, https://dasbor-lri-tm.netlify.app. Dibuat dan di-deploy lewat konektor Netlify
  di Claude (perintah `npx -y @netlify/mcp@latest --site-id ... --proxy-path ...` yang
  diberikan konektor, dijalankan **dari dalam folder `dasbor/`** supaya hanya isi folder
  itu yang terunggah). Site ID: `a189e49e-5d40-4e37-a842-c72917c0fe4a`.
  - Dicek: data tampil (51 peneliti, 1.930 publikasi, 27 topik), header
    `frame-ancestors` hanya mengizinkan `lri.ipb.ac.id` dan `*.ipb.ac.id`, berkas lain
    proyek (misalnya `skrip/.env`) tidak ada di situs.
  - Mengubah tampilan = deploy ulang dari `dasbor/` (minta perintah baru lewat konektor
    Netlify, operasi `deploy-site`). Perubahan data tidak perlu deploy ulang.

### 7. Daftar peneliti lewat Google Sheet

Keputusan Haidar (22 Oktober, "ikut rekomendasi"): daftar induk peneliti dipindah ke
Google Sheet yang tersambung ke database. Data dikirim lewat tombol menu
**Database LRI → Kirim ke database**, bukan otomatis saat diketik. Kolom Aktif (Ya/Tidak)
menggantikan penghapusan baris. Hak edit Sheet hanya untuk Haidar/admin LRI-TM.
Rinciannya di README bagian D.

Selesai 26 Oktober, **sudah terpasang** di Supabase:
- Migrasi `20261026030004_sheet_peneliti.sql`: kolom `cakupan` di `private.token_form`
  (`kegiatan` bawaan, atau `peneliti`), sehingga token form tidak berlaku di Sheet dan
  sebaliknya; `buat_token(nama, cakupan)`; `tanpa_gelar(nama)`; `sinkron_peneliti(baris,
  periode)`. Hanya bisa dijalankan lewat Edge Function (dicabut dari `anon`,
  `authenticated`, `service_role`).
- Edge Function `supabase/functions/terima-peneliti/` (aksi `ping` dan `kirim`, header
  `x-token`).
- `apps-script/Peneliti.gs`: menu "Database LRI", menulis hasil tiap baris di kolom
  Status.
- Uji: 71 SQL (+8 Sheet peneliti), 19 Apps Script, 10 `uji_sheet_peneliti.mjs`,
  19 Python, semua lulus (26 Oktober).
- Google Sheet Peneliti LRI-TM di Drive haidarmuhammad15@gmail.com (26 Oktober; sejak
  27 Oktober dipindah ke akun IPB, lihat Tugas 9), dibuat dari database: 52 baris,
  Aktif = Ya, Status kosong, plus sheet "Petunjuk". Menggantikan
  `Peneliti_LRITM_2026_terkini.xlsx` (file itu dibiarkan, tidak dipakai lagi).
- Kiriman pertama disimulasikan di PGlite dengan salinan isi `peneliti`,
  `peneliti_pusat`, dan `profil_scopus_tambahan` produksi: 52 dari 52 baris "Sesuai",
  `tanpa_gelar` SQL sama dengan `nama_tanpa_gelar` tersimpan untuk 51 nama. Simulasi itu
  menemukan bahwa baris "Sesuai" tetap memperbarui `diperbarui_pada`; diperbaiki di
  migrasi (UPDATE hanya kalau ada yang berubah) dan diuji.
- Pemasangan (lewat konektor atas izin Haidar, 26 Oktober): migrasi tercatat sebagai
  versi `20261026030004` (nama file disamakan); md5 isi keenam fungsinya sama dengan
  PGlite lokal; tidak bisa dijalankan `anon`, `authenticated`, `service_role`. Token
  `form-kegiatan-lri-tm` otomatis bercakupan `kegiatan`. Edge Function `terima-peneliti`
  versi 1, `verify_jwt = false`. Diuji dari luar tanpa token asli: GET 405, tanpa token
  dan token palsu 401, bukan JSON 400; `terima-kegiatan` juga tetap 401 untuk token palsu.
  Security Advisor tidak bertambah karena migrasi ini.

- Haidar membuat token `sheet-peneliti-lri-tm` (cakupan `peneliti`), menempel
  `Peneliti.gs` di Sheet, dan mengatur koneksi dengan periode 2026. Kiriman pertama
  (26 Oktober, 10.16 WIB): 0 baru, 0 diperbarui, 52 sesuai, 0 dikeluarkan, 0 dilewati.
  Dicek di database: 51 peneliti (semua aktif), 52 keanggotaan 2026, 6 profil tambahan,
  dan `peneliti.diperbarui_pada` terakhir tetap 22 Oktober, jadi tidak ada baris yang
  tersentuh.

### 8. Rekap Input LRI-TM (indikator kinerja unit) ke database dan dashboard

Google Sheet "Rekap Input LRI-TM", sejak 27 Oktober milik `mhd-haidarabd@apps.ipb.ac.id`,
id `1GEKD-lN9xqk0c5nasBqmAMmlf_emwKOcfd6YRXvY1LM` (sheet lama di Gmail, id
`1yqLktmBpL5KfCKpPm5gVafEvuzR7-CmzPQUSut7SBo8`, tidak dipakai lagi): 11 lembar rincian (100 baris per unit,
kolom Unit sudah terisi), lembar Referensi (dropdown), dan `agg_indikator` (target
diketik di kolom M per indikator, capaian dengan rumus).

Keputusan Haidar (26 Oktober):
- a. Publik hanya angka rekap: capaian, target, persentase per indikator dan per unit.
  Rincian (nama mitra, nama orang, judul, nomor dokumen) disimpan tetapi tidak tampil.
- b. NIP/NIDN (lembar 6) tidak dikirim ke database sama sekali.
- c. Dana kerja sama (indikator 3) tidak ditampilkan ke publik dalam bentuk apa pun.
- d. Pengirim berupa skrip Apps Script terpisah milik akun Haidar (bukan skrip di sheet
  itu), karena editor sheet bisa membuka Apps Script dan melihat token. Kirim otomatis
  tiap malam, bisa juga dijalankan manual.

Temuan dari rumus (diekspor 26 Oktober):
- Rekap menghitung baris yang kolom C-nya (isian pertama) tidak kosong, per unit dan
  periode, tanpa melihat kolom "Cek sistem". Dana = SUMIFS kolom jumlah. 7b/7c/7d =
  publikasi dengan Top tier = Ya / Q ranking = Q1 / Kolaborasi = Ya. Status di
  `data_indikator`: Tercapai >= 100%, Sedang >= 50%, Kritis < 50%. Rata-rata capaian =
  rata-rata 14 persentase, termasuk dana (67,10%).
- Ini tidak sesuai Petunjuk aturan 3 ("Baris tanpa isian wajib tidak dihitung"). Baris
  "Lengkap" saat ini: Kerja sama nasional 16/30, internasional 11/16, dana 38/41, desa
  4/25, partisipasi internasional 0/24, dosen terlibat 0/99 (NIP kosong), publikasi
  internasional 14/59, SINTA 6/13, HKI 4/5, postdoc dan mahasiswa 16/60, hasil riset 8/8.
- Periode semua berisi angka 2026 dan dropdown-nya tahun 2026 sampai 2029, tetapi
  Petunjuk masih menyebut format "2026-S1".
- Unit ditulis "PS Sawit" (dikenali sebagai alias SAWIT).

Keputusan lanjutan Haidar (26 Oktober, "setuju dengan saran 1 sampai 3"):
- Aturan hitung mengikuti rumus rekap (kolom C terisi), bukan hanya baris "Lengkap".
- Setiap kiriman menyamakan isi database persis dengan sheet, dengan pengaman: kiriman
  ditolak kalau jumlah baris suatu lembar turun lebih dari separuh (bisa dipaksa).
- Dashboard menampilkan rata-rata 13 indikator tanpa dana (68,39% per 26 Oktober), dengan
  label yang jelas.
- Periode tetap tahun. Haidar sendiri yang mengubah teks Petunjuk di sheet (aturan 3 dan
  contoh "2026-S1"), karena konektor Google Sheets tidak aktif.

Selesai 26 Oktober (database dan Edge Function **sudah terpasang**, dashboard belum di-deploy):
- Migrasi `20261026043335_rekap_indikator.sql`: cakupan token `rekap`; tabel
  `rekap_indikator` (14 indikator dan aturan hitungnya), `rekap_target`, `rekap_baris`;
  `private.sinkron_rekap`, `private.capaian_rekap`, `private.periode_rekap_terbaru`;
  `dasbor.indikator` dan `dasbor.indikator_unit` (tanpa dana, tanpa rincian).
- Edge Function `supabase/functions/terima-rekap/`.
- `apps-script/Rekap.gs`: untuk proyek Apps Script terpisah milik Haidar. Membaca sheet
  lewat ID, tidak membaca kolom NIP/NIDN, kirim tiap malam pukul 01.00 lewat pemicu,
  email ke pemilik skrip kalau gagal.
- `dasbor/index.html`: bagian "Indikator kinerja unit" setelah tabel Unit (capaian,
  target, meter persentase, status dengan ikon dan label; mode per unit). Dicek di
  pratinjau lokal dengan data contoh (gelap, terang, lebar ponsel). Kalau fungsi
  indikator belum ada, bagian itu hanya menulis "Data indikator belum bisa dimuat" dan
  bagian lain tetap jalan. Belum di-deploy ke Netlify.
- Uji: 80 SQL (+9 rekap), 19 Apps Script, 10 Sheet peneliti, 7 `uji_rekap.mjs`,
  19 Python, semua lulus.
- Verifikasi dengan isi asli sheet (ekspor 26 Oktober, hanya di laptop): `Rekap.gs`
  dijalankan terhadap nilai asli, lalu capaian 14 indikator x 7 unit dibandingkan dengan
  `agg_indikator`: 98 sel, 0 beda. 380 baris dikirim (sekitar 108 ribu karakter). Tidak
  ada NIP yang tersimpan; angka panjang yang tersisa hanya nomor dokumen dan nominal dana.

- Pemasangan (lewat konektor atas izin Haidar, 26 Oktober): migrasi tercatat sebagai
  versi `20261026043335` (nama file disamakan); md5 isi kelima fungsinya sama dengan PGlite
  lokal; tabel rekap ber-RLS dan tertutup untuk `anon`; `rekap_indikator` 14 baris, dana
  tidak publik; token lama tidak terpengaruh. Edge Function `terima-rekap` versi 1,
  `verify_jwt = false`. Diuji dari luar: GET 405, tanpa token dan token palsu 401, bukan
  JSON 400; `dasbor.indikator` 13 baris tanpa dana (periode kosong sebelum kiriman
  pertama); `rekap_baris` dan schema `private` ditolak. Security Advisor hanya bertambah
  3 INFO RLS (tabel rekap) dan WARN fungsi `dasbor` untuk `indikator`/`indikator_unit`.
- Dashboard diperbaiki: sebelum kiriman pertama (periode kosong) bagian indikator menulis
  "Belum ada data indikator." Dicek terhadap Supabase asli.

- Kiriman pertama (26 Oktober, 11.45 WIB, dari proyek Apps Script Haidar dengan token
  `rekap-input-lri-tm`): 380 baris di 11 lembar, 14 target periode 2026, 0 baris tanpa
  periode, 0 NIP tersimpan. Capaian 14 indikator x 7 unit sama dengan `agg_indikator`;
  `dasbor.indikator` lewat publishable key: 13 indikator, persentase dan status sama
  dengan `data_indikator`, rata-rata 68,39%, dana tidak ada.

Langkah tersisa:
1. ~~Pastikan pemicu harian terpasang~~ Berjalan: `terima-rekap` dipanggil tiap malam
   sekitar 01.10 WIB (dicek 2, 3, dan 9 November; `rekap_baris` 380 baris). Pemicunya masih
   milik akun IPB Haidar; lihat "6. Berikutnya".
2. ~~Deploy ulang dashboard~~ Selesai 26 Oktober atas izin Haidar (deploy
   `6adedfd871d8e0eb8198e8f4`, dari folder `dasbor/` lewat konektor Netlify). Dicek di
   https://dasbor-lri-tm.netlify.app: bagian indikator tampil (13 indikator, rata-rata
   68,4%, tanpa dana), tidak ada galat di konsol, header `frame-ancestors` tetap, file lain
   proyek tidak ikut terunggah.
3. Haidar: ubah teks Petunjuk di sheet Rekap (aturan 3 dan contoh "2026-S1").

### 9. Serah terima dan kepemilikan

Saat ini hampir semua platform memakai akun pribadi Haidar (Gmail
haidarmuhammad15@gmail.com) dan laptop ini. Rencana sebelum ditempel di situs LRI dan
diserahkan ke admin LRI (disetujui Haidar 27 Oktober): pindahkan kepemilikan ke akun
lembaga, pindahkan pemicu dan pembaruan bulanan dari laptop ini, kode ke repositori milik
LRI, backup, panduan admin sederhana, lalu buat ulang semua token dan kata sandi.

- **Repositori** (27 Oktober): `git init` di folder ini, commit pertama `4a68f6a` (44 file).
  `.env`, data hasil unduhan, `*.xlsx`, `*.csv`, `impor*.sql`, dan `dasbor/.netlify/`
  dikecualikan; isi commit dipindai, tidak ada rahasia. `.gitattributes`: LF, kecuali
  `*.bat` dan `skrip/BACA-SAYA.txt` CRLF. Keputusan Haidar: repositori di organisasi
  GitHub milik LRI. Haidar membuat organisasi `lri-tm-ipb` dan repositori privat
  https://github.com/lri-tm-ipb/database-lri-tm (dicek: tidak terlihat tanpa login);
  `main` di-push 27 Oktober lewat Git Credential Manager (`gh` tidak terpasang). Admin LRI
  nanti dijadikan Owner organisasi. `lri-tm-topik` sudah dipindah ke organisasi:
  https://github.com/lri-tm-ipb/lri-tm-topik (privat; alamat lama `haidar3105/lri-tm-topik`
  dialihkan, id repositori sama 1391713723). Dicek 27 Oktober lewat GitHub CLI: secret
  `SCOPUS_API_KEY` dan `OPENALEX_API_KEY` ikut pindah, Actions aktif; `origin` di
  `D:\Users\Downloads\lri-tm-topik` diganti ke alamat baru (`master` = `1ac361a`, sama
  dengan GitHub). Workflow GitHub Actions di repositori itu (gagal sejak 29 September
  karena Scopus menolak server GitHub) dimatikan Haidar 27 Oktober dan tidak dipakai lagi;
  topik diperbarui lewat pembaruan bulanan di laptop. GitHub CLI 2.103.3 terpasang di
  laptop ini (winget, atas izin Haidar); sudah logout (27 Oktober).
- **Akses Google** (dicek 27 Oktober): sheet "Peneliti LRI-TM", sheet "Rekap Input LRI-TM",
  dan proyek Apps Script "Pengirim rekap LRI-TM" (id
  `13sQ34AeBXxXM0G9jN7WdIe4INeaS0r2qY8RvJLVSbOWVeYyf2HRd5Mte`) milik Gmail Haidar, dan
  sudah dibagikan ke `lri_tech@apps.ipb.ac.id` sebagai Editor. Sheet Peneliti juga sudah
  dibagikan ke `mhd-haidarabd@apps.ipb.ac.id` (lewat konektor). Konektor Drive ditolak
  ("caller does not have permission") untuk Rekap dan proyek Apps Script, kemungkinan
  karena konektor hanya boleh mengubah file yang dibuatnya sendiri; Haidar membagikannya
  sendiri.
- **Temuan:** sheet Rekap berakses umum "Siapa saja yang memiliki link: Editor", padahal
  memuat nama orang dan beberapa NIP, dan isinya masuk ke dashboard publik tiap malam.
  Disarankan diubah ke "Dibatasi" sekarang. Opsi "IPB University" baru tersedia setelah
  pemiliknya akun IPB.
- **Keputusan Haidar (27 Oktober):** pemilik baru sheet Rekap (dan nanti sheet Peneliti)
  adalah akun IPB Haidar, `mhd-haidarabd@apps.ipb.ac.id`. Di dalam domain IPB,
  kepemilikan nanti bisa dipindah ke akun lembaga (misalnya `lri_tech`) dengan sekali
  klik. Form kegiatan sudah milik akun IPB itu.
- **Rencana pemindahan Rekap** (dikerjakan Haidar di browser): bekukan sheet lama (Editor
  jadi Pelihat) → salin dari akun IPB (File → Buat salinan) → akses umum "IPB University:
  Editor" → token rekap baru → `hapusPemicuRekap` di proyek Gmail → proyek Apps Script
  baru di akun IPB dengan `ID_REKAP` baru → `ujiKoneksiRekap`, `kirimRekap`,
  `pasangPemicuRekap` → umumkan tautan baru ke PIC. Database tidak berubah. Sesudahnya:
  cocokkan angka di database, lalu ganti ID Rekap di README, HANDOVER, dan CLAUDE.md.
- **Selesai 27 Oktober (dikerjakan Haidar):** kedua sheet kini milik
  `mhd-haidarabd@apps.ipb.ac.id`.
  - Peneliti LRI-TM: `1kgNG8nqHS1rwCR-RO_ecIEsbZoTCVsFAO3bY7zGAuMk`.
  - Rekap Input LRI-TM: `1GEKD-lN9xqk0c5nasBqmAMmlf_emwKOcfd6YRXvY1LM`.
  - Token `sheet-peneliti-lri-tm` dan `rekap-input-lri-tm` dibuat ulang (10.54 dan
    10.55 WIB), token lama tidak berlaku.
  - Dicek di database: kiriman Rekap 11.39 WIB, 380 baris dengan jumlah per lembar sama
    seperti sebelumnya, target tidak berubah, tidak ada angka 18 digit; dashboard publik
    tetap 13 indikator, rata-rata 68,39%. Kiriman Peneliti 11.41 WIB: 51 peneliti,
    52 keanggotaan 2026, 6 profil tambahan, `peneliti.diperbarui_pada` tetap 22 Oktober
    (tidak ada baris tersentuh).
  - Keempat sheet (dua baru, dua lama) menolak ekspor tanpa login (401); sheet Rekap lama
    tidak lagi "siapa saja yang memiliki link". Konektor Drive (akun Gmail) tidak bisa
    melihat kedua sheet baru, sesuai harapan.
  - Token form kegiatan dipakai ping 6 jam pada 27 Oktober 06.41 WIB, jadi form tetap
    jalan setelah migrasi cakupan token.
  - Pemicu harian di proyek Apps Script akun IPB sudah dipasang (`pasangPemicuRekap`,
    kata Haidar 27 Oktober). Belum dipastikan: kiriman otomatis pertamanya
    (`max(rekap_baris.diambil_pada)` harus berganti setelah 28 Oktober 01.00 WIB) dan
    pemicu lama di proyek Gmail sudah dihapus (`hapusPemicuRekap`; kalau belum, Haidar
    menerima email galat token tidak valid, data tetap aman).
- **Panduan admin LRI** (27 Oktober), dokumen Claude Docs:
  https://claude.ai/artifact/W87tNFV1cXMj1pqFZmLaxz. Isinya gambaran sistem (diagram),
  akun dan akses, proses otomatis dan pemindahan pemicu, rutinitas bulanan, daftar
  peneliti, kegiatan dan indikator, tabel masalah umum, keamanan dan cara membuat token
  baru, serta tautan penting. Perbarui kalau kepemilikan atau alur berubah.
- **Keputusan Haidar (27 dan 29 Oktober):** dari proyek `lri-tm-topik` hanya model
  topiknya yang dipakai, untuk bagian "Topik riset" di dashboard LRI. Tampilan dashboard
  milik proyek itu tidak dipakai sama sekali dan tidak dicantumkan di proyek ini.
- **Penyatuan BERTopic** (29 Oktober, disetujui Haidar: "kerjakan dengan rencana itu"):
  bagian proyek topik yang dipakai tiap bulan dipindah ke proyek ini.
  - `topik/bertopic_lri_tm_scopus_2026_10.pickle` (salinan `models/bertopic_lri_tm_scopus`,
    md5 sama, 2,6 MB) dan `.csv` (27 topik: `topik_id;nama_topik_disepakati;kata_kunci`,
    tanpa kolom contoh judul dan nama peneliti). `.gitignore` mengecualikan `topik/*.csv`;
    `*.pickle` binary di `.gitattributes`.
  - Migrasi `20261029065748_daftar_publikasi_topik.sql` (lewat konektor): fungsi
    `private.daftar_publikasi_topik(p_tahun_mulai)` hanya untuk `pengambil_scopus`; md5 isi
    fungsinya sama dengan PGlite lokal; tidak bisa dijalankan `anon`, `authenticated`,
    `service_role`; Security Advisor tidak bertambah. Ini melonggarkan role skrip: kini bisa
    membaca judul dan abstrak publikasi berpenulis LRI (tetap tidak publik).
  - `skrip/perbarui_topik.py`: teks dan saringan jenis dokumen disamakan dengan proyek topik
    (judul + ". " + abstrak, tag markup, erratum/note/letter/editorial/conference review/
    short survey/retracted dilewati), penempelan outlier lewat c-TF-IDF seperti
    `07_perbarui_otomatis.py`, simpan lewat `simpan_topik`. `impor_topik.py` dihapus.
  - `skrip/requirements-topik.txt`: 54 paket dengan versi persis `requirements-lock.txt`
    proyek topik (Python 3.12). `.venv` di folder proyek dibuat otomatis oleh
    `3-perbarui-bulanan.bat`; di laptop ini sudah dibuat (1,5 GB).
  - Diverifikasi terhadap data asli: 774 publikasi, 1 erratum dilewati, 773 ditempelkan
    (197 lewat topik terdekat), peta EID→topik **sama persis** dengan database (md5
    `1f52f74d…`) dan dengan parquet proyek topik. Penyimpanan sungguhan: 27 topik,
    773 tautan, 0 baru, 0 pindah; md5 database tidak berubah. `3-perbarui-bulanan.bat
    /kering /otomatis` lulus (kode 0).
  - Keuntungan: satu repositori dan satu `.env`, Scopus ditarik sekali sebulan, dan
    peneliti baru di Sheet langsung ikut bertopik (tidak perlu `tambah_peneliti.bat`).
  - Tugas Task Scheduler milik proyek topik di laptop Haidar (tanggal 1 pukul 02.00 dan
    03.00) tidak dibutuhkan lagi; Haidar bisa menghapusnya sendiri.
  - Di-commit sebagai `172f7cb`; pelatihan ulang (di bawah) sebagai `26069b9`. Keduanya
    di-push ke GitHub 29 Oktober.
- **Pelatihan ulang dipindah** (29 Oktober, permintaan Haidar: "folder lri-tm-topik sudah
  tidak dipakai lagi"): `skrip/latih_topik.py` = `04_modeling_topik.py` (setelan Scopus
  sama: n_neighbors 8, min_topic_size 8, eom, random_state 42, stopword Sastrawi + Inggris,
  ngram 1–2, min_df 2, reduce_outliers c-TF-IDF + update_topics, model disimpan tanpa bobot
  embedding) + tabel validasi seperti `05_siapkan_tabel_validasi.py`, tanpa nama peneliti;
  kolom `mirip_topik_lama` (topik model sekarang yang paling banyak berbagi publikasi)
  menggantikan lembar perbandingan. Model baru ditulis dengan nama baru, berkas yang sudah
  ada tidak ditimpa, dan `perbarui_topik.py` menolaknya selama nama topik masih kosong.
  PySastrawi 1.2.1 ditambahkan ke `requirements-topik.txt`.
  - Diverifikasi: dengan teks dan urutan data pelatihan asli (parquet `c00be1b`) hasilnya
    sama persis dengan model tersimpan (27 topik, 773/773 publikasi bernomor sama, kata
    kunci 27/27 sama, outlier awal 25%). Dijalankan utuh dari database ke folder sementara:
    27 topik, semuanya 100% sama dengan topik lama dan bernomor sama.
  - `perbarui_topik.py` kini memakai model bahasa yang sudah tersimpan tanpa menghubungi
    Hugging Face (`HF_HUB_OFFLINE` kalau cache ada), karena percobaan pertama gagal saat
    server Hugging Face memutus koneksi.
  - `lri-tm-topik` kini tidak dipakai sama sekali. Yang bisa dikerjakan Haidar: arsipkan
    repositorinya di GitHub (Settings → Archive), hapus secret `SCOPUS_API_KEY` dan
    `OPENALEX_API_KEY` di sana, hapus folder `D:\Users\Downloads\lri-tm-topik` dan dua
    tugas Task Scheduler-nya.
- **Tutorial setup laptop LRI** (29 Oktober, disederhanakan setelah penyatuan BERTopic
  menjadi 7 langkah): README bagian B "Memasang pembaruan bulanan di komputer baru" dan
  bagian "Memasang pembaruan bulanan di laptop LRI" di panduan admin (dengan diagram). Tiga
  fase: laptop LRI disiapkan dan diuji dengan `DATABASE_URL`
  salinan dari laptop Haidar dan kunci Scopus milik admin; jadwal dipindah
  (`4-pasang-jadwal-bulanan.bat` di LRI, `/hapus` di laptop Haidar); kata sandi
  `pengambil_scopus` dibuat ulang saat serah terima akhir. Keduanya aman berjalan
  bergantian (upsert, `simpan_topik` tidak menghapus topik publikasi lain), tetapi hanya
  satu yang terjadwal. `skrip/.env.contoh` ditambahkan karena sebelumnya tidak ada di
  repositori.
- **GitHub** (27 Oktober): Haidar sudah mengundang admin LRI ke organisasi `lri-tm-ipb`.
- **Supabase** (27 Oktober): organisasi "LRI-TM Database" kini punya tiga Owner, semuanya
  dengan akses ke proyek: `lri_tech@apps.ipb.ac.id`, `mhd-haidarabd@apps.ipb.ac.id`, dan
  `haidarmuhammad15@gmail.com` (dilihat dari tangkapan layar Project access yang dikirim
  Haidar; konektor tidak menampilkan anggota). Akun Gmail Haidar bisa keluar dari
  organisasi kapan saja karena sudah ada Owner lain. Panduan admin sudah diperbarui.
- **Netlify ditunda** (27 Oktober, keputusan Haidar: akun Netlify LRI belum bisa dibuat).
  Situs `dasbor-lri-tm` tetap di tim Netlify Haidar. Aman untuk alur data: Netlify hanya
  menyajikan `dasbor/index.html`; form, sheet, dan skrip menulis ke Supabase, dan halaman
  membaca Supabase langsung. Dicek 27 Oktober: halaman tayang identik dengan
  `dasbor/index.html` di repositori (selain komentar dan skrip HUD yang disisipkan
  Netlify paket Free), dan membaca data terbaru (51 peneliti, 1.930 publikasi, 27 topik,
  13 indikator 2026). Selama belum pindah: mengubah tampilan tetap lewat deploy dari akun
  Haidar; akun dan situs Haidar jangan dihapus. Rencana pindah: admin LRI membuat situs dari
  repositori GitHub (Base directory `dasbor`), lalu situs lama dihapus Haidar dan situs
  baru diganti nama menjadi `dasbor-lri-tm`, supaya alamat (dan iframe di situs LRI)
  tidak berubah.
- **Pembaruan bulanan sekali klik** (27 Oktober, diubah 29 Oktober):
  `skrip/3-perbarui-bulanan.bat` menyiapkan `.venv` (`py -3.12 -m venv`, lalu
  `pip install -r requirements-topik.txt`), lalu menjalankan ambil Scopus →
  `perbarui_topik.py`, berhenti di langkah pertama yang gagal. `/kering` = Scopus 2 peneliti
  tanpa menyimpan dan topik `--kering`; `/otomatis` = tanpa `pause`, log
  `skrip/log/perbarui-bulanan-<tanggal>.txt` (diabaikan git).
  `skrip/4-pasang-jadwal-bulanan.bat` memasang tugas Task Scheduler "Pembaruan Bulanan
  Database LRI" (tanggal 1, 07.00, `StartWhenAvailable`, batas 2 jam; `/hapus`). Diuji di
  laptop ini (29 Oktober, versi dua langkah): `/kering /otomatis` lulus (2 peneliti,
  773 publikasi ke 27 topik, kode 0); `perbarui_topik.py` sungguhan juga sudah dijalankan.
  Belum diuji: pengambilan Scopus penuh lewat `.bat`; kiriman sungguhan pertama = jadwal
  1 November 07.00 di laptop ini (lihat `skrip/log`).
  - **1 November 07.00: jadwal jalan tetapi gagal**, 0 dari 50 peneliti: laptop tidak di
    jaringan IPB (metrik 401, pencarian 400 "Exceeds the maximum number allowed for the
    service level"). Skrip lama tidak mengenali 400 itu sehingga mencoba ke-50 peneliti;
    tidak ada data yang berubah.
  - **2 November 09.07: dijalankan ulang dari jaringan IPB, berhasil** (log
    `perbarui-bulanan-2026-11-02_0907.txt`): 50/50 peneliti, 4 publikasi baru (1.968
    total), metrik 50 peneliti, 778 publikasi 2023+ → 777 bertopik (12 tautan baru,
    8 pindah topik). Dashboard: data Scopus per 2026-11-02. Delapan publikasi pindah topik
    karena semua publikasi ditempelkan ulang tiap bulan; publikasi di perbatasan dua topik
    bisa bergeser saat isi korpus berubah (perilaku sama dengan proyek topik lama).
  - **Perbaikan 2 November:** `ambil_scopus.py` menganggap 400 "service level" sama dengan
    401/403 (`akses_ditolak`) dan berhenti di peneliti pertama dengan kode 3
    (`KODE_AKSES_DITOLAK`). `3-perbarui-bulanan.bat`: kode 3 → pesan "BELUM BISA"; pembaruan
    yang berhasil menulis `log\selesai-<tahun-bulan>.txt`; `/otomatis` langsung keluar kalau
    penanda bulan itu ada; percobaan di luar jaringan IPB hanya disimpan sebagai
    `log\di-luar-jaringan-ipb-terakhir.txt`. `4-pasang-jadwal-bulanan.bat`: pemicu harian
    07.00, diulang tiap 3 jam selama 12 jam (07.00–19.00). Dipasang ulang di laptop Haidar;
    penanda `selesai-2026-11.txt` dibuat manual untuk kiriman 09.07. Diuji: penanda ada →
    keluar 0 tanpa log; server Scopus tiruan seperti 1 November → kode 3 di peneliti
    pertama, tanpa penanda, catatan dipindah; jalan manual → kode 3 dan "BELUM BISA";
    `/kering /otomatis` sungguhan → kode 0.
  `4-pasang-jadwal-bulanan.bat` dipasang di laptop Haidar 27 Oktober atas permintaannya:
  tugas berikutnya 1 November 2026 07.00, `StartWhenAvailable`, boleh jalan saat baterai,
  batas 2 jam, login interaktif user haida. `Set-ScheduledTask -InputObject` menolak
  pemicu bulanan ("parameter is incorrect"); skrip kini hanya mengganti `-Settings`.
  Di laptop ini tugas proyek topik (tanggal 1, 02.00 dan 03.00) juga masih jalan. File `.bat`
  harus CRLF (`.gitattributes`); `sed -i` di Git Bash membuangnya, jadi sunting dengan
  Edit atau Python lalu periksa lagi.
- **Keputusan Haidar (2 November): pembaruan bulanan manual dari laptop admin**, tanpa
  jadwal otomatis, supaya lebih terkontrol dan admin mengenal datanya. Serah terima dalam
  satu sesi: jadwal di laptop Haidar dihapus; admin memasang Python dan Git, `git clone`,
  membuat kata sandi `pengambil_scopus` sendiri di SQL Editor (`lri_tech` Owner; tidak ada
  `DATABASE_URL` yang disalin), mengisi `.env` dengan kunci Scopus miliknya, menguji
  `/kering`, lalu menjalankan sekali; terakhir `skrip\.env` di laptop Haidar dihapus.
  Panduan admin (bagian "Memasang alat pembaruan di laptop admin", diagram 6 langkah, dan
  "Checklist serah terima laptop admin") dan README bagian B sudah disesuaikan.
  `4-pasang-jadwal-bulanan.bat` tetap ada sebagai pilihan. Haidar juga sudah menjadikan
  `lri_tech@apps.ipb.ac.id` pemilik form kegiatan, sheet Peneliti, dan sheet Rekap
  (2 November). Belum: proyek Apps Script "Pengirim Rekap LRI-TM" dan kedua pemicu Apps
  Script (kiriman Rekap tiap malam, coba ulang form tiap 6 jam) masih milik akun IPB
  Haidar, jadi perlu dipasang ulang dari akun admin sebelum akun Haidar nonaktif.
- **Tema IPB untuk dashboard** (2 November, permintaan Haidar): gaya mengikuti lri.ipb.ac.id
  (biru IPB `#263D94`, garis emas `#FFBF07`, huruf Manrope dan Inter dari Google Fonts).
  Kepala halaman berupa pita biru dengan jaring segitiga (atap gedung IPB) dan garis data
  emas; ikon garis buatan sendiri di kotak angka dan judul bagian; ilustrasi keadaan kosong
  di kartu kegiatan. Batang grafik `#2F4FB8` (terang) dan `#6E88E0` (gelap), lolos
  validator skill dataviz. Logo `dasbor/logo-lri-ipb.png` (salinan
  `cropped-cropped-logo_lri-1.png` dari lri.ipb.ac.id, 709×285, atas izin Haidar) di atas
  latar putih; disembunyikan saat dashboard ditempel lewat iframe (kelas `tertanam`).
  Dicek di desktop, ponsel, terang, gelap; tidak ada galat konsol. Deploy
  `6ae80edea1f85e3889ed08c6` dari folder `dasbor/` lewat konektor Netlify: halaman tayang
  sama dengan repositori (selain sisipan Netlify), `frame-ancestors` tetap, `skrip/.env`
  dan file lain proyek 404.
- **Pemasangan di laptop admin (2–3 November, dikerjakan Haidar bersama admin).** Admin
  membuat kata sandi `pengambil_scopus` sendiri; sejak itu kata sandi di laptop Haidar tidak
  berlaku (dicek 3 November: `/kering` di laptop Haidar berhenti di "password authentication
  failed"). Dua masalah ditemukan dan diperbaiki:
  - `DATABASE_URL` diisi kata sandinya saja. psycopg lalu menampilkan isi `DATABASE_URL`
    (termasuk kata sandi) di pesan galat, dan tangkapan layarnya terkirim ke chat; Haidar
    disarankan membuat kata sandi baru sekali lagi. Perbaikan: ketiga skrip Python memeriksa
    bentuk `DATABASE_URL` (`url_db_lengkap`, `PESAN_URL_DB_SALAH` di `ambil_scopus.py`) dan
    menangkap `psycopg.ProgrammingError` tanpa menampilkan isinya; `.env.contoh` kini berisi
    alamat lengkap dengan `KATA_SANDI`; `.env` ber-BOM tetap terbaca (`utf-8-sig`).
  - Langkah topik gagal (`IndexError: pop from empty list` dari numba) karena `.venv` dibuat
    dengan Python 3.13: `.bat` lama diam-diam memakai `python` versi apa pun. Perbaikan:
    `3-perbarui-bulanan.bat` hanya mau Python 3.12 dan membuat ulang `.venv` versi lain;
    README dan BACA-SAYA menyebut Python 3.12.10. Diuji dengan empat keadaan (`.venv` belum
    ada, 3.12, 3.10, tanpa 3.12).
  - Langkah 1 (Scopus) dari laptop admin berhasil 3 November 09.56 (50 peneliti). Setelah
    Python 3.12.10 dipasang dan `git pull`, pembaruan penuh dari laptop admin berhasil:
    Scopus 10.35 (50/50 peneliti, metrik 50, 1.934 publikasi berpenulis LRI diperbarui),
    topik 10.37 (27 topik, 777 dari 778 publikasi 2023+; yang tidak bertopik satu "Note",
    memang dilewati). Dashboard: data Scopus per 2026-11-03. Log pooler hari itu hanya
    berisi satu "password authentication failed", yaitu uji dari laptop Haidar 10.05.
    Laptop admin kini satu-satunya yang bisa menjalankan pembaruan bulanan.
  - Panduan admin diperbarui 3 November (rev 43): status akses per 3 November; bagian pemicu
    berisi tabel ketiga pemicu (`saatFormDikirim`, `prosesSemuaTertunda`,
    `kirimRekapTerjadwal`, semuanya masih atas nama akun IPB Haidar), lima langkah
    pemindahan, dan cara memastikannya lewat log Edge Functions; langkah 1 pemasangan
    menyebut Python 3.12.10; langkah 4 menjelaskan `DATABASE_URL`; checklist serah terima
    dicentang untuk yang sudah terbukti; tiga baris baru di tabel masalah. PDF di folder
    proyek (`Panduan-Admin-LRI-TM.pdf`, tidak di-commit) diekspor ulang dari rev 43.
  - Pemicu Apps Script berjalan di server Google, tidak butuh laptop. Per 3 November polanya
    masih milik akun IPB Haidar: `terima-kegiatan` tiap 6 jam di menit ke-41, `terima-rekap`
    sekitar 01.10. Tidak ada 401 di `terima-rekap`, jadi pemicu proyek Rekap lama di Gmail
    sudah tidak mengirim.
- **Serah terima selesai (9 November, kata Haidar: "project sudah di handover, dan sudah
  berjalan dengan baik di laptop admin").** Dicek 9 November dari database: Scopus terakhir
  3 November 10.35 (laptop admin), Rekap tiap malam 01.10 (380 baris), sinyal form tiap
  6 jam, 51 peneliti aktif, 0 kegiatan (form belum pernah diisi). Pola pemicu masih sama
  seperti sejak 27 Oktober (menit ke-41 dan 01.10), jadi kemungkinan besar pemicu Apps Script
  belum dipindah ke akun admin.
- **Saringan peneliti dan urutan publikasi** (3 November, permintaan Haidar): migrasi
  `20261103035534_publikasi_peneliti_urutan.sql` (lewat konektor atas izin Haidar) mengganti
  `dasbor.publikasi` dengan parameter tambahan `p_peneliti` (nama tanpa gelar) dan
  `p_urutan` (`judul` A–Z, `sitasi` terbanyak dulu, kosong = terbaru). Kolom keluaran sama;
  md5 isi fungsi sama dengan PGlite lokal; `service_role` dan `pengambil_scopus` tidak bisa
  menjalankannya; Security Advisor tidak bertambah. Dashboard: pilihan peneliti (yang punya
  publikasi, ikut unit), pilihan urutan (bertahan saat unit diganti), nama di tabel Peneliti
  bisa diklik. Jawaban lama yang datang belakangan kini dibuang (`permintaan.pub/keg`),
  karena di situs live dua perubahan cepat sempat menampilkan urutan yang salah. Deploy
  `6ae95c7cffb0266c8556f61f`; dicek di situs live, `frame-ancestors` tetap, file lain 404.
- **Rencana pemindahan sheet Peneliti** (sama, dengan tiga beda): `Peneliti.gs` menempel
  di sheet sehingga ikut tersalin, tetapi Properti skrip (URL, token, periode) tidak, jadi
  Atur koneksi diulang; akses tetap "Dibatasi" dengan Editor satu per satu (akun IPB
  Haidar, `lri_tech`), bukan "IPB University", karena sheet ini mengubah daftar peneliti
  publik dan editornya bisa melihat token; tidak perlu dibekukan. Token baru
  `select private.buat_token('sheet-peneliti-lri-tm', 'peneliti');` membuat menu di sheet
  lama berhenti bekerja. Kiriman pertama dari salinan seharusnya 52 baris "Sesuai"; cek
  bahwa `peneliti.diperbarui_pada` tidak berubah, lalu ganti ID sheet Peneliti di README
  dan HANDOVER.

### 6. Berikutnya (untuk Haidar dan admin LRI)

Pekerjaan di bawah tidak bisa dikerjakan Claude dari laptop ini: semuanya memakai akun
Haidar atau LRI di browser, atau menghapus sesuatu yang hanya boleh dihapus pemiliknya.

**Sisa serah terima** (per 9 November):
- **Pemicu Apps Script ke akun admin.** Ketiga pemicu (`saatFormDikirim`,
  `prosesSemuaTertunda`, `kirimRekapTerjadwal`) masih dari akun IPB Haidar, dan proyek
  "Pengirim Rekap LRI-TM" masih milik akun itu. Langkahnya di panduan admin, bagian "Yang
  berjalan otomatis". Bukti berhasil: di log Edge Functions, pola `terima-kegiatan` menit
  ke-41 dan `terima-rekap` 01.10 berganti ke menit lain dan hanya ada satu pola.
- **Token dibuat ulang oleh admin** (form, Peneliti, Rekap), karena Haidar pernah melihat
  isinya; sebaiknya bersamaan dengan pemindahan pemicu.
- **Laptop Haidar:** `4-pasang-jadwal-bulanan.bat /hapus`, hapus `skrip\.env`, dan hapus dua
  tugas Task Scheduler proyek `lri-tm-topik`. Kata sandi `pengambil_scopus` di laptop ini
  sudah tidak berlaku sejak 2 November.
- **Akses akun Haidar:** keluarkan Gmail dan akun IPB Haidar dari Owner Supabase dan
  organisasi GitHub kalau sudah tidak dibutuhkan.
- **Netlify** masih di tim Netlify Haidar. Akun dan situsnya jangan dihapus sebelum admin
  membuat situs pengganti (lihat "Netlify ditunda" di Tugas 9).
- **Panduan admin:** baris "Kunci Scopus API" di tabel akses masih menyebut akun Elsevier
  Haidar; ganti kalau kunci di laptop admin milik akun Elsevier admin.

**Pekerjaan lain yang masih terbuka:**

- ~~Pembersihan data uji~~ Dicek 26 Oktober: kegiatan `uji-pgnet-1`, token
  `uji-claude-sementara`, dan ekstensi `pg_net` sudah tidak ada.
- **Tempel dashboard di situs LRI** (Elementor → widget HTML), cuplikan iframe ada di
  README bagian C.
- ~~Form kegiatan: `perbaruiPilihanForm`~~ Dicek 22 Oktober: form "Input kegiatan LRI
  Teknologi Maju" (milik mhd-haidarabd@apps.ipb.ac.id) sudah berisi 7 pilihan Pusat
  termasuk BRAIN dan LRI-TM, dan 8 jenis kegiatan, sama persis dengan
  `private.daftar_pilihan()`. Tidak perlu diubah.
- **Konfirmasi empat ID Scopus** ke pusat (lihat Tugas 4).
- ~~Server MCP `supabase` proyek ini~~ Sudah aktif (dipakai untuk pemeriksaan 2–9
  November).
- **Rekap Input LRI-TM** (lihat Tugas 8): ubah teks Petunjuk di sheet (aturan 3 dan contoh
  "2026-S1"). Kiriman tiap malam sudah berjalan.
- **Pembaruan bulanan berikutnya** oleh admin di awal Desember, dari jaringan IPB.
