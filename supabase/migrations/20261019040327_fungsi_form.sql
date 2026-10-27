-- =====================================================================
-- Prototype database LRI — 2. Fungsi penerima Google Form
--
-- Alur: Apps Script -> Edge Function "terima-kegiatan" -> fungsi di sini.
-- Semua fungsi berada di schema private, jadi tidak bisa dipanggil lewat
-- Data API. Hanya Edge Function (yang terhubung sebagai postgres) yang
-- bisa memanggilnya.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Token form
-- Apps Script mengirim token ini di setiap permintaan. Database hanya
-- menyimpan hash-nya, jadi token asli tidak bisa dibaca kembali.
-- ---------------------------------------------------------------------
create table private.token_form (
  id                bigint generated always as identity primary key,
  nama              text not null unique,
  token_hash        text not null unique,
  aktif             boolean not null default true,
  dibuat_pada       timestamptz not null default now(),
  terakhir_dipakai  timestamptz
);
comment on table private.token_form is
  'Token untuk Apps Script. Hanya hash SHA-256 yang disimpan.';


-- Membuat token baru, atau mengganti token lama dengan nama yang sama.
-- Token asli hanya ditampilkan sekali, saat fungsi ini dijalankan.
--   select private.buat_token_form('form-kegiatan-lri-tm');
create or replace function private.buat_token_form(p_nama text)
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

  insert into private.token_form (nama, token_hash)
  values (btrim(p_nama), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
  on conflict (nama) do update
    set token_hash       = excluded.token_hash,
        aktif            = true,
        dibuat_pada      = now(),
        terakhir_dipakai = null;

  return v_token;
end;
$$;


-- Mengecek token. Mengembalikan true kalau token aktif.
create or replace function private.cek_token(p_token text)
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
  returning id into v_id;

  return v_id is not null;
end;
$$;


-- ---------------------------------------------------------------------
-- Daftar pilihan untuk dropdown Google Form (pusat dan jenis kegiatan)
-- ---------------------------------------------------------------------
create or replace function private.daftar_pilihan()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'status', 'ok',
    'pusat', coalesce(
      (select jsonb_agg(p.nama_singkat order by p.id) from public.pusat p where p.aktif),
      '[]'::jsonb),
    'jenis', coalesce(
      (select jsonb_agg(j.nama order by j.urutan, j.nama) from public.jenis_kegiatan j where j.aktif),
      '[]'::jsonb)
  );
$$;


-- ---------------------------------------------------------------------
-- Memeriksa dan menyimpan satu kiriman form kegiatan.
--
-- Mengembalikan salah satu dari:
--   {"status": "masuk",   "id": 12}
--   {"status": "masuk",   "id": 12, "catatan": "Sudah tercatat sebelumnya."}
--   {"status": "ditolak", "alasan": ["...", "..."]}
-- ---------------------------------------------------------------------
create or replace function private.terima_kegiatan(p_data jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_hari_ini      date   := (now() at time zone 'Asia/Jakarta')::date;
  v_alasan        text[] := array[]::text[];

  v_id_kiriman    text := nullif(btrim(p_data ->> 'id_kiriman'), '');
  v_email         text := lower(nullif(btrim(p_data ->> 'email_pengisi'), ''));
  v_nama          text := nullif(regexp_replace(btrim(coalesce(p_data ->> 'nama_kegiatan', '')), '\s+', ' ', 'g'), '');
  v_pusat_teks    text := nullif(btrim(p_data ->> 'pusat'), '');
  v_jenis_teks    text := nullif(btrim(p_data ->> 'jenis'), '');
  v_tanggal_teks  text := nullif(btrim(p_data ->> 'tanggal'), '');
  v_lokasi        text := nullif(btrim(p_data ->> 'lokasi'), '');
  v_deskripsi     text := nullif(btrim(p_data ->> 'deskripsi'), '');
  v_peserta_teks  text := nullif(btrim(p_data ->> 'jumlah_peserta'), '');
  v_link          text := nullif(btrim(p_data ->> 'link_dokumentasi'), '');
  v_waktu_teks    text := nullif(btrim(p_data ->> 'waktu_kirim'), '');

  v_pusat_id      smallint;
  v_jenis_id      smallint;
  v_tanggal       date;
  v_peserta       integer;
  v_dikirim_pada  timestamptz;
  v_id            bigint;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('status', 'ditolak',
      'alasan', jsonb_build_array('Format data tidak dikenali. Hubungi admin.'));
  end if;

  -- 1. Kiriman yang sama dikirim ulang: kembalikan data yang sudah tersimpan
  if v_id_kiriman is null then
    return jsonb_build_object('status', 'ditolak',
      'alasan', jsonb_build_array('ID kiriman tidak ada. Hubungi admin.'));
  end if;

  select k.id into v_id from public.kegiatan k where k.id_kiriman = v_id_kiriman;
  if v_id is not null then
    return jsonb_build_object('status', 'masuk', 'id', v_id,
      'catatan', 'Sudah tercatat sebelumnya.');
  end if;

  -- 2. Pemeriksaan isian
  if v_email is null then
    v_alasan := array_append(v_alasan,
      'Email pengisi tidak tercatat. Admin perlu mengaktifkan pengumpulan email di form.');
  elsif v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    v_alasan := array_append(v_alasan, 'Email pengisi tidak valid.');
  end if;

  if v_nama is null then
    v_alasan := array_append(v_alasan, 'Nama kegiatan wajib diisi.');
  elsif char_length(v_nama) < 3 then
    v_alasan := array_append(v_alasan, 'Nama kegiatan terlalu pendek (minimal 3 karakter).');
  elsif char_length(v_nama) > 300 then
    v_alasan := array_append(v_alasan, 'Nama kegiatan terlalu panjang (maksimal 300 karakter).');
  end if;

  if v_pusat_teks is null then
    v_alasan := array_append(v_alasan, 'Pusat wajib dipilih.');
  else
    select p.id into v_pusat_id
    from public.pusat p
    where p.aktif
      and (lower(p.nama_singkat) = lower(v_pusat_teks) or lower(p.kode) = lower(v_pusat_teks));
    if v_pusat_id is null then
      v_alasan := array_append(v_alasan, format('Pusat "%s" tidak ada di daftar.', v_pusat_teks));
    end if;
  end if;

  if v_tanggal_teks is null then
    v_alasan := array_append(v_alasan, 'Tanggal kegiatan wajib diisi.');
  elsif v_tanggal_teks !~ '^\d{4}-\d{2}-\d{2}$' then
    v_alasan := array_append(v_alasan, 'Format tanggal kegiatan tidak dikenali.');
  else
    begin
      v_tanggal := v_tanggal_teks::date;
    exception when others then
      v_alasan := array_append(v_alasan, 'Tanggal kegiatan tidak valid.');
    end;

    if v_tanggal > (v_hari_ini + interval '1 year')::date then
      v_alasan := array_append(v_alasan,
        'Tanggal kegiatan lebih dari setahun ke depan. Periksa kembali tahunnya.');
    elsif v_tanggal < date '2020-01-01' then
      v_alasan := array_append(v_alasan,
        'Tanggal kegiatan sebelum tahun 2020. Periksa kembali tahunnya.');
    end if;
  end if;

  if v_jenis_teks is null then
    v_alasan := array_append(v_alasan, 'Jenis kegiatan wajib dipilih.');
  else
    select j.id into v_jenis_id
    from public.jenis_kegiatan j
    where j.aktif and lower(j.nama) = lower(v_jenis_teks);
    if v_jenis_id is null then
      v_alasan := array_append(v_alasan, format('Jenis kegiatan "%s" tidak ada di daftar.', v_jenis_teks));
    end if;
  end if;

  if v_lokasi is not null and char_length(v_lokasi) > 200 then
    v_alasan := array_append(v_alasan, 'Lokasi terlalu panjang (maksimal 200 karakter).');
  end if;

  if v_deskripsi is not null and char_length(v_deskripsi) > 3000 then
    v_alasan := array_append(v_alasan, 'Deskripsi terlalu panjang (maksimal 3.000 karakter).');
  end if;

  if v_peserta_teks is not null then
    if v_peserta_teks ~ '^\d{1,7}$' then
      v_peserta := v_peserta_teks::integer;
    else
      v_alasan := array_append(v_alasan,
        'Jumlah peserta harus berupa angka bulat tanpa titik atau koma.');
    end if;
  end if;

  if v_link is not null and v_link !~* '^https?://\S+$' then
    v_alasan := array_append(v_alasan,
      'Link dokumentasi harus berupa alamat web lengkap yang diawali https://.');
  end if;

  -- 3. Kemungkinan duplikat: nama dan tanggal sama di pusat yang sama
  if v_pusat_id is not null and v_tanggal is not null and v_nama is not null then
    select k.id into v_id
    from public.kegiatan k
    where k.pusat_id = v_pusat_id
      and k.tanggal = v_tanggal
      and k.nama_normal = lower(v_nama);
    if v_id is not null then
      v_alasan := array_append(v_alasan, format(
        'Kemungkinan duplikat: kegiatan dengan nama dan tanggal yang sama di pusat ini sudah tercatat (ID %s).',
        v_id));
      v_id := null;
    end if;
  end if;

  if cardinality(v_alasan) > 0 then
    return jsonb_build_object('status', 'ditolak', 'alasan', to_jsonb(v_alasan));
  end if;

  -- 4. Simpan
  if v_waktu_teks is not null then
    begin
      v_dikirim_pada := v_waktu_teks::timestamptz;
    exception when others then
      v_dikirim_pada := null;
    end;
  end if;

  begin
    insert into public.kegiatan (
      nama_kegiatan, pusat_id, jenis_id, tanggal, lokasi, deskripsi,
      jumlah_peserta, link_dokumentasi, diinput_oleh, id_kiriman, sumber, dikirim_pada
    ) values (
      v_nama, v_pusat_id, v_jenis_id, v_tanggal, v_lokasi, v_deskripsi,
      v_peserta, v_link, v_email, v_id_kiriman, 'form', v_dikirim_pada
    )
    returning id into v_id;
  exception
    when unique_violation then
      -- Bisa terjadi kalau dua kiriman diproses bersamaan
      select k.id into v_id from public.kegiatan k where k.id_kiriman = v_id_kiriman;
      if v_id is not null then
        return jsonb_build_object('status', 'masuk', 'id', v_id,
          'catatan', 'Sudah tercatat sebelumnya.');
      end if;
      return jsonb_build_object('status', 'ditolak', 'alasan', jsonb_build_array(
        'Kemungkinan duplikat: kegiatan dengan nama dan tanggal yang sama di pusat ini sudah tercatat.'));
    when check_violation or not_null_violation or foreign_key_violation then
      return jsonb_build_object('status', 'ditolak', 'alasan', jsonb_build_array(
        format('Data tidak lolos pemeriksaan database (%s). Hubungi admin.', sqlerrm)));
  end;

  return jsonb_build_object('status', 'masuk', 'id', v_id);
end;
$$;


-- ---------------------------------------------------------------------
-- Tidak ada role selain pemilik (postgres) yang boleh memakai isi
-- schema private
-- ---------------------------------------------------------------------
revoke all on all tables    in schema private from public, anon, authenticated, service_role;
revoke all on all sequences in schema private from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public, anon, authenticated, service_role;
