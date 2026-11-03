#!/usr/bin/env python3
"""
Melatih ulang model topik riset (BERTopic) dari publikasi di database.

Jarang dijalankan (misalnya setahun sekali), bukan bagian pembaruan bulanan. Hasilnya model
BARU di folder topik/, dengan nomor topik yang artinya berbeda dari model lama. Dashboard
tidak berubah sampai nama semua topik baru diisi dan perbarui_topik.py dijalankan dengan
model itu.

Alurnya:
1. python latih_topik.py --model bertopic_lri_tm_scopus_2027_10
   -> topik/<model>.pickle dan topik/<model>.csv. Kolom nama_topik_disepakati masih kosong;
      kolom mirip_topik_lama menyebut topik model sekarang yang paling banyak berbagi
      publikasi dengannya.
2. Isi nama tiap topik di <model>.csv bersama pakar. Kalau mirip_topik_lama tinggi, nama
   lama biasanya bisa dipakai lagi.
3. python perbarui_topik.py --model <model>   -> dashboard beralih ke model baru.
4. Ganti MODEL_BAWAAN di perbarui_topik.py supaya pembaruan bulanan memakai model baru.

Setelan bawaan sama dengan pelatihan Oktober 2026 di proyek lri-tm-topik
(src/04_modeling_topik.py): dipilih dari 32 kombinasi untuk 773 publikasi, menghasilkan
27 topik, topik terbesar 8,7%, terkecil 11 publikasi, dan outlier awal paling sedikit.
Kalau korpusnya jauh lebih besar dan topiknya terlalu kecil atau terlalu kasar, coba
--n-neighbors dan --min-topic-size lain dengan nama model percobaan.

Contoh:
  python latih_topik.py --model bertopic_lri_tm_scopus_2027_10
"""
import argparse
import csv
import logging
import os
import re
import sys
from collections import Counter
from pathlib import Path

from ambil_scopus import PESAN_URL_DB_SALAH, muat_env, url_db_lengkap
from perbarui_topik import (FOLDER_TOPIK, MODEL_BAWAAN, NAMA_EMBEDDING, TAHUN_MULAI, DataTidakLengkap,
                            baca_publikasi, baca_topik, jenis_riset, muat_model, senyapkan, susun_teks,
                            tempelkan)

RANDOM_STATE = 42
JUMLAH_KATA_KUNCI = 10
JUMLAH_CONTOH_JUDUL = 3
KOLOM_TABEL = ['topik_id', 'jumlah_publikasi', 'kata_kunci', 'contoh_judul', 'mirip_topik_lama',
               'nama_topik_disepakati', 'catatan']


def latih(teks, n_neighbors, min_topic_size, metode):
    """Latih BERTopic seperti src/04_modeling_topik.py. Hasil: (model, topik per teks, outlier awal)."""
    senyapkan()
    from bertopic import BERTopic
    from bertopic.vectorizers import ClassTfidfTransformer
    from hdbscan import HDBSCAN
    from Sastrawi.StopWordRemover.StopWordRemoverFactory import StopWordRemoverFactory
    from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS, CountVectorizer
    from umap import UMAP

    stopword = sorted(set(StopWordRemoverFactory().get_stop_words()) | set(ENGLISH_STOP_WORDS))
    vectorizer = CountVectorizer(stop_words=stopword, ngram_range=(1, 2), min_df=2)
    ctfidf = ClassTfidfTransformer(reduce_frequent_words=True)
    model = BERTopic(
        embedding_model=NAMA_EMBEDDING,
        umap_model=UMAP(n_neighbors=n_neighbors, n_components=5, min_dist=0.0, metric='cosine',
                        random_state=RANDOM_STATE),
        hdbscan_model=HDBSCAN(min_cluster_size=min_topic_size, metric='euclidean',
                              cluster_selection_method=metode, prediction_data=True),
        vectorizer_model=vectorizer,
        ctfidf_model=ctfidf,
        min_topic_size=min_topic_size,
        language='multilingual',
        calculate_probabilities=False,
        verbose=False,
    )
    # Peringatan "custom list of topic assignments" dari update_topics memang disengaja
    logging.getLogger('BERTopic').setLevel(logging.ERROR)
    topik, _ = model.fit_transform(teks)
    outlier_awal = sum(1 for t in topik if t == -1)
    topik = model.reduce_outliers(teks, topik, strategy='c-tf-idf')
    model.update_topics(teks, topics=topik, vectorizer_model=vectorizer, ctfidf_model=ctfidf)
    return model, [int(t) for t in topik], outlier_awal


def simpan_model(model, path):
    """Simpan tanpa bobot model embedding (459 MB); muat_model memasangnya kembali dari namanya."""
    model.embedding_model = NAMA_EMBEDDING
    model.save(str(path), serialization='pickle')


def contoh_judul(teks):
    """Judul saja dari teks 'judul. abstrak', dipotong 150 karakter."""
    return (teks.split('. ')[0] if '. ' in teks[:200] else teks)[:150]


def susun_tabel(model, riset, topik, topik_lama=None, nama_lama=None):
    """Satu baris per topik baru, terbesar lebih dulu. riset: baris baca_publikasi, sejajar dengan topik."""
    tabel = []
    for nomor in sorted(set(topik) - {-1}):
        posisi = [i for i, t in enumerate(topik) if t == nomor]
        try:
            contoh = model.get_representative_docs(nomor) or []
        except Exception:
            contoh = []
        if not contoh:
            contoh = [riset[i][1] for i in sorted(posisi, key=lambda i: -(riset[i][4] or 0))]
        mirip = ''
        if topik_lama is not None:
            lama, n = Counter(topik_lama[i] for i in posisi).most_common(1)[0]
            mirip = f'{(nama_lama or {}).get(lama, f"topik {lama}")} ({round(100 * n / len(posisi))}%)'
        tabel.append({
            'topik_id': nomor,
            'jumlah_publikasi': len(posisi),
            'kata_kunci': ', '.join(k for k, _ in (model.get_topic(nomor) or [])[:JUMLAH_KATA_KUNCI]),
            'contoh_judul': ' || '.join(contoh_judul(d) for d in contoh[:JUMLAH_CONTOH_JUDUL]),
            'mirip_topik_lama': mirip,
            'nama_topik_disepakati': '',
            'catatan': '',
        })
    return sorted(tabel, key=lambda b: (-b['jumlah_publikasi'], b['topik_id']))


def tulis_tabel(tabel, path):
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=KOLOM_TABEL, delimiter=';', lineterminator='\n')
        w.writeheader()
        w.writerows(tabel)


def main(argv=None):
    ap = argparse.ArgumentParser(description='Latih ulang model topik riset dari publikasi di database.')
    ap.add_argument('--model', required=True, help='nama model baru, misalnya bertopic_lri_tm_scopus_2027_10')
    ap.add_argument('--folder-topik', default=str(FOLDER_TOPIK), help=f'bawaan: {FOLDER_TOPIK}')
    ap.add_argument('--model-lama', default=MODEL_BAWAAN,
                    help=f'model pembanding untuk kolom mirip_topik_lama (bawaan: {MODEL_BAWAAN}); "" = tanpa')
    ap.add_argument('--tahun-mulai', type=int, default=TAHUN_MULAI, help=f'bawaan: {TAHUN_MULAI}')
    ap.add_argument('--n-neighbors', type=int, default=8, help='UMAP (bawaan: 8)')
    ap.add_argument('--min-topic-size', type=int, default=8, help='publikasi minimal per topik (bawaan: 8)')
    ap.add_argument('--metode', choices=['eom', 'leaf'], default='eom', help='HDBSCAN (bawaan: eom)')
    args = ap.parse_args(argv)

    if not re.fullmatch(r'[A-Za-z0-9_]+', args.model):
        print('Nama model hanya boleh huruf, angka, dan garis bawah.', file=sys.stderr)
        return 2
    folder = Path(args.folder_topik)
    path_model, path_tabel = folder / f'{args.model}.pickle', folder / f'{args.model}.csv'
    ada = [p.name for p in (path_model, path_tabel) if p.exists()]
    if ada:
        print(f'Model {args.model} sudah ada ({", ".join(ada)}). Pakai nama model baru; '
              'nama topik yang sudah diisi tidak ditimpa.', file=sys.stderr)
        return 2

    nama_lama, path_lama = None, None
    if args.model_lama:
        path_lama = folder / f'{args.model_lama}.pickle'
        try:
            nama_lama = {t['nomor']: t['nama'] for t in baca_topik(folder / f'{args.model_lama}.csv')}
        except (FileNotFoundError, DataTidakLengkap):
            nama_lama = None
        if nama_lama is None or not path_lama.exists():
            print(f'Model pembanding {args.model_lama} tidak lengkap; kolom mirip_topik_lama dikosongkan.')
            nama_lama, path_lama = None, None

    muat_env(Path(__file__).with_name('.env'))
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
    teks = [susun_teks(b[1], b[2]) for b in riset]
    print(f'{len(riset)} publikasi berpenulis LRI sejak {args.tahun_mulai} ({len(baris) - len(riset)} '
          f'bukan artikel riset dilewati).')
    if len(riset) < 5 * args.min_topic_size:
        print('Publikasinya terlalu sedikit untuk dilatih.', file=sys.stderr)
        return 2

    print(f'Melatih model (n_neighbors={args.n_neighbors}, min_topic_size={args.min_topic_size}, '
          f'{args.metode}); bisa beberapa menit...', flush=True)
    model, topik, outlier_awal = latih(teks, args.n_neighbors, args.min_topic_size, args.metode)

    topik_lama = None
    if path_lama:
        print(f'Membandingkan dengan model {args.model_lama}...', flush=True)
        topik_lama, _ = tempelkan(muat_model(path_lama), teks)

    tabel = susun_tabel(model, riset, topik, topik_lama, nama_lama)
    folder.mkdir(parents=True, exist_ok=True)
    simpan_model(model, path_model)
    tulis_tabel(tabel, path_tabel)

    jumlah = [b['jumlah_publikasi'] for b in tabel]
    print(f'\nSelesai: {len(tabel)} topik dari {len(riset)} publikasi. Terbesar {max(jumlah)} '
          f'({100 * max(jumlah) / len(riset):.1f}%), terkecil {min(jumlah)}. {outlier_awal} publikasi '
          f'({100 * outlier_awal / len(riset):.0f}%) awalnya tidak masuk topik mana pun dan '
          f'ditempelkan ke topik terdekat.')
    print(f'Model: {path_model}\nTabel: {path_tabel}')
    print(f'\nBerikutnya: isi kolom nama_topik_disepakati di {path_tabel.name}, lalu jalankan\n'
          f'  python perbarui_topik.py --model {args.model}\n'
          'dan ganti MODEL_BAWAAN di perbarui_topik.py. Sampai saat itu dashboard tetap memakai model lama.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
