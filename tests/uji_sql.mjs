// Uji migrasi SQL secara lokal dengan PGlite (PostgreSQL yang berjalan di Node).
// Jalankan: node uji_sql.mjs
import { PGlite } from '@electric-sql/pglite';
import { strict as assert } from 'node:assert';
import { siapkanDb } from './siapkan_db.mjs';

let lulus = 0;
async function uji(nama, fn) {
  try {
    await fn();
    lulus++;
    console.log(`  ok  ${nama}`);
  } catch (err) {
    console.error(`  GAGAL  ${nama}\n        ${err.message}`);
    process.exitCode = 1;
  }
}

const db = new PGlite();
await siapkanDb(db);
console.log('Migrasi berhasil dijalankan.\n');

const satu = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const kirim = async (data) => (await satu('select private.terima_kegiatan($1::jsonb) as h', [JSON.stringify(data)])).h;

const dasar = {
  id_kiriman: 'k-001',
  email_pengisi: 'Staf.Creata@apps.ipb.ac.id',
  waktu_kirim: '2026-10-14T03:15:00.000Z',
  nama_kegiatan: '  Pelatihan   alat pengering hasil panen ',
  pusat: 'CREATA',
  tanggal: '2026-10-14',
  jenis: 'Pelatihan',
  lokasi: 'Kampus IPB Dramaga',
  deskripsi: 'Pelatihan untuk kelompok tani.',
  jumlah_peserta: '25',
  link_dokumentasi: 'https://drive.google.com/drive/folders/abc',
};

console.log('Keamanan');
await uji('anon tidak punya akses ke tabel kegiatan', async () => {
  for (const hak of ['select', 'insert', 'update', 'delete']) {
    const r = await satu(`select has_table_privilege('anon', 'public.kegiatan', $1) as boleh`, [hak]);
    assert.equal(r.boleh, false, `anon masih punya hak ${hak}`);
  }
});
await uji('authenticated tidak punya akses ke tabel master', async () => {
  for (const t of ['public.lembaga', 'public.pusat', 'public.jenis_kegiatan']) {
    const r = await satu(`select has_table_privilege('authenticated', $1, 'select') as boleh`, [t]);
    assert.equal(r.boleh, false, `authenticated masih bisa membaca ${t}`);
  }
});
await uji('RLS aktif di semua tabel public', async () => {
  const r = await db.query(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                            where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
  assert.deepEqual(r.rows, []);
});
await uji('anon tidak bisa memakai schema private', async () => {
  const r = await satu(`select has_schema_privilege('anon', 'private', 'usage') as boleh`);
  assert.equal(r.boleh, false);
});
await uji('fungsi private tidak bisa dieksekusi role lain', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const r = await satu(`select has_function_privilege($1, 'private.terima_kegiatan(jsonb)', 'execute') as boleh`, [role]);
    assert.equal(r.boleh, false, `${role} bisa mengeksekusi terima_kegiatan`);
  }
});
await uji('tabel baru di public otomatis tertutup untuk anon', async () => {
  await db.exec('create table public.coba_baru (id int)');
  const r = await satu(`select has_table_privilege('anon', 'public.coba_baru', 'select') as boleh`);
  await db.exec('drop table public.coba_baru');
  assert.equal(r.boleh, false);
});

console.log('\nToken');
let token;
await uji('buat_token_form menghasilkan token 64 karakter', async () => {
  token = (await satu(`select private.buat_token_form('uji') as t`)).t;
  assert.match(token, /^[0-9a-f]{64}$/);
});
await uji('hanya hash yang tersimpan', async () => {
  const r = await satu(`select token_hash from private.token_form where nama = 'uji'`);
  assert.notEqual(r.token_hash, token);
  assert.match(r.token_hash, /^[0-9a-f]{64}$/);
});
await uji('cek_token: benar, salah, kosong', async () => {
  assert.equal((await satu('select private.cek_token($1) as ok', [token])).ok, true);
  assert.equal((await satu('select private.cek_token($1) as ok', ['salah'])).ok, false);
  assert.equal((await satu('select private.cek_token($1) as ok', [''])).ok, false);
  assert.equal((await satu('select private.cek_token(null) as ok')).ok, false);
});
await uji('membuat ulang token membatalkan token lama', async () => {
  const baru = (await satu(`select private.buat_token_form('uji') as t`)).t;
  assert.equal((await satu('select private.cek_token($1) as ok', [token])).ok, false);
  assert.equal((await satu('select private.cek_token($1) as ok', [baru])).ok, true);
  token = baru;
});
await uji('token nonaktif ditolak', async () => {
  await db.exec(`update private.token_form set aktif = false where nama = 'uji'`);
  assert.equal((await satu('select private.cek_token($1) as ok', [token])).ok, false);
  await db.exec(`update private.token_form set aktif = true where nama = 'uji'`);
});

console.log('\nDaftar pilihan');
await uji('daftar_pilihan berisi 7 unit dan 8 jenis', async () => {
  const h = (await satu('select private.daftar_pilihan() as h')).h;
  assert.equal(h.status, 'ok');
  assert.deepEqual(h.pusat, ['Biotech Center', 'CREATA', 'Pusat Studi Sawit', 'PSSP', 'SBRC', 'BRAIN', 'LRI-TM']);
  assert.equal(h.jenis.length, 8);
  assert.equal(h.jenis[0], 'Seminar/webinar');
  assert.equal(h.jenis.at(-1), 'Lainnya');
});

console.log('\nKiriman form');
let idPertama;
await uji('kiriman valid masuk dan dirapikan', async () => {
  const h = await kirim(dasar);
  assert.equal(h.status, 'masuk', JSON.stringify(h));
  idPertama = h.id;
  const row = await satu('select * from public.kegiatan where id = $1', [h.id]);
  assert.equal(row.nama_kegiatan, 'Pelatihan alat pengering hasil panen');
  assert.equal(row.nama_normal, 'pelatihan alat pengering hasil panen');
  assert.equal(row.diinput_oleh, 'staf.creata@apps.ipb.ac.id');
  assert.equal(row.jumlah_peserta, 25);
  assert.equal(row.sumber, 'form');
  assert.ok(row.dikirim_pada instanceof Date);
});
await uji('kiriman yang sama dikirim ulang tidak membuat data ganda', async () => {
  const h = await kirim(dasar);
  assert.equal(h.status, 'masuk');
  assert.equal(h.id, idPertama);
  assert.equal(h.catatan, 'Sudah tercatat sebelumnya.');
  assert.equal((await satu('select count(*)::int as n from public.kegiatan')).n, 1);
});
await uji('kemungkinan duplikat ditolak (beda huruf besar dan spasi)', async () => {
  const h = await kirim({ ...dasar, id_kiriman: 'k-002', nama_kegiatan: 'PELATIHAN alat  pengering hasil panen' });
  assert.equal(h.status, 'ditolak');
  assert.match(h.alasan.join(' '), /Kemungkinan duplikat.*ID \d+/);
});
await uji('nama sama di pusat lain boleh masuk', async () => {
  const h = await kirim({ ...dasar, id_kiriman: 'k-003', pusat: 'SBRC' });
  assert.equal(h.status, 'masuk', JSON.stringify(h));
});
await uji('pusat bisa ditulis dengan kode, tidak peka huruf besar', async () => {
  const h = await kirim({ ...dasar, id_kiriman: 'k-004', pusat: 'biotech', jenis: 'pelatihan' });
  assert.equal(h.status, 'masuk', JSON.stringify(h));
});
await uji('isian wajib kosong menghasilkan beberapa alasan sekaligus', async () => {
  const h = await kirim({ id_kiriman: 'k-005', email_pengisi: 'a@apps.ipb.ac.id' });
  assert.equal(h.status, 'ditolak');
  const semua = h.alasan.join(' | ');
  for (const kata of ['Nama kegiatan wajib', 'Pusat wajib', 'Tanggal kegiatan wajib', 'Jenis kegiatan wajib']) {
    assert.ok(semua.includes(kata), `tidak ada alasan "${kata}" dalam: ${semua}`);
  }
});
await uji('tanggal tidak valid, terlalu jauh, terlalu lama', async () => {
  const salah = [
    ['2026-02-30', 'tidak valid'],
    ['14/10/2026', 'Format tanggal'],
    ['2031-01-01', 'lebih dari setahun ke depan'],
    ['2019-12-31', 'sebelum tahun 2020'],
  ];
  for (const [tgl, pesan] of salah) {
    const h = await kirim({ ...dasar, id_kiriman: `k-tgl-${tgl}`, tanggal: tgl, nama_kegiatan: `Uji ${tgl}` });
    assert.equal(h.status, 'ditolak', `${tgl} seharusnya ditolak`);
    assert.ok(h.alasan.join(' ').includes(pesan), `${tgl}: ${h.alasan}`);
  }
});
await uji('pusat dan jenis yang tidak dikenal ditolak', async () => {
  const h = await kirim({ ...dasar, id_kiriman: 'k-006', pusat: 'Pusat Antah', jenis: 'Konser' });
  assert.equal(h.status, 'ditolak');
  assert.ok(h.alasan.some((a) => a.includes('Pusat "Pusat Antah"')));
  assert.ok(h.alasan.some((a) => a.includes('Jenis kegiatan "Konser"')));
});
await uji('jumlah peserta, link, email tidak valid ditolak', async () => {
  const h = await kirim({
    ...dasar, id_kiriman: 'k-007', nama_kegiatan: 'Uji format',
    jumlah_peserta: '12,5', link_dokumentasi: 'drive.google.com/abc', email_pengisi: 'bukan-email',
  });
  assert.equal(h.status, 'ditolak');
  const semua = h.alasan.join(' | ');
  assert.ok(semua.includes('Jumlah peserta'), semua);
  assert.ok(semua.includes('Link dokumentasi'), semua);
  assert.ok(semua.includes('Email pengisi tidak valid'), semua);
});
await uji('nama terlalu pendek dan terlalu panjang ditolak', async () => {
  let h = await kirim({ ...dasar, id_kiriman: 'k-008', nama_kegiatan: 'ab' });
  assert.ok(h.alasan.join(' ').includes('terlalu pendek'));
  h = await kirim({ ...dasar, id_kiriman: 'k-009', nama_kegiatan: 'x'.repeat(301) });
  assert.ok(h.alasan.join(' ').includes('terlalu panjang'));
});
await uji('isian opsional boleh kosong', async () => {
  const h = await kirim({
    id_kiriman: 'k-010', email_pengisi: 'b@apps.ipb.ac.id', nama_kegiatan: 'Rapat koordinasi bulanan',
    pusat: 'PSSP', tanggal: '2026-10-01', jenis: 'Rapat/koordinasi',
    lokasi: '', deskripsi: '', jumlah_peserta: '', link_dokumentasi: '',
  });
  assert.equal(h.status, 'masuk', JSON.stringify(h));
  const row = await satu('select lokasi, jumlah_peserta, link_dokumentasi from public.kegiatan where id = $1', [h.id]);
  assert.deepEqual(row, { lokasi: null, jumlah_peserta: null, link_dokumentasi: null });
});
await uji('data bukan objek dan tanpa ID kiriman ditolak', async () => {
  assert.equal((await kirim([1, 2])).status, 'ditolak');
  assert.equal((await kirim({ ...dasar, id_kiriman: '' })).status, 'ditolak');
});
await uji('tabel menolak data salah meski tidak lewat fungsi', async () => {
  await assert.rejects(db.query(`insert into public.kegiatan
    (nama_kegiatan, pusat_id, jenis_id, tanggal, diinput_oleh, id_kiriman)
    values ('Uji langsung', 1, 1, '1999-01-01', 'x@y.z', 'k-langsung')`), /kegiatan_tanggal_wajar/);
  await assert.rejects(db.query(`insert into public.kegiatan
    (nama_kegiatan, pusat_id, jenis_id, tanggal, diinput_oleh, id_kiriman)
    values ('Uji langsung', 999, 1, '2026-01-01', 'x@y.z', 'k-langsung')`), /foreign key/);
});
await uji('diperbarui_pada berubah saat data diubah', async () => {
  const awal = await satu('select diperbarui_pada from public.kegiatan where id = $1', [idPertama]);
  await new Promise((r) => setTimeout(r, 20));
  await db.query(`update public.kegiatan set lokasi = 'Gedung CREATA' where id = $1`, [idPertama]);
  const akhir = await satu('select diperbarui_pada from public.kegiatan where id = $1', [idPertama]);
  assert.ok(akhir.diperbarui_pada > awal.diperbarui_pada);
});

// ---------------------------------------------------------------------------
// Peneliti dan Scopus (migrasi 3)
// ---------------------------------------------------------------------------
const impor = async (baris, periode = 2026) =>
  (await satu('select private.impor_peneliti($1::jsonb, $2::smallint) as h', [JSON.stringify(baris), periode])).h;
const simpanScopus = async (idPeneliti, data) =>
  (await satu('select private.simpan_hasil_scopus($1::bigint, $2::jsonb) as h', [idPeneliti, JSON.stringify(data)])).h;
const idPeneliti = async (nama) =>
  (await satu('select id from public.peneliti where nama_tanpa_gelar = $1', [nama]))?.id;

console.log('\nUnit');
await uji('cari_pusat_id mengenali kode, nama singkat, dan nama lain', async () => {
  const id = async (t) => (await satu('select private.cari_pusat_id($1) as id', [t])).id;
  const sawit = (await satu(`select id from public.pusat where kode = 'SAWIT'`)).id;
  assert.equal(await id('PS Sawit'), sawit);
  assert.equal(await id('pssawit'), sawit);
  assert.equal(await id('Pusat Studi Sawit'), sawit);
  assert.equal(await id(' LRI TM '), (await satu(`select id from public.pusat where kode = 'LRI-TM'`)).id);
  assert.equal(await id('brain'), (await satu(`select id from public.pusat where kode = 'BRAIN'`)).id);
  assert.equal(await id('Pusat Antah'), null);
});
await uji('kiriman form bisa memakai unit BRAIN dan LRI-TM', async () => {
  const h = await kirim({ ...dasar, id_kiriman: 'k-brain', pusat: 'BRAIN', nama_kegiatan: 'Seminar blockchain' });
  assert.equal(h.status, 'masuk', JSON.stringify(h));
});

console.log('\nImpor peneliti');
const BARIS_PENELITI = [
  { nama: 'Prof. Dr. Antonius Suwanto', nama_tanpa_gelar: 'Antonius Suwanto', unit: 'BIOTECH',
    kategori: 'Peneliti Dosen ASN', scopus_author_id: '7409801185', google_scholar_id: 'A_vIB6YAAAAJ' },
  { nama: 'Prof .Dr. Miftahudin, M.Si', nama_tanpa_gelar: 'Miftahudin', unit: 'BIOTECH',
    kategori: 'Peneliti Dosen ASN', scopus_author_id: null, google_scholar_id: 'alr2btoAAAAJ',
    catatan: 'ID Scopus di sumber sama dengan Antonius Suwanto; perlu dicek.' },
  { nama: 'Hendri Wijaya, STP, MSi', nama_tanpa_gelar: 'Hendri Wijaya', unit: 'SBRC',
    kategori: 'Dosen Tetap IPB', scopus_author_id: null, google_scholar_id: null },
  { nama: 'Hendri Wijaya, STP., MSi', nama_tanpa_gelar: 'Hendri Wijaya', unit: 'BRAIN',
    kategori: 'Dosen Tetap IPB', scopus_author_id: '57212628458', google_scholar_id: 'P8PIPxYAAAAJ' },
  { nama: 'Prof. Dr. Ir. Hariyadi, M.S', nama_tanpa_gelar: 'Hariyadi', unit: 'PSSawit',
    kategori: 'Peneliti Dosen ASN', scopus_author_id: '57216393156', google_scholar_id: 'uZdvoeYAAAAJ' },
  { nama: 'Prof. Dr. Ir. Anas Miftah Fauzi, M.Eng.', nama_tanpa_gelar: 'Anas Miftah Fauzi', unit: 'LRI TM',
    kategori: 'Peneliti Dosen ASN', scopus_author_id: '55951561800', google_scholar_id: null },
];
await uji('impor menggabungkan nama yang sama di dua unit', async () => {
  const h = await impor(BARIS_PENELITI);
  assert.deepEqual(h, { peneliti_baru: 5, peneliti_diperbarui: 1, keanggotaan: 6, galat: [] });
  const hendri = await satu(`select p.scopus_author_id, p.google_scholar_id,
      array_agg(u.kode order by u.kode) as unit
    from public.peneliti p join public.peneliti_pusat pp on pp.peneliti_id = p.id
    join public.pusat u on u.id = pp.pusat_id where p.nama_tanpa_gelar = 'Hendri Wijaya'
    group by p.id`);
  assert.deepEqual(hendri, { scopus_author_id: '57212628458', google_scholar_id: 'P8PIPxYAAAAJ', unit: ['BRAIN', 'SBRC'] });
  const sawit = await satu(`select u.kode from public.peneliti_pusat pp join public.pusat u on u.id = pp.pusat_id
    where pp.peneliti_id = $1`, [await idPeneliti('Hariyadi')]);
  assert.equal(sawit.kode, 'SAWIT');
});
await uji('impor ulang data yang sama tidak membuat peneliti ganda', async () => {
  const h = await impor(BARIS_PENELITI);
  assert.equal(h.peneliti_baru, 0);
  assert.equal(h.peneliti_diperbarui, 6);
  assert.equal((await satu('select count(*)::int as n from public.peneliti')).n, 5);
  assert.equal((await satu('select count(*)::int as n from public.peneliti_pusat')).n, 6);
});
await uji('ID Scopus milik orang lain dan unit asing ditolak dengan alasan', async () => {
  const h = await impor([
    { nama: 'Dr. Orang Lain', nama_tanpa_gelar: 'Orang Lain', unit: 'BIOTECH', scopus_author_id: '7409801185' },
    { nama: 'Dr. Tanpa Unit', nama_tanpa_gelar: 'Tanpa Unit', unit: 'Pusat Antah' },
  ]);
  assert.equal(h.peneliti_baru, 0);
  assert.equal(h.galat.length, 2);
  assert.match(h.galat[0], /sudah dipakai Antonius Suwanto/);
  assert.match(h.galat[1], /unit "Pusat Antah" tidak dikenal/);
});
await uji('periode lain menambah keanggotaan baru, bukan peneliti baru', async () => {
  const h = await impor([BARIS_PENELITI[0]], 2027);
  assert.equal(h.peneliti_baru, 0);
  assert.equal((await satu(`select count(*)::int as n from public.peneliti_pusat where periode = 2027`)).n, 1);
});
await uji('format ID Scopus diperiksa tabel', async () => {
  await assert.rejects(db.query(`insert into public.peneliti (nama, nama_tanpa_gelar, scopus_author_id)
    values ('X', 'X', 'bukan-angka')`), /peneliti_scopus_format/);
});

console.log('\nHasil Scopus');
const pub = (eid, tambahan = {}) => ({
  scopus_eid: eid, judul: `Judul ${eid}`, doi: `10.1000/${eid}`, tahun: 2025, tanggal_terbit: '2025-03-01',
  nama_sumber: 'Jurnal Uji', jenis_sumber: 'Journal', jenis_dokumen: 'Article', issn: '12345678',
  jumlah_sitasi: 3, akses_terbuka: true, kata_kunci: 'a | b', abstrak: 'Abstrak uji.',
  tautan_scopus: `https://www.scopus.com/inward/record.uri?eid=${eid}`, ...tambahan,
});
await uji('daftar_peneliti_scopus hanya berisi peneliti aktif ber-ID Scopus', async () => {
  const r = await db.query('select * from private.daftar_peneliti_scopus()');
  assert.deepEqual(r.rows.map((x) => x.nama).sort(), ['Anas Miftah Fauzi', 'Antonius Suwanto', 'Hariyadi', 'Hendri Wijaya']);
});
await uji('menyimpan metrik dan publikasi baru', async () => {
  const id = await idPeneliti('Antonius Suwanto');
  const h = await simpanScopus(id, {
    metrik: { jumlah_dokumen: 150, jumlah_sitasi: 2000, h_index: 22 },
    publikasi: [pub('2-s2.0-1'), pub('2-s2.0-2'), pub('2-s2.0-2')], // EID ganda dalam satu kiriman
  });
  assert.deepEqual(h, { publikasi_baru: 2, publikasi_diperbarui: 0 });
  const m = await satu('select jumlah_dokumen, jumlah_sitasi, h_index from public.metrik_scopus where peneliti_id = $1', [id]);
  assert.deepEqual(m, { jumlah_dokumen: 150, jumlah_sitasi: 2000, h_index: 22 });
  assert.ok((await satu('select scopus_diambil_pada from public.peneliti where id = $1', [id])).scopus_diambil_pada);
});
await uji('pengambilan ulang memperbarui tanpa menghapus abstrak', async () => {
  const id = await idPeneliti('Antonius Suwanto');
  const h = await simpanScopus(id, {
    metrik: { jumlah_dokumen: 151, jumlah_sitasi: 2010, h_index: 22 },
    publikasi: [pub('2-s2.0-1', { jumlah_sitasi: 9, abstrak: null, kata_kunci: null })],
  });
  assert.deepEqual(h, { publikasi_baru: 0, publikasi_diperbarui: 1 });
  const p = await satu(`select jumlah_sitasi, abstrak, kata_kunci from public.publikasi where scopus_eid = '2-s2.0-1'`);
  assert.deepEqual(p, { jumlah_sitasi: 9, abstrak: 'Abstrak uji.', kata_kunci: 'a | b' });
  assert.equal((await satu('select count(*)::int as n from public.metrik_scopus where peneliti_id = $1', [id])).n, 1);
});
await uji('publikasi bersama dua peneliti LRI tersimpan sekali', async () => {
  const id = await idPeneliti('Hendri Wijaya');
  const h = await simpanScopus(id, { metrik: null, publikasi: [pub('2-s2.0-2')] });
  assert.deepEqual(h, { publikasi_baru: 0, publikasi_diperbarui: 1 });
  const r = await satu(`select count(*)::int as n from public.penulis_publikasi pp
    join public.publikasi p on p.id = pp.publikasi_id where p.scopus_eid = '2-s2.0-2'`);
  assert.equal(r.n, 2);
  assert.equal((await satu(`select count(*)::int as n from public.publikasi`)).n, 2);
});
await uji('baris publikasi tanpa EID atau judul diabaikan', async () => {
  const id = await idPeneliti('Hariyadi');
  const h = await simpanScopus(id, { publikasi: [{ judul: 'Tanpa EID' }, { scopus_eid: '2-s2.0-x' }] });
  assert.deepEqual(h, { publikasi_baru: 0, publikasi_diperbarui: 0 });
});
await uji('peneliti yang tidak ada ditolak', async () => {
  await assert.rejects(simpanScopus(999999, { publikasi: [] }), /tidak ditemukan/);
});

// ---------------------------------------------------------------------------
// Profil Scopus tambahan dan topik (migrasi 5)
// ---------------------------------------------------------------------------
console.log('\nProfil Scopus tambahan');
const tambahProfil = (id, peneliti) =>
  db.query('insert into public.profil_scopus_tambahan (scopus_author_id, peneliti_id) values ($1, $2)', [id, peneliti]);
await uji('daftar_profil_tambahan berisi profil kedua peneliti aktif', async () => {
  const anas = await idPeneliti('Anas Miftah Fauzi');
  await tambahProfil('59676254400', anas);
  const r = await db.query('select peneliti_id, scopus_author_id from private.daftar_profil_tambahan()');
  assert.deepEqual(r.rows, [{ peneliti_id: anas, scopus_author_id: '59676254400' }]);
  await db.query('update public.peneliti set aktif = false where id = $1', [anas]);
  assert.equal((await db.query('select * from private.daftar_profil_tambahan()')).rows.length, 0);
  await db.query('update public.peneliti set aktif = true where id = $1', [anas]);
});
await uji('satu ID Scopus hanya dipakai sekali, sebagai ID utama atau tambahan', async () => {
  const anas = await idPeneliti('Anas Miftah Fauzi');
  const hariyadi = await idPeneliti('Hariyadi');
  await assert.rejects(tambahProfil('57216393156', anas), /sudah menjadi ID utama/);
  await assert.rejects(db.query(`update public.peneliti set scopus_author_id = '59676254400' where id = $1`, [hariyadi]),
    /sudah tercatat sebagai profil tambahan/);
  await assert.rejects(tambahProfil('59676254400', hariyadi), /duplicate key/);
  await assert.rejects(tambahProfil('abc', anas), /profil_scopus_tambahan_format/);
  // Mengubah kolom lain milik peneliti yang sama tetap boleh
  await db.query(`update public.peneliti set catatan = 'uji' where id = $1`, [anas]);
});
await uji('impor dengan ID yang sudah jadi profil tambahan dilewati dengan alasan', async () => {
  const h = await impor([{ nama: 'Dr. Penyusup', nama_tanpa_gelar: 'Penyusup', unit: 'SBRC', scopus_author_id: '59676254400' }]);
  assert.equal(h.peneliti_baru, 0);
  assert.equal(h.galat.length, 1);
  assert.match(h.galat[0], /sudah dipakai peneliti lain/);
});
await uji('menghapus peneliti ikut menghapus profil tambahannya', async () => {
  const p = await satu(`insert into public.peneliti (nama, nama_tanpa_gelar, scopus_author_id)
    values ('Sementara', 'Sementara', '44444444') returning id`);
  await tambahProfil('44444445', p.id);
  await db.query('delete from public.peneliti where id = $1', [p.id]);
  assert.equal((await satu(`select count(*)::int as n from public.profil_scopus_tambahan where scopus_author_id = '44444445'`)).n, 0);
});

console.log('\nTopik');
await uji('topik tersimpan; nomor unik per model, boleh sama di model lain', async () => {
  const t = await satu(`insert into public.topik (model, nomor, nama, kata_kunci) values ('uji', 0, 'Topik Uji', 'a, b') returning id`);
  const p = await satu(`select id from public.publikasi where scopus_eid = '2-s2.0-1'`);
  await db.query('insert into public.topik_publikasi (publikasi_id, topik_id) values ($1, $2)', [p.id, t.id]);
  await assert.rejects(db.query(`insert into public.topik (model, nomor, nama) values ('uji', 0, 'Ganda')`), /topik_model_nomor_unik/);
  await db.query(`insert into public.topik (model, nomor, nama) values ('uji-lain', 0, 'Model lain')`);
  assert.equal((await satu('select count(*)::int as n from public.topik_publikasi')).n, 1);
});
await uji('menghapus publikasi ikut menghapus topiknya', async () => {
  const p = await satu(`insert into public.publikasi (scopus_eid, judul) values ('2-s2.0-hapus', 'Dihapus') returning id`);
  const t = await satu(`select id from public.topik where model = 'uji' and nomor = 0`);
  await db.query('insert into public.topik_publikasi (publikasi_id, topik_id) values ($1, $2)', [p.id, t.id]);
  await db.query('delete from public.publikasi where id = $1', [p.id]);
  assert.equal((await satu('select count(*)::int as n from public.topik_publikasi where publikasi_id = $1', [p.id])).n, 0);
});
await uji('anon dan pengambil_scopus tidak bisa membaca tabel baru', async () => {
  for (const peran of ['anon', 'authenticated', 'pengambil_scopus']) {
    for (const t of ['public.profil_scopus_tambahan', 'public.topik', 'public.topik_publikasi']) {
      const r = await satu(`select has_table_privilege($1, $2, 'select') as boleh`, [peran, t]);
      assert.equal(r.boleh, false, `${peran} bisa membaca ${t}`);
    }
  }
});

// ---------------------------------------------------------------------------
// Menyimpan hasil pemodelan topik (migrasi 6)
// ---------------------------------------------------------------------------
console.log('\nSimpan topik');
const simpanTopik = async (model, data) =>
  (await satu('select private.simpan_topik($1, $2::jsonb) as h', [model, JSON.stringify(data)])).h;
const topikModel = async (model) => (await db.query(`
  select p.scopus_eid, t.nomor from public.topik_publikasi tp
  join public.topik t on t.id = tp.topik_id join public.publikasi p on p.id = tp.publikasi_id
  where t.model = $1 order by p.scopus_eid`, [model])).rows;
await uji('simpan_topik menyimpan topik dan menautkan publikasi lewat EID', async () => {
  const h = await simpanTopik('uji-simpan', {
    topik: [{ nomor: 0, nama: ' Bioenergi ', kata_kunci: 'biodiesel, katalis' }, { nomor: 1, nama: 'Primata' }],
    publikasi: [{ scopus_eid: '2-s2.0-1', nomor: 0 }, { scopus_eid: '2-s2.0-2', nomor: 1 }],
  });
  assert.deepEqual(h, { topik: 2, publikasi_cocok: 2, tautan_baru: 2, tautan_dipindah: 0,
                        eid_tidak_dikenal: [], nomor_tidak_dikenal: [] });
  assert.deepEqual(await topikModel('uji-simpan'),
    [{ scopus_eid: '2-s2.0-1', nomor: 0 }, { scopus_eid: '2-s2.0-2', nomor: 1 }]);
  assert.equal((await satu(`select nama from public.topik where model = 'uji-simpan' and nomor = 0`)).nama, 'Bioenergi');
});
await uji('dijalankan ulang tidak menggandakan; nama topik diperbarui', async () => {
  const h = await simpanTopik('uji-simpan', {
    topik: [{ nomor: 0, nama: 'Bioenergi & Katalis' }],
    publikasi: [{ scopus_eid: '2-s2.0-1', nomor: 0 }],
  });
  assert.equal(h.tautan_baru, 0);
  // Kata kunci yang tidak dikirim tidak menimpa yang lama
  const t = await satu(`select nama, kata_kunci from public.topik where model = 'uji-simpan' and nomor = 0`);
  assert.deepEqual(t, { nama: 'Bioenergi & Katalis', kata_kunci: 'biodiesel, katalis' });
  assert.equal((await satu(`select count(*)::int as n from public.topik where model = 'uji-simpan'`)).n, 2);
});
await uji('publikasi pindah topik: satu topik per model, model lain tidak tersentuh', async () => {
  const h = await simpanTopik('uji-simpan', { publikasi: [{ scopus_eid: '2-s2.0-1', nomor: 1 }] });
  assert.equal(h.tautan_baru, 1);
  assert.equal(h.tautan_dipindah, 1);
  assert.deepEqual(await topikModel('uji-simpan'),
    [{ scopus_eid: '2-s2.0-1', nomor: 1 }, { scopus_eid: '2-s2.0-2', nomor: 1 }]);
  assert.deepEqual(await topikModel('uji'), [{ scopus_eid: '2-s2.0-1', nomor: 0 }]);
});
await uji('EID dan nomor topik yang tidak dikenal dilaporkan, bukan dilewati diam-diam', async () => {
  const h = await simpanTopik('uji-simpan', { publikasi: [
    { scopus_eid: '2-s2.0-belum-ada', nomor: 0 }, { scopus_eid: '2-s2.0-2', nomor: 9 }, { nomor: 0 }] });
  assert.deepEqual(h.eid_tidak_dikenal, ['2-s2.0-belum-ada']);
  assert.deepEqual(h.nomor_tidak_dikenal, [9]);
  assert.equal(h.publikasi_cocok, 0);
  assert.deepEqual(await topikModel('uji-simpan'),
    [{ scopus_eid: '2-s2.0-1', nomor: 1 }, { scopus_eid: '2-s2.0-2', nomor: 1 }]);
});
await uji('topik tanpa nama atau nomor dilewati; model kosong ditolak', async () => {
  const h = await simpanTopik('uji-simpan', { topik: [{ nomor: 5, nama: '  ' }, { nama: 'Tanpa nomor' }] });
  assert.equal(h.topik, 0);
  await assert.rejects(simpanTopik('  ', { topik: [] }), /Nama model wajib diisi/);
});

console.log('\nRole pengambil_scopus');
await uji('hanya bisa memanggil fungsi Scopus dan topik', async () => {
  const fungsi = async (f) =>
    (await satu(`select has_function_privilege('pengambil_scopus', $1, 'execute') as boleh`, [f])).boleh;
  assert.equal(await fungsi('private.daftar_peneliti_scopus()'), true);
  assert.equal(await fungsi('private.daftar_profil_tambahan()'), true);
  assert.equal(await fungsi('private.simpan_hasil_scopus(bigint, jsonb)'), true);
  assert.equal(await fungsi('private.simpan_topik(text, jsonb)'), true);
  assert.equal(await fungsi('private.daftar_publikasi_topik(smallint)'), true);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const f of ['private.simpan_topik(text, jsonb)', 'private.daftar_publikasi_topik(smallint)']) {
      const r = await satu(`select has_function_privilege($1, $2, 'execute') as boleh`, [role, f]);
      assert.equal(r.boleh, false, `${role} bisa mengeksekusi ${f}`);
    }
  }
  assert.equal(await fungsi('private.cek_id_scopus_unik()'), false);
  assert.equal(await fungsi('private.impor_peneliti(jsonb, smallint)'), false);
  assert.equal(await fungsi('private.terima_kegiatan(jsonb)'), false);
  assert.equal(await fungsi('private.buat_token_form(text)'), false);
  assert.equal(await fungsi('private.atur_kata_sandi_pengambil_scopus()'), false);
  for (const t of ['public.peneliti', 'public.publikasi', 'public.kegiatan', 'private.token_form']) {
    const r = await satu(`select has_table_privilege('pengambil_scopus', $1, 'select') as boleh`, [t]);
    assert.equal(r.boleh, false, `pengambil_scopus bisa membaca ${t}`);
  }
});
await uji('saat berperan sebagai pengambil_scopus: fungsi jalan, tabel tertutup', async () => {
  await db.exec('set role pengambil_scopus');
  try {
    const r = await db.query('select count(*)::int as n from private.daftar_peneliti_scopus()');
    assert.equal(r.rows[0].n, 4);
    const t = await db.query(`select private.simpan_topik('uji-peran', '{"topik": [{"nomor": 0, "nama": "A"}]}') as h`);
    assert.equal(t.rows[0].h.topik, 1);
    await assert.rejects(db.query('select * from public.peneliti'), /permission denied/);
    await assert.rejects(db.query('select * from private.token_form'), /permission denied/);
  } finally {
    await db.exec('reset role');
  }
});
await uji('anon tidak punya akses ke tabel peneliti dan publikasi', async () => {
  for (const t of ['public.peneliti', 'public.peneliti_pusat', 'public.publikasi', 'public.penulis_publikasi', 'public.metrik_scopus']) {
    const r = await satu(`select has_table_privilege('anon', $1, 'select') as boleh`, [t]);
    assert.equal(r.boleh, false, `anon bisa membaca ${t}`);
  }
  const rls = await db.query(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                              where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
  assert.deepEqual(rls.rows, []);
});
await uji('kata sandi pengambil_scopus dibuat sekali dan login diaktifkan', async () => {
  const awal = await satu(`select rolcanlogin from pg_roles where rolname = 'pengambil_scopus'`);
  assert.equal(awal.rolcanlogin, false);
  const s = (await satu('select private.atur_kata_sandi_pengambil_scopus() as s')).s;
  assert.match(s, /^[0-9a-f]{64}$/);
  const akhir = await satu(`select rolcanlogin from pg_roles where rolname = 'pengambil_scopus'`);
  assert.equal(akhir.rolcanlogin, true);
});

// ---------------------------------------------------------------------------
// Dashboard publik: schema dasbor (migrasi 7)
// Data uji sendiri di periode 2030, supaya periode terbaru berisi peneliti yang
// isinya diketahui pasti.
// ---------------------------------------------------------------------------
console.log('\nDashboard (schema dasbor)');
const FUNGSI_DASBOR = ['ringkasan', 'unit', 'publikasi_per_tahun', 'publikasi', 'peneliti',
                       'topik', 'tren_topik', 'kegiatan', 'kegiatan_per_bulan', 'indikator', 'indikator_unit'];
const sebagaiAnon = async (fn) => {
  await db.exec('set role anon');
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const dasbor = async (fungsi, ...arg) => {
  const tanda = arg.map((_, i) => `$${i + 1}`).join(', ');
  return (await db.query(`select * from dasbor.${fungsi}(${tanda})`, arg)).rows;
};
{
  const pusat = async (kode) => (await satu('select id from public.pusat where kode = $1', [kode])).id;
  const a = (await satu(`insert into public.peneliti (nama, nama_tanpa_gelar, scopus_author_id)
    values ('Dr. Dasbor Satu, M.Si', 'Dasbor Satu', '90000001') returning id`)).id;
  const b = (await satu(`insert into public.peneliti (nama, nama_tanpa_gelar, catatan)
    values ('Dasbor Dua, S.Si', 'Dasbor Dua', 'CATATAN-INTERNAL') returning id`)).id;
  await db.query(`insert into public.peneliti_pusat (peneliti_id, pusat_id, periode) values
    ($1, $3, 2030), ($1, $4, 2030), ($2, $4, 2030)`, [a, b, await pusat('BIOTECH'), await pusat('SBRC')]);
  const pub = async (eid, judul, tahun, ...penulis) => {
    const id = (await satu(`insert into public.publikasi (scopus_eid, judul, tahun, tanggal_terbit, abstrak,
        kata_kunci, jumlah_sitasi, tautan_scopus)
      values ($1::text, $2, $3::smallint, make_date($3::smallint, 6, 1), 'RAHASIA-ABSTRAK', 'RAHASIA-KATA-KUNCI', 7,
              'https://www.scopus.com/inward/record.uri?eid=' || $1::text) returning id`, [eid, judul, tahun])).id;
    for (const p of penulis) await db.query('insert into public.penulis_publikasi values ($1, $2)', [id, p]);
  };
  await pub('2-s2.0-D1', 'Biodiesel dari mikroalga', 2024, a);
  await pub('2-s2.0-D2', 'Kerja sama dua unit', 2020, a, b);
  await pub('2-s2.0-D3', 'Efisiensi 50% pada reaktor', 2025, b);
  await db.query(`insert into public.metrik_scopus (peneliti_id, tanggal, jumlah_dokumen, jumlah_sitasi, h_index)
    values ($1, '2026-01-01', 10, 50, 3), ($1, '2026-10-22', 12, 60, 4)`, [a]);
  // Model topik yang paling akhir diimpor
  await simpanTopik('dasbor-uji', {
    topik: [{ nomor: 0, nama: 'Bioenergi', kata_kunci: 'biodiesel' }, { nomor: 1, nama: 'Reaktor' }],
    publikasi: [{ scopus_eid: '2-s2.0-D1', nomor: 0 }, { scopus_eid: '2-s2.0-D3', nomor: 1 }],
  });
  await db.query(`update public.topik set dibuat_pada = now() + interval '1 day' where model = 'dasbor-uji'`);
}

await uji('anon bisa memanggil fungsi dasbor, tetapi tabel dan schema private tetap tertutup', async () => {
  await sebagaiAnon(async () => {
    for (const f of FUNGSI_DASBOR) await db.query(`select * from dasbor.${f}()`);
    await assert.rejects(db.query('select * from public.publikasi'), /permission denied/);
    await assert.rejects(db.query('select * from public.kegiatan'), /permission denied/);
    await assert.rejects(db.query('select private.periode_terbaru()'), /permission denied/);
    await assert.rejects(db.query(`select private.simpan_topik('x', '{}')`), /permission denied/);
  });
  for (const f of ['private.periode_terbaru()', 'private.model_topik_terbaru()']) {
    const r = await satu(`select has_function_privilege('anon', $1, 'execute') as boleh`, [f]);
    assert.equal(r.boleh, false, `anon bisa mengeksekusi ${f}`);
  }
  const r = await satu(`select has_function_privilege('pengambil_scopus', 'dasbor.publikasi(text, smallint, smallint, text, integer, integer, smallint, text, text)', 'execute') as boleh`);
  assert.equal(r.boleh, false);
});
await uji('tidak ada kolom terlarang; sitasi hanya per publikasi dan metrik profil', async () => {
  const kolom = (await db.query(`select specific_name, parameter_name from information_schema.parameters
    where specific_schema = 'dasbor' and parameter_mode = 'OUT'`)).rows;
  assert.ok(kolom.length > 40, `hanya ${kolom.length} kolom keluaran`);
  const terlarang = ['abstrak', 'kata_kunci', 'diinput_oleh', 'email', 'id_kiriman', 'link_dokumentasi',
                     'google_scholar_id', 'catatan', 'utama', 'isi', 'cek_sistem', 'dana', 'nip'];
  for (const k of kolom) {
    assert.ok(!terlarang.includes(k.parameter_name), `${k.specific_name} mengeluarkan ${k.parameter_name}`);
  }
  const sitasi = new Set(kolom.filter((k) => k.parameter_name.includes('sitasi'))
    .map((k) => k.specific_name.replace(/_\d+$/, '')));
  assert.deepEqual([...sitasi].sort(), ['peneliti', 'publikasi']);
  const ringkas = (await satu('select dasbor.ringkasan() as r')).r;
  assert.ok(!Object.keys(ringkas).some((k) => k.includes('sitasi')));
  // Isi rahasia tidak muncul di keluaran fungsi mana pun
  const semua = JSON.stringify(await Promise.all(FUNGSI_DASBOR.map((f) => dasbor(f))));
  for (const rahasia of ['RAHASIA', 'CATATAN-INTERNAL', '@']) assert.ok(!semua.includes(rahasia), rahasia);
});
await uji('ringkasan memakai periode terbaru dan model topik terakhir', async () => {
  const r = (await satu('select dasbor.ringkasan() as r')).r;
  assert.equal(r.periode, 2030);
  assert.equal(r.jumlah_unit, 2);
  assert.equal(r.jumlah_peneliti, 2);
  assert.equal(r.peneliti_dengan_scopus, 1);
  assert.equal(r.jumlah_publikasi, 3);
  assert.deepEqual([r.tahun_terawal, r.tahun_terakhir], [2020, 2025]);
  assert.equal(r.model_topik, 'dasbor-uji');
  assert.equal(r.jumlah_topik, 2);
  assert.equal(r.sumber_publikasi, 'Scopus (Elsevier)');
  assert.ok(r.jumlah_kegiatan > 0);
  // Periode lain tetap bisa dipilih
  assert.notEqual((await satu('select dasbor.ringkasan(2026::smallint) as r')).r.jumlah_peneliti, 2);
});
await uji('unit dan publikasi per tahun: publikasi bersama dihitung sekali di SEMUA', async () => {
  const unit = Object.fromEntries((await dasbor('unit')).map((u) => [u.kode, u]));
  assert.equal(Number(unit.BIOTECH.jumlah_peneliti), 1);
  assert.equal(Number(unit.BIOTECH.jumlah_publikasi), 2);
  assert.equal(Number(unit.SBRC.jumlah_peneliti), 2);
  assert.equal(Number(unit.SBRC.jumlah_publikasi), 3);
  assert.equal(Number(unit.BRAIN.jumlah_publikasi), 0);
  const baris = (await dasbor('publikasi_per_tahun')).map((r) => `${r.kode}:${r.tahun}:${r.jumlah}`);
  assert.deepEqual(baris, ['BIOTECH:2020:1', 'BIOTECH:2024:1', 'SBRC:2020:1', 'SBRC:2024:1', 'SBRC:2025:1',
                           'SEMUA:2020:1', 'SEMUA:2024:1', 'SEMUA:2025:1']);
});
await uji('daftar publikasi: urutan, penulis, topik, saringan, dan batas halaman', async () => {
  const semua = await dasbor('publikasi');
  assert.deepEqual(semua.map((p) => p.judul),
    ['Efisiensi 50% pada reaktor', 'Biodiesel dari mikroalga', 'Kerja sama dua unit']);
  const bersama = semua[2];
  assert.deepEqual(bersama.penulis_lri, ['Dasbor Dua', 'Dasbor Satu']);
  assert.deepEqual(bersama.unit, ['BIOTECH', 'SBRC']);
  assert.equal(bersama.jumlah_sitasi, 7);
  assert.match(bersama.tautan_scopus, /^https:\/\/www\.scopus\.com\//);
  assert.equal(Number(bersama.total), 3);
  assert.deepEqual([semua[1].nomor_topik, semua[1].topik], [0, 'Bioenergi']);
  assert.equal(semua[2].topik, null);
  assert.equal((await dasbor('publikasi', 'biotech')).length, 2);
  assert.equal((await dasbor('publikasi', null, 2024)).length, 1);
  assert.deepEqual((await dasbor('publikasi', null, null, 1)).map((p) => p.judul), ['Efisiensi 50% pada reaktor']);
  assert.deepEqual((await dasbor('publikasi', null, null, null, '50%')).map((p) => p.judul),
    ['Efisiensi 50% pada reaktor']);
  const halaman = await dasbor('publikasi', null, null, null, null, 1, 1);
  assert.deepEqual([halaman.length, halaman[0].judul, Number(halaman[0].total)], [1, 'Biodiesel dari mikroalga', 3]);
  assert.equal((await dasbor('publikasi', null, null, null, null, 100000)).length, 3);
  assert.equal((await dasbor('publikasi', null, null, null, null, -5)).length, 1);
});
await uji('daftar publikasi: saring per peneliti, urut judul dan sitasi (migrasi 11)', async () => {
  const daftar = async (peneliti, urutan, unit = null) =>
    (await dasbor('publikasi', unit, null, null, null, 50, 0, null, peneliti, urutan)).map((p) => p.judul);
  await db.query(`update public.publikasi set jumlah_sitasi = case scopus_eid
    when '2-s2.0-D1' then 3 when '2-s2.0-D2' then 20 else null end where scopus_eid like '2-s2.0-D_'`);
  try {
    assert.deepEqual(await daftar('Dasbor Dua'), ['Efisiensi 50% pada reaktor', 'Kerja sama dua unit']);
    assert.deepEqual(await daftar('Dasbor Satu', null, 'BIOTECH'), ['Biodiesel dari mikroalga', 'Kerja sama dua unit']);
    assert.deepEqual(await daftar('Tidak Ada'), []);
    assert.deepEqual(await daftar(null, 'judul'),
      ['Biodiesel dari mikroalga', 'Efisiensi 50% pada reaktor', 'Kerja sama dua unit']);
    // Sitasi terbanyak dulu; tanpa angka sitasi di akhir
    assert.deepEqual(await daftar(null, 'sitasi'),
      ['Kerja sama dua unit', 'Biodiesel dari mikroalga', 'Efisiensi 50% pada reaktor']);
    assert.deepEqual(await daftar('Dasbor Dua', 'sitasi'), ['Kerja sama dua unit', 'Efisiensi 50% pada reaktor']);
    // Nilai urutan lain = terbaru dulu, sama dengan sebelum migrasi
    assert.deepEqual(await daftar(null, 'apa saja'), await daftar(null, null));
    const r = await satu(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'dasbor' and p.proname = 'publikasi'`);
    assert.equal(r.n, 1, 'versi lama dasbor.publikasi masih ada');
    await sebagaiAnon(() => db.query(`select * from dasbor.publikasi(p_peneliti => 'Dasbor Dua', p_urutan => 'sitasi')`));
  } finally {
    await db.query(`update public.publikasi set jumlah_sitasi = 7 where scopus_eid like '2-s2.0-D_'`);
  }
});
await uji('peneliti: semua anggota periode, metrik terbaru, tanpa ID Scopus tetap tampil', async () => {
  const p = Object.fromEntries((await dasbor('peneliti')).map((r) => [r.nama_tanpa_gelar, r]));
  assert.deepEqual(Object.keys(p), ['Dasbor Dua', 'Dasbor Satu']);
  const satuP = p['Dasbor Satu'];
  assert.deepEqual(satuP.unit, ['BIOTECH', 'SBRC']);
  assert.equal(satuP.profil_scopus, 'https://www.scopus.com/authid/detail.uri?authorId=90000001');
  assert.deepEqual([satuP.h_index, satuP.jumlah_dokumen, satuP.jumlah_sitasi], [4, 12, 60]);
  assert.deepEqual([Number(satuP.jumlah_publikasi), Number(satuP.publikasi_sejak_2023)], [2, 1]);
  assert.equal(p['Dasbor Dua'].profil_scopus, null);
  assert.equal(p['Dasbor Dua'].h_index, null);
  assert.equal((await dasbor('peneliti', 'BIOTECH')).length, 1);
});
await uji('topik dan tren topik dari model terakhir, bisa disaring per unit', async () => {
  const t = (await dasbor('topik')).map((r) => `${r.nomor}:${r.nama}:${r.jumlah_publikasi}:${r.jumlah_peneliti}`);
  assert.deepEqual(t, ['0:Bioenergi:1:1', '1:Reaktor:1:1']);
  assert.equal((await dasbor('topik')).find((r) => r.nomor === 0).kata_kunci_topik, 'biodiesel');
  assert.deepEqual((await dasbor('topik', 'BIOTECH')).map((r) => r.nama), ['Bioenergi']);
  const tren = (await dasbor('tren_topik')).map((r) => `${r.nomor}:${r.tahun}:${r.jumlah}`);
  assert.deepEqual(tren, ['0:2024:1', '1:2025:1']);
});
await uji('kegiatan: tanpa email dan tautan dokumentasi, saringan dan rekap per bulan', async () => {
  const k = await dasbor('kegiatan');
  assert.ok(k.length > 0);
  assert.deepEqual(Object.keys(k[0]).sort(),
    ['deskripsi', 'jenis', 'jumlah_peserta', 'lokasi', 'nama_kegiatan', 'tanggal', 'total', 'unit']);
  const total = Number(k[0].total);
  assert.ok((await dasbor('kegiatan', 'pssp')).every((r) => r.unit === 'PSSP'));
  assert.equal((await dasbor('kegiatan', null, null, null, null, 1)).length, 1);
  const rekap = await dasbor('kegiatan_per_bulan');
  assert.equal(rekap.reduce((s, r) => s + Number(r.jumlah), 0), total);
});

// ---------------------------------------------------------------------------
// Daftar peneliti dari Google Sheet (migrasi 8). Periode 2031 dipakai khusus
// di sini, supaya tidak bertabrakan dengan data uji sebelumnya.
// ---------------------------------------------------------------------------
console.log('\nSheet peneliti');
const sinkron = async (baris, periode = 2031) =>
  (await satu('select private.sinkron_peneliti($1::jsonb, $2::smallint) as h', [JSON.stringify(baris), periode])).h;
const peneliti = async (namaTanpaGelar) => satu(
  `select id, nama, scopus_author_id, google_scholar_id, aktif from public.peneliti where nama_tanpa_gelar = $1`,
  [namaTanpaGelar]);
const unitPeneliti = async (id, periode = 2031) => (await db.query(`
  select u.kode, ps.kategori from public.peneliti_pusat ps join public.pusat u on u.id = ps.pusat_id
  where ps.peneliti_id = $1 and ps.periode = $2 order by u.kode`, [id, periode])).rows;

await uji('tanpa_gelar di SQL sama dengan skrip Python (impor_peneliti.tanpa_gelar)', async () => {
  const kasus = {
    'Prof. Dr. Ir. Anas Miftah Fauzi, M.Eng.': 'Anas Miftah Fauzi',
    'Prof. Dr. Eng. Wisnu Ananta Kusuma, S.T., M.T.': 'Wisnu Ananta Kusuma',
    'Prof .Dr. Miftahudin, M.Si': 'Miftahudin',
    'Prof.Dr.Ir. Dwi Andreas Santosa, MS': 'Dwi Andreas Santosa',
    'Dr. Eng Obie Farobie, SSi, MSi': 'Obie Farobie',
    'Dr. Dhani Satria Wibawa STP MSi': 'Dhani Satria Wibawa',
    'drh. R. Suryo Saputro, M.Si.': 'R. Suryo Saputro',
    'Irman Hermadi, S.Kom., M.S., Ph.D.': 'Irman Hermadi',
    'Prof. Dr. Ir Yandra Arkeman, M.Eng': 'Yandra Arkeman',
    'Verry Surya Hendrawan, ST. MM': 'Verry Surya Hendrawan',
    'Prof. Dr. Ir. Moh. Yani, M.Eng, IPM.': 'Moh. Yani',
    'Prof. Dr. Dra. Anja Meryandini, MS': 'Anja Meryandini',
    'Irdika Mansur': 'Irdika Mansur',
    'Dr  Engkos   Kosasih': 'Engkos Kosasih',
  };
  for (const [masuk, harap] of Object.entries(kasus)) {
    assert.equal((await satu('select private.tanpa_gelar($1) as n', [masuk])).n, harap, masuk);
  }
});
await uji('token bercakupan: token Sheet peneliti dan token form kegiatan tidak saling berlaku', async () => {
  const tPeneliti = (await satu(`select private.buat_token('uji-sheet', 'peneliti') as t`)).t;
  const tKegiatan = (await satu(`select private.buat_token_form('uji-form-cakupan') as t`)).t;
  const cek = async (sql, t) => (await satu(sql, [t])).ok;
  assert.equal(await cek('select private.cek_token($1) as ok', tKegiatan), true);
  assert.equal(await cek('select private.cek_token($1) as ok', tPeneliti), false);
  assert.equal(await cek(`select private.cek_token_cakupan($1, 'peneliti') as ok`, tPeneliti), true);
  assert.equal(await cek(`select private.cek_token_cakupan($1, 'peneliti') as ok`, tKegiatan), false);
  await assert.rejects(db.query(`select private.buat_token('uji-lain', 'lain')`), /token_form_cakupan_valid/);
  for (const peran of ['anon', 'authenticated', 'pengambil_scopus']) {
    for (const f of ['private.sinkron_peneliti(jsonb, smallint)', 'private.buat_token(text, text)',
                     'private.cek_token_cakupan(text, text)', 'private.tanpa_gelar(text)']) {
      const r = await satu(`select has_function_privilege($1, $2, 'execute') as boleh`, [peran, f]);
      assert.equal(r.boleh, false, `${peran} bisa mengeksekusi ${f}`);
    }
  }
});
await uji('peneliti baru dari Sheet: unit lewat kode atau alias, ID dari tautan', async () => {
  const h = await sinkron([{
    baris: 2, nama: 'Dr. Sheet Satu, M.Si.', unit: 'biotech', kategori: 'Peneliti Dosen ASN',
    scopus: 'https://www.scopus.com/authid/detail.uri?authorId=91000001&origin=resultslist',
    scholar: 'https://scholar.google.com/citations?user=AbcDef123456&hl=en', aktif: 'Ya',
  }]);
  assert.equal(h.status, 'ok');
  assert.equal(h.periode, 2031);
  assert.equal(h.hasil[0].baris, 2);
  assert.equal(h.hasil[0].status, 'baru');
  assert.match(h.hasil[0].pesan, /Data Scopus diambil/);
  const p = await peneliti('Sheet Satu');
  assert.deepEqual([p.scopus_author_id, p.google_scholar_id, p.aktif], ['91000001', 'AbcDef123456', true]);
  assert.deepEqual(await unitPeneliti(p.id), [{ kode: 'BIOTECH', kategori: 'Peneliti Dosen ASN' }]);
  // Dikirim ulang tanpa perubahan: sudah sesuai, dan barisnya tidak disentuh
  const waktu = `select diperbarui_pada::text as t from public.peneliti where id = $1`;
  const sebelum = (await satu(waktu, [p.id])).t;
  const ulang = await sinkron([{ baris: 2, nama: 'Dr. Sheet Satu, M.Si.', unit: 'BIOTECH',
    kategori: 'Peneliti Dosen ASN', scopus: '91000001', aktif: '' }]);
  assert.deepEqual([ulang.hasil[0].status, ulang.jumlah.sesuai], ['sesuai', 1]);
  assert.equal((await satu(waktu, [p.id])).t, sebelum);
});
await uji('gelar, kategori, dan unit kedua diperbarui; peneliti tidak dobel', async () => {
  const h = await sinkron([
    { baris: 2, nama: 'Prof. Dr. Sheet Satu, M.Si.', unit: 'BIOTECH', kategori: 'Dosen Tetap IPB', scopus: '91000001', aktif: 'ya' },
    { baris: 3, nama: 'Prof. Dr. Sheet Satu, M.Si.', unit: 'PS Sawit', kategori: 'Peneliti Dosen ASN', aktif: '' },
  ]);
  assert.deepEqual(h.hasil.map((x) => x.status), ['diperbarui', 'diperbarui']);
  assert.match(h.hasil[0].pesan, /Nama\/gelar diperbarui, kategori diperbarui/);
  assert.match(h.hasil[1].pesan, /ditambahkan ke SAWIT periode 2031/i);
  const p = await peneliti('Sheet Satu');
  assert.equal(p.nama, 'Prof. Dr. Sheet Satu, M.Si.');
  assert.deepEqual(await unitPeneliti(p.id),
    [{ kode: 'BIOTECH', kategori: 'Dosen Tetap IPB' }, { kode: 'SAWIT', kategori: 'Peneliti Dosen ASN' }]);
  assert.equal((await satu(`select count(*)::int as n from public.peneliti where nama_tanpa_gelar = 'Sheet Satu'`)).n, 1);
});
await uji('Aktif = Tidak: keluar dari satu unit, lalu dari unit terakhir (Scopus berhenti), lalu kembali', async () => {
  const id = (await peneliti('Sheet Satu')).id;
  let h = await sinkron([{ baris: 3, nama: 'Prof. Dr. Sheet Satu, M.Si.', unit: 'SAWIT', aktif: 'Tidak' }]);
  assert.equal(h.hasil[0].status, 'dikeluarkan');
  assert.match(h.hasil[0].pesan, /masih tercatat di unit lain/);
  assert.equal((await peneliti('Sheet Satu')).aktif, true);
  h = await sinkron([{ baris: 2, nama: 'Prof. Dr. Sheet Satu, M.Si.', unit: 'BIOTECH', aktif: 'TIDAK' }]);
  assert.match(h.hasil[0].pesan, /pengambilan Scopus dihentikan/);
  assert.equal((await peneliti('Sheet Satu')).aktif, false);
  assert.deepEqual(await unitPeneliti(id), []);
  // Publikasinya tidak ikut terhapus; data peneliti tetap ada
  h = await sinkron([{ baris: 2, nama: 'Prof. Dr. Sheet Satu, M.Si.', unit: 'SAWIT', aktif: 'Tidak' }]);
  assert.equal(h.hasil[0].status, 'sesuai');
  h = await sinkron([{ baris: 2, nama: 'Prof. Dr. Sheet Satu, M.Si.', unit: 'BIOTECH', kategori: 'Dosen Tetap IPB', aktif: 'Ya' }]);
  assert.equal(h.hasil[0].status, 'diperbarui');
  assert.match(h.hasil[0].pesan, /diaktifkan kembali, ditambahkan ke BIOTECH/i);
  assert.equal((await peneliti('Sheet Satu')).aktif, true);
});
await uji('baris bermasalah dilewati dengan alasan, baris lain tetap diproses', async () => {
  const h = await sinkron([
    { baris: 2, nama: '  ' },
    { baris: 3, nama: 'Sheet Dua', unit: 'Pusat Antah' },
    { baris: 4, nama: 'Sheet Dua', unit: 'SBRC', aktif: 'mungkin' },
    { baris: 5, nama: 'Sheet Dua', unit: 'SBRC', scopus: 'Cari di Scopus' },
    { baris: 6, nama: 'Orang Lain', unit: 'SBRC', scopus: '91000001' },
    { baris: 7, nama: 'Dr. Sheet Satu', unit: 'SBRC', scopus: '91000009' },
    { baris: 8, nama: 'Sheet Dua, S.Si.', unit: 'SBRC', scholar: 'bukan tautan scholar!' },
    { baris: 9, nama: 'Sheet Dua, S.Si.', unit: 'SBRC', kategori: 'Peneliti Kontrak Pusat' },
    { baris: 10, nama: 'Sheet Tiga', unit: 'SBRC', aktif: 'Tidak' },
    'bukan objek',
  ]);
  const st = h.hasil.map((x) => `${x.baris}:${x.status}`);
  assert.deepEqual(st, ['2:dilewati', '3:dilewati', '4:dilewati', '5:dilewati', '6:dilewati',
                        '7:dilewati', '8:dilewati', '9:baru', '10:sesuai', 'null:dilewati']);
  const pesan = h.hasil.map((x) => x.pesan);
  assert.match(pesan[0], /Nama wajib diisi/);
  assert.match(pesan[1], /Pusat Studi "Pusat Antah" tidak dikenal/);
  assert.match(pesan[2], /Kolom Aktif harus/);
  assert.match(pesan[3], /Link Scopus tidak dikenali/);
  assert.match(pesan[4], /sudah dipakai Sheet Satu/);
  assert.match(pesan[5], /berbeda dengan database \(91000001\)/);
  assert.match(pesan[6], /Link Google Scholar tidak dikenali/);
  assert.match(pesan[7], /belum ada ID Scopus/);
  assert.deepEqual(h.jumlah, { baru: 1, diperbarui: 0, sesuai: 1, dikeluarkan: 0, dilewati: 8 });
  assert.equal((await peneliti('Sheet Satu')).scopus_author_id, '91000001');
  assert.equal(await peneliti('Orang Lain'), undefined);
});
await uji('ID profil Scopus tambahan dikenali sebagai peneliti yang sama', async () => {
  const sebelum = (await satu(`select count(*)::int as n from public.peneliti`)).n;
  const h = await sinkron([{ baris: 2, nama: 'Prof. Dr. Ir. Anas Miftah Fauzi, M.Eng.', unit: 'LRI TM', scopus: '59676254400' }]);
  assert.equal(h.hasil[0].status, 'diperbarui');
  assert.match(h.hasil[0].pesan, /ditambahkan ke LRI-TM periode 2031/i);
  assert.equal((await satu(`select count(*)::int as n from public.peneliti`)).n, sebelum);
});
await uji('data tidak valid ditolak utuh', async () => {
  await assert.rejects(sinkron({ bukan: 'daftar' }), /harus berupa daftar/);
  await assert.rejects(sinkron([], 1999), /Periode tidak valid/);
});

// ---------------------------------------------------------------------------
// Rekap indikator kinerja unit (migrasi 9). Aturan hitung harus sama dengan
// rumus agg_indikator di sheet Rekap Input LRI-TM.
// ---------------------------------------------------------------------------
console.log('\nRekap indikator');
const sinkronRekap = async (data) => (await satu('select private.sinkron_rekap($1::jsonb) as h', [JSON.stringify(data)])).h;
const brs = (unit, utama, isi = {}, periode = 2026, baris = 5) => ({ baris, unit, periode, utama, isi, cek: 'Lengkap' });
const capaian = async (periode) => Object.fromEntries((await db.query(`
  select c.kode || ':' || u.kode as k, c.capaian from private.capaian_rekap($1::smallint) c
  join public.pusat u on u.id = c.pusat_id where c.capaian <> 0`, [periode])).rows.map((r) => [r.k, Number(r.capaian)]));
const jumlahBaris = async (lembar) =>
  (await satu('select count(*)::int as n from public.rekap_baris where lembar = $1', [lembar])).n;

await uji('token rekap hanya berlaku untuk rekap', async () => {
  const t = (await satu(`select private.buat_token('uji-rekap', 'rekap') as t`)).t;
  const cek = async (cakupan) => (await satu('select private.cek_token_cakupan($1, $2) as ok', [t, cakupan])).ok;
  assert.deepEqual([await cek('rekap'), await cek('peneliti'), await cek('kegiatan')], [true, false, false]);
  assert.equal((await satu('select private.cek_token($1) as ok', [t])).ok, false);
  await assert.rejects(satu(`select private.buat_token('uji-lain', 'lain')`), /token_form_cakupan_valid/);
});
await uji('sinkron: alias unit dikenali, NIP dibuang, kolom C kosong dan unit asing dilewati', async () => {
  const h = await sinkronRekap({ lembar: {
    publikasi_internasional: [
      brs('BIOTECH', 'Judul A', { penulis: 'X', top_tier: 'Ya', q_ranking: 'Q1', kolaborasi_internasional: 'Tidak' }),
      brs('BIOTECH', 'Judul B', { top_tier: 'tidak', q_ranking: 'q1', kolaborasi_internasional: 'ya' }),
      brs('PS Sawit', 'Judul C', { top_tier: ' Ya ', q_ranking: 'Q2' }),
      brs('SBRC', 'Judul D', {}, 2025),
      brs('SBRC', 'Judul E', {}, null),
      brs('Unit Antah', 'Judul F', {}, 2026, 11),
      brs('BRAIN', '   ', {}, 2026, 12),
    ],
    dana_kerjasama: [
      brs('BIOTECH', 'Analisis lab', { jumlah_dana_dalam_rupiah_penuh: 357140545 }),
      brs('BIOTECH', 'Imbiss', { jumlah_dana_dalam_rupiah_penuh: 45013000 }),
      brs('CREATA', 'Ditulis teks', { jumlah_dana_dalam_rupiah_penuh: '17.094.000' }),
    ],
    dosen_terlibat: [brs('LRI TM', 'Dr. Dosen Satu', {
      nip_atau_nidn: '197906222005011001', NIDN: '0011223344', fakultas_atau_departemen: 'FATETA', nama_kegiatan: 'Riset' })],
  } });
  assert.equal(h.status, 'ok');
  assert.deepEqual(h.lembar.publikasi_internasional, { disimpan: 5, dilewati: 2 });
  assert.deepEqual(h.dilewati.map((d) => `${d.baris}:${d.pesan}`), ['11:Unit "Unit Antah" tidak dikenal', '12:Kolom C kosong']);
  const dosen = await satu(`select b.isi, u.kode from public.rekap_baris b join public.pusat u on u.id = b.pusat_id
    where b.lembar = 'dosen_terlibat'`);
  assert.deepEqual([Object.keys(dosen.isi).sort(), dosen.kode], [['fakultas_atau_departemen', 'nama_kegiatan'], 'LRI-TM']);
  assert.equal((await satu(`select count(*)::int as n from public.rekap_baris where isi::text ~ '1979062220'`)).n, 0);
  const sawit = await satu(`select u.kode, b.periode, b.baris, b.cek_sistem from public.rekap_baris b
    join public.pusat u on u.id = b.pusat_id where b.utama = 'Judul C'`);
  assert.deepEqual(sawit, { kode: 'SAWIT', periode: 2026, baris: 5, cek_sistem: 'Lengkap' });
});
await uji('capaian mengikuti rumus rekap: kolom C, saringan Ya/Q1, dana tanpa teks, per periode', async () => {
  assert.deepEqual(await capaian(2026), {
    '3:BIOTECH': 402153545,
    '6:LRI-TM': 1,
    '7a:BIOTECH': 2, '7a:SAWIT': 1,
    '7b:BIOTECH': 1, '7b:SAWIT': 1,
    '7c:BIOTECH': 2,
    '7d:BIOTECH': 1,
  });
  assert.deepEqual(await capaian(2025), { '7a:SBRC': 1 });
});
await uji('kiriman ulang mengganti isi lembar itu saja', async () => {
  const h = await sinkronRekap({ lembar: {
    publikasi_internasional: [brs('BIOTECH', 'Judul A', { top_tier: 'Ya', q_ranking: 'Q1' })] } });
  assert.equal(h.status, 'ok');
  assert.deepEqual([await jumlahBaris('publikasi_internasional'), await jumlahBaris('dana_kerjasama')], [1, 3]);
});
await uji('pengaman: jumlah baris turun lebih dari separuh ditolak, kecuali dipaksa', async () => {
  const desa = (n) => Array.from({ length: n }, (_, i) => brs('CREATA', `Desa ${i + 1}`, { kecamatan: 'K' }));
  assert.equal((await sinkronRekap({ lembar: { desa_mitra: desa(12) } })).status, 'ok');
  const tolak = await sinkronRekap({ lembar: { desa_mitra: desa(5), paten_hki: [brs('SBRC', 'Paten X')] } });
  assert.equal(tolak.status, 'ditolak');
  assert.match(tolak.pesan, /desa_mitra \(12 menjadi 5\)/);
  assert.deepEqual([await jumlahBaris('desa_mitra'), await jumlahBaris('paten_hki')], [12, 0]);
  assert.equal((await sinkronRekap({ lembar: { desa_mitra: desa(6) } })).status, 'ok');   // tepat separuh: boleh
  assert.equal((await sinkronRekap({ lembar: { desa_mitra: desa(2) }, paksa: true })).status, 'ok');
  assert.equal(await jumlahBaris('desa_mitra'), 2);
});
await uji('indikator: nama dan target dari sheet, kode tidak dikenal dilaporkan, baris tidak disentuh', async () => {
  const ind = (kode, nama, target, periode = 2026, urutan) => ({ kode, nama, kategori: 'K', satuan: 'Jumlah', periode, target, urutan });
  const h = await sinkronRekap({ indikator: [
    ind('1', 'Jumlah kerjasama nasional', 95, 2026, 1), ind('7a', 'Total publikasi', 2), ind('7b', 'publikasi top tier', 8),
    ind('7c', 'publikasi Q1', 1), ind('3', 'Dana kerjasama', 30000000000), ind('99', 'Indikator baru', 5),
    { kode: '', nama: 'Rata-rata capaian seluruh indikator' },
  ] });
  assert.equal(h.status, 'ok');
  assert.deepEqual([h.indikator.diterima, h.indikator.tidak_dikenal], [5, ['99']]);
  assert.equal(await jumlahBaris('dana_kerjasama'), 3);
  const i7b = await satu(`select nama, satuan, kategori, urutan from public.rekap_indikator where kode = '7b'`);
  assert.deepEqual(i7b, { nama: 'publikasi top tier', satuan: 'Jumlah', kategori: 'K', urutan: 8 });
  // Ringkasan untuk log pengirim memuat dana (tidak publik)
  const dana = h.capaian.find((c) => c.kode === '3');
  assert.deepEqual([Number(dana.capaian), Number(dana.target)], [402153545, 30000000000]);
});
await uji('dasbor.indikator: tanpa dana, persentase dan status sama dengan sheet, periode terbaru bawaan', async () => {
  const r = Object.fromEntries((await dasbor('indikator')).map((x) => [x.kode, x]));
  assert.equal(Object.keys(r).length, 13);
  assert.ok(!('3' in r));
  assert.deepEqual(Object.keys(r['1']).sort(),
    ['capaian', 'indikator', 'kategori', 'kode', 'periode', 'persentase', 'satuan', 'status', 'target', 'urutan']);
  const ringkas = (k) => [Number(r[k].capaian), r[k].target === null ? null : Number(r[k].target),
    r[k].persentase === null ? null : Number(r[k].persentase), r[k].status];
  assert.equal(r['7b'].periode, 2026);
  assert.deepEqual(ringkas('7b'), [1, 8, 0.125, 'Kritis']);
  assert.deepEqual(ringkas('7a'), [1, 2, 0.5, 'Sedang']);
  assert.deepEqual(ringkas('7c'), [1, 1, 1, 'Tercapai']);
  assert.deepEqual(ringkas('1'), [0, 95, 0, 'Kritis']);
  assert.deepEqual(ringkas('6'), [1, null, null, null]);
  await sinkronRekap({ indikator: [{ kode: '1', periode: 2027, target: 100 }] });
  assert.equal((await dasbor('indikator'))[0].periode, 2027);
  assert.equal((await dasbor('indikator', 2026)).find((x) => x.kode === '7c').status, 'Tercapai');
});
await uji('dasbor.indikator_unit: per unit tanpa dana; anon tidak bisa sinkron atau membaca rincian', async () => {
  const u = await dasbor('indikator_unit', 2026);
  assert.equal(u.length, 13 * 7);
  assert.ok(u.every((x) => x.kode !== '3'));
  assert.deepEqual(Object.keys(u[0]).sort(), ['capaian', 'kode', 'periode', 'unit']);
  assert.equal(Number(u.find((x) => x.kode === '7c' && x.unit === 'BIOTECH').capaian), 1);
  await sebagaiAnon(async () => {
    await db.query('select * from dasbor.indikator()');
    await db.query('select * from dasbor.indikator_unit()');
    await assert.rejects(db.query(`select private.sinkron_rekap('{}')`), /permission denied/);
    await assert.rejects(db.query('select * from private.capaian_rekap(2026::smallint)'), /permission denied/);
    await assert.rejects(db.query('select * from public.rekap_baris'), /permission denied/);
  });
  const semua = JSON.stringify([await dasbor('indikator', 2026), u]);
  for (const rahasia of ['Judul', 'Dosen Satu', 'Analisis', 'Rupiah', '402153545', 'Dana', 'FATETA']) {
    assert.ok(!semua.includes(rahasia), rahasia);
  }
});
await uji('data rekap tidak valid ditolak utuh', async () => {
  await assert.rejects(sinkronRekap([]), /harus berupa objek/);
  await assert.rejects(sinkronRekap({ lembar: { tidak_ada: [] } }), /Lembar tidak dikenal/);
  await assert.rejects(sinkronRekap({ lembar: { desa_mitra: {} } }), /harus berupa daftar/);
  await assert.rejects(sinkronRekap({ indikator: {} }), /harus berupa daftar/);
  assert.equal(await jumlahBaris('desa_mitra'), 2);
});

// ---------------------------------------------------------------------------
// Publikasi untuk pemodelan topik (migrasi 10). Di bagian akhir supaya data
// ujinya tidak mengubah angka uji dashboard di atas.
// ---------------------------------------------------------------------------
console.log('\nPublikasi untuk topik');
{
  const pen = (await satu(`insert into public.peneliti (nama, nama_tanpa_gelar)
    values ('Topik Uji, M.Si', 'Topik Uji') returning id`)).id;
  const pub = async (eid, tahun, berpenulis) => {
    const id = (await satu(`insert into public.publikasi (scopus_eid, judul, tahun, abstrak, jenis_dokumen)
      values ($1::text, 'Judul ' || $1::text, $2::smallint, 'Abstrak ' || $1::text, 'Article') returning id`, [eid, tahun])).id;
    if (berpenulis) await db.query('insert into public.penulis_publikasi values ($1, $2)', [id, pen]);
  };
  await pub('2-s2.0-TPK1', 2023, true);
  await pub('2-s2.0-TPK2', 2022, true);
  await pub('2-s2.0-TPK3', 2026, false);
  await pub('2-s2.0-TPK4', null, true);
}
const publikasiTopik = async (...arg) => (await db.query(
  `select * from private.daftar_publikasi_topik(${arg.length ? '$1::smallint' : ''})
   where scopus_eid like '2-s2.0-TPK%'`, arg)).rows;
await uji('daftar_publikasi_topik: berpenulis LRI, sejak 2023 kecuali diminta lain', async () => {
  assert.deepEqual(await publikasiTopik(), [{ scopus_eid: '2-s2.0-TPK1', judul: 'Judul 2-s2.0-TPK1',
    abstrak: 'Abstrak 2-s2.0-TPK1', jenis_dokumen: 'Article', tahun: 2023 }]);
  assert.deepEqual((await publikasiTopik(2022)).map((r) => r.scopus_eid), ['2-s2.0-TPK1', '2-s2.0-TPK2']);
});
await uji('daftar_publikasi_topik jalan untuk pengambil_scopus, ditolak untuk anon', async () => {
  await db.exec('set role pengambil_scopus');
  try {
    assert.equal((await publikasiTopik()).length, 1);
    await assert.rejects(db.query('select abstrak from public.publikasi'), /permission denied/);
  } finally {
    await db.exec('reset role');
  }
  await sebagaiAnon(async () => {
    await assert.rejects(db.query('select * from private.daftar_publikasi_topik()'), /permission denied/);
  });
});

console.log(`\n${lulus} uji lulus${process.exitCode ? ', ada yang GAGAL' : ''}.`);
await db.close();
