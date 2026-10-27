/**
 * ==========================================================================
 * Prototype database LRI — Google Sheet daftar peneliti → Supabase
 * ==========================================================================
 * Skrip ini dipasang di Google Sheet "Peneliti LRI-TM" (menu Ekstensi →
 * Apps Script). Skrip menambahkan menu "Database LRI" di Sheet:
 *   Kirim ke database   mengirim semua baris ke Edge Function "terima-peneliti",
 *                       lalu menulis hasil tiap baris di kolom Status
 *   Uji koneksi         memeriksa alamat fungsi dan token
 *   Atur koneksi        mengisi Properti skrip di bawah lewat kotak isian
 *
 * Script Properties (Setelan proyek → Properti skrip):
 *   URL_FUNGSI_PENELITI  https://<ref-proyek>.supabase.co/functions/v1/terima-peneliti
 *   TOKEN_PENELITI       hasil: select private.buat_token('sheet-peneliti-lri-tm', 'peneliti');
 *   PERIODE              tahun keanggotaan yang dikirim, misalnya 2026
 *
 * Aturan kolom Aktif:
 *   Ya (atau kosong)  peneliti dicatat di unit itu untuk PERIODE
 *   Tidak             peneliti dikeluarkan dari unit itu untuk PERIODE
 * Data tidak dikirim otomatis saat diketik: tekan "Kirim ke database"
 * setelah isian diperiksa, karena hasilnya langsung tampil di dashboard publik.
 * ==========================================================================
 */

const PENGATURAN_PENELITI = {
  NAMA_SHEET: 'Peneliti',     // kalau tidak ada, sheet pertama yang dipakai
  ZONA_WAKTU: 'Asia/Jakarta',
  JUDUL: {
    nama: 'Nama (sesuai data)',
    unit: 'Pusat Studi',
    kategori: 'Kategori',
    scopus: 'Link Scopus',
    scholar: 'Link Google Scholar',
    aktif: 'Aktif',
    status: 'Status',
  },
  WAJIB: ['nama', 'unit', 'status'],
};

const LABEL_STATUS_PENELITI = {
  baru: 'Baru',
  diperbarui: 'Diperbarui',
  sesuai: 'Sesuai',
  dikeluarkan: 'Dikeluarkan',
  dilewati: 'Dilewati',
};


// ==========================================================================
// Menu
// ==========================================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Database LRI')
    .addItem('Kirim ke database', 'kirimKeDatabase')
    .addItem('Uji koneksi', 'ujiKoneksiPeneliti')
    .addSeparator()
    .addItem('Atur koneksi', 'aturKoneksiPeneliti')
    .addToUi();
}

/** Mengisi Properti skrip lewat kotak isian. Isian kosong = nilai lama dipertahankan. */
function aturKoneksiPeneliti() {
  const ui = SpreadsheetApp.getUi();
  const prop = PropertiesService.getScriptProperties();
  const isian = [
    ['URL_FUNGSI_PENELITI', 'Alamat Edge Function terima-peneliti', false],
    ['TOKEN_PENELITI', 'Token Sheet peneliti (dari admin database)', true],
    ['PERIODE', 'Periode keanggotaan (tahun), misalnya 2026', false],
  ];
  for (let i = 0; i < isian.length; i++) {
    const kunci = isian[i][0];
    const lama = String(prop.getProperty(kunci) || '');
    const tampil = !lama ? '(belum diisi)' : (isian[i][2] ? '(sudah tersimpan)' : lama);
    const jawab = ui.prompt('Atur koneksi', isian[i][1] + '\nSekarang: ' + tampil +
      '\nKosongkan untuk mempertahankan nilai sekarang.', ui.ButtonSet.OK_CANCEL);
    if (jawab.getSelectedButton() !== ui.Button.OK) return;
    const baru = String(jawab.getResponseText() || '').trim();
    if (!baru) continue;
    if (kunci === 'PERIODE' && !/^20\d\d$/.test(baru)) {
      ui.alert('Periode harus berupa tahun, misalnya 2026. Periode tidak diubah.');
      continue;
    }
    prop.setProperty(kunci, baru);
  }
  ui.alert('Pengaturan tersimpan. Jalankan "Uji koneksi" untuk memeriksanya.');
}

function ujiKoneksiPeneliti() {
  const jawab = panggilFungsiPeneliti_({ aksi: 'ping' });
  const ok = jawab.kode === 200 && jawab.isi && jawab.isi.status === 'ok';
  SpreadsheetApp.getUi().alert(ok
    ? 'Koneksi ke database berhasil.'
    : 'Koneksi gagal: ' + jelaskanGangguanPeneliti_(jawab));
  return ok;
}


// ==========================================================================
// Kirim ke database
// ==========================================================================

function kirimKeDatabase() {
  const ui = SpreadsheetApp.getUi();
  const periode = Number(PropertiesService.getScriptProperties().getProperty('PERIODE'));
  if (!periode) {
    ui.alert('PERIODE belum diatur. Buka menu Database LRI → Atur koneksi.');
    return null;
  }

  const lembar = ambilLembarPeneliti_();
  const nKolom = lembar.getLastColumn();
  const nBaris = lembar.getLastRow();
  if (nBaris < 2) {
    ui.alert('Belum ada data peneliti di sheet "' + lembar.getName() + '".');
    return null;
  }
  const judul = lembar.getRange(1, 1, 1, nKolom).getValues()[0];
  const kolom = cariKolomPeneliti_(judul);
  const hilang = PENGATURAN_PENELITI.WAJIB.filter(function (k) { return kolom[k] === -1; });
  if (hilang.length) {
    ui.alert('Kolom berikut tidak ditemukan di baris judul: ' + hilang.map(function (k) {
      return '"' + PENGATURAN_PENELITI.JUDUL[k] + '"';
    }).join(', ') + '. Kembalikan judul kolomnya.');
    return null;
  }

  const rentang = lembar.getRange(2, 1, nBaris - 1, nKolom);
  const nilai = rentang.getValues();
  const teksKaya = rentang.getRichTextValues();
  const baris = [];
  for (let i = 0; i < nilai.length; i++) {
    const row = nilai[i];
    const ambil = function (k) { return kolom[k] === -1 ? '' : String(row[kolom[k]] || '').trim(); };
    const isi = ['nama', 'unit', 'kategori', 'scopus', 'scholar'].some(function (k) { return ambil(k) !== ''; });
    if (!isi) continue;   // baris kosong
    baris.push({
      baris: i + 2,
      nama: ambil('nama'),
      unit: ambil('unit'),
      kategori: ambil('kategori'),
      scopus: tautanSel_(ambil('scopus'), kolom.scopus === -1 ? null : teksKaya[i][kolom.scopus]),
      scholar: tautanSel_(ambil('scholar'), kolom.scholar === -1 ? null : teksKaya[i][kolom.scholar]),
      aktif: ambil('aktif'),
    });
  }
  if (!baris.length) {
    ui.alert('Belum ada data peneliti di sheet "' + lembar.getName() + '".');
    return null;
  }

  const lanjut = ui.alert('Kirim ke database',
    'Kirim ' + baris.length + ' baris untuk periode ' + periode + '?\n' +
    'Hasilnya langsung tampil di dashboard LRI.', ui.ButtonSet.YES_NO);
  if (lanjut !== ui.Button.YES) return null;

  const jawab = panggilFungsiPeneliti_({ aksi: 'kirim', periode: periode, baris: baris });
  const isi = jawab.isi;
  if (jawab.kode !== 200 || !isi || isi.status !== 'ok' || !isi.hasil) {
    ui.alert('Data belum terkirim: ' + jelaskanGangguanPeneliti_(jawab));
    return null;
  }

  // Tulis kolom Status sekaligus; baris yang tidak dikirim (kosong) dibiarkan
  const waktu = Utilities.formatDate(new Date(), PENGATURAN_PENELITI.ZONA_WAKTU, 'dd/MM/yyyy HH:mm');
  const kolomStatus = nilai.map(function (row) { return [row[kolom.status]]; });
  isi.hasil.forEach(function (h) {
    const label = LABEL_STATUS_PENELITI[h.status] || h.status;
    kolomStatus[h.baris - 2] = [label + ' — ' + h.pesan + ' (' + waktu + ')'];
  });
  lembar.getRange(2, kolom.status + 1, kolomStatus.length, 1).setValues(kolomStatus);

  const j = isi.jumlah || {};
  let ringkasan = 'Selesai untuk periode ' + isi.periode + ': ' +
    (j.baru || 0) + ' baru, ' + (j.diperbarui || 0) + ' diperbarui, ' +
    (j.sesuai || 0) + ' sudah sesuai, ' + (j.dikeluarkan || 0) + ' dikeluarkan, ' +
    (j.dilewati || 0) + ' dilewati. Lihat kolom Status.';
  if (j.baru) {
    ringkasan += '\n\nPublikasi dan metrik peneliti baru tampil setelah pengambilan Scopus berikutnya.';
  }
  ui.alert(ringkasan);
  return isi;
}


// ==========================================================================
// Bantuan
// ==========================================================================

function ambilLembarPeneliti_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(PENGATURAN_PENELITI.NAMA_SHEET) || ss.getSheets()[0];
}

/** Posisi (mulai 0) tiap kolom menurut judulnya; -1 kalau tidak ada. */
function cariKolomPeneliti_(judul) {
  const normal = judul.map(function (j) { return String(j || '').trim().toLowerCase(); });
  const kolom = {};
  Object.keys(PENGATURAN_PENELITI.JUDUL).forEach(function (k) {
    kolom[k] = normal.indexOf(PENGATURAN_PENELITI.JUDUL[k].toLowerCase());
  });
  return kolom;
}

/** Isi sel kalau berupa tautan, atau alamat hyperlink-nya kalau sel hanya berisi teks. */
function tautanSel_(teks, kaya) {
  if (/^https?:\/\//i.test(teks)) return teks;
  const url = kaya && kaya.getLinkUrl ? kaya.getLinkUrl() : null;
  return url || teks;
}

/** Mengembalikan { kode, isi, galat }. kode 0 = tidak terhubung, -1 = pengaturan belum lengkap. */
function panggilFungsiPeneliti_(permintaan) {
  const prop = PropertiesService.getScriptProperties();
  const url = String(prop.getProperty('URL_FUNGSI_PENELITI') || '').trim();
  const token = String(prop.getProperty('TOKEN_PENELITI') || '').trim();
  if (!url || !token) {
    return { kode: -1, isi: null, galat: 'Alamat fungsi atau token belum diatur. Buka menu Database LRI → Atur koneksi.' };
  }
  try {
    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-token': token },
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

function jelaskanGangguanPeneliti_(jawab) {
  if (jawab.kode === -1) return jawab.galat;
  if (jawab.kode === 0) return 'Server tidak bisa dihubungi (' + jawab.galat + '). Coba lagi beberapa saat lagi.';
  if (jawab.kode === 401) return 'Token tidak valid atau sudah dinonaktifkan. Minta token baru ke admin database.';
  const pesan = jawab.isi && jawab.isi.pesan ? ' ' + jawab.isi.pesan : '';
  return 'Server membalas kode ' + jawab.kode + '.' + pesan;
}
