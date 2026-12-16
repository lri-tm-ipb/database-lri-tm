// Worker dashboard LRI-TM: hanya pengguna yang masuk dengan akun IPB yang bisa melihat
// halaman dan datanya.
//
// Alur: /auth/* (login Google) -> cek sesi -> /data/rpc/<fungsi> diteruskan ke schema
// dasbor di Supabase -> selain itu halaman statis dari folder dasbor/ (binding ASSETS).
//
// Secret tambahan: SUPABASE_KEY (kunci yang dipakai Worker untuk memanggil Supabase).

import { handleAuth, getUser } from "./auth.js";

const SUPABASE_URL = "https://jqwuaepryecrlpvarldb.supabase.co";

// Hanya fungsi baca di schema dasbor yang boleh diteruskan.
const FUNGSI = new Set([
  "ringkasan", "unit", "publikasi_per_tahun", "publikasi", "peneliti", "topik",
  "tren_topik", "kegiatan", "kegiatan_per_bulan", "indikator", "indikator_unit",
]);

function amankan(response) {
  const res = new Response(response.body, response);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

async function teruskanData(request, url, env) {
  if (request.method !== "GET") return new Response("Metode tidak diizinkan", { status: 405 });
  const nama = url.pathname.slice("/data/rpc/".length);
  if (!FUNGSI.has(nama)) return new Response("Tidak ditemukan", { status: 404 });
  if (!env.SUPABASE_KEY) return new Response("Konfigurasi Worker belum lengkap", { status: 500 });
  const hulu = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nama}${url.search}`, {
    headers: { apikey: env.SUPABASE_KEY, "Accept-Profile": "dasbor", Accept: "application/json" },
  });
  return new Response(hulu.body, {
    status: hulu.status,
    headers: { "Content-Type": hulu.headers.get("Content-Type") || "application/json" },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const authRes = await handleAuth(request, env);
    if (authRes) return amankan(authRes);

    const user = await getUser(request, env);
    if (!user) {
      if (url.pathname.startsWith("/data/")) {
        return amankan(new Response(JSON.stringify({ error: "unauthorized" }),
          { status: 401, headers: { "Content-Type": "application/json" } }));
      }
      const next = encodeURIComponent(url.pathname + url.search);
      return amankan(new Response(null, { status: 302, headers: { Location: `/auth/login?next=${next}` } }));
    }

    if (url.pathname.startsWith("/data/rpc/")) return amankan(await teruskanData(request, url, env));
    if (url.pathname.startsWith("/data/")) return amankan(new Response("Tidak ditemukan", { status: 404 }));

    const res = await env.ASSETS.fetch(request);
    if ((res.headers.get("Content-Type") || "").includes("text/html")) {
      // Sisipkan tombol Keluar dengan email pengguna di pojok kanan atas.
      const email = String(user.email || "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const tombol = `<a href="/auth/logout" title="Keluar dari ${email}" style="position:fixed;top:10px;right:10px;z-index:99999;` +
        `font:600 13px system-ui,sans-serif;padding:7px 12px;border-radius:999px;background:#263d94;color:#fff;` +
        `text-decoration:none;box-shadow:0 1px 6px #0003">Keluar (${email})</a>`;
      const ubah = new HTMLRewriter().on("body", { element(el) { el.append(tombol, { html: true }); } });
      return amankan(ubah.transform(res));
    }
    return amankan(res);
  },
};
