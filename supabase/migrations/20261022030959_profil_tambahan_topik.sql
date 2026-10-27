-- =====================================================================
-- Prototype database LRI — 5. Profil Scopus tambahan dan topik riset
--
-- Isi:
--   * Tabel profil_scopus_tambahan untuk peneliti yang punya lebih dari
--     satu Scopus Author ID (profil ganda). ID utama tetap di
--     peneliti.scopus_author_id.
--   * Pemeriksaan supaya satu ID Scopus hanya dipakai sekali, sebagai ID
--     utama atau tambahan.
--   * Fungsi daftar_profil_tambahan() untuk ambil_scopus.py.
--   * Tabel topik dan topik_publikasi untuk hasil pemodelan topik (BERTopic).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Profil Scopus tambahan
-- ---------------------------------------------------------------------
create table public.profil_scopus_tambahan (
  scopus_author_id  text primary key,
  peneliti_id       bigint not null references public.peneliti (id) on delete cascade,
  catatan           text,
  dibuat_pada       timestamptz not null default now(),

  constraint profil_scopus_tambahan_format check (scopus_author_id ~ '^\d{5,15}$')
);
comment on table public.profil_scopus_tambahan is
  'Scopus Author ID tambahan untuk peneliti yang punya lebih dari satu profil Scopus. ID utama ada di peneliti.scopus_author_id.';
create index profil_scopus_tambahan_peneliti_id_idx on public.profil_scopus_tambahan (peneliti_id);

-- Satu ID Scopus hanya boleh dipakai sekali, sebagai ID utama atau tambahan.
-- Galatnya unique_violation, sehingga impor_peneliti melaporkannya sebagai baris yang dilewati.
create or replace function private.cek_id_scopus_unik()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'peneliti' then
    if new.scopus_author_id is not null and exists (
         select 1 from public.profil_scopus_tambahan t where t.scopus_author_id = new.scopus_author_id) then
      raise exception 'ID Scopus % sudah tercatat sebagai profil tambahan', new.scopus_author_id
        using errcode = 'unique_violation';
    end if;
  elsif exists (select 1 from public.peneliti p where p.scopus_author_id = new.scopus_author_id) then
    raise exception 'ID Scopus % sudah menjadi ID utama seorang peneliti', new.scopus_author_id
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

create trigger peneliti_cek_id_scopus_unik
  before insert or update of scopus_author_id on public.peneliti
  for each row execute function private.cek_id_scopus_unik();
create trigger profil_scopus_tambahan_cek_id_unik
  before insert or update of scopus_author_id on public.profil_scopus_tambahan
  for each row execute function private.cek_id_scopus_unik();

-- ID tambahan untuk ambil_scopus.py, melengkapi daftar_peneliti_scopus()
create or replace function private.daftar_profil_tambahan()
returns table (peneliti_id bigint, scopus_author_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.peneliti_id, t.scopus_author_id
  from public.profil_scopus_tambahan t
  join public.peneliti p on p.id = t.peneliti_id
  where p.aktif and p.scopus_author_id is not null
  order by t.peneliti_id, t.scopus_author_id;
$$;

-- ---------------------------------------------------------------------
-- 2. Topik riset
-- ---------------------------------------------------------------------
create table public.topik (
  id               smallint generated always as identity primary key,
  model            text not null,      -- nama model, misalnya bertopic_lri_tm_scopus
  nomor            smallint not null,  -- nomor topik di model (topik_id BERTopic)
  nama             text not null,
  kata_kunci       text,               -- kata kunci khas topik dari model
  dibuat_pada      timestamptz not null default now(),
  diperbarui_pada  timestamptz not null default now(),

  constraint topik_model_nomor_unik unique (model, nomor)
);
comment on table public.topik is
  'Topik riset hasil pemodelan topik atas publikasi peneliti LRI. Nomor topik hanya berlaku dalam satu model.';

create table public.topik_publikasi (
  publikasi_id  bigint   not null references public.publikasi (id) on delete cascade,
  topik_id      smallint not null references public.topik (id) on delete cascade,
  primary key (publikasi_id, topik_id)
);
comment on table public.topik_publikasi is
  'Topik tiap publikasi. Satu publikasi mendapat satu topik untuk setiap model.';
create index topik_publikasi_topik_id_idx on public.topik_publikasi (topik_id);

create trigger topik_atur_diperbarui_pada
  before update on public.topik
  for each row execute function private.atur_diperbarui_pada();

-- ---------------------------------------------------------------------
-- 3. RLS aktif, tanpa akses untuk role publik
-- ---------------------------------------------------------------------
alter table public.profil_scopus_tambahan enable row level security;
alter table public.topik                  enable row level security;
alter table public.topik_publikasi        enable row level security;

revoke all on table public.profil_scopus_tambahan, public.topik, public.topik_publikasi
  from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

revoke all on all functions in schema private from public, anon, authenticated, service_role;
grant execute on function private.daftar_profil_tambahan() to pengambil_scopus;
