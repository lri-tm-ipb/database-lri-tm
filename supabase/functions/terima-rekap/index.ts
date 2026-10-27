// =====================================================================
// Edge Function: terima-rekap
//
// Pintu masuk untuk proyek Apps Script pengirim Rekap Input LRI-TM
// (apps-script/Rekap.gs, milik admin, kirim tiap malam). Setiap permintaan
// wajib membawa header "x-token" berisi token bercakupan "rekap" (dibuat
// dengan private.buat_token). Token form kegiatan dan Sheet peneliti tidak
// diterima di sini.
//
// Isi permintaan (JSON):
//   { "aksi": "kirim", "indikator": [...], "lembar": {...}, "paksa": false } -> sinkron rekap
//   { "aksi": "ping" }                                                     -> uji koneksi
//
// Semua pemeriksaan isi dilakukan private.sinkron_rekap di database.
// Dipasang dengan verify_jwt = false, karena Apps Script tidak membawa JWT
// Supabase. Otorisasi dilakukan lewat token di atas.
// =====================================================================
import postgres from 'npm:postgres@3.4.9'

// SUPABASE_DB_URL tersedia otomatis di setiap Edge Function
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  prepare: false, // aman untuk connection pooler
  max: 1,         // satu koneksi per instance fungsi
  idle_timeout: 20,
})

const BATAS_UKURAN = 5_000_000 // karakter; 11 lembar x 700 baris masih muat

function balas(status: number, isi: unknown): Response {
  return new Response(JSON.stringify(isi), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return balas(405, { status: 'error', pesan: 'Gunakan metode POST.' })
  }

  const teks = await req.text()
  if (teks.length > BATAS_UKURAN) {
    return balas(413, { status: 'error', pesan: 'Data terlalu besar.' })
  }

  let isi: Record<string, unknown>
  try {
    const hasilParse = JSON.parse(teks)
    if (typeof hasilParse !== 'object' || hasilParse === null || Array.isArray(hasilParse)) {
      throw new Error('bukan objek')
    }
    isi = hasilParse as Record<string, unknown>
  } catch {
    return balas(400, { status: 'error', pesan: 'Isi permintaan harus berupa objek JSON.' })
  }

  const token = req.headers.get('x-token') ?? ''

  try {
    const [{ ok }] = await sql`select private.cek_token_cakupan(${token}, 'rekap') as ok`
    if (!ok) {
      return balas(401, {
        status: 'token_tidak_valid',
        pesan: 'Token tidak valid, sudah dinonaktifkan, atau bukan token untuk Rekap Input LRI-TM.',
      })
    }

    const aksi = typeof isi.aksi === 'string' ? isi.aksi : 'kirim'

    if (aksi === 'ping') {
      return balas(200, { status: 'ok' })
    }

    if (aksi === 'kirim') {
      const data = { indikator: isi.indikator ?? [], lembar: isi.lembar ?? {}, paksa: isi.paksa === true }
      const [{ hasil }] = await sql`
        select private.sinkron_rekap(${sql.json(data as Parameters<typeof sql.json>[0])}) as hasil`
      return balas(200, hasil)
    }

    return balas(400, { status: 'error', pesan: `Aksi "${aksi}" tidak dikenal.` })
  } catch (err) {
    console.error('terima-rekap gagal:', err)
    const pesan = err instanceof Error && /harus berupa|tidak dikenal|Terlalu banyak/.test(err.message)
      ? err.message
      : 'Terjadi kesalahan di server.'
    return balas(500, { status: 'error', pesan })
  }
})
