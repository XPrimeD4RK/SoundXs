// lib/security.js
// Guard keamanan terpusat untuk semua endpoint Vercel API:
// - Security response headers (anti-sniff, anti-frame, anti-cache sensitif)
// - Validasi CORS / Origin / Referer ketat
// - Deteksi bot / scraper User-Agent
// - Verifikasi JWT 1 menit (header X-SoundXs-Token, Authorization: Bearer, atau ?token=)
// - Safe JSON body parser
// - Validasi URL CDN HTTPS (anti-SSRF & open redirect)

import { verifyJwt } from "./jwt.js";

const DEFAULT_ORIGINS = [
  "https://soundxs.web.id",
  "https://www.soundxs.web.id",
];

function getAllowedOrigins() {
  const extra = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map(s => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
  const set = new Set([...DEFAULT_ORIGINS, ...extra]);
  if (process.env.VERCEL_URL) {
    set.add(`https://${process.env.VERCEL_URL}`.replace(/\/$/, ""));
  }
  return set;
}

function isLocalhostOrigin(origin) {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin || "");
}

export function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== "string") return false;
  const normalized = origin.trim().replace(/\/$/, "");
  if (getAllowedOrigins().has(normalized)) return true;
  if (process.env.VERCEL_ENV !== "production" && isLocalhostOrigin(normalized)) return true;
  return false;
}

function extractOriginFromReferer(referer) {
  if (!referer) return "";
  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
}

export function applySecurityHeaders(res, { cacheControl = "no-store, max-age=0" } = {}) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
}

export function applyCors(req, res, methods = "GET, OPTIONS", headers = "Content-Type, Authorization, X-SoundXs-Token") {
  const origin = req.headers?.origin;
  const allowed = origin && isAllowedOrigin(origin) ? origin.trim().replace(/\/$/, "") : DEFAULT_ORIGINS[0];
  res.setHeader("Access-Control-Allow-Origin", allowed);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Vary", "Origin, Sec-Fetch-Site");
  res.setHeader("Access-Control-Allow-Methods", methods);
  res.setHeader("Access-Control-Allow-Headers", headers);
}

const SCRAPER_UA_RE = /\b(curl|wget|python-requests|python-urllib|scrapy|httpclient|go-http-client|java\/|libwww-perl|nikto|sqlmap|nmap|masscan|headlesschrome|phantomjs|slurp|ahrefsbot|semrushbot|mj12bot|dotbot|bytespider|gptbot|claudebot|ccbot)\b/i;

export function isSuspiciousScraper(req) {
  const ua = String(req.headers?.["user-agent"] || "").trim();
  if (!ua || ua.length < 10) return true;
  if (SCRAPER_UA_RE.test(ua)) return true;
  return false;
}

/**
 * Pastikan request datang dari browser / origin yang diizinkan (bukan scrape/CSRF lintas domain).
 */
export function checkOriginAndBrowser(req, res, { strictOrigin = true } = {}) {
  const origin = req.headers?.origin || "";
  const refererOrigin = extractOriginFromReferer(req.headers?.referer || "");
  const secFetchSite = String(req.headers?.["sec-fetch-site"] || "").toLowerCase();

  // Tolak request cross-site eksplisit dari browser
  if (secFetchSite === "cross-site") {
    res.status(403).json({ success: false, code: "FORBIDDEN_ORIGIN", error: "Akses lintas situs ditolak" });
    return false;
  }

  // Tolak bot/scraper UA dikenal
  if (isSuspiciousScraper(req)) {
    res.status(403).json({ success: false, code: "FORBIDDEN_CLIENT", error: "Akses ditolak" });
    return false;
  }

  if (origin) {
    if (!isAllowedOrigin(origin)) {
      res.status(403).json({ success: false, code: "FORBIDDEN_ORIGIN", error: "Origin tidak diizinkan" });
      return false;
    }
    return true;
  }

  if (refererOrigin) {
    if (!isAllowedOrigin(refererOrigin)) {
      res.status(403).json({ success: false, code: "FORBIDDEN_ORIGIN", error: "Referer tidak diizinkan" });
      return false;
    }
    return true;
  }

  if (strictOrigin && process.env.VERCEL_ENV === "production") {
    if (secFetchSite !== "same-origin" && secFetchSite !== "same-site") {
      res.status(403).json({ success: false, code: "FORBIDDEN_ORIGIN", error: "Origin tidak valid" });
      return false;
    }
  }

  return true;
}

export function extractBearerToken(req, { allowQuery = false } = {}) {
  const custom = req.headers?.["x-soundxs-token"];
  if (typeof custom === "string" && custom.trim()) return custom.trim();

  const auth = req.headers?.authorization;
  if (typeof auth === "string" && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, "").trim();
  }

  if (allowQuery && req.query?.token) {
    const q = Array.isArray(req.query.token) ? req.query.token[0] : req.query.token;
    if (typeof q === "string" && q.trim()) return q.trim();
  }

  return null;
}

/**
 * Verifikasi JWT 1 menit pada endpoint API. Return true bila valid, false bila sudah diblokir (401).
 */
export function requireJwt(req, res, { allowQuery = false } = {}) {
  const token = extractBearerToken(req, { allowQuery });
  const result = verifyJwt(token, { req });
  if (!result.ok) {
    res.setHeader("Cache-Control", "no-store");
    res.status(result.code === "SERVER_CONFIG" ? 500 : 401).json({
      success: false,
      code: result.code,
      error: result.error,
    });
    return false;
  }
  req.jwt = result.payload;
  return true;
}

/**
 * Safe JSON body parser. Return { ok: true, data } atau { ok: false, error }.
 */
export function parseJsonBody(req) {
  const raw = req.body;
  if (raw == null) return { ok: true, data: {} };
  if (typeof raw === "object") return { ok: true, data: raw };
  if (typeof raw === "string") {
    if (raw.length > 2 * 1024 * 1024) {
      return { ok: false, error: "Ukuran payload terlalu besar" };
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        return { ok: false, error: "Format JSON harus berupa objek" };
      }
      return { ok: true, data: parsed };
    } catch {
      return { ok: false, error: "Format JSON tidak valid" };
    }
  }
  return { ok: false, error: "Format body tidak didukung" };
}

/**
 * Validasi URL eksternal ketat: wajib HTTPS, tanpa kredensial, port default/443, host allowlist.
 */
export function parseAllowedHttpsUrl(raw, hostPattern) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    if (u.port && u.port !== "443") return null;
    if (!hostPattern.test(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}
