# Database LRI-TM

Proyek magang Haidar (data scientist) di LRI Teknologi Maju (LRI-TM), IPB University:
database pusat LRI di Supabase yang nantinya ditampilkan lewat dashboard di situs LRI
(WordPress + Elementor). Balas Haidar dalam bahasa Indonesia.

Status terkini dan tugas yang sedang berjalan:
@HANDOVER.md

## Peta folder

| Path | Isi |
|---|---|
| `supabase/migrations/` | 11 migrasi, semuanya sudah terpasang di proyek Supabase |
| `dasbor/index.html` | Dashboard publik (HTML + Plotly), membaca schema `dasbor` lewat Data API |
| `supabase/functions/terima-kegiatan/` | Edge Function penerima Google Form (terpasang) |
| `supabase/functions/terima-peneliti/` | Edge Function penerima Google Sheet peneliti (terpasang) |
| `supabase/functions/terima-rekap/` | Edge Function penerima Rekap Input LRI-TM (terpasang) |
| `apps-script/Code.gs` | Apps Script di spreadsheet form kegiatan (terpasang) |
| `apps-script/Peneliti.gs` | Apps Script Google Sheet peneliti "Peneliti LRI-TM", menu "Database LRI" (terpasang) |
| `apps-script/Rekap.gs` | Pengirim Rekap Input LRI-TM, di proyek Apps Script terpisah milik Haidar, kirim tiap malam (terpasang 26 Oktober) |
| `skrip/ambil_scopus.py` | Mengambil metrik dan publikasi Scopus, menyimpan lewat fungsi database |
| `skrip/impor_peneliti.py` | Impor daftar peneliti dari Excel |
| `skrip/perbarui_topik.py` | Menempelkan publikasi 2023+ ke topik riset dengan model di `topik/`, lalu `simpan_topik`. Paket BERTopic dari `skrip/requirements-topik.txt` (versi dikunci) di `.venv` proyek |
| `skrip/latih_topik.py` | Melatih ulang model topik dari database ke `topik/<model baru>`, dengan tabel nama untuk pakar (kolom `mirip_topik_lama`) |
| `topik/` | Model BERTopic tersimpan (`<model>.pickle`, binary) dan tabel topiknya (`<model>.csv`: `topik_id;nama_topik_disepakati;kata_kunci`) |
| `skrip/*.bat`, `skrip/BACA-SAYA.txt` | Klik dua kali untuk staf: `1-uji-coba`, `2-ambil-semua` (Scopus), `3-perbarui-bulanan` (Scopus lalu topik, dengan Python `.venv`; `/kering`, `/otomatis`; kode 3 = bukan jaringan IPB; penanda `log/selesai-<tahun-bulan>.txt`), `4-pasang-jadwal-bulanan` (Task Scheduler, tiap hari 07.00–19.00 tiap 3 jam sampai bulan itu berhasil). File `.bat` wajib CRLF |
| `skrip/.env` | Rahasia: koneksi database dan kunci API. Jangan dibaca atau ditampilkan |
| `tests/` | Uji lokal: PGlite dengan migrasi asli, tiruan layanan Google, server Scopus tiruan |
| `README.md` | Panduan lengkap untuk manusia: A form kegiatan, B Scopus, C dashboard, D Sheet peneliti, E indikator kinerja |

Repositori: https://github.com/lri-tm-ipb/database-lri-tm (privat, organisasi GitHub
`lri-tm-ipb` milik LRI). Commit atau push hanya atas permintaan Haidar.

Proyek lama: `D:\Users\Downloads\lri-tm-topik` (https://github.com/lri-tm-ipb/lri-tm-topik),
tempat model Oktober 2026 dilatih. Sejak 29 Oktober 2026 tidak dipakai lagi: pembaruan
bulanan (`perbarui_topik.py`) dan pelatihan ulang (`latih_topik.py`) ada di proyek ini.
Tampilan dashboard miliknya juga tidak dipakai, jadi jangan dicantumkan di dokumen proyek
ini. Jangan diubah tanpa permintaan Haidar.

## Supabase

- Proyek `lri-database`, ref `jqwuaepryecrlpvarldb`, region `ap-southeast-1`,
  Postgres 17, paket Free. Dashboard: https://supabase.com/dashboard/project/jqwuaepryecrlpvarldb
- Server MCP `supabase` di `.mcp.json` (dibuat di Tugas 0 HANDOVER.md): read-only dan
  terbatas ke proyek ini. Pakai untuk memeriksa data (`execute_sql` dengan SELECT), daftar
  tabel, dan advisor. Login lewat `/mcp` saat pertama kali dipakai.

### Tabel (schema public)

- `lembaga`; `pusat`: 7 unit. `kode`: BIOTECH, CREATA, SAWIT (alias "PS Sawit",
  "PSSawit"), PSSP, SBRC, BRAIN, LRI-TM (alias "LRI TM"). Kolom `jenis`, `alias`, `aktif`
- `jenis_kegiatan`, `kegiatan`: data dari form kegiatan
- `peneliti`: satu baris per orang. `nama` (dengan gelar), `nama_tanpa_gelar`,
  `scopus_author_id` (angka 5–15 digit, unik), `google_scholar_id`, `aktif`, `catatan`,
  `scopus_diambil_pada`
- `peneliti_pusat`: (`peneliti_id`, `pusat_id`, `periode`) + `kategori`. Keanggotaan per
  tahun; satu orang bisa di lebih dari satu unit
- `publikasi`: `scopus_eid` (unik), `doi`, `judul`, `tahun`, `tanggal_terbit`,
  `nama_sumber`, `jenis_sumber`, `jenis_dokumen`, `issn`, `jumlah_sitasi`,
  `akses_terbuka`, `kata_kunci`, `abstrak`, `tautan_scopus`, `diambil_pada`
- `penulis_publikasi`: (`publikasi_id`, `peneliti_id`). Publikasi bersama tetap satu baris
- `metrik_scopus`: (`peneliti_id`, `tanggal`) + `jumlah_dokumen`, `jumlah_sitasi`, `h_index`
- `profil_scopus_tambahan`: `scopus_author_id` (PK) → `peneliti_id`. Profil Scopus kedua
  dan seterusnya. Trigger `private.cek_id_scopus_unik` menjaga satu ID hanya dipakai sekali
  di ID utama dan tambahan
- `topik`: `model`, `nomor` (unik per model), `nama`, `kata_kunci`;
  `topik_publikasi`: (`publikasi_id`, `topik_id`), satu topik per publikasi per model.
  Model terbaru `bertopic_lri_tm_scopus_2026_10` (27 topik, 773 publikasi 2023+); model
  lama `bertopic_lri_tm_scopus` (20 topik) masih ada. Selalu saring per `topik.model`
- Rekap indikator (migrasi ke-9, terpasang 26 Oktober): `rekap_indikator` (14 indikator; `kode`
  '1'..'11', '7a'..'7d'; aturan hitung `lembar`, `cara` hitung/jumlah, `kunci`, `nilai`;
  `publik` false untuk dana '3'), `rekap_target` (`kode`, `periode`, `target`),
  `rekap_baris` (`lembar`, `pusat_id`, `periode`, `baris`, `utama` = kolom C, `isi` jsonb,
  `cek_sistem`). Rincian dan dana tidak pernah keluar ke publik; NIP/NIDN tidak disimpan

### Fungsi (schema private, tidak terekspos ke Data API)

- `private.daftar_peneliti_scopus()` → `id, nama, scopus_author_id, scopus_diambil_pada`
  untuk peneliti aktif ber-ID Scopus; yang paling lama belum diambil lebih dulu
- `private.daftar_profil_tambahan()` → `peneliti_id, scopus_author_id` untuk profil kedua
- `private.simpan_hasil_scopus(peneliti_id bigint, data jsonb)` → upsert publikasi
  berdasarkan `scopus_eid`, menghubungkannya ke peneliti, mencatat metrik hari ini, dan
  mengisi `scopus_diambil_pada`. Format `data`:
  `{"metrik": {"jumlah_dokumen", "jumlah_sitasi", "h_index"} | null, "publikasi": [{kolom tabel publikasi}]}`.
  Nilai kosong tidak menimpa nilai lama
- `private.simpan_topik(model text, data jsonb)`: simpan/perbarui topik satu model dan
  tautkan publikasi lewat EID. Format `data`:
  `{"topik": [{"nomor", "nama", "kata_kunci"}], "publikasi": [{"scopus_eid", "nomor"}]}`.
  Menjaga satu topik per publikasi per model (tautan lama dilepas), tidak menyentuh model
  lain, dan mengembalikan `eid_tidak_dikenal` serta `nomor_tidak_dikenal`
- `private.daftar_publikasi_topik(p_tahun_mulai smallint default 2023)` (migrasi ke-10,
  terpasang 29 Oktober) → `scopus_eid, judul, abstrak, jenis_dokumen, tahun` untuk
  publikasi berpenulis LRI. Hanya untuk `pengambil_scopus`; dipakai `perbarui_topik.py`
- `private.impor_peneliti(baris jsonb, periode smallint)`: impor daftar peneliti;
  mencocokkan lewat ID Scopus, ID Google Scholar, lalu nama tanpa gelar
- Form: `terima_kegiatan`, `daftar_pilihan`, `cek_token`, `buat_token_form`
- Sheet peneliti (migrasi ke-8, terpasang 26 Oktober): `private.token_form.cakupan`
  (`kegiatan` | `peneliti`), `cek_token_cakupan(token, cakupan)`, `buat_token(nama, cakupan)`,
  `tanpa_gelar(nama)` (padanan regex `impor_peneliti.py`), dan
  `sinkron_peneliti(baris jsonb, periode)` → status per baris `baru`, `diperbarui`,
  `sesuai`, `dikeluarkan`, `dilewati`. Kolom Aktif = Tidak menghapus keanggotaan unit itu
  untuk periode tersebut. Tidak pernah mengganti ID Scopus yang sudah ada atau memakai
  ID milik orang lain (baris dilewati)
- Rekap indikator: `sinkron_rekap(data jsonb)` mengganti `rekap_baris` per lembar yang
  dikirim (ditolak bila jumlah baris turun lebih dari separuh, kecuali `paksa`), menyimpan
  target dari `agg_indikator`, dan membuang kunci mirip NIP/NIDN. `capaian_rekap(periode)`
  menghitung capaian per indikator per unit dengan aturan yang sama dengan rumus sheet
  (baris dihitung kalau kolom C terisi; dicocokkan dengan sheet asli 26 Oktober: 98 sel,
  0 beda). Token cakupan `rekap`
- Pembantu dashboard: `periode_terbaru()`, `model_topik_terbaru()` (model dengan
  `dibuat_pada` paling akhir), `periode_rekap_terbaru()`

### Schema dasbor (publik, Exposed schemas di Data API)

Fungsi baca untuk dashboard, bisa dipanggil `anon` dengan publishable key: `ringkasan`,
`unit`, `publikasi_per_tahun`, `publikasi`, `peneliti`, `topik`, `tren_topik`,
`kegiatan`, `kegiatan_per_bulan`, `indikator`, `indikator_unit`. Semuanya `security definer`, `stable`, memakai
periode terbaru (parameter `p_periode` opsional) dan model topik terakhir. Daftar
dibatasi 100 baris per panggilan. Rinciannya di README bagian C.

Apa pun yang ditambahkan ke schema ini langsung publik. Jangan pernah mengeluarkan
`abstrak`, `kata_kunci` publikasi, `catatan`, `google_scholar_id`, email/`diinput_oleh`,
`id_kiriman`, `link_dokumentasi`, sitasi yang dijumlahkan per unit, isi `rekap_baris`
(`utama`, `isi`, `cek_sistem`), atau indikator dana kerja sama. Uji di
`tests/uji_sql.mjs` memeriksa nama kolom keluaran dan isinya.

### Keamanan (jangan dilonggarkan tanpa persetujuan Haidar)

- RLS aktif di semua tabel public tanpa policy, dan hak `anon`/`authenticated` dicabut.
  Semua akses lewat fungsi di schema private. Satu-satunya pengecualian, disetujui Haidar
  22 Oktober 2026: `anon`/`authenticated` bisa menjalankan fungsi di schema `dasbor`.
- Skrip menulis lewat role `pengambil_scopus` (`DATABASE_URL` di `skrip/.env`, Session
  pooler). Role ini hanya bisa menjalankan `daftar_peneliti_scopus`,
  `daftar_profil_tambahan`, `simpan_hasil_scopus`, `daftar_publikasi_topik` (judul dan
  abstrak, disetujui Haidar 29 Oktober 2026), dan `simpan_topik`; tidak bisa membaca tabel
  secara langsung.
- Jangan memakai secret key atau service_role key di mana pun.

## Aturan kerja

- Jangan membaca, menampilkan, atau menyalin isi `skrip/.env`, kata sandi, token, atau
  kunci API ke chat, log, maupun file lain. Kalau butuh nilai rahasia, minta Haidar
  mengisinya sendiri di `skrip/.env`.
- Perubahan struktur database hanya lewat file migrasi baru di `supabase/migrations/`
  (`YYYYMMDDHHMMSS_nama.sql`). Jangan mengubah migrasi yang sudah terpasang. MCP di proyek
  ini read-only; migrasi dijalankan Haidar (SQL Editor) atau lewat MCP tanpa read-only
  setelah ia setuju. Setelah dipasang, samakan nama file dengan versi di
  `supabase_migrations.schema_migrations` dan tambahkan ke `tests/siapkan_db.mjs`.
- Perubahan isi data (misalnya mengisi `scopus_author_id`) dibicarakan dulu dengan Haidar.
- Setelah mengubah skrip atau SQL, jalankan uji di bawah. Semua harus lulus.
- Pesan untuk staf ditulis dalam bahasa Indonesia yang sederhana.

### Scopus API

- Hanya berhasil dari jaringan IPB atau VPN IPB (Scopus mengenali institusi dari alamat
  IP), atau dengan InstToken. Kalau semua permintaan 401, berhenti dan beri tahu Haidar.
- Kuota mingguan per kunci: Scopus Search 20.000, Author Retrieval 5.000. Uji dengan
  `--batas 3` dulu.
- Kebijakan Elsevier (https://dev.elsevier.com/ir_cris_vivo.html): abstrak dan kata kunci
  tidak boleh ditampilkan publik; jumlah sitasi yang dijumlahkan (misalnya total per
  pusat) hanya untuk analisis internal; tampilkan "Sumber: Scopus" dan tautan ke halaman
  Scopus setiap publikasi.

## Perintah

Dari folder proyek (di Windows, `py` kalau `python` tidak dikenali):

```bash
python skrip/ambil_scopus.py --batas 3       # uji coba 3 peneliti
python skrip/ambil_scopus.py                 # semua peneliti
python skrip/ambil_scopus.py --kering        # ambil tanpa menyimpan, untuk cek akses
python skrip/ambil_scopus.py --tahun-mulai 2023
python skrip/impor_peneliti.py file.xlsx --periode 2027 --sql impor.sql   # SQL untuk SQL Editor
.venv/Scripts/python.exe skrip/perbarui_topik.py --kering   # tempelkan topik tanpa menyimpan
.venv/Scripts/python.exe skrip/perbarui_topik.py            # simpan topik (model bawaan: MODEL_BAWAAN di skrip)
.venv/Scripts/python.exe skrip/latih_topik.py --model <nama baru>   # latih ulang; nama topik lalu diisi pakar

python -m http.server 8766 --directory dasbor   # lihat dashboard di http://localhost:8766

cd tests && npm install && npm run uji       # 83 uji SQL + 19 Apps Script + 10 Sheet + 7 Rekap (Node 22+)
cd tests && python uji_skrip.py              # 29 uji skrip Python (topik dengan model tiruan)
```

Node.js 24 LTS terpasang di `C:\Program Files\nodejs` (22 Oktober 2026). Di Git Bash
sesi lama yang belum mengenalinya: `export PATH="/c/Program Files/nodejs:$PATH"`.
Uji Python juga butuh Node, karena database lokalnya dijalankan `tests/server_db.mjs`.
`.venv` di folder proyek (Python 3.12, `skrip/requirements-topik.txt`) dibuat otomatis oleh
`3-perbarui-bulanan.bat`; di laptop Haidar sudah dibuat 29 Oktober 2026.
