// api/dl.js
// Proxy byte-stream untuk unduhan offline (hanya host SoundCloud CDN).
// Dilindungi JWT 1 menit, Origin check, dan anti-SSRF redirect validation.

import { rateLimit } from "../lib/ratelimit.js";
import {
  applySecurityHeaders,
  applyCors,
  checkOriginAndBrowser,
  requireJwt,
  parseAllowedHttpsUrl,
} from "../lib/security.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36";
const ALLOWED_CDN_RE = /(^|\.)(sndcdn\.com|soundcloud\.cloud)$/i;
const first = v => Array.isArray(v) ? v[0] : v;

export default async function handler(req, res) {
  applySecurityHeaders(res, { cacheControl: "private, no-store, max-age=0" });
  applyCors(req, res, "GET, HEAD, OPTIONS", "Range, Authorization, X-SoundXs-Token");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (!checkOriginAndBrowser(req, res, { strictOrigin: true })) return;
  if (!requireJwt(req, res, { allowQuery: true })) return;
  if (await rateLimit(req, res, { name: "dl", max: 120 })) return;
  if (!["GET", "HEAD"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });

  let target = parseAllowedHttpsUrl(first(req.query.url), ALLOWED_CDN_RE);
  if (!target) return res.status(400).json({ error: "URL tidak diizinkan" });

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    let up;
    // Tangani redirect secara manual dan validasi ulang host tujuan (anti-SSRF)
    for (let hops = 0; hops < 3; hops++) {
      up = await fetch(target.toString(), {
        method: req.method,
        redirect: "manual",
        signal: ctl.signal,
        headers: {
          "User-Agent": UA,
          Referer: "https://soundcloud.com/",
          ...(req.headers.range ? { Range: req.headers.range } : {}),
        },
      });
      if (up.status >= 300 && up.status < 400) {
        const loc = up.headers.get("location");
        const nextUrl = loc ? parseAllowedHttpsUrl(new URL(loc, target).toString(), ALLOWED_CDN_RE) : null;
        if (!nextUrl) return res.status(502).json({ error: "Redirect CDN tidak diizinkan" });
        target = nextUrl;
        continue;
      }
      break;
    }

    if (!up || (!up.ok && up.status !== 206)) {
      return res.status(502).json({ error: "CDN menolak permintaan", upstream_status: up?.status });
    }

    const ct = (up.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html") || ct.includes("svg")) {
      return res.status(502).json({ error: "Tipe konten dari CDN tidak valid" });
    }

    res.status(up.status);
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = up.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (req.method === "HEAD" || !up.body) return res.end();

    const reader = up.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) await new Promise(r => res.once("drain", r));
    }
    return res.end();
  } catch (err) {
    console.error("[dl]", err.message);
    if (res.headersSent) return res.end();
    return res.status(err.name === "AbortError" ? 504 : 502).json({ error: "Gagal mengambil file dari CDN" });
  } finally {
    clearTimeout(timer);
  }
}
