// Uji ujung ke ujung: Peneliti.gs (dijalankan dengan tiruan layanan Google)
// -> Edge Function terima-peneliti lokal -> PostgreSQL lokal (PGlite) dengan migrasi asli.
// Jalankan: node uji_sheet_peneliti.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { strict as assert } from 'node:assert';

const DIR = dirname(fileURLToPath(import.meta.url));
const KODE_GS = readFileSync(new URL('../apps-script/Peneliti.gs', import.meta.url), 'utf8');
const PORT_HTTP = 8789;
const URL_FUNGSI = `http://127.0.0.1:${PORT_HTTP}/functions/v1/terima-peneliti`;

// --------------------------------------------------------------------------
// Jalankan Edge Function terima-peneliti + database lokal
// --------------------------------------------------------------------------
const server = spawn(process.execPath, ['server_fungsi.mjs'], {
  cwd: DIR,
  env: { ...process.env, FUNGSI: 'terima-peneliti', PORT_HTTP: String(PORT_HTTP), PORT_DB: '54332' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const { token: TOKEN, tokenLain: TOKEN_KEGIATAN } = await new Promise((resolve, reject) => {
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
// Tiruan layanan Google Apps Script
// --------------------------------------------------------------------------
const JUDUL = ['No', 'Nama (sesuai data)', 'Pusat Studi', 'Kategori', 'Link Scopus', 'Link Google Scholar',
  'Aktif', 'Status', 'Catatan (info)'];

class Lembar {
  constructor(nama, data, tautan = {}) {
    this.nama = nama;
    this.data = data.map((r) => r.slice());
    this.tautan = tautan;            // "baris,kolom" (mulai 1) -> URL hyperlink
  }
  getName() { return this.nama; }
  getLastRow() {
    let n = this.data.length;
    while (n > 0 && !this.data[n - 1].some((v) => v !== '' && v != null)) n--;
    return n;
  }
  getLastColumn() { return Math.max(...this.data.map((r) => r.length)); }
  getRange(baris, kolom, nBaris = 1, nKolom = 1) {
    const lembar = this;
    return {
      getValues() {
        return Array.from({ length: nBaris }, (_, r) => Array.from({ length: nKolom }, (_, c) => {
          const v = (lembar.data[baris - 1 + r] || [])[kolom - 1 + c];
          return v == null ? '' : v;
        }));
      },
      getRichTextValues() {
        return Array.from({ length: nBaris }, (_, r) => Array.from({ length: nKolom }, (_, c) => {
          const url = lembar.tautan[`${baris + r},${kolom + c}`] || null;
          return { getLinkUrl: () => url };
        }));
      },
      setValues(nilai) {
        assert.equal(nilai.length, nBaris);
        nilai.forEach((row, r) => row.forEach((v, c) => {
          while (lembar.data.length < baris + r) lembar.data.push([]);
          lembar.data[baris - 1 + r][kolom - 1 + c] = v;
        }));
        return this;
      },
    };
  }
  sel(baris, judul) { return this.data[baris - 1][this.data[0].indexOf(judul)]; }
}

function buatLingkungan({ data = [JUDUL], tautan = {}, props = {}, tombol = 'YES', isian = [] } = {}) {
  const catatan = { alert: [], permintaan: [], menu: null };
  const lembar = new Lembar('Peneliti', data, tautan);
  const nilaiProp = { URL_FUNGSI_PENELITI: URL_FUNGSI, TOKEN_PENELITI: TOKEN, PERIODE: '2026', ...props };
  const Button = { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' };
  const antreIsian = isian.slice();
  const ui = {
    Button,
    ButtonSet: { YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
    alert(...arg) {
      catatan.alert.push(arg.length === 1 ? arg[0] : `${arg[0]}: ${arg[1]}`);
      return arg[2] === 'YES_NO' ? Button[tombol] : Button.OK;
    },
    prompt() {
      const j = antreIsian.shift();
      return { getSelectedButton: () => (j === null ? Button.CANCEL : Button.OK), getResponseText: () => j ?? '' };
    },
    createMenu(nama) {
      const menu = { nama, item: [] };
      catatan.menu = menu;
      const b = {
        addItem: (label, fungsi) => { menu.item.push([label, fungsi]); return b; },
        addSeparator: () => b,
        addToUi: () => {},
      };
      return b;
    },
  };
  const ss = {
    getSheetByName: (n) => (n === 'Peneliti' ? lembar : null),
    getSheets: () => [lembar],
  };
  const global = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, getUi: () => ui },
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
      formatDate(tgl, tz, pola) {
        assert.equal(pola, 'dd/MM/yyyy HH:mm');
        return '22/10/2026 10:00';
      },
    },
  };
  const ctx = vm.createContext(global);
  vm.runInContext(KODE_GS, ctx);
  return { ctx, lembar, catatan, props: nilaiProp };
}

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

console.log('Menu dan koneksi');
await uji('onOpen memasang menu Database LRI', () => {
  const { ctx, catatan } = buatLingkungan();
  ctx.onOpen();
  assert.equal(catatan.menu.nama, 'Database LRI');
  assert.deepEqual(catatan.menu.item.map((i) => i[1]), ['kirimKeDatabase', 'ujiKoneksiPeneliti', 'aturKoneksiPeneliti']);
});
await uji('uji koneksi berhasil dengan token peneliti', () => {
  const { ctx, catatan } = buatLingkungan();
  assert.equal(ctx.ujiKoneksiPeneliti(), true);
  assert.match(catatan.alert[0], /berhasil/);
});
await uji('token form kegiatan atau token salah ditolak', () => {
  for (const t of [TOKEN_KEGIATAN, 'token-salah']) {
    const { ctx, catatan } = buatLingkungan({ props: { TOKEN_PENELITI: t } });
    assert.equal(ctx.ujiKoneksiPeneliti(), false);
    assert.match(catatan.alert[0], /Token tidak valid/);
  }
});
await uji('pengaturan belum lengkap memberi petunjuk', () => {
  const { ctx, catatan } = buatLingkungan({ props: { TOKEN_PENELITI: '' } });
  assert.equal(ctx.ujiKoneksiPeneliti(), false);
  assert.match(catatan.alert[0], /Atur koneksi/);
});
await uji('atur koneksi: isian kosong mempertahankan nilai, periode harus tahun', () => {
  const { ctx, catatan, props } = buatLingkungan({ props: { PERIODE: '2026' }, isian: ['https://contoh/terima-peneliti', '', '26'] });
  ctx.aturKoneksiPeneliti();
  assert.equal(props.URL_FUNGSI_PENELITI, 'https://contoh/terima-peneliti');
  assert.equal(props.TOKEN_PENELITI, TOKEN);
  assert.equal(props.PERIODE, '2026');
  assert.ok(catatan.alert.some((a) => /Periode harus berupa tahun/.test(a)));
  const batal = buatLingkungan({ isian: [null] });
  batal.ctx.aturKoneksiPeneliti();
  assert.equal(batal.props.URL_FUNGSI_PENELITI, URL_FUNGSI);
});

console.log('\nKirim ke database');
await uji('kirim: peneliti baru, tautan hyperlink, baris kosong, dan baris salah; Status terisi', () => {
  const data = [
    JUDUL,
    [1, 'Dr. Sheet Uji Satu, M.Si.', 'BIOTECH', 'Peneliti Dosen ASN',
      'https://www.scopus.com/authid/detail.uri?authorId=92000001', '', 'Ya', '', 'info'],
    [2, 'Sheet Uji Dua, S.Si.', 'SBRC', 'Peneliti Kontrak Pusat', 'Scopus', '', '', 'status lama', ''],
    ['', '', '', '', '', '', '', 'tetap', ''],
    [4, 'Sheet Uji Tiga', 'Pusat Antah', '', '', '', 'Ya', '', ''],
  ];
  const { ctx, lembar, catatan } = buatLingkungan({
    data, tautan: { '3,5': 'https://www.scopus.com/authid/detail.uri?authorId=92000002' },
  });
  const hasil = ctx.kirimKeDatabase();
  assert.equal(hasil.status, 'ok');
  // Baris kosong tidak dikirim; baris 3 memakai alamat hyperlink sel "Scopus"
  const kirim = catatan.permintaan[0].isi;
  assert.equal(kirim.periode, 2026);
  assert.deepEqual(kirim.baris.map((b) => b.baris), [2, 3, 5]);
  assert.equal(kirim.baris[1].scopus, 'https://www.scopus.com/authid/detail.uri?authorId=92000002');
  assert.equal(catatan.permintaan[0].header['x-token'], TOKEN);
  assert.match(lembar.sel(2, 'Status'), /^Baru — Peneliti baru di BIOTECH\. .*\(22\/10\/2026 10:00\)$/);
  assert.match(lembar.sel(3, 'Status'), /^Baru — /);
  assert.equal(lembar.sel(4, 'Status'), 'tetap');
  assert.match(lembar.sel(5, 'Status'), /^Dilewati — Pusat Studi "Pusat Antah" tidak dikenal/);
  assert.match(catatan.alert.at(-1), /2 baru, 0 diperbarui, 0 sudah sesuai, 0 dikeluarkan, 1 dilewati/);
  assert.match(catatan.alert.at(-1), /pengambilan Scopus berikutnya/);
  const db = sqlDb(`select p.scopus_author_id, u.kode, ps.periode from public.peneliti p
    join public.peneliti_pusat ps on ps.peneliti_id = p.id join public.pusat u on u.id = ps.pusat_id
    where p.nama_tanpa_gelar like 'Sheet Uji%' order by p.scopus_author_id`);
  assert.deepEqual(db, [
    { scopus_author_id: '92000001', kode: 'BIOTECH', periode: 2026 },
    { scopus_author_id: '92000002', kode: 'SBRC', periode: 2026 },
  ]);
});
await uji('kirim ulang tanpa perubahan: Sesuai; Aktif = Tidak: Dikeluarkan', () => {
  const data = [
    JUDUL,
    [1, 'Dr. Sheet Uji Satu, M.Si.', 'BIOTECH', 'Peneliti Dosen ASN', '92000001', '', 'Ya', '', ''],
    [2, 'Sheet Uji Dua, S.Si.', 'SBRC', 'Peneliti Kontrak Pusat', '92000002', '', 'Tidak', '', ''],
  ];
  const { ctx, lembar } = buatLingkungan({ data });
  const hasil = ctx.kirimKeDatabase();
  // Objek dari konteks Apps Script (vm) disalin dulu ke realm Node sebelum dibandingkan
  assert.deepEqual(JSON.parse(JSON.stringify(hasil.jumlah)),
    { baru: 0, diperbarui: 0, sesuai: 1, dikeluarkan: 1, dilewati: 0 });
  assert.match(lembar.sel(2, 'Status'), /^Sesuai — /);
  assert.match(lembar.sel(3, 'Status'), /^Dikeluarkan — .*pengambilan Scopus dihentikan/);
  assert.deepEqual(sqlDb(`select aktif from public.peneliti where nama_tanpa_gelar = 'Sheet Uji Dua'`), [{ aktif: false }]);
});
await uji('konfirmasi dijawab Tidak: tidak ada yang dikirim', () => {
  const data = [JUDUL, [1, 'Sheet Uji Empat', 'BRAIN', '', '', '', 'Ya', '', '']];
  const { ctx, lembar, catatan } = buatLingkungan({ data, tombol: 'NO' });
  assert.equal(ctx.kirimKeDatabase(), null);
  assert.equal(catatan.permintaan.length, 0);
  assert.equal(lembar.sel(2, 'Status'), '');
  assert.deepEqual(sqlDb(`select count(*)::int as n from public.peneliti where nama_tanpa_gelar = 'Sheet Uji Empat'`), [{ n: 0 }]);
});
await uji('kolom Status hilang atau periode belum diatur: berhenti dengan petunjuk', () => {
  const tanpaStatus = buatLingkungan({ data: [JUDUL.filter((j) => j !== 'Status'), [1, 'X Y', 'BRAIN']] });
  assert.equal(tanpaStatus.ctx.kirimKeDatabase(), null);
  assert.match(tanpaStatus.catatan.alert[0], /"Status"/);
  const tanpaPeriode = buatLingkungan({ props: { PERIODE: '' }, data: [JUDUL, [1, 'X Y', 'BRAIN']] });
  assert.equal(tanpaPeriode.ctx.kirimKeDatabase(), null);
  assert.match(tanpaPeriode.catatan.alert[0], /PERIODE belum diatur/);
  assert.equal(tanpaStatus.catatan.permintaan.length + tanpaPeriode.catatan.permintaan.length, 0);
});
await uji('server menolak token: Status tidak diubah, pesan jelas', () => {
  const data = [JUDUL, [1, 'Sheet Uji Lima', 'BRAIN', '', '', '', 'Ya', 'lama', '']];
  const { ctx, lembar, catatan } = buatLingkungan({ data, props: { TOKEN_PENELITI: TOKEN_KEGIATAN } });
  assert.equal(ctx.kirimKeDatabase(), null);
  assert.equal(lembar.sel(2, 'Status'), 'lama');
  assert.match(catatan.alert.at(-1), /Data belum terkirim: Token tidak valid/);
});

console.log(`\n${lulus} uji lulus${process.exitCode ? ', ada yang GAGAL' : ''}.`);
server.kill();
