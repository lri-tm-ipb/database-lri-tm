-- =====================================================================
-- Prototype database LRI — 9. Rekap indikator kinerja unit
--
-- Alur: Google Sheet "Rekap Input LRI-TM"
--       -> proyek Apps Script terpisah milik admin (Rekap.gs, kirim tiap malam)
--       -> Edge Function "terima-rekap" -> private.sinkron_rekap.
--
-- Isi:
--   * Cakupan token "rekap".
--   * rekap_indikator (14 indikator beserta aturan hitungnya), rekap_target
--     (target per indikator per periode), rekap_baris (baris rincian dari
--     11 lembar).
--   * private.capaian_rekap(): capaian per indikator per unit, dengan aturan
--     yang sama dengan rumus agg_indikator di sheet.
--   * dasbor.indikator() dan dasbor.indikator_unit() untuk dashboard publik.
--
-- Keputusan Haidar (26 Oktober 2026):
--   * Publik hanya angka rekap; rincian (nama mitra, nama orang, judul,
--     nomor dokumen) disimpan tetapi tidak dikeluarkan.
--   * NIP/NIDN tidak disimpan. Apps Script tidak membacanya, dan kunci yang
--     mirip NIP/NIDN dibuang lagi di sini.
--   * Dana kerja sama (indikator 3) tidak dikeluarkan ke publik dalam bentuk
--     apa pun (rekap_indikator.publik = false).
--   * Aturan hitung mengikuti rumus rekap: baris dihitung kalau kolom C
--     (isian pertama) terisi, per unit dan periode, tanpa melihat Cek sistem.
--   * Setiap kiriman menyamakan isi rekap_baris persis dengan sheet, kecuali
--     jumlah baris suatu lembar turun drastis (pengaman, bisa dipaksa).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Cakupan token
-- ---------------------------------------------------------------------
alter table private.token_form drop constraint token_form_cakupan_valid;
alter table private.token_form
  add constraint token_form_cakupan_valid check (cakupan in ('kegiatan', 'peneliti', 'rekap'));
comment on column private.token_form.cakupan is
  'kegiatan = form kegiatan (terima-kegiatan); peneliti = Sheet peneliti (terima-peneliti); rekap = pengirim Rekap Input LRI-TM (terima-rekap).';


-- ---------------------------------------------------------------------
-- 2. Tabel
-- ---------------------------------------------------------------------
create table public.rekap_indikator (
  kode             text primary key,
  nama             text not null,
  kategori         text not null,
  satuan           text not null,
  urutan           smallint not null,
  lembar           text not null,
  cara             text not null default 'hitung',
  kunci            text,
  nilai            text,
  publik           boolean not null default true,
  diperbarui_pada  timestamptz not null default now(),

  constraint rekap_indikator_lembar_valid check (lembar in (
    'kerjasama_nasional', 'kerjasama_internasional', 'dana_kerjasama', 'desa_mitra',
    'partisipasi_internasional', 'dosen_terlibat', 'publikasi_internasional', 'publikasi_sinta',
    'paten_hki', 'postdoc_mahasiswa', 'hasil_riset')),
  constraint rekap_indikator_cara_valid check (
    (cara = 'jumlah' and kunci is not null and nilai is null)
    or (cara = 'hitung' and (kunci is null) = (nilai is null)))
);
comment on table public.rekap_indikator is
  'Indikator kinerja unit dari Rekap Input LRI-TM. cara = hitung: jumlah baris di lembar (disaring kunci = nilai bila diisi); cara = jumlah: jumlah angka di isi->kunci. publik = false tidak pernah keluar lewat schema dasbor.';

create table public.rekap_target (
  kode             text not null references public.rekap_indikator (kode) on delete cascade,
  periode          smallint not null,
  target           numeric,
  diperbarui_pada  timestamptz not null default now(),

  primary key (kode, periode),
  constraint rekap_target_periode_valid check (periode between 2000 and 2100),
  constraint rekap_target_tidak_negatif check (target is null or target >= 0)
);
comment on table public.rekap_target is
  'Target indikator per periode (kolom target di agg_indikator).';

create table public.rekap_baris (
  id            bigint generated always as identity primary key,
  lembar        text not null,
  pusat_id      smallint not null references public.pusat (id),
  periode       smallint,
  baris         integer,
  utama         text not null,
  isi           jsonb not null default '{}'::jsonb,
  cek_sistem    text,
  diambil_pada  timestamptz not null default now(),

  constraint rekap_baris_lembar_valid check (lembar in (
    'kerjasama_nasional', 'kerjasama_internasional', 'dana_kerjasama', 'desa_mitra',
    'partisipasi_internasional', 'dosen_terlibat', 'publikasi_internasional', 'publikasi_sinta',
    'paten_hki', 'postdoc_mahasiswa', 'hasil_riset')),
  constraint rekap_baris_periode_valid check (periode is null or periode between 2000 and 2100),
  constraint rekap_baris_isi_objek check (jsonb_typeof(isi) = 'object')
);
comment on table public.rekap_baris is
  'Baris rincian Rekap Input LRI-TM. utama = isian kolom C (nama mitra, judul, atau nama orang); isi = kolom lain dengan kunci dari judul kolom; baris = nomor baris di sheet. Diganti utuh per lembar setiap kiriman.';
create index rekap_baris_lembar_periode_idx on public.rekap_baris (lembar, periode, pusat_id);
create index rekap_baris_pusat_id_idx on public.rekap_baris (pusat_id);

create trigger rekap_indikator_atur_diperbarui_pada
  before update on public.rekap_indikator
  for each row execute function private.atur_diperbarui_pada();
create trigger rekap_target_atur_diperbarui_pada
  before update on public.rekap_target
  for each row execute function private.atur_diperbarui_pada();

-- Indikator dan aturan hitungnya (sama dengan rumus agg_indikator)
insert into public.rekap_indikator (kode, nama, kategori, satuan, urutan, lembar, cara, kunci, nilai, publik) values
  ('1',  'Jumlah kerjasama nasional',                'Kerjasama',  'Jumlah', 1,  'kerjasama_nasional',        'hitung', null, null, true),
  ('2',  'Jumlah kerjasama internasional',           'Kerjasama',  'Jumlah', 2,  'kerjasama_internasional',   'hitung', null, null, true),
  ('3',  'Dana kerjasama',                           'Kerjasama',  'Rupiah', 3,  'dana_kerjasama',            'jumlah', 'jumlah_dana_dalam_rupiah_penuh', null, false),
  ('4',  'Jumlah desa mitra',                        'Pengabdian', 'Jumlah', 4,  'desa_mitra',                'hitung', null, null, true),
  ('5',  'Partisipasi peneliti internasional',       'SDM',        'Jumlah', 5,  'partisipasi_internasional', 'hitung', null, null, true),
  ('6',  'Dosen IPB terlibat',                       'SDM',        'Jumlah', 6,  'dosen_terlibat',            'hitung', null, null, true),
  ('7a', 'Total publikasi bereputasi internasional', 'Publikasi',  'Jumlah', 7,  'publikasi_internasional',   'hitung', null, null, true),
  ('7b', 'Publikasi top tier',                       'Publikasi',  'Jumlah', 8,  'publikasi_internasional',   'hitung', 'top_tier', 'Ya', true),
  ('7c', 'Publikasi Q1',                             'Publikasi',  'Jumlah', 9,  'publikasi_internasional',   'hitung', 'q_ranking', 'Q1', true),
  ('7d', 'Penelitian kolaborasi internasional',      'Publikasi',  'Jumlah', 10, 'publikasi_internasional',   'hitung', 'kolaborasi_internasional', 'Ya', true),
  ('8',  'Publikasi nasional SINTA 1-4',             'Publikasi',  'Jumlah', 11, 'publikasi_sinta',           'hitung', null, null, true),
  ('9',  'Paten dan HKI',                            'Luaran',     'Jumlah', 12, 'paten_hki',                 'hitung', null, null, true),
  ('10', 'Post doc dan mahasiswa',                   'SDM',        'Jumlah', 13, 'postdoc_mahasiswa',         'hitung', null, null, true),
  ('11', 'Hasil riset dimanfaatkan masyarakat',      'Luaran',     'Jumlah', 14, 'hasil_riset',               'hitung', null, null, true);


-- ---------------------------------------------------------------------
-- 3. Capaian per indikator per unit
-- Sama dengan agg_indikator: COUNTIFS(unit, periode, kolom C <> "") dan
-- saringan "Ya"/"Q1" untuk 7b-7d; dana = SUMIFS (teks diabaikan).
-- ---------------------------------------------------------------------
create or replace function private.capaian_rekap(p_periode smallint)
returns table (kode text, pusat_id smallint, capaian numeric)
language sql
stable
set search_path = ''
as $$
  select i.kode, u.id,
    coalesce((
      select case when i.cara = 'jumlah'
                  then sum(case when jsonb_typeof(b.isi -> i.kunci) = 'number' then (b.isi ->> i.kunci)::numeric end)
                  else count(*)::numeric end
      from public.rekap_baris b
      where b.lembar = i.lembar
        and b.pusat_id = u.id
        and b.periode = p_periode
        and (i.cara = 'jumlah' or i.kunci is null
             or lower(btrim(b.isi ->> i.kunci)) = lower(i.nilai))
    ), 0)
  from public.rekap_indikator i
  cross join public.pusat u
  where u.aktif;
$$;

create or replace function private.periode_rekap_terbaru()
returns smallint
language sql
stable
set search_path = ''
as $$
  select coalesce((select max(t.periode) from public.rekap_target t),
                  (select max(b.periode) from public.rekap_baris b));
$$;


-- ---------------------------------------------------------------------
-- 4. Sinkron dari sheet
-- p_data: {"indikator": [{"kode", "nama", "kategori", "satuan", "periode", "target", "urutan"}],
--          "lembar": {"<kunci lembar>": [{"baris", "unit", "periode", "utama", "isi": {...}, "cek"}]},
--          "paksa": false}
-- Lembar yang dikirim diganti utuh; lembar yang tidak dikirim tidak disentuh.
-- ---------------------------------------------------------------------
create or replace function private.sinkron_rekap(p_data jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_lembar_sah  constant text[] := array[
    'kerjasama_nasional', 'kerjasama_internasional', 'dana_kerjasama', 'desa_mitra',
    'partisipasi_internasional', 'dosen_terlibat', 'publikasi_internasional', 'publikasi_sinta',
    'paten_hki', 'postdoc_mahasiswa', 'hasil_riset'];
  v_paksa       boolean := coalesce((p_data ->> 'paksa')::boolean, false);
  v_kunci       text;
  v_daftar      jsonb;
  v_baris       jsonb;
  v_pusat_id    smallint;
  v_utama       text;
  v_periode     smallint;
  v_isi         jsonb;
  v_lama        integer;
  v_baru        integer;
  v_turun       text[] := array[]::text[];
  v_hasil       jsonb := '{}'::jsonb;
  v_dilewati    jsonb := '[]'::jsonb;
  v_n_dilewati  integer := 0;
  v_simpan      integer;
  v_lewat       integer;
  v_ind         jsonb;
  v_kode        text;
  v_n_ind       integer := 0;
  v_tak_dikenal jsonb := '[]'::jsonb;
  v_periode_ind smallint[] := array[]::smallint[];
  v_capaian     jsonb := '[]'::jsonb;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Data harus berupa objek';
  end if;
  if jsonb_typeof(coalesce(p_data -> 'lembar', '{}'::jsonb)) <> 'object' then
    raise exception 'Data "lembar" harus berupa objek';
  end if;
  if jsonb_typeof(coalesce(p_data -> 'indikator', '[]'::jsonb)) <> 'array' then
    raise exception 'Data "indikator" harus berupa daftar';
  end if;
  for v_kunci, v_daftar in select * from jsonb_each(coalesce(p_data -> 'lembar', '{}'::jsonb)) loop
    if not v_kunci = any (v_lembar_sah) then
      raise exception 'Lembar tidak dikenal: %', v_kunci;
    end if;
    if jsonb_typeof(v_daftar) <> 'array' then
      raise exception 'Isi lembar % harus berupa daftar', v_kunci;
    end if;
    if jsonb_array_length(v_daftar) > 5000 then
      raise exception 'Terlalu banyak baris di lembar % (maksimal 5000)', v_kunci;
    end if;
  end loop;

  -- Pengaman: tolak kalau jumlah baris suatu lembar turun lebih dari separuh
  for v_kunci, v_daftar in select * from jsonb_each(coalesce(p_data -> 'lembar', '{}'::jsonb)) loop
    select count(*) into v_lama from public.rekap_baris b where b.lembar = v_kunci;
    v_baru := jsonb_array_length(v_daftar);
    if v_lama >= 10 and v_baru * 2 < v_lama then
      v_turun := array_append(v_turun, format('%s (%s menjadi %s)', v_kunci, v_lama, v_baru));
    end if;
  end loop;
  if cardinality(v_turun) > 0 and not v_paksa then
    return jsonb_build_object('status', 'ditolak', 'pesan',
      'Jumlah baris turun lebih dari separuh: ' || array_to_string(v_turun, ', ')
      || '. Tidak ada yang diubah. Kalau memang benar, kirim ulang dengan paksa.');
  end if;

  -- Baris rincian: ganti utuh per lembar
  for v_kunci, v_daftar in select * from jsonb_each(coalesce(p_data -> 'lembar', '{}'::jsonb)) loop
    delete from public.rekap_baris b where b.lembar = v_kunci;
    v_simpan := 0;
    v_lewat := 0;
    for v_baris in select x from jsonb_array_elements(v_daftar) as t (x) loop
      v_utama := nullif(btrim(coalesce(v_baris ->> 'utama', '')), '');
      v_pusat_id := private.cari_pusat_id(coalesce(v_baris ->> 'unit', ''));
      if jsonb_typeof(v_baris) <> 'object' or v_utama is null or v_pusat_id is null then
        v_lewat := v_lewat + 1;
        v_n_dilewati := v_n_dilewati + 1;
        if v_n_dilewati <= 50 then
          v_dilewati := v_dilewati || jsonb_build_array(jsonb_build_object(
            'lembar', v_kunci, 'baris', v_baris -> 'baris',
            'pesan', case when v_utama is null then 'Kolom C kosong'
                          else format('Unit "%s" tidak dikenal', coalesce(v_baris ->> 'unit', '')) end));
        end if;
        continue;
      end if;
      v_periode := case when (v_baris ->> 'periode') ~ '^\d{4}(\.0+)?$'
                         and floor((v_baris ->> 'periode')::numeric) between 2000 and 2100
                        then floor((v_baris ->> 'periode')::numeric)::smallint end;
      v_isi := case when jsonb_typeof(v_baris -> 'isi') = 'object' then v_baris -> 'isi' else '{}'::jsonb end;
      -- NIP/NIDN tidak pernah disimpan
      select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_isi
      from jsonb_each(v_isi) e
      where e.key !~* '(^|_)(nip|nidn)(_|$)';
      insert into public.rekap_baris (lembar, pusat_id, periode, baris, utama, isi, cek_sistem)
      values (v_kunci, v_pusat_id, v_periode,
              case when jsonb_typeof(v_baris -> 'baris') = 'number' then (v_baris ->> 'baris')::numeric::integer end,
              v_utama, v_isi, nullif(btrim(coalesce(v_baris ->> 'cek', '')), ''));
      v_simpan := v_simpan + 1;
    end loop;
    v_hasil := v_hasil || jsonb_build_object(v_kunci, jsonb_build_object('disimpan', v_simpan, 'dilewati', v_lewat));
  end loop;

  -- Indikator dan target
  for v_ind in select x from jsonb_array_elements(coalesce(p_data -> 'indikator', '[]'::jsonb)) as t (x) loop
    v_kode := nullif(btrim(coalesce(v_ind ->> 'kode', '')), '');
    if v_kode is null then
      continue;
    end if;
    if not exists (select 1 from public.rekap_indikator i where i.kode = v_kode) then
      v_tak_dikenal := v_tak_dikenal || to_jsonb(v_kode);
      continue;
    end if;
    update public.rekap_indikator i
       set nama     = coalesce(nullif(btrim(v_ind ->> 'nama'), ''), i.nama),
           kategori = coalesce(nullif(btrim(v_ind ->> 'kategori'), ''), i.kategori),
           satuan   = coalesce(nullif(btrim(v_ind ->> 'satuan'), ''), i.satuan),
           urutan   = case when (v_ind ->> 'urutan') ~ '^\d{1,4}(\.0+)?$'
                           then floor((v_ind ->> 'urutan')::numeric)::smallint else i.urutan end
     where i.kode = v_kode
       and (i.nama, i.kategori, i.satuan, i.urutan) is distinct from (
             coalesce(nullif(btrim(v_ind ->> 'nama'), ''), i.nama),
             coalesce(nullif(btrim(v_ind ->> 'kategori'), ''), i.kategori),
             coalesce(nullif(btrim(v_ind ->> 'satuan'), ''), i.satuan),
             case when (v_ind ->> 'urutan') ~ '^\d{1,4}(\.0+)?$'
                  then floor((v_ind ->> 'urutan')::numeric)::smallint else i.urutan end);
    v_periode := case when (v_ind ->> 'periode') ~ '^\d{4}(\.0+)?$'
                       and floor((v_ind ->> 'periode')::numeric) between 2000 and 2100
                      then floor((v_ind ->> 'periode')::numeric)::smallint end;
    if v_periode is not null then
      insert into public.rekap_target (kode, periode, target)
      values (v_kode, v_periode,
              case when jsonb_typeof(v_ind -> 'target') = 'number' and (v_ind ->> 'target')::numeric >= 0
                   then (v_ind ->> 'target')::numeric end)
      on conflict (kode, periode) do update
        set target = excluded.target
        where public.rekap_target.target is distinct from excluded.target;
      if not v_periode = any (v_periode_ind) then
        v_periode_ind := array_append(v_periode_ind, v_periode);
      end if;
    end if;
    v_n_ind := v_n_ind + 1;
  end loop;

  -- Capaian hasil kiriman ini, untuk log pengirim (termasuk dana; tidak publik)
  select coalesce(jsonb_agg(jsonb_build_object(
           'kode', i.kode, 'indikator', i.nama, 'periode', p.periode,
           'capaian', (select sum(c.capaian) from private.capaian_rekap(p.periode) c where c.kode = i.kode),
           'target', t.target)
         order by p.periode, i.urutan), '[]'::jsonb)
    into v_capaian
  from unnest(v_periode_ind) as p (periode)
  cross join public.rekap_indikator i
  left join public.rekap_target t on t.kode = i.kode and t.periode = p.periode;

  return jsonb_build_object(
    'status', 'ok',
    'lembar', v_hasil,
    'dilewati', v_dilewati,
    'jumlah_dilewati', v_n_dilewati,
    'indikator', jsonb_build_object('diterima', v_n_ind, 'tidak_dikenal', v_tak_dikenal),
    'capaian', v_capaian);
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Dashboard publik: hanya angka rekap, tanpa indikator yang publik = false
-- ---------------------------------------------------------------------
create or replace function dasbor.indikator(p_periode smallint default null)
returns table (
  kode text, indikator text, kategori text, satuan text, periode smallint,
  target numeric, capaian numeric, persentase numeric, status text, urutan smallint)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_rekap_terbaru()) as periode
  ), c as (
    select ca.kode, sum(ca.capaian) as capaian
    from per, private.capaian_rekap(per.periode) ca
    group by ca.kode
  )
  select i.kode, i.nama, i.kategori, i.satuan, per.periode, t.target, coalesce(c.capaian, 0),
    case when t.target > 0 then round(coalesce(c.capaian, 0) / t.target, 4) end,
    case when t.target > 0 then
      case when coalesce(c.capaian, 0) >= t.target then 'Tercapai'
           when coalesce(c.capaian, 0) >= t.target / 2 then 'Sedang'
           else 'Kritis' end end,
    i.urutan
  from public.rekap_indikator i
  cross join per
  left join public.rekap_target t on t.kode = i.kode and t.periode = per.periode
  left join c on c.kode = i.kode
  where i.publik
  order by i.urutan, i.kode;
$$;

create or replace function dasbor.indikator_unit(p_periode smallint default null)
returns table (kode text, unit text, periode smallint, capaian numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select coalesce(p_periode, private.periode_rekap_terbaru()) as periode
  )
  select ca.kode, u.kode, per.periode, ca.capaian
  from per
  cross join private.capaian_rekap(per.periode) ca
  join public.rekap_indikator i on i.kode = ca.kode
  join public.pusat u on u.id = ca.pusat_id
  where i.publik
  order by i.urutan, u.kode;
$$;


-- ---------------------------------------------------------------------
-- 6. RLS dan hak akses
-- ---------------------------------------------------------------------
alter table public.rekap_indikator enable row level security;
alter table public.rekap_target    enable row level security;
alter table public.rekap_baris     enable row level security;

revoke all on table public.rekap_indikator, public.rekap_target, public.rekap_baris
  from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

revoke all on function private.capaian_rekap(smallint) from public, anon, authenticated, service_role;
revoke all on function private.periode_rekap_terbaru() from public, anon, authenticated, service_role;
revoke all on function private.sinkron_rekap(jsonb) from public, anon, authenticated, service_role;

revoke all on function dasbor.indikator(smallint) from public, anon, authenticated, service_role;
revoke all on function dasbor.indikator_unit(smallint) from public, anon, authenticated, service_role;
grant execute on function dasbor.indikator(smallint) to anon, authenticated;
grant execute on function dasbor.indikator_unit(smallint) to anon, authenticated;
