// Menjalankan Edge Function secara lokal di Node, tersambung ke PostgreSQL lokal
// (PGlite) lewat protokol Postgres asli. FUNGSI memilih fungsinya: terima-kegiatan
// (bawaan, dipakai uji_apps_script.mjs), terima-peneliti (uji_sheet_peneliti.mjs),
// atau terima-rekap (uji_rekap.mjs).
// Mencetak {"siap":true,"token":"...","tokenLain":"..."} saat siap: token untuk fungsi
// yang dijalankan, dan token bercakupan lain untuk menguji pemisahan cakupan.
import { register } from 'node:module';
import http from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { siapkanDb } from './siapkan_db.mjs';

register('./loader.mjs', import.meta.url);

const PORT_DB = Number(process.env.PORT_DB || 54329);
const PORT_HTTP = Number(process.env.PORT_HTTP || 8787);

const FUNGSI = process.env.FUNGSI || 'terima-kegiatan';

const db = await PGlite.create();
await siapkanDb(db);
const tokenKegiatan = (await db.query(`select private.buat_token_form('uji-lokal') as t`)).rows[0].t;
const tokenPeneliti = (await db.query(`select private.buat_token('uji-lokal-peneliti', 'peneliti') as t`)).rows[0].t;
const tokenRekap = (await db.query(`select private.buat_token('uji-lokal-rekap', 'rekap') as t`)).rows[0].t;
const [token, tokenLain] = {
  'terima-peneliti': [tokenPeneliti, tokenKegiatan],
  'terima-rekap': [tokenRekap, tokenPeneliti],
}[FUNGSI] ?? [tokenKegiatan, tokenPeneliti];

const soket = new PGLiteSocketServer({ db, port: PORT_DB, host: '127.0.0.1' });
await soket.start();

// Tiruan lingkungan Deno di Supabase Edge Functions
let handler;
globalThis.Deno = {
  env: { get: (k) => ({ SUPABASE_DB_URL: `postgres://postgres:postgres@127.0.0.1:${PORT_DB}/postgres` })[k] },
  serve: (h) => { handler = h; return {}; },
};
await import(`../supabase/functions/${FUNGSI}/index.ts`);

const server = http.createServer(async (req, res) => {
  const potongan = [];
  for await (const p of req) potongan.push(p);
  const badan = Buffer.concat(potongan);

  // Rute khusus pengujian untuk memeriksa isi database
  if (req.url === '/__sql') {
    const { sql } = JSON.parse(badan.toString('utf8'));
    const r = await db.query(sql);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r.rows));
    return;
  }

  const permintaan = new Request(`http://127.0.0.1:${PORT_HTTP}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : badan,
  });
  const jawaban = await handler(permintaan);
  res.writeHead(jawaban.status, Object.fromEntries(jawaban.headers));
  res.end(Buffer.from(await jawaban.arrayBuffer()));
});

server.listen(PORT_HTTP, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ siap: true, token, tokenLain }) + '\n');
});
