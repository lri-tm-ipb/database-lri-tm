#!/usr/bin/env python3
"""
Impor daftar peneliti dari file Excel ke database LRI.

Format file yang dibaca (sama dengan Peneliti_Dosen_Pusat_Studi_LRITM_2026.xlsx):
  No | Nama (sesuai data) | Pusat Studi | Kategori | Link Scopus | Link Google Scholar
Baris judul kelompok (misalnya "BIOTECH — 15 baris") dilewati otomatis.

Yang dilakukan skrip ini:
  * mengambil ID Scopus (authorId=...) dan ID Google Scholar (user=...) dari tautan
  * membuat nama tanpa gelar untuk tampilan dashboard dan pencocokan
  * mengosongkan ID Scopus yang sama untuk dua nama berbeda (salah salin) dan menandainya
  * melengkapi ID Scopus yang kosong dari daftar resmi di situs LRI
  * mengirim hasilnya ke fungsi private.impor_peneliti, yang menggabungkan peneliti
    yang sama di beberapa unit

Contoh:
  python impor_peneliti.py Peneliti_2026.xlsx --periode 2026
     (hanya memeriksa file dan mencetak temuan; database tidak diubah)
  python impor_peneliti.py Peneliti_2026.xlsx --periode 2026 --sql impor_2026.sql
     (membuat file SQL; tempel isinya di SQL Editor Supabase, lalu klik Run)
  python impor_peneliti.py Peneliti_2026.xlsx --periode 2026 --kirim
     (langsung ke database; butuh DATABASE_URL_ADMIN di .env, connection string role postgres)
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

from openpyxl import load_workbook

# ID Scopus pimpinan unit yang tercantum di halaman LRI Teknologi Maju
# (https://lri.ipb.ac.id/en/international-research-institute-for-advanced-technology/).
# Dipakai hanya untuk melengkapi peneliti yang tautan Scopus-nya kosong di file.
SCOPUS_DARI_SITUS_LRI = {
    'anas miftah fauzi': '55951561800',
    'wisnu ananta kusuma': '55917396600',
    'dwi andreas santosa': '8977885100',
    'anja meryandini': '57196435468',
    'dyah wulandani': '18839266000',
    'meika syahbana rusli': '57200723971',
    'dwi setyaningsih': '6508356816',
}

GELAR_DEPAN = re.compile(r'^(?:(?:drh|dra|drs|dr|prof|ir|eng)(?:\.\s*|\s+))+', re.IGNORECASE)
GELAR_BELAKANG = re.compile(
    r'\s+(?:s\.?t\.?p|m\.?si|m\.?m|s\.?t|m\.?t|s\.?p|m\.?p|s\.?kom|m\.?s|m\.?sc|m\.?eng|ph\.?d'
    r'|dea|ipm|apvet|m\.?biomed|s\.?kh|s\.?si|agr)\.?$',
    re.IGNORECASE)
POLA_SCOPUS = re.compile(r'authorId=(\d{5,15})', re.IGNORECASE)
POLA_SCHOLAR = re.compile(r'[?&]user=([\w-]+)')


def tanpa_gelar(nama: str) -> str:
    """'Prof. Dr. Ir. Anas Miftah Fauzi, M.Eng.' -> 'Anas Miftah Fauzi'"""
    s = ' '.join(str(nama).replace(' ', ' ').split())
    s = re.sub(r'\s+\.', '.', s)          # "Prof .Dr." -> "Prof.Dr."
    s = s.split(',')[0].strip()           # gelar belakang biasanya setelah koma pertama
    s = GELAR_DEPAN.sub('', s).strip()
    sebelum = None
    while sebelum != s:                   # gelar belakang tanpa koma, misalnya "Wibawa STP MSi"
        sebelum = s
        s = GELAR_BELAKANG.sub('', s).strip()
    return s


def kunci_nama(nama: str) -> str:
    return ' '.join(re.sub(r'[^a-z\s]', ' ', tanpa_gelar(nama).lower()).split())


def tautan_sel(sel) -> str:
    """Isi sel kalau berupa URL, atau target hyperlink-nya."""
    nilai = str(sel.value or '').strip()
    if nilai.lower().startswith('http'):
        return nilai
    return (sel.hyperlink.target or '') if sel.hyperlink else ''


def baca_file(path: Path) -> list[dict]:
    wb = load_workbook(path)
    ws = wb.worksheets[0]
    judul = [str(c.value or '').strip().lower() for c in ws[1]]

    def kolom(*kata):
        for i, j in enumerate(judul):
            if any(k in j for k in kata):
                return i
        raise SystemExit(f'Kolom {kata[0]!r} tidak ditemukan di baris pertama {path.name}')

    k_no, k_nama, k_unit = kolom('no'), kolom('nama'), kolom('pusat', 'unit')
    k_kat, k_scopus, k_scholar = kolom('kategori'), kolom('scopus'), kolom('scholar')

    baris = []
    for row in ws.iter_rows(min_row=2):
        no = row[k_no].value
        if not isinstance(no, (int, float)):   # baris judul kelompok atau kosong
            continue
        nama = str(row[k_nama].value or '').strip()
        if not nama:
            continue
        cocok_scopus = POLA_SCOPUS.search(tautan_sel(row[k_scopus]))
        cocok_scholar = POLA_SCHOLAR.search(tautan_sel(row[k_scholar]))
        baris.append({
            'nama': ' '.join(nama.split()),
            'nama_tanpa_gelar': tanpa_gelar(nama),
            'unit': str(row[k_unit].value or '').strip(),
            'kategori': str(row[k_kat].value or '').strip() or None,
            'scopus_author_id': cocok_scopus.group(1) if cocok_scopus else None,
            'google_scholar_id': cocok_scholar.group(1) if cocok_scholar else None,
            'catatan': None,
        })
    return baris


def rapikan(baris: list[dict]) -> list[str]:
    """Memperbaiki masalah umum di data. Mengembalikan daftar temuan untuk dilaporkan."""
    temuan = []

    # 1. ID yang sama dipakai dua nama berbeda: pertahankan yang pertama
    for kolom_id, label in (('scopus_author_id', 'Scopus'), ('google_scholar_id', 'Google Scholar')):
        pemilik = {}
        for b in baris:
            nilai = b[kolom_id]
            if not nilai:
                continue
            k = kunci_nama(b['nama'])
            if nilai in pemilik and pemilik[nilai][0] != k:
                b[kolom_id] = None
                b['catatan'] = (f'ID {label} di file ({nilai}) sama dengan milik '
                                f'{pemilik[nilai][1]}; dikosongkan, perlu dicek.')
                temuan.append(f'{b["nama_tanpa_gelar"]}: ID {label} {nilai} sama dengan '
                              f'{pemilik[nilai][1]}, dikosongkan')
            else:
                pemilik.setdefault(nilai, (k, b['nama_tanpa_gelar']))

    # 2. Lengkapi ID Scopus dari situs LRI
    terpakai = {b['scopus_author_id'] for b in baris if b['scopus_author_id']}
    for b in baris:
        sid = SCOPUS_DARI_SITUS_LRI.get(kunci_nama(b['nama']))
        if not b['scopus_author_id'] and sid and sid not in terpakai:
            b['scopus_author_id'] = sid
            b['catatan'] = ' '.join(filter(None, [b['catatan'], 'ID Scopus dari situs LRI.']))
            temuan.append(f'{b["nama_tanpa_gelar"]}: ID Scopus {sid} diambil dari situs LRI')

    # 3. Nama yang muncul di lebih dari satu unit (akan digabung oleh database)
    unit_per_nama = {}
    for b in baris:
        unit_per_nama.setdefault(kunci_nama(b['nama']), []).append(b['unit'])
    for b in baris:
        units = unit_per_nama.get(kunci_nama(b['nama']), [])
        if len(units) > 1 and b['unit'] == units[0]:
            temuan.append(f'{b["nama_tanpa_gelar"]}: tercatat di {", ".join(units)}, digabung jadi satu peneliti')
    return temuan


def tulis_sql(baris: list[dict], periode: int, path: Path) -> None:
    """File SQL untuk ditempel di SQL Editor Supabase, supaya impor tidak butuh kata sandi database."""
    isi = json.dumps(baris, ensure_ascii=False, indent=1)
    tag = 'json'
    while f'${tag}$' in isi:
        tag += '_'
    path.write_text(
        '-- Tempel seluruh isi file ini di SQL Editor Supabase, lalu klik Run.\n'
        f'-- {len(baris)} baris peneliti untuk periode {int(periode)}.\n'
        f'select private.impor_peneliti(${tag}${isi}${tag}$::jsonb, {int(periode)}::smallint) as hasil;\n',
        encoding='utf-8')


def kirim(baris: list[dict], periode: int, url: str) -> dict:
    import psycopg
    with psycopg.connect(url, autocommit=True, prepare_threshold=None) as conn:
        return conn.execute('select private.impor_peneliti(%s::jsonb, %s::smallint)',
                            (json.dumps(baris), periode)).fetchone()[0]


def muat_env(path: Path) -> None:
    if not path.exists():
        return
    for baris in path.read_text(encoding='utf-8').splitlines():
        baris = baris.strip()
        if baris and not baris.startswith('#') and '=' in baris:
            k, v = baris.split('=', 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='Impor daftar peneliti dari Excel ke database LRI.')
    ap.add_argument('file', type=Path, help='file .xlsx daftar peneliti')
    ap.add_argument('--periode', type=int, required=True, help='tahun keanggotaan, misalnya 2026')
    ap.add_argument('--keluaran', type=Path, help='simpan hasil olahan sebagai JSON')
    ap.add_argument('--sql', type=Path, help='buat file SQL untuk dijalankan di SQL Editor Supabase')
    ap.add_argument('--kirim', action='store_true', help='kirim langsung ke database (butuh DATABASE_URL_ADMIN)')
    args = ap.parse_args(argv)
    if not 2000 <= args.periode <= 2100:
        ap.error('periode harus tahun antara 2000 dan 2100')

    baris = baca_file(args.file)
    temuan = rapikan(baris)
    print(f'{len(baris)} baris peneliti dibaca dari {args.file.name}')
    print(f'  dengan ID Scopus: {sum(1 for b in baris if b["scopus_author_id"])}')
    print(f'  dengan ID Google Scholar: {sum(1 for b in baris if b["google_scholar_id"])}')
    for t in temuan:
        print(f'  - {t}')

    if args.keluaran:
        args.keluaran.write_text(json.dumps(baris, ensure_ascii=False, indent=2), encoding='utf-8')
        print(f'Hasil olahan disimpan di {args.keluaran}')

    if args.sql:
        tulis_sql(baris, args.periode, args.sql)
        print(f'File SQL disimpan di {args.sql}. Tempel isinya di SQL Editor Supabase, lalu klik Run.')

    if args.kirim:
        muat_env(Path(__file__).with_name('.env'))
        url = os.environ.get('DATABASE_URL_ADMIN')
        if not url:
            print('DATABASE_URL_ADMIN belum diisi di .env', file=sys.stderr)
            return 2
        hasil = kirim(baris, args.periode, url)
        print(f'Database: {hasil["peneliti_baru"]} peneliti baru, '
              f'{hasil["peneliti_diperbarui"]} diperbarui, {hasil["keanggotaan"]} keanggotaan unit')
        for g in hasil['galat']:
            print(f'  ! {g}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
