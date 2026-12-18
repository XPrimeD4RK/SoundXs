// api/token.js
// Mengeluarkan token JWT HS256 yang kedaluwarsa setiap 60 detik (1 menit).
// Token terikat ke fingerprint User-Agent + IP untuk mencegah scraping / replay lintas perangkat.
//
// Env wajib di Vercel:
//   JWT_SECRET = string acak minimal 32 karakter (fallback ke SESSION_SECRET jika belum diset)

import { signJwt, JWT_TTL_SECONDS } from "../lib/jwt.js";
import { applySecurityHeaders, applyCors, checkOriginAndBrowser } from "../lib/security.js";
import { rateLimit } from "../lib/ratelimit.js";

export default async function handler(req, res) {
  applySecurityHeaders(res, { cacheControl: "no-store, max-age=0" });
  applyCors(req, res, "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  // Wajib berasal dari origin SoundXs & bukan scraper bot dikenal
  if (!checkOriginAndBrowser(req, res, { strictOrigin: true })) return;

  // Batasi penerbitan token per-IP
  if (await rateLimit(req, res, { name: "token", max: 30, windowSec: 60 })) return;

  try {
    const { token, expiresIn, exp } = signJwt(
      { scope: "soundxs:api" },
      { ttlSeconds: JWT_TTL_SECONDS, req }
    );
    return res.status(200).json({
      success: true,
      token,
      token_type: "Bearer",
      expires_in: expiresIn,
      exp,
    });
  } catch (err) {
    console.error("[token]", err.message);
    return res.status(500).json({ success: false, error: "Konfigurasi keamanan server belum lengkap" });
  }
}
