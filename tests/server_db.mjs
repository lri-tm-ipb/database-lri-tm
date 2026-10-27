// Database PostgreSQL lokal (PGlite) dengan semua migrasi, lewat protokol Postgres asli.
// Dipakai oleh uji_skrip.py. Mencetak {"siap":true,"port":...} saat siap.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { siapkanDb } from './siapkan_db.mjs';

const PORT = Number(process.env.PORT_DB || 54331);
const db = await PGlite.create();
await siapkanDb(db);
const soket = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1' });
await soket.start();
process.stdout.write(JSON.stringify({ siap: true, port: PORT }) + '\n');
