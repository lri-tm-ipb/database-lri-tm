#!/usr/bin/env python3
"""
Mengimpor hasil pemodelan topik dari proyek lri-tm-topik ke database Supabase.

Yang dibaca dari folder proyek topik (hanya dibaca, proyek itu tidak diubah):
  output/tabel_validasi_topik_scopus.csv          nomor, nama, dan kata kunci tiap topik
  data/processed/publikasi_scopus_topik.parquet   topik tiap publikasi
                                                  (kolom openalex_work_id berisi Scopus EID)

Disimpan lewat fungsi private.simpan_topik dengan role pengambil_scopus (DATABASE_URL
di file .env). Publikasinya harus sudah ada di database, yaitu sudah diambil
ambil_scopus.py; EID yang belum ada dilaporkan.

Jalankan setiap kali proyek topik diperbarui. Kalau model topik dilatih ulang, nomor
topik berubah arti: pakai nama model baru lewat --model (dan ganti MODEL_BAWAAN).

Contoh:
  python impor_topik.py --kering     # baca dan periksa, tanpa menyimpan
  python impor_topik.py
  python impor_topik.py --folder-topik D:\\lri-tm-topik --model bertopic_lri_tm_scopus_2026_10
"""
import argparse
import csv
import json
import os
import sys
from pathlib import Path

from ambil_scopus import muat_env

MODEL_BAWAAN = 'bertopic_lri_tm_scopus_2026_10'   # model 27 topik, dilatih 22 Oktober 2026
FOLDER_TOPIK_BAWAAN = r'D:\Users\Downloads\lri-tm-topik'
TABEL = Path('output') / 'tabel_validasi_topik_scopus.csv'
DATASET = Path('data') / 'processed' / 'publikasi_scopus_topik.parquet'


class DataTidakLengkap(Exception):
    pass


def baca_topik(path):
    """Topik dari tabel validasi. Semua topik harus sudah bernama."""
    with open(path, encoding='utf-8-sig', newline='') as f:
        baris = list(csv.DictReader(f, delimiter=';'))
    topik, tanpa_nama = [], []
    for b in baris:
        nomor = int(b['topik_id'])
        if nomor == -1:   # bukan topik: publikasi yang tidak masuk topik mana pun
            continue
        nama = (b.get('nama_topik_disepakati') or '').strip()
        if not nama:
            tanpa_nama.append(nomor)
        topik.append({'nomor': nomor, 'nama': nama, 'kata_kunci': (b.get('kata_kunci') or '').strip() or None})
    if tanpa_nama:
        raise DataTidakLengkap(f'Topik nomor {", ".join(map(str, sorted(tanpa_nama)))} belum diberi nama di '
                               f'{path.name}. Isi dulu kolom nama_topik_disepakati.')
    return sorted(topik, key=lambda t: t['nomor'])


def baca_publikasi(path):
    """Pasangan (EID, nomor topik). Publikasi tanpa topik (-1) dilewati."""
    import pyarrow.parquet as pq
    baris = pq.read_table(path, columns=['openalex_work_id', 'topik_id']).to_pylist()
    return [{'scopus_eid': b['openalex_work_id'], 'nomor': int(b['topik_id'])}
            for b in baris
            if b['openalex_work_id'] and b['topik_id'] is not None and int(b['topik_id']) != -1]


def main(argv=None):
    ap = argparse.ArgumentParser(description='Impor topik dari proyek lri-tm-topik ke database.')
    ap.add_argument('--folder-topik', help=f'folder proyek lri-tm-topik (bawaan: FOLDER_TOPIK di .env '
                                           f'atau {FOLDER_TOPIK_BAWAAN})')
    ap.add_argument('--model', default=MODEL_BAWAAN, help=f'nama model di database (bawaan: {MODEL_BAWAAN})')
    ap.add_argument('--kering', action='store_true', help='baca dan periksa tanpa menyimpan')
    args = ap.parse_args(argv)

    muat_env(Path(__file__).with_name('.env'))
    folder = Path(args.folder_topik or os.environ.get('FOLDER_TOPIK') or FOLDER_TOPIK_BAWAAN)

    try:
        topik = baca_topik(folder / TABEL)
        publikasi = baca_publikasi(folder / DATASET)
    except FileNotFoundError as err:
        print(f'File proyek topik tidak ditemukan: {err.filename}\n'
              f'Periksa letak folder proyek topik (sekarang: {folder}), atau pakai --folder-topik.',
              file=sys.stderr)
        return 2
    except DataTidakLengkap as err:
        print(err, file=sys.stderr)
        return 2

    asing = sorted({p['nomor'] for p in publikasi} - {t['nomor'] for t in topik})
    if asing:
        print(f'Ada publikasi dengan nomor topik yang tidak ada di tabel topik: {asing}. '
              'Jalankan ulang 05_siapkan_tabel_validasi.py di proyek topik.', file=sys.stderr)
        return 2

    print(f'Model {args.model}: {len(topik)} topik, {len(publikasi)} publikasi, dari {folder}.')
    if args.kering:
        print('Mode kering: tidak ada yang disimpan.')
        return 0

    url_db = os.environ.get('DATABASE_URL')
    if not url_db:
        print('DATABASE_URL wajib diisi di file .env.', file=sys.stderr)
        return 2

    import psycopg
    try:
        with psycopg.connect(url_db, autocommit=True, prepare_threshold=None) as conn:
            hasil = conn.execute('select private.simpan_topik(%s, %s::jsonb)',
                                 (args.model, json.dumps({'topik': topik, 'publikasi': publikasi}))).fetchone()[0]
    except psycopg.OperationalError as err:
        print(f'Tidak bisa terhubung ke database Supabase: {str(err).strip()}\n'
              'Periksa DATABASE_URL di file .env (petunjuknya sama dengan ambil_scopus.py).', file=sys.stderr)
        return 1

    print(f'Selesai: {hasil["topik"]} topik disimpan, {hasil["publikasi_cocok"]} publikasi tertaut ke topiknya '
          f'({hasil["tautan_baru"]} tautan baru, {hasil["tautan_dipindah"]} pindah topik).')
    eid = hasil['eid_tidak_dikenal']
    if eid:
        print(f'{len(eid)} publikasi belum ada di database, jadi belum bertopik (contoh: {", ".join(eid[:3])}). '
              'Jalankan ambil_scopus.py dulu, lalu jalankan impor ini lagi.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
