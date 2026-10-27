// =====================================================================
// Edge Function: terima-kegiatan
//
// Pintu masuk untuk Apps Script (Google Form kegiatan). Setiap permintaan
// wajib membawa header "x-form-token". Fungsi ini tidak menyimpan rahasia
// apa pun: token dicek oleh database (hanya hash-nya yang tersimpan), lalu
// data diperiksa dan disimpan oleh fungsi di schema private.
//
// Isi permintaan (JSON):
//   { "aksi": "kirim",  "data": { ...isian form... } }  -> simpan satu kiriman
//   { "aksi": "daftar" }                                -> daftar pusat dan jenis
//   { "aksi": "ping" }                                  -> uji koneksi
//
// Dipasang dengan verify_jwt = false, karena Apps Script tidak membawa JWT
// Supabase. Otorisasi dilakukan lewat token form di atas.
// =====================================================================
import postgres from 'npm:postgres@3.4.9'

// SUPABASE_DB_URL tersedia otomatis di setiap Edge Function
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  prepare: false, // aman untuk connection pooler
  max: 1,         // satu koneksi per instance fungsi
  idle_timeout: 20,
})

const BATAS_UKURAN = 20_000 // karakter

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

  const token = req.headers.get('x-form-token') ?? ''

  try {
    const [{ ok }] = await sql`select private.cek_token(${token}) as ok`
    if (!ok) {
      return balas(401, {
        status: 'token_tidak_valid',
        pesan: 'Token form tidak valid atau sudah dinonaktifkan.',
      })
    }

    const aksi = typeof isi.aksi === 'string' ? isi.aksi : 'kirim'

    if (aksi === 'ping') {
      return balas(200, { status: 'ok' })
    }

    if (aksi === 'daftar') {
      const [{ hasil }] = await sql`select private.daftar_pilihan() as hasil`
      return balas(200, hasil)
    }

    if (aksi === 'kirim') {
      // sql.json mengirim objek sebagai jsonb apa adanya (tanpa di-encode dua kali)
      const data = (isi.data ?? null) as Parameters<typeof sql.json>[0]
      const [{ hasil }] = await sql`select private.terima_kegiatan(${sql.json(data)}) as hasil`
      return balas(200, hasil)
    }

    return balas(400, { status: 'error', pesan: `Aksi "${aksi}" tidak dikenal.` })
  } catch (err) {
    console.error('terima-kegiatan gagal:', err)
    return balas(500, { status: 'error', pesan: 'Terjadi kesalahan di server.' })
  }
})
