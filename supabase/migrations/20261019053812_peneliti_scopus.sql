-- =====================================================================
-- Prototype database LRI — 3. Peneliti dan data Scopus
--
-- Isi:
--   * Dua unit baru (BRAIN dan LRI-TM), jenis unit, dan nama lain unit
--   * Tabel peneliti dan keanggotaannya di unit per tahun
--   * Tabel publikasi, penulis_publikasi, dan metrik_scopus untuk hasil
--     pengambilan Scopus API
--   * Role pengambil_scopus untuk skrip ambil_scopus.py. Role ini hanya
--     bisa membaca daftar peneliti dan menyimpan hasil Scopus.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Unit
-- ---------------------------------------------------------------------
alter table public.pusat
  add column jenis text not null default 'Pusat studi',
  add column alias text[] not null default '{}';
alter table public.pusat
  add constraint pusat_jenis_valid check (jenis in ('Pusat studi', 'Kelompok riset', 'Lembaga'));
comment on column public.pusat.alias is
  'Nama lain unit di berbagai sumber data, misalnya "PS Sawit". Dipakai saat impor.';

update public.pusat set alias = array['Biotech'] where kode = 'BIOTECH';
update public.pusat set alias = array['PS Sawit', 'PSSawit', 'Sawit'] where kode = 'SAWIT';

insert into public.pusat (lembaga_id, kode, nama_singkat, nama_lengkap, situs_web, jenis, alias)
select l.id, v.kode, v.nama_singkat, v.nama_lengkap, v.situs_web, v.jenis, v.alias
from public.lembaga l
cross join (values
  ('BRAIN',  'BRAIN',  'Kelompok Riset BRAIN IPB University',        'https://brain.ipb.ac.id/',                  'Kelompok riset', array[]::text[]),
  ('LRI-TM', 'LRI-TM', 'Lembaga Riset Internasional Teknologi Maju', 'https://lri.ipb.ac.id/lri-teknologi-maju/', 'Lembaga',        array['LRI TM', 'LRITM'])
) as v (kode, nama_singkat, nama_lengkap, situs_web, jenis, alias)
where l.kode = 'LRI-TM';

-- Mencari id unit dari kode, nama singkat, atau nama lain (tidak peka huruf besar)
create or replace function private.cari_pusat_id(p_teks text)
returns smallint
language sql
stable
set search_path = ''
as $$
  select p.id
  from public.pusat p
  where lower(btrim(p_teks)) = lower(p.kode)
     or lower(btrim(p_teks)) = lower(p.nama_singkat)
     or lower(btrim(p_teks)) = any (select lower(a) from unnest(p.alias) as a)
  order by p.id
  limit 1;
$$;


-- ---------------------------------------------------------------------
-- 2. Peneliti
-- ---------------------------------------------------------------------
create table public.peneliti (
  id                   bigint generated always as identity primary key,
  nama                 text not null,           -- nama lengkap dengan gelar, seperti di sumber
  nama_tanpa_gelar     text not null,           -- untuk tampilan dashboard dan pencocokan
  scopus_author_id     text unique,
  google_scholar_id    text unique,
  aktif                boolean not null default true,
  catatan              text,
  scopus_diambil_pada  timestamptz,             -- terakhir kali data Scopus diambil
  dibuat_pada          timestamptz not null default now(),
  diperbarui_pada      timestamptz not null default now(),

  constraint peneliti_scopus_format
    check (scopus_author_id is null or scopus_author_id ~ '^\d{5,15}$')
);
comment on table public.peneliti is
  'Peneliti dan dosen di unit LRI. Satu baris per orang.';
create index peneliti_nama_tanpa_gelar_idx on public.peneliti (lower(nama_tanpa_gelar));

create table public.peneliti_pusat (
  peneliti_id  bigint   not null references public.peneliti (id) on delete cascade,
  pusat_id     smallint not null references public.pusat (id),
  periode      smallint not null,
  kategori     text,    -- misalnya Peneliti Dosen ASN, Peneliti Kontrak Pusat
  primary key (peneliti_id, pusat_id, periode)
);
comment on table public.peneliti_pusat is
  'Keanggotaan peneliti di unit per tahun. Satu peneliti bisa tercatat di lebih dari satu unit.';
create index peneliti_pusat_pusat_id_idx on public.peneliti_pusat (pusat_id, periode);


-- ---------------------------------------------------------------------
-- 3. Data dari Scopus API
-- ---------------------------------------------------------------------
create table public.publikasi (
  id               bigint generated always as identity primary key,
  scopus_eid       text not null unique,      -- misalnya 2-s2.0-85123456789
  doi              text,
  judul            text not null,
  tahun            smallint,
  tanggal_terbit   date,
  nama_sumber      text,                      -- nama jurnal atau prosiding
  jenis_sumber     text,                      -- Journal, Conference Proceeding, ...
  jenis_dokumen    text,                      -- Article, Review, Conference Paper, ...
  issn             text,
  jumlah_sitasi    integer,
  akses_terbuka    boolean,
  kata_kunci       text,
  abstrak          text,
  tautan_scopus    text,
  diambil_pada     timestamptz not null default now(),
  dibuat_pada      timestamptz not null default now(),
  diperbarui_pada  timestamptz not null default now()
);
comment on table public.publikasi is
  'Publikasi terindeks Scopus milik peneliti LRI. Sumber: Scopus (Elsevier).';
comment on column public.publikasi.abstrak is
  'Hanya untuk analisis internal, misalnya pemodelan topik. Kebijakan Elsevier melarang abstrak ditampilkan publik.';
comment on column public.publikasi.jumlah_sitasi is
  'Untuk analisis internal. Kebijakan Elsevier melarang jumlah sitasi dijumlahkan untuk tampilan publik.';
create index publikasi_tahun_idx on public.publikasi (tahun);
create index publikasi_doi_idx on public.publikasi (lower(doi));

create table public.penulis_publikasi (
  publikasi_id  bigint not null references public.publikasi (id) on delete cascade,
  peneliti_id   bigint not null references public.peneliti (id) on delete cascade,
  primary key (publikasi_id, peneliti_id)
);
comment on table public.penulis_publikasi is
  'Penghubung publikasi dengan peneliti LRI. Satu publikasi bisa ditulis beberapa peneliti LRI.';
create index penulis_publikasi_peneliti_id_idx on public.penulis_publikasi (peneliti_id);

create table public.metrik_scopus (
  peneliti_id     bigint not null references public.peneliti (id) on delete cascade,
  tanggal         date   not null,
  jumlah_dokumen  integer,
  jumlah_sitasi   integer,
  h_index         integer,
  primary key (peneliti_id, tanggal)
);
comment on table public.metrik_scopus is
  'Riwayat metrik profil Scopus per peneliti, satu baris per tanggal pengambilan.';

create trigger peneliti_atur_diperbarui_pada
  before update on public.peneliti
  for each row execute function private.atur_diperbarui_pada();
create trigger publikasi_atur_diperbarui_pada
  before update on public.publikasi
  for each row execute function private.atur_diperbarui_pada();


-- ---------------------------------------------------------------------
-- 4. RLS aktif, tanpa akses untuk role publik
-- ---------------------------------------------------------------------
alter table public.peneliti          enable row level security;
alter table public.peneliti_pusat    enable row level security;
alter table public.publikasi         enable row level security;
alter table public.penulis_publikasi enable row level security;
alter table public.metrik_scopus     enable row level security;

revoke all on table public.peneliti, public.peneliti_pusat, public.publikasi,
                    public.penulis_publikasi, public.metrik_scopus
  from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;


-- ---------------------------------------------------------------------
-- 5. Impor daftar peneliti
--
-- p_baris: [{"nama", "nama_tanpa_gelar", "unit", "kategori",
--            "scopus_author_id", "google_scholar_id", "catatan"}, ...]
-- Satu baris per peneliti per unit. Peneliti yang sudah ada dicocokkan
-- lewat ID Scopus, ID Google Scholar, lalu nama tanpa gelar.
-- ---------------------------------------------------------------------
create or replace function private.impor_peneliti(p_baris jsonb, p_periode smallint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  r           record;
  v_pusat_id  smallint;
  v_id        bigint;
  v_nama_ada  text;
  v_baru      integer := 0;
  v_ubah      integer := 0;
  v_anggota   integer := 0;
  v_galat     text[] := array[]::text[];
begin
  if p_periode is null or p_periode < 2000 or p_periode > 2100 then
    raise exception 'Periode tidak valid: %', p_periode;
  end if;

  for r in
    select * from jsonb_to_recordset(coalesce(p_baris, '[]'::jsonb)) as x (
      nama text, nama_tanpa_gelar text, unit text, kategori text,
      scopus_author_id text, google_scholar_id text, catatan text)
  loop
    if r.nama is null or r.nama_tanpa_gelar is null then
      v_galat := array_append(v_galat, 'Baris tanpa nama dilewati');
      continue;
    end if;

    v_pusat_id := private.cari_pusat_id(r.unit);
    if v_pusat_id is null then
      v_galat := array_append(v_galat, format('%s: unit "%s" tidak dikenal', r.nama_tanpa_gelar, r.unit));
      continue;
    end if;

    -- Cari peneliti yang sudah ada: ID Scopus, ID Google Scholar, lalu nama
    v_id := null;
    v_nama_ada := null;
    if r.scopus_author_id is not null then
      select p.id, p.nama_tanpa_gelar into v_id, v_nama_ada
      from public.peneliti p where p.scopus_author_id = r.scopus_author_id;
    end if;
    if v_id is null and r.google_scholar_id is not null then
      select p.id, p.nama_tanpa_gelar into v_id, v_nama_ada
      from public.peneliti p where p.google_scholar_id = r.google_scholar_id;
    end if;
    if v_id is not null and lower(v_nama_ada) <> lower(r.nama_tanpa_gelar) then
      v_galat := array_append(v_galat, format(
        '%s: ID Scopus atau Google Scholar sudah dipakai %s. Baris dilewati, periksa datanya.',
        r.nama_tanpa_gelar, v_nama_ada));
      continue;
    end if;
    if v_id is null then
      select p.id into v_id
      from public.peneliti p
      where lower(p.nama_tanpa_gelar) = lower(r.nama_tanpa_gelar)
      order by p.id
      limit 1;
    end if;

    begin
      if v_id is null then
        insert into public.peneliti (nama, nama_tanpa_gelar, scopus_author_id, google_scholar_id, catatan)
        values (r.nama, r.nama_tanpa_gelar, r.scopus_author_id, r.google_scholar_id, r.catatan)
        returning id into v_id;
        v_baru := v_baru + 1;
      else
        update public.peneliti p
           set scopus_author_id  = coalesce(p.scopus_author_id, r.scopus_author_id),
               google_scholar_id = coalesce(p.google_scholar_id, r.google_scholar_id),
               catatan           = coalesce(r.catatan, p.catatan),
               aktif             = true
         where p.id = v_id;
        v_ubah := v_ubah + 1;
      end if;
    exception when unique_violation then
      v_galat := array_append(v_galat, format(
        '%s: ID Scopus atau Google Scholar sudah dipakai peneliti lain. Baris dilewati.', r.nama_tanpa_gelar));
      continue;
    end;

    insert into public.peneliti_pusat (peneliti_id, pusat_id, periode, kategori)
    values (v_id, v_pusat_id, p_periode, r.kategori)
    on conflict (peneliti_id, pusat_id, periode) do update set kategori = excluded.kategori;
    v_anggota := v_anggota + 1;
  end loop;

  return jsonb_build_object(
    'peneliti_baru', v_baru,
    'peneliti_diperbarui', v_ubah,
    'keanggotaan', v_anggota,
    'galat', to_jsonb(v_galat));
end;
$$;


-- ---------------------------------------------------------------------
-- 6. Fungsi untuk skrip ambil_scopus.py
-- ---------------------------------------------------------------------

-- Peneliti aktif yang punya ID Scopus, yang paling lama belum diambil lebih dulu
create or replace function private.daftar_peneliti_scopus()
returns table (id bigint, nama text, scopus_author_id text, scopus_diambil_pada timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.nama_tanpa_gelar, p.scopus_author_id, p.scopus_diambil_pada
  from public.peneliti p
  where p.aktif and p.scopus_author_id is not null
  order by p.scopus_diambil_pada nulls first, p.id;
$$;

-- Menyimpan hasil Scopus untuk satu peneliti.
-- p_data: {"metrik": {"jumlah_dokumen", "jumlah_sitasi", "h_index"},
--          "publikasi": [{"scopus_eid", "judul", "doi", "tahun", ...}, ...]}
create or replace function private.simpan_hasil_scopus(p_peneliti_id bigint, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tanggal  date    := (now() at time zone 'Asia/Jakarta')::date;
  v_metrik   jsonb   := p_data -> 'metrik';
  v_baru     integer := 0;
  v_ubah     integer := 0;
begin
  if not exists (select 1 from public.peneliti p where p.id = p_peneliti_id) then
    raise exception 'Peneliti dengan id % tidak ditemukan', p_peneliti_id;
  end if;

  if v_metrik is not null and jsonb_typeof(v_metrik) = 'object' then
    insert into public.metrik_scopus (peneliti_id, tanggal, jumlah_dokumen, jumlah_sitasi, h_index)
    values (p_peneliti_id, v_tanggal,
            (v_metrik ->> 'jumlah_dokumen')::integer,
            (v_metrik ->> 'jumlah_sitasi')::integer,
            (v_metrik ->> 'h_index')::integer)
    on conflict (peneliti_id, tanggal) do update
      set jumlah_dokumen = excluded.jumlah_dokumen,
          jumlah_sitasi  = excluded.jumlah_sitasi,
          h_index        = excluded.h_index;
  end if;

  with masuk as (
    select distinct on (x.scopus_eid) x.*
    from jsonb_to_recordset(coalesce(p_data -> 'publikasi', '[]'::jsonb)) as x (
      scopus_eid text, doi text, judul text, tahun smallint, tanggal_terbit date,
      nama_sumber text, jenis_sumber text, jenis_dokumen text, issn text,
      jumlah_sitasi integer, akses_terbuka boolean, kata_kunci text, abstrak text,
      tautan_scopus text)
    where x.scopus_eid is not null and x.judul is not null
    order by x.scopus_eid
  ), simpan as (
    insert into public.publikasi as p (
      scopus_eid, doi, judul, tahun, tanggal_terbit, nama_sumber, jenis_sumber,
      jenis_dokumen, issn, jumlah_sitasi, akses_terbuka, kata_kunci, abstrak,
      tautan_scopus, diambil_pada)
    select m.scopus_eid, m.doi, m.judul, m.tahun, m.tanggal_terbit, m.nama_sumber, m.jenis_sumber,
           m.jenis_dokumen, m.issn, m.jumlah_sitasi, m.akses_terbuka, m.kata_kunci, m.abstrak,
           m.tautan_scopus, now()
    from masuk m
    on conflict (scopus_eid) do update set
      doi            = coalesce(excluded.doi, p.doi),
      judul          = excluded.judul,
      tahun          = coalesce(excluded.tahun, p.tahun),
      tanggal_terbit = coalesce(excluded.tanggal_terbit, p.tanggal_terbit),
      nama_sumber    = coalesce(excluded.nama_sumber, p.nama_sumber),
      jenis_sumber   = coalesce(excluded.jenis_sumber, p.jenis_sumber),
      jenis_dokumen  = coalesce(excluded.jenis_dokumen, p.jenis_dokumen),
      issn           = coalesce(excluded.issn, p.issn),
      jumlah_sitasi  = coalesce(excluded.jumlah_sitasi, p.jumlah_sitasi),
      akses_terbuka  = coalesce(excluded.akses_terbuka, p.akses_terbuka),
      kata_kunci     = coalesce(excluded.kata_kunci, p.kata_kunci),
      abstrak        = coalesce(excluded.abstrak, p.abstrak),
      tautan_scopus  = coalesce(excluded.tautan_scopus, p.tautan_scopus),
      diambil_pada   = now()
    returning p.id, (p.xmax = 0) as baru
  ), hubung as (
    insert into public.penulis_publikasi (publikasi_id, peneliti_id)
    select s.id, p_peneliti_id from simpan s
    on conflict do nothing
  )
  select count(*) filter (where s.baru), count(*) filter (where not s.baru)
    into v_baru, v_ubah
  from simpan s;

  update public.peneliti p set scopus_diambil_pada = now() where p.id = p_peneliti_id;

  return jsonb_build_object('publikasi_baru', v_baru, 'publikasi_diperbarui', v_ubah);
end;
$$;

-- Membuat kata sandi baru untuk role pengambil_scopus dan mengaktifkan login.
-- Kata sandi hanya ditampilkan sekali:
--   select private.atur_kata_sandi_pengambil_scopus();
create or replace function private.atur_kata_sandi_pengambil_scopus()
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_sandi text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  execute format('alter role pengambil_scopus with login password %L', v_sandi);
  return v_sandi;
end;
$$;


-- ---------------------------------------------------------------------
-- 7. Role untuk skrip ambil_scopus.py
-- Login dimatikan sampai admin menjalankan atur_kata_sandi_pengambil_scopus()
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'pengambil_scopus') then
    create role pengambil_scopus nologin noinherit;
  end if;
end;
$$;
comment on role pengambil_scopus is
  'Dipakai skrip ambil_scopus.py. Hanya bisa membaca daftar peneliti dan menyimpan hasil Scopus.';

revoke all on all functions in schema private from public, anon, authenticated, service_role;
grant usage on schema private to pengambil_scopus;
grant execute on function private.daftar_peneliti_scopus() to pengambil_scopus;
grant execute on function private.simpan_hasil_scopus(bigint, jsonb) to pengambil_scopus;
