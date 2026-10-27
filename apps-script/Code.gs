/**
 * ==========================================================================
 * Prototype database LRI — Google Form kegiatan → Supabase
 * ==========================================================================
 * Skrip ini dipasang di Google Sheets yang menampung jawaban form
 * (menu Ekstensi → Apps Script). Setiap kali form dikirim, skrip:
 *   1. membaca baris jawaban yang baru masuk,
 *   2. mengirimnya ke Edge Function Supabase "terima-kegiatan",
 *   3. menulis hasilnya di kolom Status, Catatan, dan ID data,
 *   4. mengirim email ke pengisi kalau datanya ditolak.
 *
 * Script Properties (Setelan proyek → Properti skrip):
 *   URL_FUNGSI   wajib     https://<ref-proyek>.supabase.co/functions/v1/terima-kegiatan
 *   TOKEN_FORM   wajib     hasil: select private.buat_token_form('form-kegiatan-lri-tm');
 *   EMAIL_ADMIN  opsional  email admin yang menerima peringatan kalau ada masalah
 *   LINK_FORM    opsional  link form untuk email ke staf (biasanya terdeteksi otomatis)
 *
 * Fungsi yang bisa dijalankan manual dari editor:
 *   siapkanSemua()         sekali di awal: uji koneksi, buat form, pasang pemicu
 *   ujiKoneksi()           memeriksa URL_FUNGSI dan TOKEN_FORM
 *   perbaruiPilihanForm()  menyamakan pilihan Pusat dan Jenis di form dengan database
 *   prosesSemuaTertunda()  mengirim ulang baris yang belum masuk
 * ==========================================================================
 */

const PENGATURAN = {
  JUDUL_FORM: 'Input kegiatan LRI Teknologi Maju',
  NAMA_PENGIRIM: 'Database LRI',
  ZONA_WAKTU: 'Asia/Jakarta',

  // Judul pertanyaan di form. Harus sama persis dengan judul kolom di sheet.
  JUDUL: {
    nama_kegiatan: 'Nama kegiatan',
    pusat: 'Pusat',
    tanggal: 'Tanggal kegiatan',
    jenis: 'Jenis kegiatan',
    lokasi: 'Lokasi',
    deskripsi: 'Deskripsi singkat',
    jumlah_peserta: 'Jumlah peserta',
    link_dokumentasi: 'Link dokumentasi',
  },
  WAJIB: ['nama_kegiatan', 'pusat', 'tanggal', 'jenis'],

  // Judul kolom email bisa berbeda tergantung bahasa akun Google
  JUDUL_EMAIL: ['Email Address', 'Alamat email', 'Email'],

  // Kolom tambahan yang diisi skrip (dibuat otomatis kalau belum ada)
  KOLOM_STATUS: 'Status',
  KOLOM_CATATAN: 'Catatan',
  KOLOM_ID: 'ID data',

  // Kosongkan untuk mendeteksi sheet jawaban form secara otomatis
  NAMA_SHEET: '',

  JEDA_COBA_ULANG_JAM: 6,   // pilihan Google: 1, 2, 4, 6, 8, atau 12
  BATAS_PER_JALAN: 50,      // baris maksimal per sekali coba ulang
};

const STATUS = { MASUK: 'Masuk', DITOLAK: 'Ditolak', TERTUNDA: 'Tertunda' };


// ==========================================================================
// Fungsi yang dijalankan manual
// ==========================================================================

/** Jalankan sekali di awal. Aman dijalankan ulang. */
function siapkanSemua() {
  if (!ujiKoneksi()) {
    throw new Error('Koneksi ke Supabase gagal. Periksa URL_FUNGSI dan TOKEN_FORM, lalu jalankan lagi.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let form = cariFormTerhubung_(ss);
  if (form) {
    Logger.log('Form sudah terhubung ke spreadsheet ini, tidak dibuat ulang.');
    perbaruiPilihanForm();
  } else {
    form = buatForm_(ss);
    Logger.log('Form baru dibuat dan terhubung ke spreadsheet ini.');
  }
  pasangPemicu();
  Logger.log('Selesai. Link form untuk staf: ' + form.getPublishedUrl());
  Logger.log('Link untuk mengedit form: ' + form.getEditUrl());
}

/** Memeriksa apakah URL_FUNGSI dan TOKEN_FORM benar. */
function ujiKoneksi() {
  const jawab = panggilFungsi_({ aksi: 'ping' });
  if (jawab.kode === 200 && jawab.isi && jawab.isi.status === 'ok') {
    Logger.log('Koneksi berhasil: URL_FUNGSI dan TOKEN_FORM benar.');
    return true;
  }
  Logger.log('Koneksi gagal: ' + jelaskanGangguan_(jawab));
  return false;
}

/** Menyamakan pilihan dropdown Pusat dan Jenis kegiatan dengan isi database. */
function perbaruiPilihanForm() {
  const form = cariFormTerhubung_(SpreadsheetApp.getActiveSpreadsheet());
  if (!form) {
    throw new Error('Spreadsheet ini belum terhubung ke form. Jalankan siapkanSemua terlebih dulu.');
  }
  const pilihan = ambilPilihan_();
  const dropdown = form.getItems(FormApp.ItemType.LIST);
  aturPilihan_(dropdown, PENGATURAN.JUDUL.pusat, pilihan.pusat);
  aturPilihan_(dropdown, PENGATURAN.JUDUL.jenis, pilihan.jenis);
  Logger.log('Pilihan form diperbarui: ' + pilihan.pusat.length + ' pusat, ' +
    pilihan.jenis.length + ' jenis kegiatan.');
}

/** Memasang ulang pemicu: saat form dikirim, dan coba ulang berkala. */
function pasangPemicu() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const namaPemicu = ['saatFormDikirim', 'prosesSemuaTertunda'];
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return namaPemicu.indexOf(t.getHandlerFunction()) !== -1; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });

  ScriptApp.newTrigger('saatFormDikirim').forSpreadsheet(ss).onFormSubmit().create();
  ScriptApp.newTrigger('prosesSemuaTertunda').timeBased()
    .everyHours(PENGATURAN.JEDA_COBA_ULANG_JAM).create();
  Logger.log('Pemicu terpasang: saat form dikirim, dan coba ulang setiap ' +
    PENGATURAN.JEDA_COBA_ULANG_JAM + ' jam.');
}


// ==========================================================================
// Fungsi yang dijalankan oleh pemicu
// ==========================================================================

/** Pemicu "saat form dikirim". */
function saatFormDikirim(e) {
  const kunci = LockService.getScriptLock();
  if (!kunci.tryLock(60 * 1000)) {
    // Baris ini tetap kosong statusnya, jadi akan diproses saat coba ulang.
    console.warn('Ada proses lain yang sedang berjalan. Baris akan diproses saat coba ulang.');
    return;
  }
  try {
    if (!e || !e.range) {
      prosesTertunda_();
      return;
    }
    const sheet = e.range.getSheet();
    prosesBaris_(sheet, e.range.getRow(), siapkanKolom_(sheet));
  } finally {
    kunci.releaseLock();
  }
}

/** Pemicu berkala: kirim ulang baris yang belum masuk, sekaligus menjaga proyek tetap aktif. */
function prosesSemuaTertunda() {
  const kunci = LockService.getScriptLock();
  if (!kunci.tryLock(60 * 1000)) return;
  try {
    const hasil = prosesTertunda_();
    if (hasil.dikirim === 0) jagaProyekAktif_();
    if (hasil.tertunda > 0) {
      peringatkanAdmin_(
        'Ada ' + hasil.tertunda + ' kiriman form yang tertunda',
        'Kiriman ini belum masuk ke database.\n\nCatatan terakhir:\n' + hasil.catatanTerakhir +
        '\n\nBuka spreadsheet: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl());
    }
    Logger.log('Coba ulang selesai: ' + JSON.stringify(hasil));
  } finally {
    kunci.releaseLock();
  }
}


// ==========================================================================
// Pemrosesan baris
// ==========================================================================

function prosesTertunda_() {
  const hasil = { dikirim: 0, masuk: 0, ditolak: 0, tertunda: 0, catatanTerakhir: '' };

  ambilSheetJawaban_().forEach(function (sheet) {
    const kolom = siapkanKolom_(sheet);
    const barisTerakhir = sheet.getLastRow();
    if (barisTerakhir < 2) return;

    const status = sheet.getRange(2, kolom.status, barisTerakhir - 1, 1).getValues();
    for (let i = 0; i < status.length; i++) {
      const s = String(status[i][0]).trim();
      if (s === STATUS.MASUK || s === STATUS.DITOLAK) continue;
      if (hasil.dikirim >= PENGATURAN.BATAS_PER_JALAN) {
        hasil.tertunda++;
        continue;
      }
      const r = prosesBaris_(sheet, i + 2, kolom);
      if (!r) continue;
      hasil.dikirim++;
      if (r.status === STATUS.MASUK) hasil.masuk++;
      if (r.status === STATUS.DITOLAK) hasil.ditolak++;
      if (r.status === STATUS.TERTUNDA) {
        hasil.tertunda++;
        hasil.catatanTerakhir = r.catatan;
      }
    }
  });
  return hasil;
}

/**
 * Memproses satu baris jawaban. Mengembalikan { status, catatan },
 * atau null kalau baris kosong atau sudah selesai diproses.
 */
function prosesBaris_(sheet, baris, kolom) {
  const nilai = sheet.getRange(baris, 1, 1, sheet.getLastColumn()).getValues()[0];
  const statusLama = String(nilai[kolom.status - 1] || '').trim();
  if (statusLama === STATUS.MASUK || statusLama === STATUS.DITOLAK) return null;

  const waktu = nilai[0];
  if (!(waktu instanceof Date)) return null; // baris kosong

  if (kolom.hilang.length) {
    return tulisHasil_(sheet, baris, kolom, STATUS.TERTUNDA,
      'Kolom berikut tidak ditemukan di sheet: ' + kolom.hilang.join(', ') +
      '. Admin perlu menyesuaikan PENGATURAN di skrip atau judul pertanyaan di form.', '');
  }

  const zona = sheet.getParent().getSpreadsheetTimeZone();
  const ambil = function (kunci) {
    return kolom.isian[kunci] ? nilai[kolom.isian[kunci] - 1] : '';
  };
  const email = teks_(nilai[kolom.email - 1], zona).toLowerCase();

  const data = {
    id_kiriman: buatIdKiriman_(waktu, email),
    email_pengisi: email,
    waktu_kirim: waktu.toISOString(),
    nama_kegiatan: teks_(ambil('nama_kegiatan'), zona),
    pusat: teks_(ambil('pusat'), zona),
    tanggal: keTanggalIso_(ambil('tanggal'), zona),
    jenis: teks_(ambil('jenis'), zona),
    lokasi: teks_(ambil('lokasi'), zona),
    deskripsi: teks_(ambil('deskripsi'), zona),
    jumlah_peserta: teks_(ambil('jumlah_peserta'), zona),
    link_dokumentasi: teks_(ambil('link_dokumentasi'), zona),
  };

  const jawab = panggilFungsi_({ aksi: 'kirim', data: data });
  const isi = jawab.isi || {};

  if (jawab.kode === 200 && isi.status === 'masuk') {
    return tulisHasil_(sheet, baris, kolom, STATUS.MASUK, isi.catatan || '', isi.id);
  }
  if (jawab.kode === 200 && isi.status === 'ditolak') {
    const alasan = Array.isArray(isi.alasan) && isi.alasan.length
      ? isi.alasan : ['Data tidak lolos pemeriksaan.'];
    const hasil = tulisHasil_(sheet, baris, kolom, STATUS.DITOLAK, alasan.join(' '), '');
    kirimEmailDitolak_(email, data, alasan, sheet);
    return hasil;
  }
  return tulisHasil_(sheet, baris, kolom, STATUS.TERTUNDA, jelaskanGangguan_(jawab), '');
}

function tulisHasil_(sheet, baris, kolom, status, catatan, id) {
  sheet.getRange(baris, kolom.status).setValue(status);
  sheet.getRange(baris, kolom.catatan).setValue(catatan);
  sheet.getRange(baris, kolom.id).setValue(id === undefined || id === null ? '' : id);
  return { status: status, catatan: catatan };
}

/**
 * Mencari posisi kolom berdasarkan judul di baris pertama, dan membuat
 * kolom Status, Catatan, dan ID data kalau belum ada.
 */
function siapkanKolom_(sheet) {
  const lebar = Math.max(sheet.getLastColumn(), 1);
  const judul = sheet.getRange(1, 1, 1, lebar).getValues()[0]
    .map(function (v) { return String(v).trim().toLowerCase(); });

  const cari = function (nama) {
    const i = judul.indexOf(String(nama).trim().toLowerCase());
    return i === -1 ? null : i + 1;
  };
  const tambah = function (nama) {
    const posisi = judul.length + 1;
    sheet.getRange(1, posisi).setValue(nama).setFontWeight('bold');
    judul.push(nama.toLowerCase());
    return posisi;
  };

  const kolom = { isian: {}, hilang: [] };
  Object.keys(PENGATURAN.JUDUL).forEach(function (kunci) {
    const posisi = cari(PENGATURAN.JUDUL[kunci]);
    kolom.isian[kunci] = posisi;
    if (!posisi && PENGATURAN.WAJIB.indexOf(kunci) !== -1) {
      kolom.hilang.push('"' + PENGATURAN.JUDUL[kunci] + '"');
    }
  });

  kolom.email = null;
  for (let i = 0; i < PENGATURAN.JUDUL_EMAIL.length && !kolom.email; i++) {
    kolom.email = cari(PENGATURAN.JUDUL_EMAIL[i]);
  }
  if (!kolom.email) kolom.hilang.push('alamat email (aktifkan pengumpulan email di form)');

  kolom.status = cari(PENGATURAN.KOLOM_STATUS) || tambah(PENGATURAN.KOLOM_STATUS);
  kolom.catatan = cari(PENGATURAN.KOLOM_CATATAN) || tambah(PENGATURAN.KOLOM_CATATAN);
  kolom.id = cari(PENGATURAN.KOLOM_ID) || tambah(PENGATURAN.KOLOM_ID);
  return kolom;
}

function ambilSheetJawaban_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (PENGATURAN.NAMA_SHEET) {
    const sheet = ss.getSheetByName(PENGATURAN.NAMA_SHEET);
    return sheet ? [sheet] : [];
  }
  return ss.getSheets().filter(function (s) { return !!s.getFormUrl(); });
}


// ==========================================================================
// Komunikasi dengan Supabase
// ==========================================================================

/** Mengembalikan { kode, isi, galat }. kode 0 = tidak terhubung, -1 = pengaturan belum lengkap. */
function panggilFungsi_(permintaan) {
  const prop = PropertiesService.getScriptProperties();
  const url = String(prop.getProperty('URL_FUNGSI') || '').trim();
  const token = String(prop.getProperty('TOKEN_FORM') || '').trim();
  if (!url || !token) {
    return { kode: -1, isi: null, galat: 'URL_FUNGSI atau TOKEN_FORM belum diisi di Properti skrip.' };
  }
  try {
    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-form-token': token },
      payload: JSON.stringify(permintaan),
      muteHttpExceptions: true,
    });
    let isi = null;
    try {
      isi = JSON.parse(res.getContentText());
    } catch (err) {
      isi = null;
    }
    return { kode: res.getResponseCode(), isi: isi, galat: '' };
  } catch (err) {
    return { kode: 0, isi: null, galat: String(err && err.message ? err.message : err) };
  }
}

function jelaskanGangguan_(jawab) {
  if (jawab.kode === -1) return jawab.galat;
  if (jawab.kode === 0) {
    return 'Server tidak bisa dihubungi (' + jawab.galat + '). Akan dicoba ulang otomatis.';
  }
  if (jawab.kode === 401) {
    return 'Token form tidak valid atau sudah dinonaktifkan. Admin perlu memperbarui TOKEN_FORM.';
  }
  const pesan = jawab.isi && jawab.isi.pesan ? ' ' + jawab.isi.pesan : '';
  return 'Server membalas kode ' + jawab.kode + '.' + pesan + ' Akan dicoba ulang otomatis.';
}

function ambilPilihan_() {
  const jawab = panggilFungsi_({ aksi: 'daftar' });
  const isi = jawab.isi;
  if (jawab.kode !== 200 || !isi || isi.status !== 'ok') {
    throw new Error('Gagal mengambil daftar pusat dan jenis kegiatan: ' + jelaskanGangguan_(jawab));
  }
  if (!isi.pusat || !isi.pusat.length || !isi.jenis || !isi.jenis.length) {
    throw new Error('Daftar pusat atau jenis kegiatan di database masih kosong.');
  }
  return isi;
}

/** Ping ringan supaya proyek Supabase gratis tidak dijeda karena tidak ada aktivitas. */
function jagaProyekAktif_() {
  const jawab = panggilFungsi_({ aksi: 'ping' });
  if (jawab.kode === 200 && jawab.isi && jawab.isi.status === 'ok') return;
  peringatkanAdmin_('Supabase tidak bisa dihubungi',
    'Pemeriksaan rutin gagal: ' + jelaskanGangguan_(jawab) +
    '\n\nKalau proyek Supabase sedang dijeda, pulihkan dari dashboard Supabase.');
}


// ==========================================================================
// Form
// ==========================================================================

function cariFormTerhubung_(ss) {
  const url = ss.getFormUrl();
  return url ? FormApp.openByUrl(url) : null;
}

function buatForm_(ss) {
  const pilihan = ambilPilihan_();
  const J = PENGATURAN.JUDUL;
  const form = FormApp.create(PENGATURAN.JUDUL_FORM);

  form.setDescription('Isi satu form untuk setiap kegiatan. Data diperiksa otomatis; ' +
    'kalau ada yang perlu diperbaiki, Anda akan menerima email.');
  form.setConfirmationMessage('Terima kasih. Data Anda sedang diperiksa. ' +
    'Kalau ada yang perlu diperbaiki, Anda akan menerima email.');
  aturPengumpulanEmail_(form);
  try {
    form.setRequireLogin(true); // hanya akun di domain yang sama (misalnya akun IPB)
  } catch (err) {
    Logger.log('Batasan login domain tidak bisa diatur (akun bukan Google Workspace): ' + err);
  }
  form.setAllowResponseEdits(false);

  form.addTextItem().setTitle(J.nama_kegiatan).setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .setHelpText('Maksimal 300 karakter.')
      .requireTextLengthLessThanOrEqualTo(300).build());
  form.addListItem().setTitle(J.pusat).setChoiceValues(pilihan.pusat).setRequired(true);
  form.addDateItem().setTitle(J.tanggal).setRequired(true);
  form.addListItem().setTitle(J.jenis).setChoiceValues(pilihan.jenis).setRequired(true);
  form.addTextItem().setTitle(J.lokasi)
    .setValidation(FormApp.createTextValidation()
      .setHelpText('Maksimal 200 karakter.')
      .requireTextLengthLessThanOrEqualTo(200).build());
  form.addParagraphTextItem().setTitle(J.deskripsi)
    .setValidation(FormApp.createParagraphTextValidation()
      .setHelpText('Maksimal 3.000 karakter.')
      .requireTextLengthLessThanOrEqualTo(3000).build());
  form.addTextItem().setTitle(J.jumlah_peserta)
    .setValidation(FormApp.createTextValidation()
      .setHelpText('Isi dengan angka bulat, misalnya 25.')
      .requireWholeNumber().build());
  form.addTextItem().setTitle(J.link_dokumentasi)
    .setHelpText('Link folder dokumentasi kegiatan di Shared Drive LRI.')
    .setValidation(FormApp.createTextValidation()
      .setHelpText('Isi dengan link lengkap yang diawali https://')
      .requireTextIsUrl().build());

  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  return form;
}

function aturPengumpulanEmail_(form) {
  try {
    if (typeof form.setEmailCollectionType === 'function' && FormApp.EmailCollectionType) {
      form.setEmailCollectionType(FormApp.EmailCollectionType.VERIFIED);
      return;
    }
  } catch (err) {
    Logger.log('setEmailCollectionType tidak tersedia, memakai setCollectEmail: ' + err);
  }
  form.setCollectEmail(true);
}

function aturPilihan_(dropdown, judul, nilai) {
  const target = String(judul).trim().toLowerCase();
  const item = dropdown.filter(function (it) {
    return String(it.getTitle()).trim().toLowerCase() === target;
  })[0];
  if (!item) throw new Error('Pertanyaan dropdown "' + judul + '" tidak ditemukan di form.');
  item.asListItem().setChoiceValues(nilai);
}

let cacheLinkForm_ = null;
function linkForm_(sheet) {
  if (cacheLinkForm_ !== null) return cacheLinkForm_;
  cacheLinkForm_ = String(PropertiesService.getScriptProperties().getProperty('LINK_FORM') || '').trim();
  if (!cacheLinkForm_) {
    try {
      const url = sheet.getFormUrl();
      if (url) cacheLinkForm_ = FormApp.openByUrl(url).getPublishedUrl();
    } catch (err) {
      cacheLinkForm_ = '';
    }
  }
  return cacheLinkForm_;
}


// ==========================================================================
// Email
// ==========================================================================

function kirimEmailDitolak_(email, data, alasan, sheet) {
  if (!email) return;
  const link = linkForm_(sheet);
  const isi = [
    'Halo,',
    '',
    'Data kegiatan yang Anda kirim lewat form belum bisa disimpan ke database LRI karena:',
    '',
    alasan.map(function (a) { return '- ' + a; }).join('\n'),
    '',
    'Data yang Anda kirim:',
    '  Nama kegiatan : ' + (data.nama_kegiatan || '-'),
    '  Pusat         : ' + (data.pusat || '-'),
    '  Tanggal       : ' + (data.tanggal || '-'),
    '  Jenis         : ' + (data.jenis || '-'),
    '',
    link
      ? 'Silakan perbaiki lalu kirim ulang lewat form berikut:\n' + link
      : 'Silakan perbaiki lalu kirim ulang lewat form yang sama.',
    '',
    'Email ini dikirim otomatis. Kalau ada pertanyaan, hubungi admin data LRI.',
  ].join('\n');

  const opsi = {
    to: email,
    subject: 'Data kegiatan belum tersimpan: ' + (data.nama_kegiatan || 'tanpa nama'),
    body: isi,
    name: PENGATURAN.NAMA_PENGIRIM,
  };
  const admin = emailAdmin_();
  if (admin) opsi.replyTo = admin;

  try {
    MailApp.sendEmail(opsi);
  } catch (err) {
    console.error('Gagal mengirim email ke ' + email + ': ' + err);
  }
}

/** Mengirim peringatan ke EMAIL_ADMIN, paling banyak sekali sehari. */
function peringatkanAdmin_(judul, isi) {
  const admin = emailAdmin_();
  if (!admin) {
    console.warn(judul + ': ' + isi);
    return;
  }
  const prop = PropertiesService.getScriptProperties();
  const hariIni = Utilities.formatDate(new Date(), PENGATURAN.ZONA_WAKTU, 'yyyy-MM-dd');
  if (prop.getProperty('PERINGATAN_TERAKHIR') === hariIni) return;
  try {
    MailApp.sendEmail({ to: admin, subject: '[Database LRI] ' + judul, body: isi, name: PENGATURAN.NAMA_PENGIRIM });
    prop.setProperty('PERINGATAN_TERAKHIR', hariIni);
  } catch (err) {
    console.error('Gagal mengirim peringatan ke admin: ' + err);
  }
}

function emailAdmin_() {
  return String(PropertiesService.getScriptProperties().getProperty('EMAIL_ADMIN') || '').trim();
}


// ==========================================================================
// Bantuan
// ==========================================================================

function teks_(nilai, zona) {
  if (nilai === null || nilai === undefined) return '';
  if (nilai instanceof Date) return Utilities.formatDate(nilai, zona, 'yyyy-MM-dd');
  return String(nilai).trim();
}

/** Mengubah isian tanggal menjadi YYYY-MM-DD memakai zona waktu spreadsheet. */
function keTanggalIso_(nilai, zona) {
  if (nilai instanceof Date) return Utilities.formatDate(nilai, zona, 'yyyy-MM-dd');
  const s = teks_(nilai, zona);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return m[1] + '-' + dua_(m[2]) + '-' + dua_(m[3]);
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); // dd/mm/yyyy
  if (m) return m[3] + '-' + dua_(m[2]) + '-' + dua_(m[1]);
  return s;
}

function dua_(angka) {
  return ('0' + angka).slice(-2);
}

/** Kunci unik kiriman: SHA-256 dari waktu kirim dan email pengisi. */
function buatIdKiriman_(waktu, email) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, waktu.toISOString() + '|' + email, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
