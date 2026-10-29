-- =====================================================================
-- Prototype database LRI — 10. Publikasi untuk pemodelan topik
--
-- Isi:
--   * Fungsi daftar_publikasi_topik() untuk skrip perbarui_topik.py:
--     judul, abstrak, dan jenis dokumen publikasi yang punya penulis LRI
--     sejak tahun tertentu. Skrip menempelkan publikasi itu ke topik riset
--     yang sudah ada, lalu menyimpannya lewat simpan_topik().
--   * Hak menjalankannya hanya untuk role pengambil_scopus. Tabel publikasi
--     tetap tertutup, dan abstrak tetap tidak bisa dibaca anon, authenticated,
--     atau dashboard publik.
-- =====================================================================

-- p_tahun_mulai: tahun terbit paling awal, bawaan 2023 (LRI-TM berdiri).
-- Publikasi yang tidak punya penulis LRI (misalnya penulisnya sudah tidak
-- ada di daftar peneliti) tidak ikut.
create or replace function private.daftar_publikasi_topik(p_tahun_mulai smallint default 2023)
returns table (scopus_eid text, judul text, abstrak text, jenis_dokumen text, tahun smallint)
language sql
stable
security definer
set search_path = ''
as $$
  select p.scopus_eid, p.judul, p.abstrak, p.jenis_dokumen, p.tahun
  from public.publikasi p
  where p.tahun >= p_tahun_mulai
    and exists (select 1 from public.penulis_publikasi pp where pp.publikasi_id = p.id)
  order by p.scopus_eid;
$$;

comment on function private.daftar_publikasi_topik(smallint) is
  'Judul, abstrak, dan jenis dokumen publikasi berpenulis LRI sejak tahun tertentu, untuk ditempelkan ke topik riset. Dipakai skrip perbarui_topik.py.';

revoke all on function private.daftar_publikasi_topik(smallint) from public, anon, authenticated, service_role;
grant execute on function private.daftar_publikasi_topik(smallint) to pengambil_scopus;
