#!/usr/bin/env python3
"""
Menempelkan publikasi ke topik riset dan menyimpannya ke database Supabase.

Bahan di folder topik/ (ikut repositori):
  <model>.pickle   model BERTopic tersimpan (dibuat latih_topik.py; model Oktober 2026 dari
                   proyek lri-tm-topik)
  <model>.csv      nomor, nama, dan kata kunci tiap topik (kolom topik_id;nama_topik_disepakati;kata_kunci)

Langkahnya:
1. Ambil publikasi berpenulis LRI sejak 2023 lewat private.daftar_publikasi_topik
   (role pengambil_scopus, DATABASE_URL di file .env).
2. Lewati jenis dokumen yang bukan publikasi riset (erratum, editorial, dan lainnya),
   sama seperti saat model dilatih.
3. Tempelkan tiap publikasi ke topik yang sudah ada. Model tidak dilatih ulang, jadi
   nama topik tetap. Publikasi yang tidak masuk topik mana pun ditempelkan ke topik
   terdekat.
4. Simpan lewat private.simpan_topik.

Paket BERTopic dipasang dari requirements-topik.txt, dengan versi yang sama persis dengan
proyek lri-tm-topik. Pertama kali dijalankan, model bahasa (sekitar 460 MB) diunduh.

Model baru dibuat latih_topik.py. Setelah nama topiknya diisi, jalankan skrip ini dengan
--model <model baru>, lalu ganti MODEL_BAWAAN supaya pembaruan bulanan ikut memakainya.

Contoh:
  python perbarui_topik.py --kering    # tempelkan topik tanpa menyimpan
  python perbarui_topik.py
"""
import argparse
import csv
import json
import logging
import os
import re
import sys
from collections import Counter
from pathlib import Path

from ambil_scopus import PESAN_URL_DB_SALAH, muat_env, url_db_lengkap

MODEL_BAWAAN = 'bertopic_lri_tm_scopus_2026_10'   # model 27 topik, dilatih 22 Oktober 2026
FOLDER_TOPIK = Path(__file__).resolve().parent.parent / 'topik'
TAHUN_MULAI = 2023   # LRI-TM berdiri; model dilatih dengan publikasi sejak tahun ini

# Model embedding multibahasa (Indonesia + Inggris) semua model topik. Namanya ikut tersimpan
# di model; di sini untuk melatih model baru dan memeriksa apakah sudah ada di komputer.
NAMA_EMBEDDING = 'paraphrase-multilingual-MiniLM-L12-v2'

# Disamakan dengan proyek topik (src/03_bersihkan_data.py dan src/02_tarik_publikasi_scopus.py),
# supaya teks yang ditempelkan sama dengan teks saat model dilatih.
JENIS_DIKECUALIKAN = {'erratum', 'note', 'letter', 'editorial', 'conference-review', 'short-survey', 'retracted'}
TAG_MARKUP = re.compile(r'</?(?:inf|sup|sub|italic|bold|i|b|br|hr|u|em|strong)/?>', re.IGNORECASE)


class DataTidakLengkap(Exception):
    pass


def baca_topik(path):
    """Topik dari tabel topik. Semua topik harus sudah bernama."""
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


def bersihkan(teks):
    return ' '.join(TAG_MARKUP.sub('', teks or '').split())


def susun_teks(judul, abstrak):
    """Teks yang ditempelkan ke topik: judul, lalu abstrak kalau ada."""
    judul, abstrak = bersihkan(judul), bersihkan(abstrak)
    return f'{judul}. {abstrak}' if abstrak else judul


def jenis_riset(jenis_dokumen):
    return '-'.join((jenis_dokumen or '').lower().split()) not in JENIS_DIKECUALIKAN


def baca_publikasi(url_db, tahun_mulai):
    """(scopus_eid, judul, abstrak, jenis_dokumen, tahun) publikasi berpenulis LRI, urut EID."""
    import psycopg
    with psycopg.connect(url_db, autocommit=True, prepare_threshold=None) as conn:
        return conn.execute('select scopus_eid, judul, abstrak, jenis_dokumen, tahun '
                            'from private.daftar_publikasi_topik(%s::smallint)', (tahun_mulai,)).fetchall()


def senyapkan():
    """Dipanggil sebelum mengimpor BERTopic."""
    os.environ.setdefault('HF_HUB_DISABLE_SYMLINKS_WARNING', '1')
    os.environ.setdefault('HF_HUB_VERBOSITY', 'error')   # tanpa peringatan HF_TOKEN; tidak dibutuhkan
    os.environ.setdefault('TQDM_DISABLE', '1')           # bilah kemajuan mengotori file log
    # Model bahasa yang sudah tersimpan di komputer dipakai tanpa menghubungi Hugging Face,
    # supaya gangguan di server itu tidak menggagalkan pembaruan.
    cache = os.environ.get('HF_HUB_CACHE') or os.path.join(
        os.environ.get('HF_HOME') or os.path.join(os.path.expanduser('~'), '.cache', 'huggingface'), 'hub')
    if any(Path(cache, f'models--sentence-transformers--{NAMA_EMBEDDING}', 'snapshots').glob('*/*')):
        os.environ.setdefault('HF_HUB_OFFLINE', '1')


def muat_model(path):
    """Muat model BERTopic, lalu pasang kembali model embedding-nya (tidak ikut tersimpan)."""
    senyapkan()
    from bertopic import BERTopic
    from bertopic.backend._utils import select_backend

    # Versi paket dikunci di requirements-topik.txt, jadi peringatan pickle BERTopic tidak perlu
    logging.getLogger('BERTopic').setLevel(logging.ERROR)
    model = BERTopic.load(str(path))
    model.verbose = False
    if isinstance(model.embedding_model, str):
        model.embedding_model = select_backend(model.embedding_model)
    return model


def tempelkan_outlier(model, teks, topik):
    """Publikasi yang tidak masuk topik mana pun (-1) ditempelkan ke topik terdekat.

    Sama dengan proyek topik (src/07_perbarui_otomatis.py): kemiripan kosinus antara
    c-TF-IDF publikasi dan c-TF-IDF tiap topik. reduce_outliers() bawaan BERTopic tidak
    bisa dipakai karena model ini tidak lagi mengenal topik -1.
    """
    posisi = [i for i, t in enumerate(topik) if t == -1]
    if not posisi:
        return topik, 0
    from sklearn.metrics.pairwise import cosine_similarity

    daftar = sorted(model.get_topics().keys())
    if model.c_tf_idf_.shape[0] != len(daftar):
        raise RuntimeError('Baris c-TF-IDF model tidak sejajar dengan daftar topiknya; '
                           'penempelan dibatalkan supaya topik tidak tertukar.')
    kandidat = [i for i, t in enumerate(daftar) if t != -1]
    ctfidf = model.ctfidf_model.transform(model.vectorizer_model.transform([teks[i] for i in posisi]))
    kemiripan = cosine_similarity(ctfidf, model.c_tf_idf_[kandidat])
    topik = list(topik)
    for baris, i in enumerate(posisi):
        topik[i] = daftar[kandidat[int(kemiripan[baris].argmax())]]
    return topik, len(posisi)


def tempelkan(model, teks):
    topik, _ = model.transform(teks)
    return tempelkan_outlier(model, teks, [int(t) for t in topik])


def main(argv=None):
    ap = argparse.ArgumentParser(description='Tempelkan publikasi ke topik riset dan simpan ke database.')
    ap.add_argument('--model', default=MODEL_BAWAAN, help=f'nama model di folder topik (bawaan: {MODEL_BAWAAN})')
    ap.add_argument('--folder-topik', default=str(FOLDER_TOPIK), help=f'folder model dan tabel topik '
                                                                      f'(bawaan: {FOLDER_TOPIK})')
    ap.add_argument('--tahun-mulai', type=int, default=TAHUN_MULAI, help=f'bawaan: {TAHUN_MULAI}')
    ap.add_argument('--kering', action='store_true', help='tempelkan topik tanpa menyimpan')
    args = ap.parse_args(argv)

    muat_env(Path(__file__).with_name('.env'))
    folder = Path(args.folder_topik)
    path_model = folder / f'{args.model}.pickle'
    try:
        topik = baca_topik(folder / f'{args.model}.csv')
        if not path_model.exists():
            raise FileNotFoundError(2, 'tidak ditemukan', str(path_model))
    except FileNotFoundError as err:
        print(f'File model topik tidak ditemukan: {err.filename}\n'
              f'Folder topik harus berisi {args.model}.pickle dan {args.model}.csv.', file=sys.stderr)
        return 2
    except DataTidakLengkap as err:
        print(err, file=sys.stderr)
        return 2

    url_db = os.environ.get('DATABASE_URL')
    if not url_db:
        print('DATABASE_URL wajib diisi di file .env.', file=sys.stderr)
        return 2
    if not url_db_lengkap(url_db):
        print(PESAN_URL_DB_SALAH, file=sys.stderr)
        return 2

    import psycopg

    try:
        baris = baca_publikasi(url_db, args.tahun_mulai)
    except psycopg.ProgrammingError:   # alamat tidak bisa dibaca; pesan aslinya memuat isi alamat
        print(PESAN_URL_DB_SALAH, file=sys.stderr)
        return 2
    except psycopg.OperationalError as err:
        print(f'Tidak bisa terhubung ke database Supabase: {str(err).strip()}\n'
              'Periksa DATABASE_URL di file .env (petunjuknya sama dengan ambil_scopus.py).', file=sys.stderr)
        return 1

    riset = [b for b in baris if jenis_riset(b[3])]
    print(f'{len(baris)} publikasi berpenulis LRI sejak {args.tahun_mulai}; '
          f'{len(baris) - len(riset)} dilewati karena bukan artikel riset (erratum, editorial, dan sejenisnya).')
    if not riset:
        print('Tidak ada publikasi untuk ditempelkan ke topik.')
        return 0

    print(f'Memuat model topik {args.model} (pertama kali bisa beberapa menit)...', flush=True)
    model = muat_model(path_model)
    hasil, outlier = tempelkan(model, [susun_teks(b[1], b[2]) for b in riset])

    asing = sorted(set(hasil) - {t['nomor'] for t in topik})
    if asing:
        print(f'Model menghasilkan nomor topik yang tidak ada di {args.model}.csv: {asing}. '
              'Pastikan model dan tabel topiknya berpasangan.', file=sys.stderr)
        return 2

    jumlah = Counter(hasil)
    print(f'{len(hasil)} publikasi ditempelkan ke {len(jumlah)} dari {len(topik)} topik'
          + (f' ({outlier} lewat topik terdekat).' if outlier else '.'))
    if args.kering:
        nama = {t['nomor']: t['nama'] for t in topik}
        for nomor, n in sorted(jumlah.items(), key=lambda x: (-x[1], x[0])):
            print(f'  {n:4}  {nomor:2}. {nama[nomor]}')
        print('Mode kering: tidak ada yang disimpan.')
        return 0

    data = {'topik': topik, 'publikasi': [{'scopus_eid': b[0], 'nomor': n} for b, n in zip(riset, hasil)]}
    try:
        with psycopg.connect(url_db, autocommit=True, prepare_threshold=None) as conn:
            simpan = conn.execute('select private.simpan_topik(%s, %s::jsonb)',
                                  (args.model, json.dumps(data))).fetchone()[0]
    except psycopg.OperationalError as err:
        print(f'Tidak bisa terhubung ke database Supabase: {str(err).strip()}', file=sys.stderr)
        return 1

    print(f'Selesai: {simpan["topik"]} topik disimpan, {simpan["publikasi_cocok"]} publikasi tertaut ke topiknya '
          f'({simpan["tautan_baru"]} tautan baru, {simpan["tautan_dipindah"]} pindah topik).')
    return 0


if __name__ == '__main__':
    sys.exit(main())
