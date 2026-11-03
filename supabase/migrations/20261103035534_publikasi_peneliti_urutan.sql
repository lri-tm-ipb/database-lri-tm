-- =====================================================================
-- Daftar publikasi di dashboard: saringan per peneliti dan pilihan urutan.
--
-- dasbor.publikasi mendapat dua parameter baru di akhir:
--   p_peneliti  nama tanpa gelar, sama dengan isi kolom penulis_lri
--   p_urutan    'judul' (abjad A-Z), 'sitasi' (terbanyak dulu), selain itu terbaru dulu
-- Parameter dan kolom keluaran lama tidak berubah, jadi halaman yang belum
-- diperbarui tetap bisa memanggilnya. Fungsi lama dihapus dulu supaya tidak ada
-- dua versi dengan nama sama (Data API menolak panggilan yang ambigu).
-- =====================================================================

drop function dasbor.publikasi(text, smallint, smallint, text, integer, integer, smallint);

-- Daftar publikasi. Maksimal 100 baris per panggilan; kolom total berisi jumlah
-- seluruh hasil untuk penomoran halaman.
create function dasbor.publikasi(
  p_unit text default null,
  p_tahun smallint default null,
  p_topik smallint default null,
  p_cari text default null,
  p_batas integer default 50,
  p_mulai integer default 0,
  p_periode smallint default null,
  p_peneliti text default null,
  p_urutan text default null)
returns table (
  judul text, tahun smallint, tanggal_terbit date, nama_sumber text, jenis_dokumen text,
  doi text, tautan_scopus text, jumlah_sitasi integer, akses_terbuka boolean,
  penulis_lri text[], unit text[], nomor_topik smallint, topik text, total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  ), model as (
    select private.model_topik_terbaru() as nama
  ), dasar as (
    select p.id, p.judul, p.tahun, p.tanggal_terbit, p.nama_sumber, p.jenis_dokumen, p.doi,
           p.tautan_scopus, p.jumlah_sitasi, p.akses_terbuka,
           array_agg(distinct pe.nama_tanpa_gelar order by pe.nama_tanpa_gelar) as penulis_lri,
           array_agg(distinct u.kode order by u.kode) as unit
    from public.publikasi p
    join public.penulis_publikasi pp on pp.publikasi_id = p.id
    join public.peneliti pe on pe.id = pp.peneliti_id
    join public.peneliti_pusat ps on ps.peneliti_id = pe.id
    join per on ps.periode = per.periode
    join public.pusat u on u.id = ps.pusat_id
    group by p.id
  ), lengkap as (
    select d.*, t.nomor as nomor_topik, t.nama as nama_topik
    from dasar d
    left join (public.topik_publikasi tp
               join public.topik t on t.id = tp.topik_id
               join model on t.model = model.nama) on tp.publikasi_id = d.id
  )
  select l.judul, l.tahun, l.tanggal_terbit, l.nama_sumber, l.jenis_dokumen, l.doi, l.tautan_scopus,
         l.jumlah_sitasi, l.akses_terbuka, l.penulis_lri, l.unit, l.nomor_topik, l.nama_topik,
         count(*) over ()
  from lengkap l
  where (p_unit is null or upper(p_unit) = any (l.unit))
    and (p_tahun is null or l.tahun = p_tahun)
    and (p_topik is null or l.nomor_topik = p_topik)
    and (p_cari is null
         or position(lower(trim(p_cari)) in lower(l.judul || ' ' || coalesce(l.nama_sumber, ''))) > 0)
    and (p_peneliti is null or p_peneliti = any (l.penulis_lri))
  order by
    case when p_urutan = 'sitasi' then l.jumlah_sitasi end desc nulls last,
    case when p_urutan = 'judul' then lower(l.judul) end,
    l.tahun desc nulls last, l.tanggal_terbit desc nulls last, l.judul
  limit least(greatest(coalesce(p_batas, 50), 1), 100)
  offset greatest(coalesce(p_mulai, 0), 0);
$$;

revoke all on function dasbor.publikasi(text, smallint, smallint, text, integer, integer, smallint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function dasbor.publikasi(text, smallint, smallint, text, integer, integer, smallint, text, text)
  to anon, authenticated;
