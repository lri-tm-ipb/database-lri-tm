-- =====================================================================
-- Prototype database LRI — 6. Menyimpan hasil pemodelan topik
--
-- Isi:
--   * Fungsi simpan_topik() untuk skrip impor_topik.py: menyimpan topik
--     satu model (nomor, nama, kata kunci) dan menautkan publikasi ke
--     topiknya lewat Scopus EID.
--   * Hak menjalankannya untuk role pengambil_scopus.
--
-- Aturan "satu topik per publikasi untuk setiap model" (komentar tabel
-- topik_publikasi) dijaga di fungsi ini: kalau publikasi pindah topik
-- dalam model yang sama, tautan lamanya dilepas.
-- =====================================================================

-- p_model: nama model, misalnya bertopic_lri_tm_scopus_2026_10
-- p_data:  {"topik":     [{"nomor", "nama", "kata_kunci"}, ...],
--           "publikasi": [{"scopus_eid", "nomor"}, ...]}
-- Hanya menambah atau memperbarui. Topik dan tautan model ini yang tidak ikut
-- dikirim dibiarkan; model lain tidak disentuh sama sekali.
create or replace function private.simpan_topik(p_model text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topik        integer;
  v_cocok        integer;
  v_baru         integer;
  v_pindah       integer;
  v_eid_asing    jsonb;
  v_nomor_asing  jsonb;
begin
  if coalesce(trim(p_model), '') = '' then
    raise exception 'Nama model wajib diisi';
  end if;

  insert into public.topik as t (model, nomor, nama, kata_kunci)
  select p_model, x.nomor, trim(x.nama), nullif(trim(x.kata_kunci), '')
  from jsonb_to_recordset(coalesce(p_data -> 'topik', '[]'::jsonb))
       as x (nomor smallint, nama text, kata_kunci text)
  where x.nomor is not null and coalesce(trim(x.nama), '') <> ''
  on conflict (model, nomor) do update
    set nama       = excluded.nama,
        kata_kunci = coalesce(excluded.kata_kunci, t.kata_kunci);
  get diagnostics v_topik = row_count;

  with masuk as (
    select distinct on (x.scopus_eid) x.scopus_eid, x.nomor
    from jsonb_to_recordset(coalesce(p_data -> 'publikasi', '[]'::jsonb))
         as x (scopus_eid text, nomor smallint)
    where x.scopus_eid is not null and x.nomor is not null
    order by x.scopus_eid
  ), cocok as (
    select p.id as publikasi_id, t.id as topik_id
    from masuk m
    join public.publikasi p on p.scopus_eid = m.scopus_eid
    join public.topik t on t.model = p_model and t.nomor = m.nomor
  ), lepas as (
    delete from public.topik_publikasi tp
    using cocok c, public.topik t
    where tp.publikasi_id = c.publikasi_id
      and tp.topik_id = t.id
      and t.model = p_model
      and tp.topik_id <> c.topik_id
    returning tp.publikasi_id
  ), pasang as (
    insert into public.topik_publikasi (publikasi_id, topik_id)
    select c.publikasi_id, c.topik_id from cocok c
    on conflict do nothing
    returning publikasi_id
  )
  select (select count(*) from cocok),
         (select count(*) from pasang),
         (select count(distinct publikasi_id) from lepas)
    into v_cocok, v_baru, v_pindah;

  -- Yang tidak bisa ditautkan dilaporkan, bukan diam-diam dilewati
  select coalesce(jsonb_agg(e.scopus_eid order by e.scopus_eid), '[]'::jsonb)
    into v_eid_asing
  from (select distinct x.scopus_eid
        from jsonb_to_recordset(coalesce(p_data -> 'publikasi', '[]'::jsonb)) as x (scopus_eid text)
        where x.scopus_eid is not null) e
  where not exists (select 1 from public.publikasi p where p.scopus_eid = e.scopus_eid);

  select coalesce(jsonb_agg(n.nomor order by n.nomor), '[]'::jsonb)
    into v_nomor_asing
  from (select distinct x.nomor
        from jsonb_to_recordset(coalesce(p_data -> 'publikasi', '[]'::jsonb)) as x (nomor smallint)
        where x.nomor is not null) n
  where not exists (select 1 from public.topik t where t.model = p_model and t.nomor = n.nomor);

  return jsonb_build_object(
    'topik', v_topik,
    'publikasi_cocok', v_cocok,
    'tautan_baru', v_baru,
    'tautan_dipindah', v_pindah,
    'eid_tidak_dikenal', v_eid_asing,
    'nomor_tidak_dikenal', v_nomor_asing);
end;
$$;

comment on function private.simpan_topik(text, jsonb) is
  'Menyimpan topik satu model dan menautkan publikasi lewat Scopus EID. Satu topik per publikasi per model. Dipakai skrip impor_topik.py.';

revoke all on function private.simpan_topik(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function private.simpan_topik(text, jsonb) to pengambil_scopus;
