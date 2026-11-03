// Menyiapkan database PGlite lokal yang meniru proyek Supabase:
// role bawaan Supabase, hak akses default, lalu semua migrasi.
import { readFileSync } from 'node:fs';

const MIGRASI = [
  '../supabase/migrations/20261019040246_skema_dasar.sql',
  '../supabase/migrations/20261019040327_fungsi_form.sql',
  '../supabase/migrations/20261019053812_peneliti_scopus.sql',
  '../supabase/migrations/20261019055121_keterangan_kolom_scopus.sql',
  '../supabase/migrations/20261022030959_profil_tambahan_topik.sql',
  '../supabase/migrations/20261022062437_simpan_topik.sql',
  '../supabase/migrations/20261022064922_dasbor.sql',
  '../supabase/migrations/20261026030004_sheet_peneliti.sql',
  '../supabase/migrations/20261026043335_rekap_indikator.sql',
  '../supabase/migrations/20261029065748_daftar_publikasi_topik.sql',
  '../supabase/migrations/20261103035534_publikasi_peneliti_urutan.sql',
];

export async function siapkanDb(db) {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  for (const f of MIGRASI) {
    await db.exec(readFileSync(new URL(f, import.meta.url), 'utf8'));
  }
}
