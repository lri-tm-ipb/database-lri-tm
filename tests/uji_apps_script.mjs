// Uji ujung ke ujung: Code.gs (dijalankan dengan tiruan layanan Google)
// -> Edge Function lokal -> PostgreSQL lokal (PGlite) dengan migrasi asli.
// Jalankan: node uji_apps_script.mjs
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { strict as assert } from 'node:assert';

const DIR = dirname(fileURLToPath(import.meta.url));
const KODE_GS = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
const PORT_HTTP = 8788;
const URL_FUNGSI = `http://127.0.0.1:${PORT_HTTP}/functions/v1/terima-kegiatan`;
const URL_MATI = 'http://127.0.0.1:9/functions/v1/terima-kegiatan';

// --------------------------------------------------------------------------
// Jalankan Edge Function + database lokal
// --------------------------------------------------------------------------
const server = spawn(process.execPath, ['server_fungsi.mjs'], {
  cwd: DIR,
  env: { ...process.env, PORT_HTTP: String(PORT_HTTP), PORT_DB: '54330' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const TOKEN = await new Promise((resolve, reject) => {
  let buf = '';
  server.stdout.on('data', (d) => {
    buf += d;
    const baris = buf.split('\n').find((b) => b.includes('"siap"'));
    if (baris) resolve(JSON.parse(baris).token);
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
class Rentang {
  constructor(lembar, baris, kolom, nBaris = 1, nKolom = 1) {
    Object.assign(this, { lembar, baris, kolom, nBaris, nKolom });
  }
  getValues() {
    const hasil = [];
    for (let r = 0; r < this.nBaris; r++) {
      const sumber = this.lembar.data[this.baris - 1 + r] || [];
      const row = [];
      for (let c = 0; c < this.nKolom; c++) {
        const v = sumber[this.kolom - 1 + c];
        row.push(v === undefined || v === null ? '' : v);
      }
      hasil.push(row);
    }
    return hasil;
  }
  setValue(v) {
    while (this.lembar.data.length < this.baris) this.lembar.data.push([]);
    this.lembar.data[this.baris - 1][this.kolom - 1] = v;
    return this;
  }
  setFontWeight() { return this; }
  getSheet() { return this.lembar; }
  getRow() { return this.baris; }
}

class Lembar {
  constructor(ss, nama, judul, formUrl = null) {
    Object.assign(this, { ss, nama, formUrl, data: [judul.slice()] });
  }
  getName() { return this.nama; }
  getParent() { return this.ss; }
  getFormUrl() { return this.formUrl; }
  getLastRow() {
    let n = this.data.length;
    while (n > 0 && !(this.data[n - 1] || []).some((v) => v !== '' && v !== undefined && v !== null)) n--;
    return n;
  }
  getLastColumn() {
    let maks = 0;
    for (const r of this.data) {
      for (let c = r.length; c > 0; c--) {
        if (r[c - 1] !== '' && r[c - 1] !== undefined && r[c - 1] !== null) { maks = Math.max(maks, c); break; }
      }
    }
    return maks;
  }
  getRange(baris, kolom, nBaris, nKolom) { return new Rentang(this, baris, kolom, nBaris, nKolom); }
  // bantuan uji
  tambah(nilai) { this.data.push(nilai.slice()); return this.data.length; }
  nilai(baris, judul) {
    const c = this.data[0].findIndex((j) => String(j).toLowerCase() === judul.toLowerCase());
    return c === -1 ? undefined : this.data[baris - 1][c];
  }
}

class ItemForm {
  constructor(jenis) { this.jenis = jenis; this.judul = ''; this.pilihan = null; this.wajib = false; this.validasi = null; }
  setTitle(t) { this.judul = t; return this; }
  getTitle() { return this.judul; }
  setRequired(w) { this.wajib = w; return this; }
  setChoiceValues(p) { this.pilihan = Array.from(p); return this; } // salin ke realm Node
  setHelpText(t) { this.bantuan = t; return this; }
  setValidation(v) { this.validasi = v; return this; }
  asListItem() { if (this.jenis !== 'LIST') throw new Error('bukan dropdown'); return this; }
}

function pembuatValidasi() {
  const v = { aturan: [] };
  const b = {
    setHelpText: (t) => { v.bantuan = t; return b; },
    requireTextLengthLessThanOrEqualTo: (n) => { v.aturan.push(['maks', n]); return b; },
    requireWholeNumber: () => { v.aturan.push(['bulat']); return b; },
    requireTextIsUrl: () => { v.aturan.push(['url']); return b; },
    build: () => v,
  };
  return b;
}

class FormTiruan {
  constructor(judul, ss) {
    Object.assign(this, { judul, ss, items: [], pengaturan: {} });
    this.id = 'form-' + crypto.randomUUID();
  }
  tambahItem(jenis) { const it = new ItemForm(jenis); this.items.push(it); return it; }
  addTextItem() { return this.tambahItem('TEXT'); }
  addListItem() { return this.tambahItem('LIST'); }
  addDateItem() { return this.tambahItem('DATE'); }
  addParagraphTextItem() { return this.tambahItem('PARAGRAPH_TEXT'); }
  getItems(jenis) { return this.items.filter((i) => !jenis || i.jenis === jenis); }
  setDescription(t) { this.pengaturan.deskripsi = t; return this; }
  setConfirmationMessage(t) { this.pengaturan.konfirmasi = t; return this; }
  setEmailCollectionType(t) { this.pengaturan.email = t; return this; }
  setCollectEmail(b) { this.pengaturan.emailLama = b; return this; }
  setRequireLogin(b) { this.pengaturan.login = b; return this; }
  setAllowResponseEdits(b) { this.pengaturan.edit = b; return this; }
  getPublishedUrl() { return `https://docs.google.com/forms/d/e/${this.id}/viewform`; }
  getEditUrl() { return `https://docs.google.com/forms/d/${this.id}/edit`; }
  setDestination(jenis, idSs) {
    assert.equal(jenis, 'SPREADSHEET');
    assert.equal(idSs, this.ss.id);
    // Meniru Google: sheet jawaban baru dengan judul kolom dari pertanyaan
    const judul = ['Timestamp', 'Email Address', ...this.items.map((i) => i.judul)];
    const lembar = new Lembar(this.ss, 'Form Responses 1', judul, this.getEditUrl());
    this.ss.lembar.unshift(lembar);
    this.ss.formUrl = this.getEditUrl();
    return this;
  }
}

function buatLingkungan({ zona = 'Asia/Jakarta', props = {}, judul = null } = {}) {
  const catatan = { surat: [], permintaan: [], log: [], pemicu: [], paksa: [] };
  const ss = {
    id: 'ss-' + crypto.randomUUID(),
    zona,
    formUrl: null,
    lembar: [],
    getSheets() { return this.lembar.slice(); },
    getSheetByName(n) { return this.lembar.find((l) => l.nama === n) || null; },
    getFormUrl() { return this.formUrl; },
    getSpreadsheetTimeZone() { return this.zona; },
    getUrl() { return `https://docs.google.com/spreadsheets/d/${this.id}/edit`; },
    getId() { return this.id; },
  };
  const formPerUrl = new Map();
  const nilaiProp = { URL_FUNGSI: URL_FUNGSI, TOKEN_FORM: TOKEN, ...props };

  const global = {
    console: { log() {}, warn: (m) => catatan.log.push('WARN ' + m), error: (m) => catatan.log.push('ERROR ' + m) },
    Logger: { log: (m) => catatan.log.push(String(m)) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in nilaiProp ? nilaiProp[k] : null),
        setProperty: (k, v) => { nilaiProp[k] = String(v); },
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    MailApp: { sendEmail: (o) => { catatan.surat.push(o); } },
    UrlFetchApp: {
      fetch(url, opsi) {
        catatan.permintaan.push({ url, isi: JSON.parse(opsi.payload) });
        assert.equal(opsi.muteHttpExceptions, true);
        assert.equal(opsi.contentType, 'application/json');
        const paksa = catatan.paksa.shift();
        if (paksa) {
          if (paksa.lempar) throw new Error(paksa.lempar);
          return { getResponseCode: () => paksa.kode, getContentText: () => JSON.stringify(paksa.isi) };
        }
        let r;
        try {
          r = curlPost(url, opsi.payload, { 'Content-Type': opsi.contentType, ...opsi.headers });
        } catch (err) {
          throw new Error('Address unavailable: ' + url);
        }
        return { getResponseCode: () => r.kode, getContentText: () => r.teks };
      },
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest(alg, s) {
        assert.equal(alg, 'SHA_256');
        return Array.from(crypto.createHash('sha256').update(s, 'utf8').digest(), (b) => (b > 127 ? b - 256 : b));
      },
      formatDate(tgl, tz, pola) {
        assert.equal(pola, 'yyyy-MM-dd');
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(tgl);
      },
    },
    FormApp: {
      ItemType: { LIST: 'LIST' },
      DestinationType: { SPREADSHEET: 'SPREADSHEET' },
      EmailCollectionType: { VERIFIED: 'VERIFIED' },
      create(judulForm) {
        const f = new FormTiruan(judulForm, ss);
        formPerUrl.set(f.getEditUrl(), f);
        catatan.form = f;
        return f;
      },
      openByUrl(u) {
        const f = formPerUrl.get(u);
        if (!f) throw new Error('form tidak ditemukan: ' + u);
        return f;
      },
      createTextValidation: pembuatValidasi,
      createParagraphTextValidation: pembuatValidasi,
    },
    ScriptApp: {
      getProjectTriggers: () => catatan.pemicu.slice(),
      deleteTrigger: (t) => { catatan.pemicu = catatan.pemicu.filter((x) => x !== t); },
      newTrigger(fungsi) {
        const p = { fungsi, getHandlerFunction: () => fungsi };
        const b = {
          forSpreadsheet: (s) => { assert.equal(s, ss); p.sumber = 'spreadsheet'; return b; },
          onFormSubmit: () => { p.jenis = 'onFormSubmit'; return b; },
          timeBased: () => { p.jenis = 'waktu'; return b; },
          everyHours: (n) => { assert.ok([1, 2, 4, 6, 8, 12].includes(n)); p.jam = n; return b; },
          create: () => { catatan.pemicu.push(p); return p; },
        };
        return b;
      },
    },
  };
  const ctx = vm.createContext(global);
  vm.runInContext(KODE_GS, ctx, { filename: 'Code.gs' });
  const VmDate = vm.runInContext('Date', ctx);

  // Sheet jawaban siap pakai (tanpa membuat form lewat skrip)
  let lembar = null;
  if (judul) {
    lembar = new Lembar(ss, 'Form Responses 1', judul, 'https://docs.google.com/forms/d/manual/edit');
    ss.lembar.push(lembar);
    const fm = new FormTiruan('manual', ss);
    fm.id = 'manual';
    formPerUrl.set(lembar.formUrl, fm);
  }
  return { ctx, ss, lembar, catatan, props: nilaiProp, VmDate };
}

const JUDUL_STANDAR = ['Timestamp', 'Email Address', 'Nama kegiatan', 'Pusat', 'Tanggal kegiatan',
  'Jenis kegiatan', 'Lokasi', 'Deskripsi singkat', 'Jumlah peserta', 'Link dokumentasi'];

let nomorKirim = 0;
function barisJawaban(L, isian = {}) {
  nomorKirim++;
  const d = {
    waktu: new L.VmDate(Date.UTC(2026, 9, 15, 2, 0, nomorKirim)),
    email: 'Staf.Creata@apps.ipb.ac.id',
    nama: `Pelatihan alat pengering ${nomorKirim}`,
    pusat: 'CREATA',
    tanggal: new L.VmDate(Date.UTC(2026, 9, 13, 17, 0, 0)), // tengah malam 14 Okt di Jakarta
    jenis: 'Pelatihan',
    lokasi: 'Kampus IPB Dramaga',
    deskripsi: 'Pelatihan untuk kelompok tani.',
    peserta: 25,
    link: 'https://drive.google.com/drive/folders/abc',
    ...isian,
  };
  return [d.waktu, d.email, d.nama, d.pusat, d.tanggal, d.jenis, d.lokasi, d.deskripsi, d.peserta, d.link];
}
function kirimForm(L, isian) {
  const baris = L.lembar.tambah(barisJawaban(L, isian));
  L.ctx.saatFormDikirim({ range: L.lembar.getRange(baris, 1, 1, L.lembar.getLastColumn()) });
  return baris;
}

// --------------------------------------------------------------------------
// Skenario
// --------------------------------------------------------------------------
let lulus = 0;
async function uji(nama, fn) {
  try {
    await fn();
    lulus++;
    console.log(`  ok  ${nama}`);
  } catch (err) {
    console.error(`  GAGAL  ${nama}\n        ${err.stack.split('\n').slice(0, 3).join('\n        ')}`);
    process.exitCode = 1;
  }
}

try {
  console.log('Persiapan');
  await uji('siapkanSemua membuat form, menghubungkan sheet, dan memasang pemicu', () => {
    const L = buatLingkungan();
    L.ctx.siapkanSemua();
    const f = L.catatan.form;
    assert.ok(f, 'form tidak dibuat');
    assert.deepEqual(f.items.map((i) => i.judul), JUDUL_STANDAR.slice(2));
    const [pusat, jenis] = f.getItems('LIST');
    assert.deepEqual(pusat.pilihan, ['Biotech Center', 'CREATA', 'Pusat Studi Sawit', 'PSSP', 'SBRC', 'BRAIN', 'LRI-TM']);
    assert.equal(jenis.pilihan.length, 8);
    assert.deepEqual(f.items.filter((i) => i.wajib).map((i) => i.judul),
      ['Nama kegiatan', 'Pusat', 'Tanggal kegiatan', 'Jenis kegiatan']);
    assert.equal(f.pengaturan.email, 'VERIFIED');
    assert.equal(f.pengaturan.login, true);
    assert.equal(f.pengaturan.edit, false);
    assert.equal(L.ss.getFormUrl(), f.getEditUrl());
    assert.deepEqual(L.catatan.pemicu.map((p) => `${p.fungsi}:${p.jenis}`).sort(),
      ['prosesSemuaTertunda:waktu', 'saatFormDikirim:onFormSubmit']);
    assert.ok(L.catatan.log.some((m) => m.includes(f.getPublishedUrl())), 'link form tidak dicatat di log');

    // Dijalankan ulang: form tidak dibuat dua kali, pemicu tidak berlipat
    L.catatan.form = null;
    L.ctx.siapkanSemua();
    assert.equal(L.catatan.form, null);
    assert.equal(L.catatan.pemicu.length, 2);

    // Kiriman pertama lewat form yang dibuat skrip langsung masuk
    L.lembar = L.ss.getSheets()[0];
    const baris = kirimForm(L);
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Masuk');
  });

  await uji('siapkanSemua berhenti dengan pesan jelas kalau token salah', () => {
    const L = buatLingkungan({ props: { TOKEN_FORM: 'salah' } });
    assert.throws(() => L.ctx.siapkanSemua(), /Koneksi ke Supabase gagal/);
    assert.ok(L.catatan.log.some((m) => m.includes('Token form tidak valid')));
    assert.equal(L.catatan.form, undefined);
  });

  console.log('\nKiriman form');
  const L = buatLingkungan({ judul: JUDUL_STANDAR, props: { EMAIL_ADMIN: 'admin.lri@apps.ipb.ac.id' } });
  let barisMasuk;
  let idMasuk;

  await uji('kiriman valid masuk dan kolom status terisi', () => {
    barisMasuk = kirimForm(L, { nama: 'Pelatihan alat pengering hasil panen', lokasi: '  Gedung CREATA ' });
    assert.equal(L.lembar.nilai(barisMasuk, 'Status'), 'Masuk');
    assert.equal(L.lembar.nilai(barisMasuk, 'Catatan'), '');
    idMasuk = L.lembar.nilai(barisMasuk, 'ID data');
    assert.ok(Number.isInteger(idMasuk) && idMasuk > 0, 'ID data: ' + idMasuk);
    assert.deepEqual(L.lembar.data[0].slice(-3), ['Status', 'Catatan', 'ID data']);

    const [row] = sqlDb(`select k.nama_kegiatan, p.kode, k.tanggal::text as tgl, k.diinput_oleh, k.jumlah_peserta,
                                k.lokasi, k.link_dokumentasi, k.sumber, k.dikirim_pada is not null as ada_waktu
                         from public.kegiatan k join public.pusat p on p.id = k.pusat_id where k.id = ${idMasuk}`);
    assert.deepEqual(row, {
      nama_kegiatan: 'Pelatihan alat pengering hasil panen', kode: 'CREATA', tgl: '2026-10-14',
      diinput_oleh: 'staf.creata@apps.ipb.ac.id', jumlah_peserta: 25, lokasi: 'Gedung CREATA',
      link_dokumentasi: 'https://drive.google.com/drive/folders/abc', sumber: 'form', ada_waktu: true,
    });
    assert.equal(L.catatan.surat.length, 0, 'tidak boleh ada email untuk kiriman yang masuk');
  });

  await uji('pemicu yang terpicu dua kali tidak mengirim ulang', () => {
    const sebelum = L.catatan.permintaan.length;
    L.ctx.saatFormDikirim({ range: L.lembar.getRange(barisMasuk, 1, 1, L.lembar.getLastColumn()) });
    assert.equal(L.catatan.permintaan.length, sebelum);
  });

  await uji('baris yang statusnya hilang dikirim ulang tanpa data ganda', () => {
    L.lembar.getRange(barisMasuk, L.lembar.data[0].indexOf('Status') + 1).setValue('');
    L.ctx.prosesSemuaTertunda();
    assert.equal(L.lembar.nilai(barisMasuk, 'Status'), 'Masuk');
    assert.equal(L.lembar.nilai(barisMasuk, 'ID data'), idMasuk);
    assert.equal(L.lembar.nilai(barisMasuk, 'Catatan'), 'Sudah tercatat sebelumnya.');
    const [{ n }] = sqlDb(`select count(*)::int as n from public.kegiatan where nama_kegiatan = 'Pelatihan alat pengering hasil panen'`);
    assert.equal(n, 1);
  });

  await uji('kiriman salah ditolak dan pengisi menerima email berisi alasan', () => {
    const baris = kirimForm(L, {
      nama: 'Seminar biotek', pusat: 'Biotech Center', email: 'peneliti@apps.ipb.ac.id',
      tanggal: new L.VmDate(Date.UTC(2028, 0, 9, 17)), peserta: '12,5',
    });
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Ditolak');
    const cat = L.lembar.nilai(baris, 'Catatan');
    assert.ok(cat.includes('lebih dari setahun ke depan'), cat);
    assert.ok(cat.includes('Jumlah peserta'), cat);
    assert.equal(L.lembar.nilai(baris, 'ID data'), '');

    assert.equal(L.catatan.surat.length, 1);
    const s = L.catatan.surat[0];
    assert.equal(s.to, 'peneliti@apps.ipb.ac.id');
    assert.equal(s.subject, 'Data kegiatan belum tersimpan: Seminar biotek');
    assert.equal(s.name, 'Database LRI');
    assert.equal(s.replyTo, 'admin.lri@apps.ipb.ac.id');
    assert.ok(s.body.includes('- Tanggal kegiatan lebih dari setahun ke depan'), s.body);
    assert.ok(s.body.includes('Tanggal       : 2028-01-10'), s.body);
    assert.ok(s.body.includes('https://docs.google.com/forms/d/e/manual/viewform'), s.body);
  });

  await uji('kemungkinan duplikat ditolak', () => {
    const baris = kirimForm(L, { nama: 'PELATIHAN  alat pengering hasil panen', email: 'staf.lain@apps.ipb.ac.id' });
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Ditolak');
    assert.ok(L.lembar.nilai(baris, 'Catatan').includes(`Kemungkinan duplikat`));
    assert.ok(L.lembar.nilai(baris, 'Catatan').includes(`ID ${idMasuk}`));
  });

  await uji('tanggal berupa teks dd/mm/yyyy tetap terbaca', () => {
    const baris = kirimForm(L, { nama: 'Kunjungan mitra industri', jenis: 'Kunjungan', tanggal: '9/10/2026' });
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Masuk');
    const [{ tgl }] = sqlDb(`select tanggal::text as tgl from public.kegiatan where id = ${L.lembar.nilai(baris, 'ID data')}`);
    assert.equal(tgl, '2026-10-09');
  });

  console.log('\nGangguan');
  await uji('token salah: tertunda, admin diperingatkan sekali sehari, lalu masuk setelah token diperbaiki', () => {
    L.props.TOKEN_FORM = 'token-lama-yang-sudah-diganti';
    const baris = kirimForm(L, { nama: 'Workshop rantai dingin', jenis: 'Workshop/FGD', email: 'a@apps.ipb.ac.id' });
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Tertunda');
    assert.ok(L.lembar.nilai(baris, 'Catatan').includes('Token form tidak valid'));
    const suratAwal = L.catatan.surat.length;

    L.ctx.prosesSemuaTertunda();
    L.ctx.prosesSemuaTertunda();
    const peringatan = L.catatan.surat.slice(suratAwal);
    assert.equal(peringatan.length, 1, 'peringatan admin harus sekali sehari');
    assert.equal(peringatan[0].to, 'admin.lri@apps.ipb.ac.id');
    assert.ok(peringatan[0].subject.includes('tertunda'));

    L.props.TOKEN_FORM = TOKEN;
    L.ctx.prosesSemuaTertunda();
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Masuk');
    assert.equal(L.lembar.nilai(baris, 'Catatan'), '');
  });

  await uji('server tidak bisa dihubungi: tertunda dengan penjelasan', () => {
    L.props.URL_FUNGSI = URL_MATI;
    const baris = kirimForm(L, { nama: 'Penelitian lapangan Jambi', jenis: 'Penelitian lapangan' });
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Tertunda');
    assert.ok(L.lembar.nilai(baris, 'Catatan').startsWith('Server tidak bisa dihubungi'));
    L.props.URL_FUNGSI = URL_FUNGSI;
    L.ctx.prosesSemuaTertunda();
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Masuk');
  });

  await uji('server membalas 500: tertunda dengan kode dan pesan', () => {
    L.catatan.paksa.push({ kode: 500, isi: { status: 'error', pesan: 'Terjadi kesalahan di server.' } });
    const baris = kirimForm(L, { nama: 'Seminar energi terbarukan', pusat: 'SBRC', jenis: 'Seminar/webinar' });
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Tertunda');
    assert.equal(L.lembar.nilai(baris, 'Catatan'),
      'Server membalas kode 500. Terjadi kesalahan di server. Akan dicoba ulang otomatis.');
    L.ctx.prosesSemuaTertunda();
    assert.equal(L.lembar.nilai(baris, 'Status'), 'Masuk');
  });

  await uji('pengaturan belum lengkap: tertunda tanpa memanggil server', () => {
    const M = buatLingkungan({ judul: JUDUL_STANDAR, props: { URL_FUNGSI: '' } });
    const baris = kirimForm(M);
    assert.equal(M.lembar.nilai(baris, 'Status'), 'Tertunda');
    assert.ok(M.lembar.nilai(baris, 'Catatan').includes('belum diisi'));
    assert.equal(M.catatan.permintaan.length, 0);
  });

  await uji('judul kolom berubah: tertunda dengan petunjuk untuk admin', () => {
    const judul = JUDUL_STANDAR.map((j) => (j === 'Pusat' ? 'Pusat studi' : j));
    const M = buatLingkungan({ judul });
    const baris = kirimForm(M);
    assert.equal(M.lembar.nilai(baris, 'Status'), 'Tertunda');
    assert.ok(M.lembar.nilai(baris, 'Catatan').includes('"Pusat"'));
    assert.equal(M.catatan.permintaan.length, 0);
    assert.equal(M.catatan.surat.length, 0, 'masalah pengaturan tidak boleh mengirim email ke staf');
  });

  await uji('form tanpa pengumpulan email: tertunda, bukan ditolak', () => {
    const M = buatLingkungan({ judul: JUDUL_STANDAR.filter((j) => j !== 'Email Address') });
    const baris = M.lembar.tambah(barisJawaban(M).filter((_, i) => i !== 1));
    M.ctx.saatFormDikirim({ range: M.lembar.getRange(baris, 1) });
    assert.equal(M.lembar.nilai(baris, 'Status'), 'Tertunda');
    assert.ok(M.lembar.nilai(baris, 'Catatan').includes('alamat email'));
  });

  console.log('\nLain-lain');
  await uji('zona waktu spreadsheet dipakai untuk tanggal (spreadsheet berzona Kuala Lumpur)', () => {
    const M = buatLingkungan({ judul: JUDUL_STANDAR, zona: 'Asia/Kuala_Lumpur' });
    // Tengah malam 20 Okt 2026 di Kuala Lumpur = 19 Okt 16:00 UTC = 19 Okt 23:00 di Jakarta
    const baris = kirimForm(M, { nama: 'Rapat koordinasi pusat', jenis: 'Rapat/koordinasi', pusat: 'PSSP',
      tanggal: new M.VmDate(Date.UTC(2026, 9, 19, 16)) });
    assert.equal(M.lembar.nilai(baris, 'Status'), 'Masuk');
    const [{ tgl }] = sqlDb(`select tanggal::text as tgl from public.kegiatan where id = ${M.lembar.nilai(baris, 'ID data')}`);
    assert.equal(tgl, '2026-10-20');
  });

  await uji('judul kolom email berbahasa Indonesia dikenali', () => {
    const M = buatLingkungan({ judul: JUDUL_STANDAR.map((j) => (j === 'Email Address' ? 'Alamat email' : j)) });
    const baris = kirimForm(M, { nama: 'Pengabdian desa mitra', jenis: 'Pengabdian masyarakat', pusat: 'Pusat Studi Sawit' });
    assert.equal(M.lembar.nilai(baris, 'Status'), 'Masuk');
  });

  await uji('coba ulang tanpa baris tertunda tetap mengirim ping (menjaga proyek aktif)', () => {
    const M = buatLingkungan({ judul: JUDUL_STANDAR });
    M.ctx.prosesSemuaTertunda();
    assert.deepEqual(M.catatan.permintaan.map((p) => p.isi.aksi), ['ping']);
  });

  await uji('perbaruiPilihanForm mengikuti perubahan di database', () => {
    sqlDb(`insert into public.jenis_kegiatan (nama, urutan) values ('Pameran', 8) returning id`);
    const M = buatLingkungan();
    M.ctx.siapkanSemua();
    sqlDb(`update public.pusat set aktif = false where kode = 'SAWIT' returning id`);
    M.ctx.perbaruiPilihanForm();
    const [pusat, jenis] = M.catatan.form.getItems('LIST');
    assert.ok(!pusat.pilihan.includes('Pusat Studi Sawit'));
    assert.ok(jenis.pilihan.includes('Pameran'));
    sqlDb(`update public.pusat set aktif = true where kode = 'SAWIT' returning id`);
  });

  await uji('ID kiriman stabil: 64 karakter heksadesimal dari waktu dan email', () => {
    const permintaanKirim = L.catatan.permintaan.filter((p) => p.isi.aksi === 'kirim');
    for (const p of permintaanKirim) assert.match(p.isi.data.id_kiriman, /^[0-9a-f]{64}$/);
    const ulang = permintaanKirim.filter((p) => p.isi.data.nama_kegiatan === 'Pelatihan alat pengering hasil panen');
    assert.equal(new Set(ulang.map((p) => p.isi.data.id_kiriman)).size, 1);
  });
} finally {
  server.kill();
}

console.log(`\n${lulus} uji lulus${process.exitCode ? ', ada yang GAGAL' : ''}.`);
