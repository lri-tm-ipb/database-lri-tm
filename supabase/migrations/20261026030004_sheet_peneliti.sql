-- =====================================================================
-- Prototype database LRI — 8. Daftar peneliti dari Google Sheet
--
-- Alur: Google Sheet "Peneliti LRI-TM" (menu "Kirim ke database")
--       -> Edge Function "terima-peneliti" -> private.sinkron_peneliti.
--
-- Isi:
--   * Cakupan token: token form kegiatan dan token Sheet peneliti dipisah,
--     sehingga token yang satu tidak bisa dipakai untuk pekerjaan yang lain.
--   * private.tanpa_gelar(): aturan yang sama dengan skrip/impor_peneliti.py.
--   * private.sinkron_peneliti(): memproses baris Sheet satu per satu dan
--     mengembalikan status tiap baris untuk kolom Status di Sheet.
--
-- Aturan sinkron (disetujui Haidar 22 Oktober 2026):
--   * Aktif = Ya    : peneliti ditambahkan atau diperbarui, keanggotaannya
--                     di unit itu untuk periode tersebut dicatat.
--   * Aktif = Tidak : keanggotaan di unit itu untuk periode tersebut dihapus.
--                     Kalau tidak ada unit lain lagi, peneliti.aktif = false
--                     (pengambilan Scopus berhenti). Publikasinya tetap ada.
--   * Sheet tidak pernah mengganti diam-diam data yang sudah ada: nama yang
--     bentrok dengan ID Scopus/Scholar, atau ID Scopus yang berbeda dengan
--     database, membuat baris dilewati dengan penjelasan.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Cakupan token
-- ---------------------------------------------------------------------
alter table private.token_form
  add column cakupan text not null default 'kegiatan';
alter table private.token_form
  add constraint token_form_cakupan_valid check (cakupan in ('kegiatan', 'peneliti'));
comment on column private.token_form.cakupan is
  'kegiatan = Apps Script form kegiatan (terima-kegiatan); peneliti = Apps Script Sheet peneliti (terima-peneliti).';

-- Token form kegiatan: hanya token bercakupan kegiatan yang diterima
create or replace function private.cek_token(p_token text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  return private.cek_token_cakupan(p_token, 'kegiatan');
end;
$$;

create or replace function private.cek_token_cakupan(p_token text, p_cakupan text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_token is null or btrim(p_token) = '' then
    return false;
  end if;
  update private.token_form
     set terakhir_dipakai = now()
   where token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
     and aktif
     and cakupan = p_cakupan
  returning id into v_id;
  return v_id is not null;
end;
$$;

-- Membuat token baru dengan cakupan tertentu. Token asli hanya tampil sekali.
--   select private.buat_token('sheet-peneliti-lri-tm', 'peneliti');
create or replace function private.buat_token(p_nama text, p_cakupan text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if p_nama is null or btrim(p_nama) = '' then
    raise exception 'Nama token wajib diisi';
  end if;
  insert into private.token_form (nama, token_hash, cakupan)
  values (btrim(p_nama), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), p_cakupan)
  on conflict (nama) do update
    set token_hash       = excluded.token_hash,
        cakupan          = excluded.cakupan,
        aktif            = true,
        dibuat_pada      = now(),
        terakhir_dipakai = null;
  return v_token;
end;
$$;


-- ---------------------------------------------------------------------
-- 2. Nama tanpa gelar (sama dengan tanpa_gelar() di skrip/impor_peneliti.py)
-- ---------------------------------------------------------------------
create or replace function private.tanpa_gelar(p_nama text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  s       text;
  sebelum text;
begin
  if p_nama is null then
    return null;
  end if;
  s := btrim(regexp_replace(replace(p_nama, chr(160), ' '), '\s+', ' ', 'g'));
  s := regexp_replace(s, '\s+\.', '.', 'g');                 -- "Prof .Dr." -> "Prof.Dr."
  s := btrim(split_part(s, ',', 1));                         -- gelar belakang biasanya setelah koma
  s := btrim(regexp_replace(s, '^((drh|dra|drs|dr|prof|ir|eng)(\.\s*|\s+))+', '', 'i'));
  loop                                                       -- gelar belakang tanpa koma
    sebelum := s;
    s := btrim(regexp_replace(s,
      '\s+(s\.?t\.?p|m\.?si|m\.?m|s\.?t|m\.?t|s\.?p|m\.?p|s\.?kom|m\.?s|m\.?sc|m\.?eng|ph\.?d'
      '|dea|ipm|apvet|m\.?biomed|s\.?kh|s\.?si|agr)\.?$', '', 'i'));
    exit when s = sebelum;
  end loop;
  return s;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. Sinkron satu baris Sheet
-- p_baris: {"nama", "unit", "kategori", "scopus", "scholar", "aktif"}
--   scopus/scholar boleh berupa tautan profil atau ID saja.
-- Mengembalikan {"status": baru|diperbarui|sesuai|dikeluarkan|dilewati, "pesan": "..."}
-- ---------------------------------------------------------------------
create or replace function private.sinkron_satu_peneliti(p_baris jsonb, p_periode smallint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_nama         text := nullif(btrim(regexp_replace(replace(coalesce(p_baris ->> 'nama', ''), chr(160), ' '), '\s+', ' ', 'g')), '');
  v_unit         text := nullif(btrim(coalesce(p_baris ->> 'unit', '')), '');
  v_kategori     text := nullif(btrim(coalesce(p_baris ->> 'kategori', '')), '');
  v_scopus_teks  text := nullif(btrim(coalesce(p_baris ->> 'scopus', '')), '');
  v_scholar_teks text := nullif(btrim(coalesce(p_baris ->> 'scholar', '')), '');
  v_aktif_teks   text := lower(btrim(coalesce(p_baris ->> 'aktif', '')));
  v_aktif        boolean;
  v_ntg          text;
  v_pusat_id     smallint;
  v_kode         text;
  v_scopus       text;
  v_scholar      text;
  v_id           bigint;
  v_nama_ada     text;
  v_lama         public.peneliti%rowtype;
  v_kat_lama     text;
  v_catatan      text[] := array[]::text[];
begin
  if v_nama is null then
    return jsonb_build_object('status', 'dilewati', 'pesan', 'Nama wajib diisi.');
  end if;

  v_aktif := case when v_aktif_teks in ('', 'ya', 'y', 'aktif') then true
                  when v_aktif_teks in ('tidak', 'tdk', 'tidak aktif', 'keluar') then false end;
  if v_aktif is null then
    return jsonb_build_object('status', 'dilewati', 'pesan', 'Kolom Aktif harus "Ya" atau "Tidak".');
  end if;

  if v_unit is null then
    return jsonb_build_object('status', 'dilewati', 'pesan', 'Pusat Studi wajib diisi.');
  end if;
  v_pusat_id := private.cari_pusat_id(v_unit);
  if v_pusat_id is null then
    return jsonb_build_object('status', 'dilewati', 'pesan',
      format('Pusat Studi "%s" tidak dikenal. Pilih kode unit dari daftar.', v_unit));
  end if;
  select u.kode into v_kode from public.pusat u where u.id = v_pusat_id;

  if v_scopus_teks is not null then
    v_scopus := coalesce(substring(v_scopus_teks from '(?i)authorId=([0-9]{5,15})'),
                         substring(v_scopus_teks from '^([0-9]{5,15})$'));
    if v_scopus is null then
      return jsonb_build_object('status', 'dilewati', 'pesan',
        'Link Scopus tidak dikenali. Contoh: https://www.scopus.com/authid/detail.uri?authorId=12345678901');
    end if;
  end if;
  if v_scholar_teks is not null then
    v_scholar := coalesce(substring(v_scholar_teks from '[?&]user=([A-Za-z0-9_-]+)'),
                          substring(v_scholar_teks from '^([A-Za-z0-9_-]{8,20})$'));
    if v_scholar is null then
      return jsonb_build_object('status', 'dilewati', 'pesan',
        'Link Google Scholar tidak dikenali. Contoh: https://scholar.google.com/citations?user=XXXXXXXXXXXX');
    end if;
  end if;

  v_ntg := private.tanpa_gelar(v_nama);
  if v_ntg is null or v_ntg = '' then
    return jsonb_build_object('status', 'dilewati', 'pesan', 'Nama tidak terbaca setelah gelar dihapus.');
  end if;

  -- Cari peneliti: ID Scopus (utama atau tambahan), ID Google Scholar, lalu nama tanpa gelar
  if v_scopus is not null then
    select pe.id, pe.nama_tanpa_gelar into v_id, v_nama_ada
    from public.peneliti pe where pe.scopus_author_id = v_scopus;
    if v_id is null then
      select pe.id, pe.nama_tanpa_gelar into v_id, v_nama_ada
      from public.profil_scopus_tambahan t join public.peneliti pe on pe.id = t.peneliti_id
      where t.scopus_author_id = v_scopus;
    end if;
  end if;
  if v_id is null and v_scholar is not null then
    select pe.id, pe.nama_tanpa_gelar into v_id, v_nama_ada
    from public.peneliti pe where pe.google_scholar_id = v_scholar;
  end if;
  if v_id is not null and lower(v_nama_ada) <> lower(v_ntg) then
    return jsonb_build_object('status', 'dilewati', 'pesan', format(
      'ID Scopus atau Google Scholar ini sudah dipakai %s. Kalau namanya memang berubah, hubungi admin database.',
      v_nama_ada));
  end if;
  if v_id is null then
    select pe.id into v_id from public.peneliti pe
    where lower(pe.nama_tanpa_gelar) = lower(v_ntg)
    order by pe.id limit 1;
  end if;
  if v_id is not null then
    select * into v_lama from public.peneliti pe where pe.id = v_id;
    if v_scopus is not null and v_lama.scopus_author_id is not null
       and v_scopus <> v_lama.scopus_author_id
       and not exists (select 1 from public.profil_scopus_tambahan t
                       where t.peneliti_id = v_id and t.scopus_author_id = v_scopus) then
      return jsonb_build_object('status', 'dilewati', 'pesan', format(
        'ID Scopus di Sheet (%s) berbeda dengan database (%s). Tidak diubah; hubungi admin database.',
        v_scopus, v_lama.scopus_author_id));
    end if;
  end if;

  -- Aktif = Tidak: keluarkan dari unit ini untuk periode ini
  if not v_aktif then
    if v_id is null then
      return jsonb_build_object('status', 'sesuai', 'pesan', 'Tidak ada di database; tidak ada yang diubah.');
    end if;
    delete from public.peneliti_pusat ps
    where ps.peneliti_id = v_id and ps.pusat_id = v_pusat_id and ps.periode = p_periode;
    if not found then
      return jsonb_build_object('status', 'sesuai', 'pesan',
        format('Sudah tidak tercatat di %s periode %s.', v_kode, p_periode));
    end if;
    if not exists (select 1 from public.peneliti_pusat ps where ps.peneliti_id = v_id and ps.periode = p_periode) then
      update public.peneliti pe set aktif = false where pe.id = v_id;
      return jsonb_build_object('status', 'dikeluarkan', 'pesan', format(
        'Dikeluarkan dari %s periode %s. Tidak ada unit lain, jadi pengambilan Scopus dihentikan.',
        v_kode, p_periode));
    end if;
    return jsonb_build_object('status', 'dikeluarkan', 'pesan',
      format('Dikeluarkan dari %s periode %s (masih tercatat di unit lain).', v_kode, p_periode));
  end if;

  -- Aktif = Ya: peneliti baru
  if v_id is null then
    insert into public.peneliti (nama, nama_tanpa_gelar, scopus_author_id, google_scholar_id)
    values (v_nama, v_ntg, v_scopus, v_scholar)
    returning id into v_id;
    insert into public.peneliti_pusat (peneliti_id, pusat_id, periode, kategori)
    values (v_id, v_pusat_id, p_periode, v_kategori);
    return jsonb_build_object('status', 'baru', 'pesan', case
      when v_scopus is null then format('Peneliti baru di %s, belum ada ID Scopus.', v_kode)
      else format('Peneliti baru di %s. Data Scopus diambil pada pengambilan berikutnya.', v_kode) end);
  end if;

  -- Aktif = Ya: peneliti yang sudah ada. Baris yang sudah sesuai tidak disentuh,
  -- supaya diperbarui_pada tetap menunjukkan perubahan terakhir, bukan kiriman terakhir.
  update public.peneliti pe
     set nama              = v_nama,
         scopus_author_id  = coalesce(pe.scopus_author_id, v_scopus),
         google_scholar_id = coalesce(pe.google_scholar_id, v_scholar),
         aktif             = true
   where pe.id = v_id
     and (pe.nama <> v_nama
          or (pe.scopus_author_id is null and v_scopus is not null)
          or (pe.google_scholar_id is null and v_scholar is not null)
          or not pe.aktif);
  if v_lama.nama <> v_nama then
    v_catatan := array_append(v_catatan, 'nama/gelar diperbarui');
  end if;
  if v_lama.scopus_author_id is null and v_scopus is not null then
    v_catatan := array_append(v_catatan, 'ID Scopus diisi');
  end if;
  if v_lama.google_scholar_id is null and v_scholar is not null then
    v_catatan := array_append(v_catatan, 'ID Google Scholar diisi');
  end if;
  if not v_lama.aktif then
    v_catatan := array_append(v_catatan, 'diaktifkan kembali');
  end if;

  select ps.kategori into v_kat_lama from public.peneliti_pusat ps
  where ps.peneliti_id = v_id and ps.pusat_id = v_pusat_id and ps.periode = p_periode;
  if not found then
    insert into public.peneliti_pusat (peneliti_id, pusat_id, periode, kategori)
    values (v_id, v_pusat_id, p_periode, v_kategori);
    v_catatan := array_append(v_catatan, format('ditambahkan ke %s periode %s', v_kode, p_periode));
  elsif v_kategori is not null and v_kat_lama is distinct from v_kategori then
    update public.peneliti_pusat ps set kategori = v_kategori
    where ps.peneliti_id = v_id and ps.pusat_id = v_pusat_id and ps.periode = p_periode;
    v_catatan := array_append(v_catatan, 'kategori diperbarui');
  end if;

  if cardinality(v_catatan) = 0 then
    return jsonb_build_object('status', 'sesuai', 'pesan', 'Sudah sesuai dengan database.');
  end if;
  return jsonb_build_object('status', 'diperbarui', 'pesan',
    upper(left(array_to_string(v_catatan, ', '), 1)) || substr(array_to_string(v_catatan, ', '), 2) || '.');
end;
$$;


-- ---------------------------------------------------------------------
-- 4. Sinkron seluruh Sheet. Tiap baris diproses terpisah: baris yang gagal
-- tidak membatalkan baris lain.
-- p_baris: [{"baris": 2, "nama", "unit", "kategori", "scopus", "scholar", "aktif"}, ...]
-- ---------------------------------------------------------------------
create or replace function private.sinkron_peneliti(p_baris jsonb, p_periode smallint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_baris  jsonb;
  v_satu   jsonb;
  v_hasil  jsonb := '[]'::jsonb;
  v_jumlah jsonb := jsonb_build_object('baru', 0, 'diperbarui', 0, 'sesuai', 0, 'dikeluarkan', 0, 'dilewati', 0);
begin
  if p_periode is null or p_periode < 2000 or p_periode > 2100 then
    raise exception 'Periode tidak valid: %', p_periode;
  end if;
  if p_baris is null or jsonb_typeof(p_baris) <> 'array' then
    raise exception 'Data baris harus berupa daftar';
  end if;
  if jsonb_array_length(p_baris) > 2000 then
    raise exception 'Terlalu banyak baris sekaligus (maksimal 2000)';
  end if;

  for v_baris in select x from jsonb_array_elements(p_baris) as t (x) loop
    begin
      if jsonb_typeof(v_baris) <> 'object' then
        v_satu := jsonb_build_object('status', 'dilewati', 'pesan', 'Format baris tidak dikenali.');
      else
        v_satu := private.sinkron_satu_peneliti(v_baris, p_periode);
      end if;
    exception
      when unique_violation then
        v_satu := jsonb_build_object('status', 'dilewati', 'pesan',
          'ID Scopus atau Google Scholar sudah dipakai peneliti lain. Hubungi admin database.');
      when others then
        v_satu := jsonb_build_object('status', 'dilewati', 'pesan', 'Gagal diproses: ' || sqlerrm);
    end;
    v_hasil := v_hasil || jsonb_build_array(v_satu || jsonb_build_object('baris', v_baris -> 'baris'));
    v_jumlah := jsonb_set(v_jumlah, array[v_satu ->> 'status'],
                          to_jsonb((v_jumlah ->> (v_satu ->> 'status'))::integer + 1));
  end loop;

  return jsonb_build_object('status', 'ok', 'periode', p_periode, 'hasil', v_hasil, 'jumlah', v_jumlah);
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Hak akses: hanya dipanggil Edge Function (postgres)
-- ---------------------------------------------------------------------
revoke all on function private.cek_token_cakupan(text, text) from public, anon, authenticated, service_role;
revoke all on function private.buat_token(text, text) from public, anon, authenticated, service_role;
revoke all on function private.tanpa_gelar(text) from public, anon, authenticated, service_role;
revoke all on function private.sinkron_satu_peneliti(jsonb, smallint) from public, anon, authenticated, service_role;
revoke all on function private.sinkron_peneliti(jsonb, smallint) from public, anon, authenticated, service_role;
