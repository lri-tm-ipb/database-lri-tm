// =====================================================================
// Edge Function: terima-peneliti
//
// Pintu masuk untuk Apps Script di Google Sheet "Peneliti LRI-TM" (menu
// "Kirim ke database"). Setiap permintaan wajib membawa header "x-token"
// berisi token bercakupan "peneliti" (dibuat dengan private.buat_token).
// Token form kegiatan tidak diterima di sini, dan sebaliknya.
//
// Isi permintaan (JSON):
//   { "aksi": "kirim", "periode": 2026, "baris": [ {...}, ... ] } -> sinkron daftar peneliti
//   { "aksi": "ping" }                                          -> uji koneksi
//
// Semua pemeriksaan isi dilakukan private.sinkron_peneliti di database.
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

const BATAS_UKURAN = 500_000 // karakter; cukup untuk ribuan baris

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
    const [{ ok }] = await sql`select private.cek_token_cakupan(${token}, 'peneliti') as ok`
    if (!ok) {
      return balas(401, {
        status: 'token_tidak_valid',
        pesan: 'Token tidak valid, sudah dinonaktifkan, atau bukan token untuk Sheet peneliti.',
      })
    }

    const aksi = typeof isi.aksi === 'string' ? isi.aksi : 'kirim'

    if (aksi === 'ping') {
      return balas(200, { status: 'ok' })
    }

    if (aksi === 'kirim') {
      const periode = Number(isi.periode)
      if (!Number.isInteger(periode) || periode < 2000 || periode > 2100) {
        return balas(400, { status: 'error', pesan: 'Periode harus tahun, misalnya 2026.' })
      }
      if (!Array.isArray(isi.baris)) {
        return balas(400, { status: 'error', pesan: 'Data "baris" harus berupa daftar.' })
      }
      const baris = isi.baris as Parameters<typeof sql.json>[0]
      const [{ hasil }] = await sql`
        select private.sinkron_peneliti(${sql.json(baris)}, ${periode}::smallint) as hasil`
      return balas(200, hasil)
    }

    return balas(400, { status: 'error', pesan: `Aksi "${aksi}" tidak dikenal.` })
  } catch (err) {
    console.error('terima-peneliti gagal:', err)
    return balas(500, { status: 'error', pesan: 'Terjadi kesalahan di server.' })
  }
})
