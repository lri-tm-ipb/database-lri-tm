"""
Uji impor_peneliti.py, ambil_scopus.py, perbarui_topik.py, dan latih_topik.py dengan database lokal (PGlite,
migrasi asli) dan server Scopus tiruan. Tidak membutuhkan internet maupun kunci API.

Jalankan dari folder tests:
  npm install
  pip install -r ../skrip/requirements.txt
  python uji_skrip.py
"""
import csv
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

import pyarrow as pa
import pyarrow.parquet as pq
from openpyxl import Workbook

DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(DIR.parent / 'skrip'))
import ambil_scopus  # noqa: E402
import impor_peneliti  # noqa: E402
import latih_topik  # noqa: E402
import perbarui_topik  # noqa: E402
import psycopg  # noqa: E402

PORT_DB = 54333
URL_DB = f'postgresql://postgres:postgres@127.0.0.1:{PORT_DB}/postgres?sslmode=disable'
server_db = None

# PGlite hanya melayani satu koneksi sekaligus, jadi koneksi yang datang tepat setelah
# koneksi lain ditutup kadang ditolak. Khusus pengujian: coba ulang sebentar.
_connect_asli = psycopg.connect
_tidur = time.sleep


def _connect_ulang(*args, **kwargs):
    for percobaan in range(30):
        try:
            return _connect_asli(*args, **kwargs)
        except psycopg.OperationalError:
            if percobaan == 29:
                raise
            _tidur(0.1)


psycopg.connect = _connect_ulang


def setUpModule():
    global server_db
    server_db = subprocess.Popen(['node', 'server_db.mjs'], cwd=DIR, env={**os.environ, 'PORT_DB': str(PORT_DB)},
                                 stdout=subprocess.PIPE, text=True)
    baris = server_db.stdout.readline()
    assert '"siap"' in baris, f'database lokal tidak siap: {baris!r}'


def tearDownModule():
    server_db.kill()
    server_db.wait()


def sql(query, params=()):
    with psycopg.connect(URL_DB, autocommit=True, prepare_threshold=None) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else None


# --------------------------------------------------------------------------
# Server Scopus tiruan
# --------------------------------------------------------------------------
class Dunia:
    """Data dan perilaku server Scopus tiruan, diatur per uji."""
    def __init__(self):
        self.publikasi = {}          # author_id -> [eid, ...]
        self.metrik = {}             # author_id -> (dokumen, sitasi, h)
        self.tolak_complete = set()  # author_id yang tidak berhak view COMPLETE
        self.tolak_metrics = set()   # author_id yang tidak berhak view METRICS
        self.tolak_author = False    # Author Retrieval ditolak untuk semua view
        self.semua_401 = False
        self.di_luar_jaringan = False  # seperti 1 November 2026: metrik 401, pencarian 400 "service level"
        self.batasi_sekali = False   # 429 sementara sekali di permintaan pertama
        self.kuota = None            # jumlah permintaan sebelum kuota habis
        self.judul_khusus = {}       # eid -> judul (misalnya dengan tag markup)
        self.log = []


DUNIA = Dunia()


def entri(eid, complete):
    e = {
        'eid': eid, 'dc:title': DUNIA.judul_khusus.get(eid, f'Judul {eid}'), 'prism:coverDate': '2024-05-01',
        'prism:doi': f'10.1000/{eid}', 'prism:publicationName': 'Jurnal Tiruan',
        'prism:aggregationType': 'Journal', 'subtypeDescription': 'Article', 'prism:issn': '12345678',
        'citedby-count': '4', 'openaccessFlag': True,
        'link': [{'@ref': 'self', '@href': f'https://api.elsevier.com/content/abstract/eid/{eid}'},
                 {'@ref': 'scopus', '@href': f'https://www.scopus.com/inward/record.uri?eid={eid}'}],
    }
    if complete:
        e['dc:description'] = f'Abstrak {eid}'
        e['authkeywords'] = 'kata | kunci'
    return e


class Penangan(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def kirim(self, status, isi, header=None):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        for k, v in (header or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(json.dumps(isi).encode())

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        DUNIA.log.append((u.path, q, self.headers.get('X-ELS-APIKey')))
        tolak = {'service-error': {'status': {'statusCode': 'AUTHORIZATION_ERROR',
                                              'statusText': 'The requestor is not authorized'}}}

        if DUNIA.kuota is not None:
            if DUNIA.kuota <= 0:
                return self.kirim(429, {}, {'X-RateLimit-Remaining': '0'})
            DUNIA.kuota -= 1
        if DUNIA.batasi_sekali:
            DUNIA.batasi_sekali = False
            return self.kirim(429, {}, {'X-RateLimit-Remaining': '999'})
        if DUNIA.semua_401:
            return self.kirim(401, tolak)
        if DUNIA.di_luar_jaringan:
            if u.path.startswith('/content/author/'):
                return self.kirim(401, tolak)
            return self.kirim(400, {'service-error': {'status': {
                'statusCode': 'INVALID_INPUT',
                'statusText': 'Exceeds the maximum number allowed for the service level'}}})

        sisa = {'X-RateLimit-Remaining': '19000'}
        if u.path.startswith('/content/author/author_id/'):
            aid = u.path.rsplit('/', 1)[1]
            if DUNIA.tolak_author or (q.get('view') == 'METRICS' and aid in DUNIA.tolak_metrics):
                return self.kirim(401, tolak)
            dok, sit, h = DUNIA.metrik.get(aid, (0, 0, 0))
            isi = {'@status': 'found', 'coredata': {
                'document-count': str(dok), 'cited-by-count': str(sit - 1), 'citation-count': str(sit)}}
            if q.get('view') == 'METRICS':
                isi['h-index'] = str(h)
            return self.kirim(200, {'author-retrieval-response': [isi]}, sisa)

        if u.path == '/content/search/scopus':
            aids = re.findall(r'AU-ID\((\d+)\)', q['query'])
            complete = q.get('view') == 'COMPLETE'
            if complete and any(a in DUNIA.tolak_complete for a in aids):
                return self.kirim(401, tolak)
            semua = list(dict.fromkeys(e for a in aids for e in DUNIA.publikasi.get(a, [])))
            mulai, jumlah = int(q.get('start', 0)), int(q.get('count', 25))
            potong = semua[mulai:mulai + jumlah]
            entri_hal = [entri(e, complete) for e in potong] or [{'@_fa': 'true', 'error': 'Result set was empty'}]
            return self.kirim(200, {'search-results': {
                'opensearch:totalResults': str(len(semua)), 'opensearch:startIndex': str(mulai),
                'entry': entri_hal}}, sisa)

        self.kirim(404, {})


server_scopus = ThreadingHTTPServer(('127.0.0.1', 0), Penangan)
threading.Thread(target=server_scopus.serve_forever, daemon=True).start()
URL_SCOPUS = f'http://127.0.0.1:{server_scopus.server_address[1]}'


def jalankan_ambil(*argv):
    """Menjalankan ambil_scopus.main tanpa jeda, mengembalikan (kode keluar, keluaran)."""
    keluar, galat = io.StringIO(), io.StringIO()
    env = {'DATABASE_URL': URL_DB, 'SCOPUS_API_KEY': 'kunci-uji', 'SCOPUS_BASE_URL': URL_SCOPUS}
    with mock.patch.dict(os.environ, env), mock.patch('ambil_scopus.time.sleep'), \
            redirect_stdout(keluar), redirect_stderr(galat):
        kode = ambil_scopus.main(list(argv))
    return kode, keluar.getvalue() + galat.getvalue()


# --------------------------------------------------------------------------
# Uji
# --------------------------------------------------------------------------
class UjiNama(unittest.TestCase):
    def test_nama_tanpa_gelar(self):
        kasus = {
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
        }
        for masuk, harap in kasus.items():
            self.assertEqual(impor_peneliti.tanpa_gelar(masuk), harap, masuk)
        self.assertEqual(impor_peneliti.kunci_nama('Hendri Wijaya, STP., MSi'),
                         impor_peneliti.kunci_nama('Hendri Wijaya, STP, MSi'))


class UjiAlur(unittest.TestCase):
    """Dijalankan berurutan: impor peneliti, lalu pengambilan Scopus."""

    @classmethod
    def setUpClass(cls):
        wb = Workbook()
        ws = wb.active
        ws.append(['No', 'Nama (sesuai data)', 'Pusat Studi', 'Kategori', 'Link Scopus', 'Link Google Scholar'])
        ws.append(['LRI TM — 1 baris'])
        ws.append([1, 'Prof. Dr. Ir. Anas Miftah Fauzi, M.Eng.', 'LRI TM', 'Peneliti Dosen ASN',
                   'Cari di Scopus', 'Cari di Google Scholar'])
        ws['E3'].hyperlink = 'https://www.scopus.com/results/authorNamesList.uri?st1=Fauzi'
        ws.append(['BIOTECH — 3 baris'])
        ws.append([1, 'Prof. Dr. Peneliti Satu, M.Si', 'BIOTECH', 'Peneliti Dosen ASN',
                   'https://www.scopus.com/authid/detail.uri?authorId=11111111&origin=resultslist',
                   'https://scholar.google.com/citations?user=Satu1AAAAAJ&hl=en'])
        ws.append([2, 'Dr. Peneliti Dua', 'BIOTECH', 'Peneliti Dosen ASN',
                   'https://www.scopus.com/authid/detail.uri?authorId=11111111', 'Cari di Google Scholar'])
        ws.append([3, 'Peneliti Tiga, S.Si., M.Si.', 'PSSawit', 'Peneliti Kontrak Pusat',
                   'Cari di Scopus', 'Cari di Google Scholar'])
        ws.append(['BRAIN — 1 baris'])
        ws.append([1, 'Peneliti Tiga, S.Si, M.Si', 'BRAIN', 'Peneliti Kontrak Pusat',
                   'https://www.scopus.com/authid/detail.uri?authorId=22222222', 'Cari di Google Scholar'])
        cls.file = DIR / '_peneliti_uji.xlsx'
        wb.save(cls.file)

    @classmethod
    def tearDownClass(cls):
        cls.file.unlink(missing_ok=True)

    def test_1_baca_dan_rapikan_file(self):
        baris = impor_peneliti.baca_file(self.file)
        temuan = impor_peneliti.rapikan(baris)
        self.assertEqual(len(baris), 5)
        per_nama = {(b['nama_tanpa_gelar'], b['unit']): b for b in baris}
        self.assertEqual(per_nama[('Peneliti Satu', 'BIOTECH')]['google_scholar_id'], 'Satu1AAAAAJ')
        self.assertIsNone(per_nama[('Peneliti Dua', 'BIOTECH')]['scopus_author_id'])
        self.assertIn('sama dengan milik Peneliti Satu', per_nama[('Peneliti Dua', 'BIOTECH')]['catatan'])
        self.assertEqual(per_nama[('Anas Miftah Fauzi', 'LRI TM')]['scopus_author_id'], '55951561800')
        self.assertTrue(any('tercatat di PSSawit, BRAIN' in t for t in temuan), temuan)

    def test_2_kirim_ke_database(self):
        baris = impor_peneliti.baca_file(self.file)
        impor_peneliti.rapikan(baris)
        hasil = impor_peneliti.kirim(baris, 2026, URL_DB)
        self.assertEqual(hasil, {'peneliti_baru': 4, 'peneliti_diperbarui': 1, 'keanggotaan': 5, 'galat': []})
        tiga = sql("""select p.scopus_author_id, array_agg(u.kode order by u.kode)
                      from public.peneliti p join public.peneliti_pusat pp on pp.peneliti_id = p.id
                      join public.pusat u on u.id = pp.pusat_id
                      where p.nama_tanpa_gelar = 'Peneliti Tiga' group by p.id""")
        self.assertEqual(tiga, [('22222222', ['BRAIN', 'SAWIT'])])

    def test_2b_file_sql_untuk_sql_editor(self):
        path = DIR / '_impor_uji.sql'
        try:
            with redirect_stdout(io.StringIO()) as keluar:
                kode = impor_peneliti.main([str(self.file), '--periode', '2026', '--sql', str(path)])
            self.assertEqual(kode, 0)
            self.assertIn('SQL Editor', keluar.getvalue())
            isi = path.read_text(encoding='utf-8')
            self.assertTrue(isi.startswith('-- Tempel seluruh isi file ini di SQL Editor'), isi[:80])
            # Impor ulang file yang sama: semua dikenali, tidak ada peneliti dobel
            self.assertEqual(sql(isi), [({'peneliti_baru': 0, 'peneliti_diperbarui': 5,
                                          'keanggotaan': 5, 'galat': []},)])

            # Isi yang memuat penanda $json$ tetap aman
            impor_peneliti.tulis_sql([{'nama': 'Uji $json$ Penanda', 'nama_tanpa_gelar': 'Uji $json$ Penanda',
                                       'unit': 'BRAIN', 'kategori': None, 'scopus_author_id': None,
                                       'google_scholar_id': None, 'catatan': "kutip ' tunggal"}], 2025, path)
            self.assertEqual(sql(path.read_text(encoding='utf-8'))[0][0]['peneliti_baru'], 1)
            self.assertEqual(sql("select catatan from public.peneliti where nama = 'Uji $json$ Penanda'"),
                             [("kutip ' tunggal",)])
        finally:
            path.unlink(missing_ok=True)

        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            impor_peneliti.main([str(self.file), '--periode', '26'])

    def test_3_ambil_scopus(self):
        DUNIA.publikasi = {
            '11111111': [f'2-s2.0-A{i:02d}' for i in range(1, 31)],   # 30 publikasi, 2 halaman
            '22222222': [],                                             # belum punya publikasi
            '55951561800': ['2-s2.0-A05', '2-s2.0-C01'],               # satu publikasi bersama
        }
        DUNIA.metrik = {'11111111': (30, 120, 7), '22222222': (0, 0, 0), '55951561800': (2, 10, 1)}
        DUNIA.tolak_complete = {'55951561800'}
        DUNIA.tolak_metrics = {'55951561800'}
        DUNIA.batasi_sekali = True
        DUNIA.log.clear()

        kode, keluaran = jalankan_ambil()
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('3 peneliti berhasil, 0 gagal, 32 publikasi diproses (31 baru)', keluaran)
        self.assertIn('Sisa kuota kunci API minggu ini: 19000', keluaran)
        self.assertTrue(all(kunci == 'kunci-uji' for _, _, kunci in DUNIA.log))

        self.assertEqual(sql('select count(*) from public.publikasi')[0][0], 31)
        self.assertEqual(sql('select count(*) from public.penulis_publikasi')[0][0], 32)
        bersama = sql("""select abstrak, (select count(*) from public.penulis_publikasi pp where pp.publikasi_id = p.id)
                         from public.publikasi p where scopus_eid = '2-s2.0-A05'""")
        self.assertEqual(bersama, [('Abstrak 2-s2.0-A05', 2)])
        self.assertEqual(sql("select abstrak from public.publikasi where scopus_eid = '2-s2.0-C01'"), [(None,)])
        metrik = dict(sql("""select p.scopus_author_id, m.h_index from public.metrik_scopus m
                             join public.peneliti p on p.id = m.peneliti_id"""))
        self.assertEqual(metrik, {'11111111': 7, '22222222': 0, '55951561800': None})
        jumlah_sitasi = sql("""select m.jumlah_sitasi from public.metrik_scopus m join public.peneliti p
                               on p.id = m.peneliti_id where p.scopus_author_id = '11111111'""")
        self.assertEqual(jumlah_sitasi, [(120,)])
        satu = sql("""select tahun, tanggal_terbit::text, jenis_dokumen, jumlah_sitasi, akses_terbuka, tautan_scopus
                      from public.publikasi where scopus_eid = '2-s2.0-A01'""")
        self.assertEqual(satu, [(2024, '2024-05-01', 'Article', 4, True,
                                 'https://www.scopus.com/inward/record.uri?eid=2-s2.0-A01')])
        self.assertEqual(sql("""select count(*) from public.peneliti
                                where scopus_author_id is not null and scopus_diambil_pada is null""")[0][0], 0)

    def test_4_kering_tidak_menyimpan(self):
        DUNIA.publikasi['11111111'].append('2-s2.0-A31')
        kode, keluaran = jalankan_ambil('--kering', '--batas', '3')
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('tidak disimpan', keluaran)
        self.assertEqual(sql('select count(*) from public.publikasi')[0][0], 31)

    def test_5_akses_ditolak_berhenti_dengan_petunjuk(self):
        DUNIA.semua_401 = True
        try:
            kode, keluaran = jalankan_ambil()
        finally:
            DUNIA.semua_401 = False
        self.assertEqual(kode, ambil_scopus.KODE_AKSES_DITOLAK)
        self.assertIn('jaringan IPB atau VPN IPB', keluaran)
        self.assertEqual(sql('select count(*) from public.publikasi')[0][0], 31)

    def test_5b_di_luar_jaringan_ipb_berhenti_di_peneliti_pertama(self):
        DUNIA.di_luar_jaringan = True
        DUNIA.log.clear()
        try:
            kode, keluaran = jalankan_ambil()
        finally:
            DUNIA.di_luar_jaringan = False
        self.assertEqual(kode, ambil_scopus.KODE_AKSES_DITOLAK)
        self.assertIn('service level', keluaran)
        self.assertIn('jaringan IPB atau VPN IPB', keluaran)
        self.assertEqual(keluaran.count(': gagal ('), 1)   # tidak mencoba semua peneliti
        self.assertEqual(sql('select count(*) from public.publikasi')[0][0], 31)

    def test_6_kuota_habis_menyimpan_yang_sudah_diambil(self):
        # Peneliti yang paling lama belum diambil (Anas) butuh 4 permintaan: METRICS ditolak,
        # STANDARD, COMPLETE ditolak, STANDARD. Kuota habis tepat setelahnya.
        DUNIA.kuota = 4
        try:
            kode, keluaran = jalankan_ambil()
        finally:
            DUNIA.kuota = None
        self.assertEqual(kode, 1, keluaran)
        self.assertIn('Kuota mingguan kunci API habis', keluaran)
        self.assertIn('1 peneliti berhasil', keluaran)

    def test_7_pengaturan_belum_lengkap(self):
        with mock.patch.dict(os.environ, {'DATABASE_URL': '', 'SCOPUS_API_KEY': ''}), \
                redirect_stderr(io.StringIO()) as galat:
            kode = ambil_scopus.main([])
        self.assertEqual(kode, 2)
        self.assertIn('wajib diisi', galat.getvalue())

    def test_7b_url_db_bukan_alamat_tidak_ditampilkan(self):
        # Kata sandi saja (bukan alamat), alamat yang tidak bisa dibaca psycopg, contoh yang belum diganti
        for url, rahasia in [('0123abcdrahasia', '0123abcdrahasia'),
                             ('postgresql://pengambil_scopus.x:rah%ZZsia@127.0.0.1:1/postgres', 'rah%ZZsia'),
                             ('postgresql://pengambil_scopus.x:KATA_SANDI@127.0.0.1:1/postgres', '127.0.0.1:1')]:
            with self.subTest(url=url):
                keluar, galat = io.StringIO(), io.StringIO()
                with mock.patch.dict(os.environ, {'DATABASE_URL': url, 'SCOPUS_API_KEY': 'kunci-uji'}), \
                        redirect_stdout(keluar), redirect_stderr(galat):
                    kode = ambil_scopus.main([])
                self.assertEqual(kode, 2)
                self.assertIn('bukan alamat database yang lengkap', galat.getvalue())
                self.assertNotIn(rahasia, keluar.getvalue() + galat.getvalue())

    def test_7c_env_tersimpan_dengan_bom(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ):
            path = Path(tmp) / '.env'
            path.write_text('DATABASE_URL=postgresql://a:b@c/d\n', encoding='utf-8-sig')
            os.environ.pop('DATABASE_URL', None)
            ambil_scopus.muat_env(path)
            self.assertEqual(os.environ.get('DATABASE_URL'), 'postgresql://a:b@c/d')

    def test_8_metrik_ditolak_publikasi_tetap_diambil(self):
        DUNIA.tolak_author = True
        DUNIA.publikasi['22222222'] = ['2-s2.0-B01']
        jml_metrik = sql('select count(*) from public.metrik_scopus')[0][0]
        DUNIA.log.clear()
        try:
            kode, keluaran = jalankan_ambil()
        finally:
            DUNIA.tolak_author = False
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('metrik profil dilewati; publikasi tetap diambil', keluaran)
        self.assertIn('3 peneliti berhasil, 0 gagal', keluaran)
        self.assertIn('h-index) tidak diambil', keluaran)
        # Setelah ditolak sekali (METRICS lalu STANDARD), Author Retrieval tidak dipanggil lagi
        self.assertEqual(sum(1 for jalur, _, _ in DUNIA.log if jalur.startswith('/content/author/')), 2)
        self.assertEqual(sql("select count(*) from public.publikasi where scopus_eid = '2-s2.0-B01'")[0][0], 1)
        self.assertEqual(sql('select count(*) from public.metrik_scopus')[0][0], jml_metrik)
        # Ukuran halaman: COMPLETE 25 entri (31 publikasi = 2 permintaan), STANDARD 200 entri
        def halaman(aid):
            return [(q['view'], q['count']) for jalur, q, _ in DUNIA.log
                    if jalur == '/content/search/scopus' and f'AU-ID({aid})' in q['query']]
        self.assertEqual(halaman('11111111'), [('COMPLETE', '25'), ('COMPLETE', '25')])
        self.assertEqual(halaman('55951561800'), [('COMPLETE', '25'), ('STANDARD', '200')])

    def test_9_database_tidak_bisa_dihubungi(self):
        keluar, galat = io.StringIO(), io.StringIO()
        env = {'DATABASE_URL': 'postgresql://pengambil_scopus.x:salah@127.0.0.1:1/postgres?connect_timeout=2',
               'SCOPUS_API_KEY': 'kunci-uji', 'SCOPUS_BASE_URL': URL_SCOPUS}
        with mock.patch.dict(os.environ, env), mock.patch('ambil_scopus.time.sleep'), \
                redirect_stdout(keluar), redirect_stderr(galat):
            kode = ambil_scopus.main([])
        self.assertEqual(kode, 1)
        self.assertIn('Tidak bisa terhubung ke database Supabase', galat.getvalue())
        self.assertIn('Tenant or user not found', galat.getvalue())

    def test_9b_profil_tambahan_dan_markup(self):
        # Peneliti Satu punya profil kedua; satu publikasinya juga ada di profil utama
        sql("""insert into public.profil_scopus_tambahan (scopus_author_id, peneliti_id)
               select '33333333', id from public.peneliti where nama_tanpa_gelar = 'Peneliti Satu'""")
        DUNIA.publikasi['33333333'] = ['2-s2.0-T01', '2-s2.0-A01']
        DUNIA.judul_khusus['2-s2.0-T01'] = 'Emisi CO<inf>2</inf> dan isotop <sup>13</sup>C   pada <i>Elaeis</i>'
        DUNIA.log.clear()
        kode, keluaran = jalankan_ambil()
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('(11111111 + 33333333)', keluaran)
        kueri = {q['query'] for jalur, q, _ in DUNIA.log if jalur == '/content/search/scopus'}
        self.assertIn('(AU-ID(11111111) OR AU-ID(33333333))', kueri)
        # Metrik hanya dari profil utama
        profil = {jalur.rsplit('/', 1)[1] for jalur, _, _ in DUNIA.log if jalur.startswith('/content/author/')}
        self.assertNotIn('33333333', profil)
        baris = sql("""select p.judul, count(pp.peneliti_id)
                       from public.publikasi p
                       join public.penulis_publikasi pp on pp.publikasi_id = p.id
                       join public.peneliti n on n.id = pp.peneliti_id and n.nama_tanpa_gelar = 'Peneliti Satu'
                       where p.scopus_eid in ('2-s2.0-T01', '2-s2.0-A01')
                       group by p.judul order by p.judul""")
        self.assertEqual(baris, [('Emisi CO2 dan isotop 13C pada Elaeis', 1), ('Judul 2-s2.0-A01', 1)])
        self.assertEqual(sql("select count(*) from public.publikasi where scopus_eid = '2-s2.0-A01'")[0][0], 1)

    def test_9c_bersihkan_markup(self):
        f = ambil_scopus.bersihkan_markup
        self.assertEqual(f('H<sub>2</sub>O <SUP>2+</SUP>'), 'H2O 2+')
        self.assertEqual(f('p < 0.05 dan x > 1'), 'p < 0.05 dan x > 1')
        self.assertIsNone(f(None))


class ModelTiruan:
    """Pengganti model BERTopic: teks yang menyebut Primata masuk topik 1, lainnya topik 0."""
    def __init__(self, topik_lain=None):
        self.teks = None
        self.topik_lain = topik_lain

    def transform(self, teks):
        self.teks = list(teks)
        return [self.topik_lain if self.topik_lain is not None else (1 if 'Primata' in x else 0) for x in teks], None


class UjiPerbaruiTopik(unittest.TestCase):
    """perbarui_topik.py membaca publikasi dari database, menempelkan topik, dan menyimpannya lewat simpan_topik."""

    @classmethod
    def setUpClass(cls):
        cls.folder = DIR / '_folder_topik_uji'
        cls.folder.mkdir(exist_ok=True)
        (cls.folder / 'uji_topik.pickle').write_bytes(b'model tiruan')
        pen = sql("""insert into public.peneliti (nama, nama_tanpa_gelar)
                     values ('Peneliti Topik, M.Si', 'Peneliti Topik') returning id""")[0][0]
        # Tahun 2030-an supaya terpisah dari publikasi uji lain
        for eid, judul, abstrak, jenis, tahun, berpenulis in [
                ('2-s2.0-TPA', 'Biodiesel dari CO<inf>2</inf>', 'Katalis   baru.', 'Article', 2030, True),
                ('2-s2.0-TPB', 'Perilaku Primata', None, 'Conference Paper', 2031, True),
                ('2-s2.0-TPC', 'Ralat', 'Isi ralat', 'Erratum', 2030, True),
                ('2-s2.0-TPD', 'Tanpa penulis LRI', 'Abstrak', 'Article', 2030, False)]:
            pid = sql("""insert into public.publikasi (scopus_eid, judul, abstrak, jenis_dokumen, tahun)
                         values (%s, %s, %s, %s, %s) returning id""", (eid, judul, abstrak, jenis, tahun))[0][0]
            if berpenulis:
                sql('insert into public.penulis_publikasi values (%s, %s)', (pid, pen))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.folder, ignore_errors=True)

    def tulis_topik(self, topik):
        with open(self.folder / 'uji_topik.csv', 'w', encoding='utf-8-sig', newline='') as f:
            w = csv.writer(f, delimiter=';')
            w.writerow(['topik_id', 'nama_topik_disepakati', 'kata_kunci'])
            for nomor, nama in topik:
                w.writerow([nomor, nama, f'kata{nomor}, kunci'])

    def jalankan(self, *argv, model=None):
        self.model = model or ModelTiruan()
        keluar, galat = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, {'DATABASE_URL': URL_DB}), \
                mock.patch.object(perbarui_topik, 'muat_model', lambda path: self.model), \
                redirect_stdout(keluar), redirect_stderr(galat):
            kode = perbarui_topik.main(['--folder-topik', str(self.folder), '--model', 'uji_topik',
                                        '--tahun-mulai', '2030', *argv])
        return kode, keluar.getvalue() + galat.getvalue()

    def topik_publikasi(self):
        return dict(sql("""select p.scopus_eid, t.nomor from public.topik_publikasi tp
                           join public.topik t on t.id = tp.topik_id and t.model = 'uji_topik'
                           join public.publikasi p on p.id = tp.publikasi_id"""))

    def test_1_kering_tidak_menyimpan(self):
        self.tulis_topik([(0, 'Bioenergi'), (1, 'Primata')])
        kode, keluaran = self.jalankan('--kering')
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('3 publikasi berpenulis LRI sejak 2030; 1 dilewati', keluaran)
        self.assertIn('2 publikasi ditempelkan ke 2 dari 2 topik.', keluaran)
        self.assertIn('Mode kering', keluaran)
        # Erratum dan publikasi tanpa penulis LRI tidak ikut; markup dibuang seperti saat model dilatih
        self.assertEqual(self.model.teks, ['Biodiesel dari CO2. Katalis baru.', 'Perilaku Primata'])
        self.assertEqual(sql("select count(*) from public.topik where model = 'uji_topik'")[0][0], 0)

    def test_2_simpan(self):
        kode, keluaran = self.jalankan()
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('2 topik disimpan, 2 publikasi tertaut ke topiknya (2 tautan baru, 0 pindah topik)', keluaran)
        self.assertEqual(self.topik_publikasi(), {'2-s2.0-TPA': 0, '2-s2.0-TPB': 1})
        self.assertEqual(sql("""select nomor, nama, kata_kunci from public.topik
                                where model = 'uji_topik' order by nomor"""),
                         [(0, 'Bioenergi', 'kata0, kunci'), (1, 'Primata', 'kata1, kunci')])

    def test_3_ulang_tidak_menggandakan(self):
        kode, keluaran = self.jalankan()
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('(0 tautan baru, 0 pindah topik)', keluaran)
        self.assertEqual(self.topik_publikasi(), {'2-s2.0-TPA': 0, '2-s2.0-TPB': 1})

    def test_4_topik_tanpa_nama_berhenti(self):
        self.tulis_topik([(0, 'Bioenergi'), (1, '  ')])
        kode, keluaran = self.jalankan()
        self.assertEqual(kode, 2)
        self.assertIn('Topik nomor 1 belum diberi nama', keluaran)
        self.tulis_topik([(0, 'Bioenergi'), (1, 'Primata')])

    def test_5_nomor_topik_tidak_ada_di_tabel(self):
        kode, keluaran = self.jalankan(model=ModelTiruan(topik_lain=7))
        self.assertEqual(kode, 2)
        self.assertIn('tidak ada di uji_topik.csv: [7]', keluaran)
        self.assertEqual(self.topik_publikasi(), {'2-s2.0-TPA': 0, '2-s2.0-TPB': 1})

    def test_6_file_model_tidak_ada(self):
        keluar, galat = io.StringIO(), io.StringIO()
        with redirect_stdout(keluar), redirect_stderr(galat):
            kode = perbarui_topik.main(['--folder-topik', str(self.folder), '--model', 'tidak_ada', '--kering'])
        self.assertEqual(kode, 2)
        self.assertIn('File model topik tidak ditemukan', galat.getvalue())

    def test_6b_url_db_bukan_alamat_tidak_ditampilkan(self):
        keluar, galat = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, {'DATABASE_URL': '0123abcdrahasia'}), \
                redirect_stdout(keluar), redirect_stderr(galat):
            kode = perbarui_topik.main(['--folder-topik', str(self.folder), '--model', 'uji_topik', '--kering'])
        self.assertEqual(kode, 2)
        self.assertIn('bukan alamat database yang lengkap', galat.getvalue())
        self.assertNotIn('0123abcdrahasia', keluar.getvalue() + galat.getvalue())

    def test_7_model_bawaan_ada_di_repositori(self):
        topik = perbarui_topik.baca_topik(perbarui_topik.FOLDER_TOPIK / f'{perbarui_topik.MODEL_BAWAAN}.csv')
        self.assertEqual([t['nomor'] for t in topik], list(range(27)))
        self.assertTrue((perbarui_topik.FOLDER_TOPIK / f'{perbarui_topik.MODEL_BAWAAN}.pickle').exists())

    def test_8_jenis_dokumen(self):
        f = perbarui_topik.jenis_riset
        self.assertTrue(f('Article') and f('Review') and f('Conference Paper') and f(None))
        self.assertFalse(f('Erratum') or f('Short Survey') or f('Conference Review') or f('Retracted'))


class ModelLatihTiruan:
    """Pengganti model BERTopic hasil latih_topik.latih()."""
    def get_topic(self, nomor):
        return [(f'kata{nomor}{i}', 0.1) for i in range(12)]

    def get_representative_docs(self, nomor):
        if nomor == 1:
            raise KeyError(nomor)   # contoh judul diambil dari publikasi terbaru
        return ['Judul wakil. Abstrak wakil']


class UjiLatihTopik(unittest.TestCase):
    """latih_topik.py melatih model baru tanpa menyentuh model yang dipakai, dengan tabel nama untuk pakar."""

    @classmethod
    def setUpClass(cls):
        cls.folder = DIR / '_folder_latih_uji'
        cls.folder.mkdir(exist_ok=True)
        (cls.folder / 'lama.pickle').write_bytes(b'model lama tiruan')
        with open(cls.folder / 'lama.csv', 'w', encoding='utf-8-sig', newline='') as f:
            f.write('topik_id;nama_topik_disepakati;kata_kunci\n0;Bioenergi;a\n1;Primata;b\n')
        pen = sql("""insert into public.peneliti (nama, nama_tanpa_gelar)
                     values ('Peneliti Latih, M.Si', 'Peneliti Latih') returning id""")[0][0]
        # Tahun 2040-an supaya terpisah dari publikasi uji lain
        for eid, judul, jenis, tahun in [('2-s2.0-LT1', 'Biodiesel CO<sub>2</sub>', 'Article', 2040),
                                         ('2-s2.0-LT2', 'Biogas', 'Article', 2041),
                                         ('2-s2.0-LT3', 'Primata hutan', 'Article', 2040),
                                         ('2-s2.0-LT4', 'Primata kota', 'Review', 2042),
                                         ('2-s2.0-LT5', 'Primata desa', 'Article', 2040),
                                         ('2-s2.0-LT6', 'Ralat', 'Erratum', 2040)]:
            pid = sql("""insert into public.publikasi (scopus_eid, judul, abstrak, jenis_dokumen, tahun)
                         values (%s, %s, null, %s, %s) returning id""", (eid, judul, jenis, tahun))[0][0]
            sql('insert into public.penulis_publikasi values (%s, %s)', (pid, pen))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.folder, ignore_errors=True)
        # Uji perbarui_topik membaca publikasi sejak 2030, jadi data uji ini dibuang lagi
        sql("""delete from public.penulis_publikasi where publikasi_id in
               (select id from public.publikasi where scopus_eid like %s)""", ('2-s2.0-LT%',))
        sql('delete from public.publikasi where scopus_eid like %s', ('2-s2.0-LT%',))

    def jalankan(self, *argv):
        self.teks_latih = None

        def latih(teks, n_neighbors, min_topic_size, metode):
            self.teks_latih = list(teks)
            # Publikasi Biodiesel dan Biogas jadi topik 0, ketiga Primata topik 1
            return ModelLatihTiruan(), [1 if 'Primata' in x else 0 for x in teks], 2

        keluar, galat = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, {'DATABASE_URL': URL_DB}), \
                mock.patch.object(latih_topik, 'latih', latih), \
                mock.patch.object(latih_topik, 'simpan_model', lambda model, path: path.write_bytes(b'baru')), \
                mock.patch.object(latih_topik, 'muat_model', lambda path: ModelTiruan()), \
                redirect_stdout(keluar), redirect_stderr(galat):
            kode = latih_topik.main(['--folder-topik', str(self.folder), '--model-lama', 'lama',
                                     '--tahun-mulai', '2040', '--min-topic-size', '1', *argv])
        return kode, keluar.getvalue() + galat.getvalue()

    def baca_tabel(self, model):
        with open(self.folder / f'{model}.csv', encoding='utf-8-sig', newline='') as f:
            return list(csv.DictReader(f, delimiter=';'))

    def test_1_latih_dan_tabel_untuk_pakar(self):
        kode, keluaran = self.jalankan('--model', 'baru_2041')
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('5 publikasi berpenulis LRI sejak 2040 (1 bukan artikel riset dilewati)', keluaran)
        self.assertIn('Selesai: 2 topik dari 5 publikasi. Terbesar 3 (60.0%), terkecil 2.', keluaran)
        self.assertEqual(self.teks_latih, ['Biodiesel CO2', 'Biogas', 'Primata hutan', 'Primata kota', 'Primata desa'])
        self.assertEqual((self.folder / 'baru_2041.pickle').read_bytes(), b'baru')
        tabel = self.baca_tabel('baru_2041')
        self.assertEqual([b['topik_id'] for b in tabel], ['1', '0'])   # terbesar lebih dulu
        self.assertEqual(tabel[0]['jumlah_publikasi'], '3')
        self.assertEqual(tabel[0]['kata_kunci'], ', '.join(f'kata1{i}' for i in range(10)))
        self.assertEqual(tabel[0]['contoh_judul'], 'Primata kota || Primata hutan || Primata desa')
        self.assertEqual(tabel[0]['mirip_topik_lama'], 'Primata (100%)')
        self.assertEqual(tabel[1]['contoh_judul'], 'Judul wakil')
        self.assertEqual(tabel[1]['mirip_topik_lama'], 'Bioenergi (100%)')
        self.assertEqual({b['nama_topik_disepakati'] for b in tabel}, {''})
        # Nama masih kosong: perbarui_topik.py menolak model ini, dashboard tidak berubah
        with self.assertRaises(perbarui_topik.DataTidakLengkap):
            perbarui_topik.baca_topik(self.folder / 'baru_2041.csv')

    def test_2_model_yang_sudah_ada_tidak_ditimpa(self):
        kode, keluaran = self.jalankan('--model', 'lama')
        self.assertEqual(kode, 2)
        self.assertIn('Model lama sudah ada', keluaran)
        self.assertEqual((self.folder / 'lama.pickle').read_bytes(), b'model lama tiruan')

    def test_3_nama_model_tidak_valid(self):
        kode, keluaran = self.jalankan('--model', 'model baru')
        self.assertEqual(kode, 2)
        self.assertIn('hanya boleh huruf, angka, dan garis bawah', keluaran)

    def test_4_tanpa_model_pembanding(self):
        kode, keluaran = self.jalankan('--model', 'baru_tanpa_banding', '--model-lama', 'tidak_ada')
        self.assertEqual(kode, 0, keluaran)
        self.assertIn('Model pembanding tidak_ada tidak lengkap', keluaran)
        self.assertEqual({b['mirip_topik_lama'] for b in self.baca_tabel('baru_tanpa_banding')}, {''})


if __name__ == '__main__':
    unittest.main(verbosity=2)
