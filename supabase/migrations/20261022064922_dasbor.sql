-- =====================================================================
-- Prototype database LRI — 7. Akses baca untuk dashboard publik
--
-- Isi:
--   * Schema dasbor: fungsi baca untuk dashboard di situs LRI. Dipanggil
--     lewat Data API dengan publishable key (role anon), jadi SEMUA yang
--     ada di schema ini dianggap publik.
--   * Tabel tetap tertutup. anon hanya bisa menjalankan fungsi di schema
--     dasbor, yang keluarannya sudah dipilah.
--
-- Aturan Elsevier (README bagian B) yang dijaga di sini:
--   * abstrak dan kata kunci penulis tidak pernah dikeluarkan;
--   * jumlah sitasi hanya per publikasi (dasbor.publikasi) dan metrik profil
--     penulis (dasbor.peneliti), tidak pernah dijumlahkan per unit;
--   * setiap publikasi membawa tautan Scopus-nya.
-- Data form kegiatan: email pengisi, ID kiriman, dan tautan dokumentasi
-- (folder Drive bisa terbuka untuk siapa pun yang punya tautannya) tidak
-- dikeluarkan.
--
-- Supaya dashboard ikut berubah tanpa diubah kodenya:
--   * keanggotaan peneliti memakai periode terbaru di peneliti_pusat
--     (bisa diganti lewat parameter p_periode);
--   * topik memakai model yang paling akhir diimpor.
--
-- Setelah dipasang, schema dasbor perlu ditambahkan di Supabase:
-- Settings > Data API > Exposed schemas.
-- =====================================================================

create schema if not exists dasbor;
comment on schema dasbor is
  'Fungsi baca untuk dashboard publik. Semua yang ada di sini bisa dipanggil siapa pun lewat Data API (publishable key).';

revoke all on schema dasbor from public;
grant usage on schema dasbor to anon, authenticated;
alter default privileges for role postgres in schema dasbor
  revoke execute on functions from public;


-- ---------------------------------------------------------------------
-- 1. Pembantu (schema private, tidak bisa dipanggil anon)
-- ---------------------------------------------------------------------
create or replace function private.periode_terbaru()
returns smallint
language sql
stable
set search_path = ''
as $$
  select max(ps.periode) from public.peneliti_pusat ps;
$$;

create or replace function private.model_topik_terbaru()
returns text
language sql
stable
set search_path = ''
as $$
  select t.model from public.topik t
  group by t.model
  order by max(t.dibuat_pada) desc, t.model desc
  limit 1;
$$;

revoke all on function private.periode_terbaru() from public, anon, authenticated, service_role;
revoke all on function private.model_topik_terbaru() from public, anon, authenticated, service_role;


-- ---------------------------------------------------------------------
-- 2. Ringkasan dan unit
-- ---------------------------------------------------------------------
create or replace function dasbor.ringkasan(p_periode smallint default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  ), anggota as (
    select distinct ps.peneliti_id, ps.pusat_id
    from public.peneliti_pusat ps join per on ps.periode = per.periode
  ), pub as (
    select distinct p.id, p.tahun
    from public.publikasi p
    join public.penulis_publikasi pp on pp.publikasi_id = p.id
    where pp.peneliti_id in (select a.peneliti_id from anggota a)
  ), model as (
    select private.model_topik_terbaru() as nama
  )
  select jsonb_build_object(
    'periode',                (select per.periode from per),
    'jumlah_unit',            (select count(distinct a.pusat_id) from anggota a),
    'jumlah_peneliti',        (select count(distinct a.peneliti_id) from anggota a),
    'peneliti_dengan_scopus', (select count(*) from public.peneliti pe
                               where pe.scopus_author_id is not null
                                 and pe.id in (select a.peneliti_id from anggota a)),
    'jumlah_publikasi',       (select count(*) from pub),
    'tahun_terawal',          (select min(pub.tahun) from pub),
    'tahun_terakhir',         (select max(pub.tahun) from pub),
    'data_scopus_per',        (select (max(pe.scopus_diambil_pada) at time zone 'Asia/Jakarta')::date
                               from public.peneliti pe
                               where pe.id in (select a.peneliti_id from anggota a)),
    'model_topik',            (select model.nama from model),
    'jumlah_topik',           (select count(*) from public.topik t join model on t.model = model.nama),
    'jumlah_kegiatan',        (select count(*) from public.kegiatan),
    'kegiatan_terakhir',      (select max(k.tanggal) from public.kegiatan k),
    'sumber_publikasi',       'Scopus (Elsevier)');
$$;

create or replace function dasbor.unit(p_periode smallint default null)
returns table (
  kode text, nama_singkat text, nama_lengkap text, jenis text, situs_web text,
  jumlah_peneliti bigint, peneliti_dengan_scopus bigint, jumlah_publikasi bigint, jumlah_kegiatan bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  )
  select u.kode, u.nama_singkat, u.nama_lengkap, u.jenis, u.situs_web,
    (select count(*) from public.peneliti_pusat ps join per on ps.periode = per.periode
     where ps.pusat_id = u.id),
    (select count(*) from public.peneliti_pusat ps join per on ps.periode = per.periode
     join public.peneliti pe on pe.id = ps.peneliti_id
     where ps.pusat_id = u.id and pe.scopus_author_id is not null),
    (select count(distinct pp.publikasi_id) from public.peneliti_pusat ps join per on ps.periode = per.periode
     join public.penulis_publikasi pp on pp.peneliti_id = ps.peneliti_id
     where ps.pusat_id = u.id),
    (select count(*) from public.kegiatan k where k.pusat_id = u.id)
  from public.pusat u
  where u.aktif
  order by u.kode;
$$;


-- ---------------------------------------------------------------------
-- 3. Publikasi
-- ---------------------------------------------------------------------
-- Jumlah publikasi per unit per tahun, plus baris kode 'SEMUA' (tanpa dobel:
-- publikasi bersama beberapa unit dihitung sekali).
create or replace function dasbor.publikasi_per_tahun(p_periode smallint default null)
returns table (kode text, tahun smallint, jumlah bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  ), pub_unit as (
    select distinct u.kode, p.id, p.tahun
    from public.publikasi p
    join public.penulis_publikasi pp on pp.publikasi_id = p.id
    join public.peneliti_pusat ps on ps.peneliti_id = pp.peneliti_id
    join per on ps.periode = per.periode
    join public.pusat u on u.id = ps.pusat_id
    where p.tahun is not null
  )
  select x.kode, x.tahun, count(*) from pub_unit x group by x.kode, x.tahun
  union all
  select 'SEMUA', x.tahun, count(distinct x.id) from pub_unit x group by x.tahun
  order by 1, 2;
$$;

-- Daftar publikasi, terbaru lebih dulu. Maksimal 100 baris per panggilan;
-- kolom total berisi jumlah seluruh hasil untuk penomoran halaman.
create or replace function dasbor.publikasi(
  p_unit text default null,
  p_tahun smallint default null,
  p_topik smallint default null,
  p_cari text default null,
  p_batas integer default 50,
  p_mulai integer default 0,
  p_periode smallint default null)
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
  order by l.tahun desc nulls last, l.tanggal_terbit desc nulls last, l.judul
  limit least(greatest(coalesce(p_batas, 50), 1), 100)
  offset greatest(coalesce(p_mulai, 0), 0);
$$;


-- ---------------------------------------------------------------------
-- 4. Peneliti dan metrik profil Scopus (metrik terbaru)
-- ---------------------------------------------------------------------
create or replace function dasbor.peneliti(p_unit text default null, p_periode smallint default null)
returns table (
  nama text, nama_tanpa_gelar text, unit text[], scopus_author_id text, profil_scopus text,
  jumlah_publikasi bigint, publikasi_sejak_2023 bigint,
  h_index integer, jumlah_dokumen integer, jumlah_sitasi integer, metrik_per date)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  ), anggota as (
    select pe.id, pe.nama, pe.nama_tanpa_gelar, pe.scopus_author_id,
           array_agg(u.kode order by u.kode) as unit
    from public.peneliti pe
    join public.peneliti_pusat ps on ps.peneliti_id = pe.id
    join per on ps.periode = per.periode
    join public.pusat u on u.id = ps.pusat_id
    group by pe.id
  ), metrik as (
    select distinct on (m.peneliti_id) m.peneliti_id, m.h_index, m.jumlah_dokumen, m.jumlah_sitasi, m.tanggal
    from public.metrik_scopus m
    order by m.peneliti_id, m.tanggal desc
  )
  select a.nama, a.nama_tanpa_gelar, a.unit, a.scopus_author_id,
         case when a.scopus_author_id is not null
              then 'https://www.scopus.com/authid/detail.uri?authorId=' || a.scopus_author_id end,
         (select count(*) from public.penulis_publikasi pp where pp.peneliti_id = a.id),
         (select count(*) from public.penulis_publikasi pp
          join public.publikasi p on p.id = pp.publikasi_id
          where pp.peneliti_id = a.id and p.tahun >= 2023),
         m.h_index, m.jumlah_dokumen, m.jumlah_sitasi, m.tanggal
  from anggota a
  left join metrik m on m.peneliti_id = a.id
  where p_unit is null or upper(p_unit) = any (a.unit)
  order by a.nama_tanpa_gelar;
$$;


-- ---------------------------------------------------------------------
-- 5. Topik riset (model yang paling akhir diimpor)
-- ---------------------------------------------------------------------
create or replace function dasbor.topik(p_unit text default null, p_periode smallint default null)
returns table (nomor smallint, nama text, kata_kunci_topik text, jumlah_publikasi bigint, jumlah_peneliti bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  ), model as (
    select private.model_topik_terbaru() as nama
  ), penulis as (
    select pp.publikasi_id, pp.peneliti_id, u.kode
    from public.penulis_publikasi pp
    join public.peneliti_pusat ps on ps.peneliti_id = pp.peneliti_id
    join per on ps.periode = per.periode
    join public.pusat u on u.id = ps.pusat_id
  )
  select t.nomor, t.nama, t.kata_kunci, count(distinct tp.publikasi_id), count(distinct pn.peneliti_id)
  from public.topik t
  join model on t.model = model.nama
  join public.topik_publikasi tp on tp.topik_id = t.id
  join penulis pn on pn.publikasi_id = tp.publikasi_id
  where p_unit is null or pn.kode = upper(p_unit)
  group by t.nomor, t.nama, t.kata_kunci
  order by 4 desc, t.nomor;
$$;

create or replace function dasbor.tren_topik(p_unit text default null, p_periode smallint default null)
returns table (nomor smallint, nama text, tahun smallint, jumlah bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_terbaru()) as periode
  ), model as (
    select private.model_topik_terbaru() as nama
  ), penulis as (
    select pp.publikasi_id, u.kode
    from public.penulis_publikasi pp
    join public.peneliti_pusat ps on ps.peneliti_id = pp.peneliti_id
    join per on ps.periode = per.periode
    join public.pusat u on u.id = ps.pusat_id
  )
  select t.nomor, t.nama, p.tahun, count(distinct p.id)
  from public.topik t
  join model on t.model = model.nama
  join public.topik_publikasi tp on tp.topik_id = t.id
  join public.publikasi p on p.id = tp.publikasi_id
  join penulis pn on pn.publikasi_id = p.id
  where p.tahun is not null and (p_unit is null or pn.kode = upper(p_unit))
  group by t.nomor, t.nama, p.tahun
  order by t.nomor, p.tahun;
$$;


-- ---------------------------------------------------------------------
-- 6. Kegiatan dari form (tanpa email, ID kiriman, dan tautan dokumentasi)
-- ---------------------------------------------------------------------
create or replace function dasbor.kegiatan(
  p_unit text default null,
  p_jenis text default null,
  p_tahun integer default null,
  p_cari text default null,
  p_batas integer default 50,
  p_mulai integer default 0)
returns table (
  nama_kegiatan text, tanggal date, unit text, jenis text, lokasi text,
  jumlah_peserta integer, deskripsi text, total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select k.nama_kegiatan, k.tanggal, u.kode, j.nama, k.lokasi, k.jumlah_peserta, k.deskripsi,
         count(*) over ()
  from public.kegiatan k
  join public.pusat u on u.id = k.pusat_id
  join public.jenis_kegiatan j on j.id = k.jenis_id
  where (p_unit is null or u.kode = upper(p_unit))
    and (p_jenis is null or lower(j.nama) = lower(p_jenis))
    and (p_tahun is null or extract(year from k.tanggal) = p_tahun)
    and (p_cari is null
         or position(lower(trim(p_cari)) in lower(k.nama_kegiatan || ' ' || coalesce(k.lokasi, ''))) > 0)
  order by k.tanggal desc, k.nama_kegiatan
  limit least(greatest(coalesce(p_batas, 50), 1), 100)
  offset greatest(coalesce(p_mulai, 0), 0);
$$;

create or replace function dasbor.kegiatan_per_bulan(p_unit text default null)
returns table (bulan date, unit text, jenis text, jumlah bigint, jumlah_peserta bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select date_trunc('month', k.tanggal)::date, u.kode, j.nama, count(*), sum(k.jumlah_peserta)
  from public.kegiatan k
  join public.pusat u on u.id = k.pusat_id
  join public.jenis_kegiatan j on j.id = k.jenis_id
  where p_unit is null or u.kode = upper(p_unit)
  group by 1, 2, 3
  order by 1, 2, 3;
$$;


-- ---------------------------------------------------------------------
-- 7. Hak akses: hanya fungsi di schema dasbor yang terbuka untuk publik
-- ---------------------------------------------------------------------
revoke all on all functions in schema dasbor from public, anon, authenticated, service_role;
grant execute on all functions in schema dasbor to anon, authenticated;
