// Uji ujung ke ujung: Rekap.gs (dijalankan dengan tiruan layanan Google)
// -> Edge Function terima-rekap lokal -> PostgreSQL lokal (PGlite) dengan migrasi asli.
// Judul kolom di bawah disalin dari sheet Rekap Input LRI-TM (26 Oktober 2026).
// Jalankan: node uji_rekap.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { strict as assert } from 'node:assert';

const DIR = dirname(fileURLToPath(import.meta.url));
const KODE_GS = readFileSync(new URL('../apps-script/Rekap.gs', import.meta.url), 'utf8');
const PORT_HTTP = 8790;
const URL_FUNGSI = `http://127.0.0.1:${PORT_HTTP}/functions/v1/terima-rekap`;
const ID_REKAP = 'id-sheet-rekap-uji';

// --------------------------------------------------------------------------
// Jalankan Edge Function terima-rekap + database lokal
// --------------------------------------------------------------------------
const server = spawn(process.execPath, ['server_fungsi.mjs'], {
  cwd: DIR,
  env: { ...process.env, FUNGSI: 'terima-rekap', PORT_HTTP: String(PORT_HTTP), PORT_DB: '54333' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const { token: TOKEN, tokenLain: TOKEN_PENELITI } = await new Promise((resolve, reject) => {
  let buf = '';
  server.stdout.on('data', (d) => {
    buf += d;
    const baris = buf.split('\n').find((b) => b.includes('"siap"'));
    if (baris) resolve(JSON.parse(baris));
  });
  server.on('exit', (k) => reject(new Error('server berhenti, kode ' + k)));
  setTimeout(() => reject(new Error('server tidak siap dalam 30 detik')), 30000);
});

function curlPost(url, badan, header = {}) {
  const args = ['-s', '--noproxy', '*', '--max-time', '15', '-X', 'POST', url, '--data-binary', '@-',
    '-w', '\n__KODE__%{http_code}'];
  for (const [k, v] of Object.entries(header)) args.push('-H', `${k}: ${v}`);
  const keluar = execFileSync('curl', args, { input: badan, encoding: 'utf8' });
  const i = keluar.lastIndexOf('\n__KODE__');
  return { kode: Number(keluar.slice(i + 9)), teks: keluar.slice(0, i) };
}
const sqlDb = (sql) => JSON.parse(curlPost(`http://127.0.0.1:${PORT_HTTP}/__sql`, JSON.stringify({ sql })).teks);

// --------------------------------------------------------------------------
// Isi sheet tiruan
// --------------------------------------------------------------------------
const JUDUL_RINCI = {
  '1. Kerjasama Nasional': ['Unit', 'No', 'Nama mitra atau instansi *', 'Bidang kerjasama *', 'Bentuk *', 'Tanggal mulai *',
    'Tanggal berakhir', 'PIC unit *', 'Nomor dokumen', 'Periode *', 'Cek sistem'],
  '2. Kerjasama Internasional': ['Unit', 'No', 'Nama mitra atau institusi *', 'Negara mitra *', 'Bidang kerjasama *', 'Bentuk *',
    'Tanggal mulai *', 'Tanggal berakhir', 'PIC unit *', 'Nomor dokumen', 'Periode *', 'Cek sistem'],
  '3. Dana Kerjasama': ['Unit', 'No', 'Nama kerjasama *', 'Mitra *', 'Sumber dana *', 'Cakupan *',
    'Jumlah dana dalam rupiah penuh *', 'Periode *', 'Keterangan', 'Cek sistem'],
  '4. Desa Mitra': ['Unit', 'No', 'Nama desa *', 'Kecamatan *', 'Kabupaten atau kota *', 'Provinsi *', 'Program atau kegiatan *',
    'PIC unit *', 'Periode *', 'Cek sistem'],
  '5. Partisipasi Int': ['Unit', 'No', 'Nama dosen atau peneliti *', 'Asal institusi *', 'Negara *', 'Nama kegiatan *', 'Peran *',
    'Tanggal kegiatan *', 'Periode *', 'Cek sistem'],
  '6. Dosen Terlibat': ['Unit', 'No', 'Nama dosen *', 'NIP atau NIDN * (ketik sebagai teks)', 'Fakultas atau departemen *',
    'Nama kegiatan *', 'Peran *', 'Periode *', 'Cek sistem'],
  '7. Publikasi Internasional': ['Unit', 'No', 'Judul publikasi *', 'Penulis *', 'Nama jurnal *', 'Top tier *', 'Q ranking *',
    'Kolaborasi internasional *', 'Negara mitra', 'DOI atau tautan', 'Periode *', 'Cek sistem'],
  '8. Publikasi SINTA': ['Unit', 'No', 'Judul publikasi *', 'Penulis *', 'Nama jurnal *', 'Peringkat SINTA *', 'DOI atau tautan',
    'Periode *', 'Cek sistem'],
  '9. Paten HKI': ['Unit', 'No', 'Judul *', 'Jenis HKI *', 'Nomor pendaftaran atau sertifikat *', 'Status *', 'Periode *', 'Cek sistem'],
  '10. Postdoc Mhs': ['Unit', 'No', 'Nama *', 'Jenis *', 'Asal institusi *', 'Bidang riset *', 'Pembimbing atau supervisor *',
    'Periode *', 'Cek sistem'],
  '11. Hasil Riset Dimanfaatkan': ['Unit', 'No', 'Judul riset *', 'Peneliti *', 'Jenis pengguna *', 'Nama pengguna *',
    'Bentuk pemanfaatan *', 'Lokasi *', 'Periode *', 'Cek sistem'],
};
const JUDUL_AGG = ['kode', 'indikator', 'kategori', 'satuan', 'periode', 'BIOTECH', 'CREATA', 'PS Sawit', 'PSSP', 'SBRC',
  'BRAIN', 'LRI-TM', 'target', 'capaian', 'persentase', 'urutan'];
const tgl = (s) => new Date(`${s}T00:00:00+07:00`);

/** Lembar rincian: 3 baris pembuka, judul di baris 4, lalu baris data (objek judul -> nilai). */
function rinci(nama, baris = [], jatahKosong = 3) {
  const judul = JUDUL_RINCI[nama];
  const data = [[nama.toUpperCase()], ['Isi baris kosong di bawah.'], [], judul.slice()];
  for (const b of baris) data.push(judul.map((j) => (j in b ? b[j] : '')));
  for (let i = 0; i < jatahKosong; i++) data.push(judul.map((j) => (j === 'Unit' ? 'BRAIN' : '')));
  return data;
}

function isiDasar() {
  return {
    '1. Kerjasama Nasional': rinci('1. Kerjasama Nasional', [
      { Unit: 'SBRC', 'Nama mitra atau instansi *': 'PT Mitra Satu', 'Bentuk *': 'MoU', 'Tanggal mulai *': tgl('2026-02-01'),
        'Periode *': 2026, 'Cek sistem': 'Lengkap' },
      { Unit: 'SBRC', 'Nama mitra atau instansi *': 'PT Mitra Dua', 'Periode *': 2026, 'Cek sistem': 'Bentuk belum dipilih' },
      { Unit: 'CREATA', 'Nama mitra atau instansi *': '', 'Bidang kerjasama *': 'Tanpa nama mitra', 'Periode *': 2026 },
      { Unit: 'PS Sawit', 'Nama mitra atau instansi *': 'Dinas Perkebunan', 'Periode *': 2025 },
    ]),
    '2. Kerjasama Internasional': rinci('2. Kerjasama Internasional'),
    '3. Dana Kerjasama': rinci('3. Dana Kerjasama', [
      { Unit: 'BIOTECH', 'Nama kerjasama *': 'Analisis laboratorium', 'Jumlah dana dalam rupiah penuh *': 357140545, 'Periode *': 2026 },
      { Unit: 'BIOTECH', 'Nama kerjasama *': 'Kegiatan imbiss', 'Jumlah dana dalam rupiah penuh *': 45013000, 'Periode *': 2026 },
    ]),
    '4. Desa Mitra': rinci('4. Desa Mitra'),
    '5. Partisipasi Int': rinci('5. Partisipasi Int'),
    '6. Dosen Terlibat': rinci('6. Dosen Terlibat', [
      { Unit: 'LRI-TM', 'Nama dosen *': 'Dr. Dosen Uji', 'NIP atau NIDN * (ketik sebagai teks)': '197906222005011001',
        'Fakultas atau departemen *': 'FATETA', 'Periode *': 2026 },
    ]),
    '7. Publikasi Internasional': rinci('7. Publikasi Internasional', [
      { Unit: 'BIOTECH', 'Judul publikasi *': 'Judul Uji Satu', 'Top tier *': 'Ya', 'Q ranking *': 'Q1',
        'Kolaborasi internasional *': 'Ya', 'Negara mitra': 'Italia', 'Periode *': 2026 },
      { Unit: 'BIOTECH', 'Judul publikasi *': 'Judul Uji Dua', 'Top tier *': 'Tidak', 'Q ranking *': 'Q2', 'Periode *': '2026' },
    ]),
    '8. Publikasi SINTA': rinci('8. Publikasi SINTA'),
    '9. Paten HKI': rinci('9. Paten HKI'),
    '10. Postdoc Mhs': rinci('10. Postdoc Mhs'),
    '11. Hasil Riset Dimanfaatkan': rinci('11. Hasil Riset Dimanfaatkan'),
    agg_indikator: [
      JUDUL_AGG,
      [1, 'Jumlah kerjasama nasional', 'Kerjasama', 'Jumlah', 2026, 0, 0, 0, 0, 2, 0, 0, 4, 2, 0.5, 1],
      [3, 'Dana kerjasama', 'Kerjasama', 'Rupiah', 2026, 402153545, 0, 0, 0, 0, 0, 0, 30000000000, 402153545, 0.0134, 3],
      [6, 'Dosen IPB terlibat', 'SDM', 'Jumlah', 2026, 0, 0, 0, 0, 0, 0, 1, 150, 1, 0.0067, 6],
      ['7a', 'Total publikasi bereputasi internasional', 'Publikasi', 'Jumlah', 2026, 2, 0, 0, 0, 0, 0, 0, 2, 2, 1, 7],
      ['7b', 'publikasi top tier', 'Publikasi', 'Jumlah', 2026, 1, 0, 0, 0, 0, 0, 0, 8, 1, 0.125, 8],
      ['', 'Rata-rata capaian seluruh indikator', '', '', '', '', '', '', '', '', '', '', '', '', 0.4, ''],
    ],
  };
}

// --------------------------------------------------------------------------
// Tiruan layanan Google Apps Script
// --------------------------------------------------------------------------
class Lembar {
  constructor(nama, data) { this.nama = nama; this.data = data; }
  getName() { return this.nama; }
  getLastRow() {
    let n = this.data.length;
    while (n > 0 && !(this.data[n - 1] || []).some((v) => v !== '' && v != null)) n--;
    return n;
  }
  getLastColumn() { return Math.max(...this.data.map((r) => r.length)); }
  getRange(baris, kolom, nBaris, nKolom) {
    const lembar = this;
    return {
      getValues: () => Array.from({ length: nBaris }, (_, r) => Array.from({ length: nKolom }, (_, c) => {
        const v = (lembar.data[baris - 1 + r] || [])[kolom - 1 + c];
        return v == null ? '' : v;
      })),
    };
  }
  getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
}

function buatLingkungan({ isi = isiDasar(), props = {}, pemicu = [] } = {}) {
  const catatan = { log: [], email: [], permintaan: [], pemicuDibuat: [], pemicuDihapus: 0 };
  const nilaiProp = { ID_REKAP, URL_FUNGSI_REKAP: URL_FUNGSI, TOKEN_REKAP: TOKEN, ...props };
  const lembar = Object.fromEntries(Object.entries(isi).map(([n, d]) => [n, new Lembar(n, d)]));
  const daftarPemicu = pemicu.map((f) => ({ getHandlerFunction: () => f }));
  const ss = {
    getSheetByName: (n) => lembar[n] || null,
    getSpreadsheetTimeZone: () => 'Asia/Jakarta',
  };
  const global = {
    SpreadsheetApp: {
      openById(id) {
        if (id !== ID_REKAP) throw new Error('Spreadsheet tidak ditemukan: ' + id);
        return ss;
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in nilaiProp ? nilaiProp[k] : null),
        setProperty: (k, v) => { nilaiProp[k] = String(v); },
      }),
    },
    UrlFetchApp: {
      fetch(url, opsi) {
        catatan.permintaan.push({ url, isi: JSON.parse(opsi.payload), header: opsi.headers });
        assert.equal(opsi.muteHttpExceptions, true);
        let r;
        try {
          r = curlPost(url, opsi.payload, { 'Content-Type': opsi.contentType, ...opsi.headers });
        } catch {
          throw new Error('Address unavailable: ' + url);
        }
        return { getResponseCode: () => r.kode, getContentText: () => r.teks };
      },
    },
    Utilities: {
      formatDate(d, zona, pola) {
        assert.deepEqual([zona, pola], ['Asia/Jakarta', 'yyyy-MM-dd']);
        return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
      },
    },
    MailApp: { sendEmail: (ke, subjek, isiEmail) => catatan.email.push({ ke, subjek, isi: isiEmail }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'admin@contoh.id' }) },
    Logger: { log: (t) => catatan.log.push(String(t)) },
    ScriptApp: {
      getProjectTriggers: () => daftarPemicu.slice(),
      deleteTrigger(p) { daftarPemicu.splice(daftarPemicu.indexOf(p), 1); catatan.pemicuDihapus++; },
      newTrigger(fungsi) {
        const p = { fungsi };
        const b = {
          timeBased: () => b,
          everyDays: (n) => { p.hari = n; return b; },
          atHour: (j) => { p.jam = j; return b; },
          create: () => { catatan.pemicuDibuat.push(p); daftarPemicu.push({ getHandlerFunction: () => fungsi }); return p; },
        };
        return b;
      },
    },
  };
  const ctx = vm.createContext(global);
  vm.runInContext(KODE_GS, ctx);
  return { ctx, catatan, props: nilaiProp, lembar };
}
const salin = (o) => JSON.parse(JSON.stringify(o));

// --------------------------------------------------------------------------
// Uji
// --------------------------------------------------------------------------
let lulus = 0;
async function uji(nama, fn) {
  try {
    await fn();
    lulus++;
    console.log(`  ok  ${nama}`);
  } catch (err) {
    console.error(`  GAGAL  ${nama}\n        ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

console.log('Koneksi dan pemicu');
await uji('uji koneksi: token rekap diterima, token lain dan pengaturan kosong ditolak', () => {
  assert.equal(buatLingkungan().ctx.ujiKoneksiRekap(), true);
  for (const t of [TOKEN_PENELITI, 'token-salah']) {
    const { ctx, catatan } = buatLingkungan({ props: { TOKEN_REKAP: t } });
    assert.equal(ctx.ujiKoneksiRekap(), false);
    assert.match(catatan.log[0], /Token tidak valid/);
  }
  const kosong = buatLingkungan({ props: { URL_FUNGSI_REKAP: '' } });
  assert.equal(kosong.ctx.ujiKoneksiRekap(), false);
  assert.match(kosong.catatan.log[0], /belum diisi di Properti skrip/);
});
await uji('pemicu harian dipasang sekali (tidak dobel) dan bisa dihapus', () => {
  const { ctx, catatan } = buatLingkungan({ pemicu: ['kirimRekapTerjadwal', 'fungsiLain'] });
  ctx.pasangPemicuRekap();
  ctx.pasangPemicuRekap();
  assert.deepEqual(catatan.pemicuDibuat.map((p) => `${p.fungsi}:${p.hari}:${p.jam}`),
    ['kirimRekapTerjadwal:1:1', 'kirimRekapTerjadwal:1:1']);
  assert.equal(catatan.pemicuDihapus, 2);
  assert.equal(ctx.hapusPemicuRekap(), 1);
});

console.log('\nKirim rekap');
await uji('kirim: hanya baris berkolom C, NIP tidak dibaca, tanggal yyyy-MM-dd, indikator terbaca', () => {
  const { ctx, catatan, props } = buatLingkungan();
  const hasil = ctx.kirimRekap();
  assert.equal(hasil.status, 'ok');
  const kirim = catatan.permintaan[0].isi;
  assert.equal(catatan.permintaan[0].header['x-token'], TOKEN);
  assert.equal(kirim.paksa, false);
  assert.equal(Object.keys(kirim.lembar).length, 11);
  const kn = kirim.lembar.kerjasama_nasional;
  assert.deepEqual(kn.map((b) => `${b.baris}:${b.unit}:${b.periode}:${b.utama}`),
    ['5:SBRC:2026:PT Mitra Satu', '6:SBRC:2026:PT Mitra Dua', '8:PS Sawit:2025:Dinas Perkebunan']);
  assert.deepEqual(kn[0].isi, { bentuk: 'MoU', tanggal_mulai: '2026-02-01' });
  assert.equal(kn[0].cek, 'Lengkap');
  assert.deepEqual(kirim.lembar.dosen_terlibat[0].isi, { fakultas_atau_departemen: 'FATETA' });
  assert.ok(!JSON.stringify(kirim).includes('1979062220'));
  assert.equal(kirim.lembar.publikasi_internasional[1].periode, 2026);   // periode diketik sebagai teks
  assert.deepEqual(kirim.indikator.map((i) => `${i.kode}:${i.periode}:${i.target}:${i.urutan}`),
    ['1:2026:4:1', '3:2026:30000000000:3', '6:2026:150:6', '7a:2026:2:7', '7b:2026:8:8']);
  assert.match(catatan.log.at(-1), /^Rekap terkirim: 8 baris disimpan, 0 dilewati\./);
  assert.match(catatan.log.at(-1), /2026 3 Dana kerjasama: 402153545 dari target 30000000000/);
  assert.match(props.HASIL_TERAKHIR, /Rekap terkirim/);
  assert.equal(catatan.email.length, 0);
});
await uji('capaian di database sama dengan rekap sheet; dashboard tanpa dana', () => {
  const ind = Object.fromEntries(sqlDb('select * from dasbor.indikator()').map((r) => [r.kode, r]));
  assert.ok(!('3' in ind));
  // Sama dengan kolom capaian dan persentase agg_indikator di isiDasar()
  assert.deepEqual([ind['1'].capaian, ind['1'].target, ind['1'].persentase, ind['1'].status].map(String),
    ['2', '4', '0.5000', 'Sedang']);
  assert.deepEqual([ind['6'].capaian, ind['7a'].capaian, ind['7b'].capaian].map(Number), [1, 2, 1]);
  assert.equal(ind['7a'].status, 'Tercapai');
  assert.equal(ind['7b'].indikator, 'publikasi top tier');
  const unit = sqlDb(`select unit, capaian from dasbor.indikator_unit() where kode = '1' and capaian > 0`);
  assert.deepEqual(unit.map((u) => `${u.unit}:${Number(u.capaian)}`), ['SBRC:2']);
  assert.deepEqual(sqlDb(`select count(*)::int as n from dasbor.indikator_unit() where kode = '3'`), [{ n: 0 }]);
});
await uji('lembar atau kolom wajib hilang: batal, tidak ada yang dikirim, admin menerima email', () => {
  const tanpaLembar = isiDasar();
  delete tanpaLembar['9. Paten HKI'];
  const a = buatLingkungan({ isi: tanpaLembar });
  assert.equal(a.ctx.kirimRekap(), null);
  assert.equal(a.catatan.permintaan.length, 0);
  assert.match(a.catatan.email[0].isi, /Lembar "9\. Paten HKI" tidak ditemukan/);
  assert.equal(a.catatan.email[0].ke, 'admin@contoh.id');
  const tanpaKolom = isiDasar();
  tanpaKolom['7. Publikasi Internasional'][3][5] = 'Top Tier Jurnal';   // judul kolom diubah
  const b = buatLingkungan({ isi: tanpaKolom });
  assert.equal(b.ctx.kirimRekapTerjadwal(), null);
  assert.equal(b.catatan.permintaan.length, 0);
  assert.match(b.catatan.email[0].isi, /"top_tier" tidak ditemukan di lembar "7\. Publikasi Internasional"/);
});
await uji('pengaman: lembar mendadak hampir kosong ditolak dan dilaporkan; kirimRekapPaksa menyamakan', () => {
  const banyak = isiDasar();
  banyak['4. Desa Mitra'] = rinci('4. Desa Mitra', Array.from({ length: 12 }, (_, i) =>
    ({ Unit: 'CREATA', 'Nama desa *': `Desa ${i + 1}`, 'Periode *': 2026 })));
  assert.equal(buatLingkungan({ isi: banyak }).ctx.kirimRekap().status, 'ok');
  const sisa = isiDasar();
  sisa['4. Desa Mitra'] = rinci('4. Desa Mitra', [{ Unit: 'CREATA', 'Nama desa *': 'Desa 1', 'Periode *': 2026 }]);
  const tolak = buatLingkungan({ isi: sisa });
  assert.equal(tolak.ctx.kirimRekapTerjadwal(), null);
  assert.match(tolak.catatan.email[0].isi, /desa_mitra \(12 menjadi 1\).*kirimRekapPaksa/s);
  assert.deepEqual(sqlDb(`select count(*)::int as n from public.rekap_baris where lembar = 'desa_mitra'`), [{ n: 12 }]);
  const paksa = buatLingkungan({ isi: sisa });
  assert.equal(paksa.ctx.kirimRekapPaksa().status, 'ok');
  assert.equal(paksa.catatan.permintaan[0].isi.paksa, true);
  assert.deepEqual(sqlDb(`select count(*)::int as n from public.rekap_baris where lembar = 'desa_mitra'`), [{ n: 1 }]);
});
await uji('token ditolak server atau ID sheet salah: gagal dengan email, data tidak berubah', () => {
  const sebelum = sqlDb('select count(*)::int as n from public.rekap_baris');
  const a = buatLingkungan({ props: { TOKEN_REKAP: TOKEN_PENELITI } });
  assert.equal(a.ctx.kirimRekap(), null);
  assert.match(a.catatan.email[0].isi, /Token tidak valid/);
  const b = buatLingkungan({ props: { ID_REKAP: 'id-lain' } });
  assert.equal(b.ctx.kirimRekap(), null);
  assert.match(b.catatan.email[0].isi, /Spreadsheet tidak ditemukan/);
  assert.deepEqual(sqlDb('select count(*)::int as n from public.rekap_baris'), sebelum);
  assert.match(salin(a.catatan.email[0]).subjek, /Rekap Input LRI-TM belum terkirim/);
});

console.log(`\n${lulus} uji lulus${process.exitCode ? ', ada yang GAGAL' : ''}.`);
server.kill();
