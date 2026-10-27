/**
 * ==========================================================================
 * Prototype database LRI — Rekap Input LRI-TM → Supabase
 * ==========================================================================
 * Skrip ini dipasang di proyek Apps Script TERPISAH milik admin
 * (script.google.com → Proyek baru), bukan di sheet Rekap Input LRI-TM.
 * Editor sheet Rekap bisa membuka Apps Script milik sheet itu, jadi token
 * tidak boleh disimpan di sana.
 *
 * Skrip membaca sheet Rekap lewat ID-nya, lalu mengirim ke Edge Function
 * "terima-rekap":
 *   - agg_indikator: kode, indikator, kategori, satuan, periode, target, urutan
 *   - 11 lembar rincian: baris yang kolom C-nya terisi, sama dengan aturan
 *     rekap di sheet. Kolom NIP/NIDN tidak pernah dibaca.
 * Isi database untuk tiap lembar disamakan persis dengan sheet. Kalau jumlah
 * baris suatu lembar turun lebih dari separuh, kiriman ditolak (pengaman);
 * jalankan kirimRekapPaksa() kalau penurunan itu memang benar.
 *
 * Fungsi (di editor: pilih nama fungsi di bilah atas, lalu klik Jalankan):
 *   kirimRekap()          kirim sekarang; hasilnya di Log eksekusi
 *   kirimRekapPaksa()     kirim walaupun jumlah baris turun drastis
 *   ujiKoneksiRekap()     memeriksa alamat fungsi dan token
 *   pasangPemicuRekap()   kirim otomatis tiap malam sekitar pukul 01.00
 *   hapusPemicuRekap()    menghentikan pengiriman otomatis
 * Kalau pengiriman gagal, pemilik skrip menerima email.
 *
 * Script Properties (Setelan proyek → Properti skrip):
 *   ID_REKAP          ID sheet Rekap (bagian URL di antara /d/ dan /edit)
 *   URL_FUNGSI_REKAP  https://<ref-proyek>.supabase.co/functions/v1/terima-rekap
 *   TOKEN_REKAP       hasil: select private.buat_token('rekap-input-lri-tm', 'rekap');
 * ==========================================================================
 */

const PENGATURAN_REKAP = {
  BARIS_JUDUL: 4,              // baris judul kolom di lembar rincian
  KOLOM_UTAMA: 3,              // kolom C: baris dihitung kalau kolom ini terisi
  LEMBAR_INDIKATOR: 'agg_indikator',
  LEMBAR: {
    '1. Kerjasama Nasional': 'kerjasama_nasional',
    '2. Kerjasama Internasional': 'kerjasama_internasional',
    '3. Dana Kerjasama': 'dana_kerjasama',
    '4. Desa Mitra': 'desa_mitra',
    '5. Partisipasi Int': 'partisipasi_internasional',
    '6. Dosen Terlibat': 'dosen_terlibat',
    '7. Publikasi Internasional': 'publikasi_internasional',
    '8. Publikasi SINTA': 'publikasi_sinta',
    '9. Paten HKI': 'paten_hki',
    '10. Postdoc Mhs': 'postdoc_mahasiswa',
    '11. Hasil Riset Dimanfaatkan': 'hasil_riset',
  },
  // Kolom yang dipakai aturan hitung di database; kalau hilang, pengiriman dibatalkan
  KOLOM_WAJIB: {
    dana_kerjasama: ['jumlah_dana_dalam_rupiah_penuh'],
    publikasi_internasional: ['top_tier', 'q_ranking', 'kolaborasi_internasional'],
  },
  JAM_PEMICU: 1,
  FUNGSI_PEMICU: 'kirimRekapTerjadwal',
};


// ==========================================================================
// Fungsi yang dijalankan admin atau pemicu
// ==========================================================================

function kirimRekap() {
  return jalankanKirimRekap_(false);
}

function kirimRekapPaksa() {
  return jalankanKirimRekap_(true);
}

function kirimRekapTerjadwal() {
  return jalankanKirimRekap_(false);
}

function ujiKoneksiRekap() {
  const jawab = panggilFungsiRekap_({ aksi: 'ping' });
  const ok = jawab.kode === 200 && jawab.isi && jawab.isi.status === 'ok';
  Logger.log(ok ? 'Koneksi ke database berhasil.' : 'Koneksi gagal: ' + jelaskanGangguanRekap_(jawab));
  return ok;
}

function pasangPemicuRekap() {
  hapusPemicuRekap();
  ScriptApp.newTrigger(PENGATURAN_REKAP.FUNGSI_PEMICU)
    .timeBased()
    .everyDays(1)
    .atHour(PENGATURAN_REKAP.JAM_PEMICU)
    .create();
  Logger.log('Pengiriman otomatis terpasang: tiap hari sekitar pukul ' + PENGATURAN_REKAP.JAM_PEMICU + '.00.');
}

function hapusPemicuRekap() {
  let n = 0;
  ScriptApp.getProjectTriggers().forEach(function (p) {
    if (p.getHandlerFunction() === PENGATURAN_REKAP.FUNGSI_PEMICU) {
      ScriptApp.deleteTrigger(p);
      n++;
    }
  });
  return n;
}


// ==========================================================================
// Kirim
// ==========================================================================

/** Mengembalikan hasil dari database, atau null kalau gagal (pemilik skrip menerima email). */
function jalankanKirimRekap_(paksa) {
  let hasil;
  try {
    hasil = kirimRekap_(paksa);
  } catch (err) {
    const pesan = String(err && err.message ? err.message : err);
    Logger.log('Rekap belum terkirim: ' + pesan);
    laporGagalRekap_(pesan);
    return null;
  }
  const ringkasan = ringkasHasilRekap_(hasil);
  Logger.log(ringkasan);
  PropertiesService.getScriptProperties().setProperty('HASIL_TERAKHIR',
    new Date().toISOString() + ' ' + ringkasan.split('\n')[0]);
  return hasil;
}

function kirimRekap_(paksa) {
  const idRekap = String(PropertiesService.getScriptProperties().getProperty('ID_REKAP') || '').trim();
  if (!idRekap) {
    throw new Error('ID_REKAP belum diisi di Properti skrip.');
  }
  const ss = SpreadsheetApp.openById(idRekap);
  const zona = ss.getSpreadsheetTimeZone();

  const lembar = {};
  Object.keys(PENGATURAN_REKAP.LEMBAR).forEach(function (nama) {
    const kunci = PENGATURAN_REKAP.LEMBAR[nama];
    lembar[kunci] = bacaLembarRekap_(ss, nama, kunci, zona);
  });
  const indikator = bacaIndikatorRekap_(ss);

  const jawab = panggilFungsiRekap_({ aksi: 'kirim', paksa: paksa === true, indikator: indikator, lembar: lembar });
  const isi = jawab.isi;
  if (jawab.kode === 200 && isi && isi.status === 'ditolak') {
    throw new Error(isi.pesan + ' Jalankan kirimRekapPaksa() kalau penurunan itu memang benar.');
  }
  if (jawab.kode !== 200 || !isi || isi.status !== 'ok') {
    throw new Error(jelaskanGangguanRekap_(jawab));
  }
  return isi;
}


// ==========================================================================
// Membaca sheet
// ==========================================================================

/** Baris rincian yang kolom C-nya terisi. Kunci isi diambil dari judul kolom. */
function bacaLembarRekap_(ss, nama, kunci, zona) {
  const lembar = ss.getSheetByName(nama);
  if (!lembar) {
    throw new Error('Lembar "' + nama + '" tidak ditemukan. Nama lembar jangan diubah.');
  }
  const nBaris = lembar.getLastRow();
  const nKolom = lembar.getLastColumn();
  if (nBaris < PENGATURAN_REKAP.BARIS_JUDUL) {
    throw new Error('Baris judul kolom di lembar "' + nama + '" tidak ditemukan.');
  }
  const nilai = lembar.getRange(1, 1, nBaris, nKolom).getValues();
  const judul = nilai[PENGATURAN_REKAP.BARIS_JUDUL - 1];
  const kunciKolom = judul.map(kunciKolomRekap_);

  const iUnit = kunciKolom.indexOf('unit');
  const iUtama = PENGATURAN_REKAP.KOLOM_UTAMA - 1;
  let iPeriode = -1;
  for (let c = 0; c < kunciKolom.length; c++) {
    if (kunciKolom[c].indexOf('periode') === 0) { iPeriode = c; break; }
  }
  const iCek = kunciKolom.indexOf('cek_sistem');
  if (iUnit === -1 || iPeriode === -1) {
    throw new Error('Kolom "Unit" atau "Periode" tidak ditemukan di lembar "' + nama + '".');
  }
  (PENGATURAN_REKAP.KOLOM_WAJIB[kunci] || []).forEach(function (k) {
    if (kunciKolom.indexOf(k) === -1) {
      throw new Error('Kolom untuk "' + k + '" tidak ditemukan di lembar "' + nama + '". Judul kolom jangan diubah.');
    }
  });

  // Kolom yang tidak masuk "isi": unit, kolom C, periode, cek sistem, nomor, dan NIP/NIDN
  const lewati = {};
  [iUnit, iUtama, iPeriode, iCek].forEach(function (i) { if (i >= 0) lewati[i] = true; });
  for (let c = 0; c < judul.length; c++) {
    if (kunciKolom[c] === '' || kunciKolom[c] === 'no' || /\b(nip|nidn)\b/i.test(String(judul[c]))) lewati[c] = true;
  }

  const hasil = [];
  for (let r = PENGATURAN_REKAP.BARIS_JUDUL; r < nilai.length; r++) {
    const baris = nilai[r];
    const utama = nilaiSelRekap_(baris[iUtama], zona);
    if (utama === '') continue;
    const isi = {};
    for (let c = 0; c < judul.length; c++) {
      if (lewati[c]) continue;
      const v = nilaiSelRekap_(baris[c], zona);
      if (v !== '') isi[kunciKolom[c]] = v;
    }
    hasil.push({
      baris: r + 1,
      unit: String(baris[iUnit] == null ? '' : baris[iUnit]).trim(),
      periode: periodeRekap_(baris[iPeriode]),
      utama: String(utama),
      isi: isi,
      cek: iCek === -1 ? '' : String(baris[iCek] == null ? '' : baris[iCek]).trim(),
    });
  }
  return hasil;
}

/** Definisi indikator dan target dari lembar agg_indikator (judul kolom di baris 1). */
function bacaIndikatorRekap_(ss) {
  const nama = PENGATURAN_REKAP.LEMBAR_INDIKATOR;
  const lembar = ss.getSheetByName(nama);
  if (!lembar) {
    throw new Error('Lembar "' + nama + '" tidak ditemukan.');
  }
  const nilai = lembar.getDataRange().getValues();
  const judul = nilai[0].map(function (j) { return String(j == null ? '' : j).trim().toLowerCase(); });
  const k = {};
  ['kode', 'indikator', 'kategori', 'satuan', 'periode', 'target', 'urutan'].forEach(function (n) {
    k[n] = judul.indexOf(n);
    if (k[n] === -1) throw new Error('Kolom "' + n + '" tidak ditemukan di lembar ' + nama + '.');
  });
  const hasil = [];
  for (let r = 1; r < nilai.length; r++) {
    const baris = nilai[r];
    const kode = String(baris[k.kode] == null ? '' : baris[k.kode]).trim();
    if (!kode) continue;
    hasil.push({
      kode: kode,
      nama: String(baris[k.indikator] == null ? '' : baris[k.indikator]).trim(),
      kategori: String(baris[k.kategori] == null ? '' : baris[k.kategori]).trim(),
      satuan: String(baris[k.satuan] == null ? '' : baris[k.satuan]).trim(),
      periode: periodeRekap_(baris[k.periode]),
      target: typeof baris[k.target] === 'number' ? baris[k.target] : null,
      urutan: typeof baris[k.urutan] === 'number' ? baris[k.urutan] : null,
    });
  }
  return hasil;
}

/** "Jumlah dana dalam rupiah penuh *" -> "jumlah_dana_dalam_rupiah_penuh". */
function kunciKolomRekap_(judul) {
  return String(judul == null ? '' : judul)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\*/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Tanggal jadi "yyyy-MM-dd", teks dipangkas, angka tetap angka; sel kosong jadi "". */
function nilaiSelRekap_(v, zona) {
  if (v == null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, zona, 'yyyy-MM-dd');
  }
  if (typeof v === 'string') return v.trim();
  return v;
}

function periodeRekap_(v) {
  if (typeof v === 'number') return Math.round(v);
  const teks = String(v == null ? '' : v).trim();
  return /^\d{4}$/.test(teks) ? Number(teks) : null;
}


// ==========================================================================
// Bantuan
// ==========================================================================

/** Mengembalikan { kode, isi, galat }. kode 0 = tidak terhubung, -1 = pengaturan belum lengkap. */
function panggilFungsiRekap_(permintaan) {
  const prop = PropertiesService.getScriptProperties();
  const url = String(prop.getProperty('URL_FUNGSI_REKAP') || '').trim();
  const token = String(prop.getProperty('TOKEN_REKAP') || '').trim();
  if (!url || !token) {
    return { kode: -1, isi: null, galat: 'URL_FUNGSI_REKAP atau TOKEN_REKAP belum diisi di Properti skrip.' };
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

function jelaskanGangguanRekap_(jawab) {
  if (jawab.kode === -1) return jawab.galat;
  if (jawab.kode === 0) return 'Server tidak bisa dihubungi (' + jawab.galat + ').';
  if (jawab.kode === 401) return 'Token tidak valid atau sudah dinonaktifkan. Buat token baru di SQL Editor.';
  const pesan = jawab.isi && jawab.isi.pesan ? ' ' + jawab.isi.pesan : '';
  return 'Server membalas kode ' + jawab.kode + '.' + pesan;
}

function ringkasHasilRekap_(hasil) {
  let disimpan = 0;
  const perLembar = [];
  Object.keys(hasil.lembar || {}).forEach(function (k) {
    disimpan += hasil.lembar[k].disimpan;
    perLembar.push('  ' + k + ': ' + hasil.lembar[k].disimpan + ' baris');
  });
  const baris = ['Rekap terkirim: ' + disimpan + ' baris disimpan, ' + (hasil.jumlah_dilewati || 0) + ' dilewati.'];
  baris.push.apply(baris, perLembar);
  (hasil.dilewati || []).forEach(function (d) {
    baris.push('  Dilewati: ' + d.lembar + ' baris ' + d.baris + ' (' + d.pesan + ')');
  });
  const takDikenal = (hasil.indikator && hasil.indikator.tidak_dikenal) || [];
  if (takDikenal.length) {
    baris.push('  Kode indikator belum dikenal database: ' + takDikenal.join(', '));
  }
  (hasil.capaian || []).forEach(function (c) {
    baris.push('  ' + c.periode + ' ' + c.kode + ' ' + c.indikator + ': ' + c.capaian +
      (c.target == null ? '' : ' dari target ' + c.target));
  });
  return baris.join('\n');
}

function laporGagalRekap_(pesan) {
  try {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
      '[Database LRI] Rekap Input LRI-TM belum terkirim',
      'Pengiriman Rekap Input LRI-TM ke database gagal.\n\n' + pesan +
      '\n\nData di dashboard masih memakai kiriman terakhir yang berhasil.');
  } catch (err) {
    Logger.log('Email laporan gagal dikirim: ' + err);
  }
}
