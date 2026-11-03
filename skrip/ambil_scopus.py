#!/usr/bin/env python3
"""
Mengambil data Scopus untuk peneliti LRI dan menyimpannya ke database Supabase.

Untuk setiap peneliti aktif yang punya ID Scopus, skrip ini mengambil:
  1. metrik profil utama (jumlah dokumen, jumlah sitasi, h-index) dari Author Retrieval API
  2. daftar publikasi dari Scopus Search API, dari profil utama dan semua profil
     tambahannya (tabel profil_scopus_tambahan)
lalu menyimpannya lewat fungsi private.simpan_hasil_scopus. Publikasi yang sudah
ada diperbarui, tidak digandakan.

Syarat:
  * Kunci API dari https://dev.elsevier.com
  * Dijalankan dari jaringan IPB atau VPN IPB. Scopus mengenali institusi lewat
    alamat IP. Di luar jaringan IPB, minta InstToken ke Elsevier.
  * File .env di folder ini (salin dari .env.contoh)

Contoh:
  python ambil_scopus.py                    # semua peneliti
  python ambil_scopus.py --batas 3          # uji coba 3 peneliti dulu
  python ambil_scopus.py --tahun-mulai 2020 # hanya publikasi sejak 2020
  python ambil_scopus.py --kering           # ambil data tanpa menyimpan
"""
import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

import requests

UKURAN_HALAMAN = {'COMPLETE': 25, 'STANDARD': 200}   # batas per halaman Scopus Search
JEDA_DETIK = 0.15            # jarak antarpermintaan, supaya tidak terkena pembatasan
MAKS_PERCOBAAN = 5
KODE_AKSES_DITOLAK = 3       # kode keluar kalau Scopus menolak sejak peneliti pertama (bukan jaringan IPB)


class GalatScopus(Exception):
    def __init__(self, kode, pesan):
        super().__init__(f'{kode}: {pesan}')
        self.kode = kode
        self.pesan = pesan


class KuotaHabis(Exception):
    pass


class KlienScopus:
    def __init__(self, kunci, insttoken=None, dasar='https://api.elsevier.com', jeda=JEDA_DETIK):
        self.dasar = dasar.rstrip('/')
        self.jeda = jeda
        self.sisa_kuota = None
        self.sesi = requests.Session()
        self.sesi.headers.update({'X-ELS-APIKey': kunci, 'Accept': 'application/json'})
        if insttoken:
            self.sesi.headers['X-ELS-Insttoken'] = insttoken

    def get(self, jalur, params):
        for percobaan in range(MAKS_PERCOBAAN):
            time.sleep(self.jeda)
            try:
                r = self.sesi.get(self.dasar + jalur, params=params, timeout=60)
            except requests.RequestException as err:
                if percobaan == MAKS_PERCOBAAN - 1:
                    raise GalatScopus(0, f'tidak bisa terhubung ke Scopus ({err})') from err
                time.sleep(2 ** percobaan)
                continue

            self.sisa_kuota = r.headers.get('X-RateLimit-Remaining', self.sisa_kuota)
            if r.status_code == 200:
                return r.json()
            if r.status_code == 429:
                if r.headers.get('X-RateLimit-Remaining') == '0':
                    raise KuotaHabis('Kuota mingguan kunci API habis. Coba lagi minggu depan.')
                time.sleep(2 ** percobaan)   # pembatasan sementara: tunggu lalu ulangi
                continue
            if r.status_code >= 500:
                time.sleep(2 ** percobaan)
                continue
            raise GalatScopus(r.status_code, pesan_galat(r))
        raise GalatScopus(429, 'Scopus terus membatasi permintaan; coba lagi beberapa menit lagi')


def akses_ditolak(err):
    """Scopus tidak mengenali komputer ini sebagai jaringan IPB. Di luar jaringan IPB, Scopus
    Search menjawab 400 "Exceeds the maximum number allowed for the service level", bukan 401."""
    return err.kode in (401, 403) or (err.kode == 400 and 'service level' in str(err.pesan).lower())


def pesan_galat(r):
    try:
        status = r.json().get('service-error', {}).get('status', {})
        return status.get('statusText') or status.get('statusCode') or r.text[:200]
    except ValueError:
        return r.text[:200]


def angka(nilai):
    try:
        return int(str(nilai).strip())
    except (TypeError, ValueError):
        return None


def ambil_metrik(klien, author_id):
    """Metrik profil penulis. View METRICS berisi h-index; STANDARD sebagai cadangan."""
    for view in ('METRICS', 'STANDARD'):
        try:
            data = klien.get(f'/content/author/author_id/{author_id}', {'view': view})
        except GalatScopus as err:
            if err.kode in (401, 403) and view == 'METRICS':
                continue
            raise
        isi = data.get('author-retrieval-response') or [{}]
        isi = isi[0] if isinstance(isi, list) else isi
        inti = isi.get('coredata') or {}
        return {
            'jumlah_dokumen': angka(inti.get('document-count')),
            'jumlah_sitasi': angka(inti.get('citation-count') or inti.get('cited-by-count')),
            'h_index': angka(isi.get('h-index')),
        }
    return None


TAG_MARKUP = re.compile(r'</?(?:inf|sup|sub|i|b|em|strong|u|sc|smallcaps)\s*/?>', re.IGNORECASE)


def bersihkan_markup(teks):
    """Hapus tag format Scopus seperti <inf>2</inf> atau <sup>13</sup>, isinya tetap."""
    if not teks:
        return teks
    return ' '.join(TAG_MARKUP.sub('', teks).split())


def ubah_entri(e):
    tanggal = e.get('prism:coverDate') or ''
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', tanggal):
        tanggal = None
    tautan = next((l.get('@href') for l in e.get('link', []) if l.get('@ref') == 'scopus'), None)
    oa = e.get('openaccessFlag', e.get('openaccess'))
    if isinstance(oa, str):
        oa = oa.strip().lower() in ('1', 'true')
    return {
        'scopus_eid': e.get('eid'),
        'doi': e.get('prism:doi'),
        'judul': bersihkan_markup(e.get('dc:title')),
        'tahun': int(tanggal[:4]) if tanggal else None,
        'tanggal_terbit': tanggal,
        'nama_sumber': e.get('prism:publicationName'),
        'jenis_sumber': e.get('prism:aggregationType'),
        'jenis_dokumen': e.get('subtypeDescription'),
        'issn': e.get('prism:issn') or e.get('prism:eIssn'),
        'jumlah_sitasi': angka(e.get('citedby-count')),
        'akses_terbuka': oa if isinstance(oa, bool) else None,
        'kata_kunci': e.get('authkeywords'),
        'abstrak': bersihkan_markup(e.get('dc:description')),
        'tautan_scopus': tautan,
    }


def kueri_penulis(author_ids):
    """'AU-ID(1)' untuk satu profil, '(AU-ID(1) OR AU-ID(2))' untuk profil ganda."""
    bagian = [f'AU-ID({a})' for a in author_ids]
    return bagian[0] if len(bagian) == 1 else '(' + ' OR '.join(bagian) + ')'


def ambil_publikasi(klien, author_ids, tahun_mulai=None):
    """Semua publikasi seorang peneliti dari semua profilnya. View COMPLETE (dengan abstrak) dicoba lebih dulu."""
    if isinstance(author_ids, str):
        author_ids = [author_ids]
    query = kueri_penulis(author_ids)
    if tahun_mulai:
        query += f' AND PUBYEAR > {tahun_mulai - 1}'

    for view in ('COMPLETE', 'STANDARD'):
        hasil, mulai, ukuran = [], 0, UKURAN_HALAMAN[view]
        try:
            while True:
                data = klien.get('/content/search/scopus', {
                    'query': query, 'view': view, 'start': mulai, 'count': ukuran})
                sr = data.get('search-results', {})
                entri = [e for e in sr.get('entry', []) if 'error' not in e]
                hasil.extend(ubah_entri(e) for e in entri)
                total = angka(sr.get('opensearch:totalResults')) or 0
                mulai += ukuran
                if not entri or mulai >= total:
                    return hasil, view
        except GalatScopus as err:
            if err.kode in (401, 403) and view == 'COMPLETE':
                continue   # tidak berhak atas view COMPLETE: ulangi dengan STANDARD (tanpa abstrak)
            raise
    return [], None


PESAN_URL_DB_SALAH = (
    'DATABASE_URL di file .env bukan alamat database yang lengkap. Isinya sengaja tidak\n'
    'ditampilkan karena memuat kata sandi. Bentuk yang benar, dalam satu baris:\n'
    '  DATABASE_URL=postgresql://pengambil_scopus.jqwuaepryecrlpvarldb:KATA_SANDI@'
    'aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require\n'
    'dengan KATA_SANDI diganti kata sandi dari Supabase (README bagian B2), bukan kata sandi saja.')


def url_db_lengkap(url):
    # Kalau bukan alamat, pesan galat psycopg memuat isinya (bisa kata sandi), jadi dicek dulu.
    # KATA_SANDI = contoh dari .env.contoh yang belum diganti.
    return url.startswith(('postgresql://', 'postgres://')) and '@' in url and ':KATA_SANDI@' not in url


def muat_env(path):
    if not path.exists():
        return
    # utf-8-sig: Notepad lama menyimpan dengan BOM, yang menempel di nama kunci pertama
    for baris in path.read_text(encoding='utf-8-sig').splitlines():
        baris = baris.strip()
        if baris and not baris.startswith('#') and '=' in baris:
            k, v = baris.split('=', 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main(argv=None):
    ap = argparse.ArgumentParser(description='Ambil data Scopus peneliti LRI ke database.')
    ap.add_argument('--batas', type=int, help='jumlah peneliti maksimal (untuk uji coba)')
    ap.add_argument('--tahun-mulai', type=int, help='hanya publikasi sejak tahun ini')
    ap.add_argument('--kering', action='store_true', help='ambil data tanpa menyimpan')
    args = ap.parse_args(argv)

    muat_env(Path(__file__).with_name('.env'))
    url_db = os.environ.get('DATABASE_URL')
    kunci = os.environ.get('SCOPUS_API_KEY')
    if not url_db or not kunci:
        print('DATABASE_URL dan SCOPUS_API_KEY wajib diisi di file .env (lihat .env.contoh).', file=sys.stderr)
        return 2
    if not url_db_lengkap(url_db):
        print(PESAN_URL_DB_SALAH, file=sys.stderr)
        return 2

    import psycopg
    klien = KlienScopus(kunci, os.environ.get('SCOPUS_INSTTOKEN') or None,
                        os.environ.get('SCOPUS_BASE_URL', 'https://api.elsevier.com'))
    ringkas = {'berhasil': 0, 'gagal': 0, 'publikasi': 0, 'publikasi_baru': 0}
    berhenti = False
    metrik_tersedia = True

    try:
        conn = psycopg.connect(url_db, autocommit=True, prepare_threshold=None)
    except psycopg.ProgrammingError:   # alamat tidak bisa dibaca; pesan aslinya memuat isi alamat
        print(PESAN_URL_DB_SALAH, file=sys.stderr)
        return 2
    except psycopg.OperationalError as err:
        print(f'Tidak bisa terhubung ke database Supabase: {str(err).strip()}\n\n'
              'Periksa DATABASE_URL di file .env:\n'
              '  - "Tenant or user not found": host pooler atau nama pengguna salah. Nama pengguna\n'
              '    harus pengambil_scopus.<id proyek>; salin host dari Supabase -> Connect ->\n'
              '    Session pooler (misalnya aws-0-... atau aws-1-...).\n'
              '  - "password authentication failed": kata sandi salah, atau baru dibuat.\n'
              '    Tunggu sebentar lalu coba lagi.\n'
              '  - timeout: jaringan memblokir port 5432. Coba port 6543 (Transaction pooler).',
              file=sys.stderr)
        return 1

    with conn:
        peneliti = conn.execute(
            'select id, nama, scopus_author_id from private.daftar_peneliti_scopus()').fetchall()
        profil_tambahan = {}
        for pid, aid in conn.execute(
                'select peneliti_id, scopus_author_id from private.daftar_profil_tambahan()').fetchall():
            profil_tambahan.setdefault(pid, []).append(aid)
        if args.batas:
            peneliti = peneliti[:args.batas]
        print(f'{len(peneliti)} peneliti akan diambil datanya dari Scopus.')

        for i, (pid, nama, sid) in enumerate(peneliti, 1):
            tambahan = profil_tambahan.get(pid, [])
            awal = f'[{i}/{len(peneliti)}] {nama} ({" + ".join([sid] + tambahan)})'
            try:
                metrik = None
                if metrik_tersedia:
                    try:
                        metrik = ambil_metrik(klien, sid)
                    except GalatScopus as err:
                        if err.kode not in (401, 403):
                            raise
                        # Kunci API tidak berhak atas Author Retrieval: publikasi tetap diambil
                        metrik_tersedia = False
                        print(f'Catatan: Scopus menolak permintaan metrik profil ({err.kode}). '
                              'h-index dan metrik profil dilewati; publikasi tetap diambil.')
                publikasi, view = ambil_publikasi(klien, [sid] + tambahan, args.tahun_mulai)
            except KuotaHabis as err:
                print(f'{awal}: berhenti. {err}\n'
                      'Peneliti yang belum diambil akan didahulukan pada pengambilan berikutnya.')
                berhenti = True
                break
            except GalatScopus as err:
                ringkas['gagal'] += 1
                print(f'{awal}: gagal ({err})')
                if akses_ditolak(err) and ringkas['berhasil'] == 0:
                    print(f'\nScopus menolak akses ({err.kode}). Periksa:\n'
                          '  - komputer terhubung ke jaringan IPB atau VPN IPB,\n'
                          '    atau SCOPUS_INSTTOKEN sudah diisi\n'
                          '  - SCOPUS_API_KEY sudah benar', file=sys.stderr)
                    return KODE_AKSES_DITOLAK
                continue

            ringkas['berhasil'] += 1
            ringkas['publikasi'] += len(publikasi)
            if args.kering:
                print(f'{awal}: {len(publikasi)} publikasi (view {view}), tidak disimpan')
                continue
            hasil = conn.execute('select private.simpan_hasil_scopus(%s, %s::jsonb)',
                                 (pid, json.dumps({'metrik': metrik, 'publikasi': publikasi}))).fetchone()[0]
            ringkas['publikasi_baru'] += hasil['publikasi_baru']
            h = (metrik or {}).get('h_index')
            print(f'{awal}: {len(publikasi)} publikasi, {hasil["publikasi_baru"]} baru'
                  f'{f", h-index {h}" if h is not None else ""}{"" if view == "COMPLETE" else " (tanpa abstrak)"}')

    print(f'\nSelesai: {ringkas["berhasil"]} peneliti berhasil, {ringkas["gagal"]} gagal, '
          f'{ringkas["publikasi"]} publikasi diproses ({ringkas["publikasi_baru"]} baru).')
    if not metrik_tersedia:
        print('Metrik profil (h-index) tidak diambil karena aksesnya ditolak. Jalankan dari jaringan '
              'atau VPN IPB untuk melengkapinya.')
    if klien.sisa_kuota is not None:
        print(f'Sisa kuota kunci API minggu ini: {klien.sisa_kuota}')
    return 0 if ringkas['gagal'] == 0 and not berhenti else 1


if __name__ == '__main__':
    sys.exit(main())
