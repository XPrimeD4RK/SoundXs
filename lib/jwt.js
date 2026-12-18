// lib/jwt.js
// Zero-dependency HS256 JWT (RFC 7519) using node:crypto.
// Default TTL: 60 detik (1 menit).
// Env wajib di production: JWT_SECRET (fallback ke SESSION_SECRET jika belum diset).

import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const JWT_TTL_SECONDS = 60; // 1 menit
export const JWT_ISSUER = "soundxs.web.id";
export const JWT_AUDIENCE = "soundxs-api";

const HEADER_B64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");

// Ephemeral fallback hanya untuk dev lokal tanpa env var.
// Di Vercel production, selalu set JWT_SECRET (>= 32 karakter acak).
let devFallbackSecret = null;

function getJwtSecret() {
  const s = process.env.JWT_SECRET || process.env.SESSION_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET atau SESSION_SECRET belum diset (minimal 16 karakter, disarankan >= 32 karakter acak)");
  }
  if (!devFallbackSecret) {
    devFallbackSecret = randomBytes(32).toString("hex");
    console.warn("[jwt] PERINGATAN: JWT_SECRET belum diset, memakai secret sementara (hanya dev).");
  }
  return devFallbackSecret;
}

function hmacSign(data) {
  return createHmac("sha256", getJwtSecret()).update(data).digest("base64url");
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function fingerprintRequest(req) {
  const h = req?.headers || {};
  const ua = String(h["user-agent"] || "").slice(0, 300);
  const ip = String(h["x-vercel-forwarded-for"] || h["x-real-ip"] || h["x-forwarded-for"] || req?.socket?.remoteAddress || "unknown")
    .split(",")[0].trim().slice(0, 64);
  return createHash("sha256").update(`${ua}|${ip}`).digest("base64url").slice(0, 22);
}

/**
 * Buat JWT HS256 yang kedaluwarsa dalam ttlSeconds (default 60 detik).
 */
export function signJwt(claims = {}, { ttlSeconds = JWT_TTL_SECONDS, req = null } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    iat: now,
    nbf: now,
    exp: now + ttlSeconds,
    jti: randomBytes(12).toString("base64url"),
    ...claims,
  };
  if (req) {
    payload.fp = fingerprintRequest(req);
  }
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signingInput = `${HEADER_B64}.${payloadB64}`;
  const sig = hmacSign(signingInput);
  return {
    token: `${signingInput}.${sig}`,
    expiresIn: ttlSeconds,
    exp: payload.exp,
  };
}

/**
 * Verifikasi JWT HS256. Return { ok: true, payload } atau { ok: false, code, error }.
 */
export function verifyJwt(token, { req = null, clockToleranceSec = 5 } = {}) {
  if (!token || typeof token !== "string") {
    return { ok: false, code: "TOKEN_MISSING", error: "Token akses tidak ditemukan" };
  }
  const parts = token.trim().split(".");
  if (parts.length !== 3) {
    return { ok: false, code: "TOKEN_MALFORMED", error: "Format token tidak valid" };
  }
  const [hB64, pB64, sigB64] = parts;

  // Pastikan algoritma tetap HS256 (tolak "none" atau manipulasi header)
  let header;
  try {
    header = JSON.parse(Buffer.from(hB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, code: "TOKEN_MALFORMED", error: "Header token tidak valid" };
  }
  if (!header || header.alg !== "HS256" || header.typ !== "JWT") {
    return { ok: false, code: "TOKEN_ALG", error: "Algoritma token tidak diizinkan" };
  }

  let expectedSig;
  try {
    expectedSig = hmacSign(`${hB64}.${pB64}`);
  } catch (err) {
    console.error("[jwt]", err.message);
    return { ok: false, code: "SERVER_CONFIG", error: "Konfigurasi keamanan server belum lengkap" };
  }

  if (!safeEqualStr(sigB64, expectedSig)) {
    return { ok: false, code: "TOKEN_INVALID", error: "Tanda tangan token tidak valid" };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(pB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, code: "TOKEN_MALFORMED", error: "Payload token tidak valid" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (!payload || typeof payload !== "object") {
    return { ok: false, code: "TOKEN_INVALID", error: "Payload token kosong" };
  }
  if (payload.iss !== JWT_ISSUER || payload.aud !== JWT_AUDIENCE) {
    return { ok: false, code: "TOKEN_INVALID", error: "Issuer/audience token tidak cocok" };
  }
  if (typeof payload.nbf === "number" && now + clockToleranceSec < payload.nbf) {
    return { ok: false, code: "TOKEN_NOT_ACTIVE", error: "Token belum aktif" };
  }
  if (typeof payload.exp !== "number" || now - clockToleranceSec > payload.exp) {
    return { ok: false, code: "TOKEN_EXPIRED", error: "Token sudah kedaluwarsa (expired)" };
  }

  // Binding ke fingerprint UA + IP untuk mencegah token dicuri & dipakai di tempat lain
  if (req && payload.fp) {
    const actualFp = fingerprintRequest(req);
    if (!safeEqualStr(payload.fp, actualFp)) {
      return { ok: false, code: "TOKEN_MISMATCH", error: "Token tidak cocok dengan perangkat ini" };
    }
  }

  return { ok: true, payload };
}
