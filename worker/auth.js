// auth.js - Login Google khusus akun IPB untuk Cloudflare Worker.
//
// Secret yang dibutuhkan di Worker:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET (string acak panjang)
//   ALLOWED_DOMAIN  domain email yang boleh masuk, mis. "apps.ipb.ac.id"
//                   (beberapa domain dipisah koma: "apps.ipb.ac.id,ipb.ac.id")

const SESSION_TTL = 60 * 60 * 8; // 8 jam
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------- util ----------
const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlBytes = (s) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(24)));
const domains = (env) =>
  String(env.ALLOWED_DOMAIN || "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function sign(payloadObj, secret) {
  const body = b64url(enc.encode(JSON.stringify(payloadObj)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}
async function verify(token, secret) {
  try {
    if (!token || !token.includes(".") || !secret) return null;
    const [body, sig] = token.split(".");
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64urlBytes(sig), enc.encode(body));
    if (!ok) return null;
    const data = JSON.parse(dec.decode(b64urlBytes(body)));
    if (data.exp && data.exp < Date.now() / 1000) return null;
    return data;
  } catch { return null; }
}
function getCookie(request, name) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}
const cookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const redirect = (location, extra = []) => {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of extra) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
};
const teks = (pesan, status) => new Response(pesan, {
  status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
});

// ---------- sesi ----------
export async function getUser(request, env) {
  return verify(getCookie(request, "session"), env.SESSION_SECRET);
}

// ---------- rute /auth/* ----------
// Mengembalikan Response untuk /auth/login, /auth/callback, /auth/logout; selain itu null.
export async function handleAuth(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/auth/")) return null;
  const redirectUri = `${url.origin}/auth/callback`;
  const daftar = domains(env);

  if (url.pathname === "/auth/login") {
    const state = randomToken();
    const next = url.searchParams.get("next") || "/";
    const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/auth/") ? next : "/";
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    });
    // Sengaja TANPA parameter "hd": petunjuk itu membuat Google langsung melempar ke SSO IPB.
    // Pembatasan domain dilakukan di /auth/callback setelah login, bukan di layar Google.
    const st = await sign({ state, next: safeNext, exp: Math.floor(Date.now() / 1000) + 600 }, env.SESSION_SECRET);
    return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, [cookie("oauth_state", st, 600)]);
  }

  if (url.pathname === "/auth/callback") {
    const saved = await verify(getCookie(request, "oauth_state"), env.SESSION_SECRET);
    const code = url.searchParams.get("code");
    if (!saved || !code || saved.state !== url.searchParams.get("state")) {
      return teks("Permintaan login tidak valid atau sudah kedaluwarsa. Buka kembali halaman utama dan coba lagi.", 400);
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri, grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) return teks("Gagal menukar kode login dengan Google.", 401);
    const { id_token } = await tokenRes.json();

    // ID token diterima langsung dari Google lewat TLS, jadi isinya boleh dipercaya
    // setelah klaim berikut dicek.
    let claims;
    try { claims = JSON.parse(dec.decode(b64urlBytes(id_token.split(".")[1]))); }
    catch { return teks("Jawaban Google tidak bisa dibaca.", 401); }
    const email = String(claims.email || "").toLowerCase();
    const hd = String(claims.hd || "").toLowerCase();
    const valid =
      claims.aud === env.GOOGLE_CLIENT_ID &&
      ["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) &&
      claims.exp > Date.now() / 1000 &&
      claims.email_verified === true &&
      daftar.includes(hd) &&
      email.endsWith("@" + hd);
    if (!valid) {
      return teks(`Akses ditolak. Gunakan akun email IPB (${daftar.map((d) => "@" + d).join(", ")}).`, 403);
    }

    const session = await sign({ email, name: claims.name, exp: Math.floor(Date.now() / 1000) + SESSION_TTL }, env.SESSION_SECRET);
    return redirect(saved.next || "/", [cookie("session", session, SESSION_TTL), cookie("oauth_state", "", 0)]);
  }

  if (url.pathname === "/auth/logout") {
    const halaman = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sudah keluar</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f5f6fa;color:#1c2340}
main{background:#fff;padding:32px 36px;border-radius:12px;box-shadow:0 2px 12px #0002;max-width:380px;text-align:center}
a{display:inline-block;margin-top:16px;padding:10px 20px;background:#263d94;color:#fff;border-radius:8px;text-decoration:none}</style></head>
<body><main><h1 style="font-size:20px;margin:0 0 8px">Anda sudah keluar</h1>
<p style="margin:0;color:#555">Sesi dashboard ditutup. Untuk masuk dengan akun IPB lain, pilih akunnya di halaman Google.</p>
<a href="/auth/login">Masuk lagi</a></main></body></html>`;
    const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    headers.append("Set-Cookie", cookie("session", "", 0));
    return new Response(halaman, { status: 200, headers });
  }

  return teks("Tidak ditemukan.", 404);
}
