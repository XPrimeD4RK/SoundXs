// lib/cookies.js
// Helper backend-only untuk baca/tulis cookie httpOnly.

export function parseCookies(req) {
  const header = req.headers?.cookie;
  const out = {};
  if (!header || typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k || k.length > 100) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function appendSetCookie(res, cookieString) {
  const prev = res.getHeader("Set-Cookie");
  if (!prev) {
    res.setHeader("Set-Cookie", cookieString);
  } else if (Array.isArray(prev)) {
    res.setHeader("Set-Cookie", [...prev, cookieString]);
  } else {
    res.setHeader("Set-Cookie", [prev, cookieString]);
  }
}

export function serializeCookie(name, value, {
  httpOnly = true,
  secure = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production",
  sameSite = "Lax",
  maxAgeSeconds,
  path = "/",
} = {}) {
  let str = `${name}=${encodeURIComponent(value)}; Path=${path}`;
  if (httpOnly) str += "; HttpOnly";
  if (secure) str += "; Secure";
  if (sameSite) str += `; SameSite=${sameSite}`;
  if (typeof maxAgeSeconds === "number") str += `; Max-Age=${maxAgeSeconds}`;
  return str;
}
