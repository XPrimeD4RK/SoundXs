/*
Scrape by xs0ciety505/xs0cietyHUB
t.me/xs0cietyHUB
wa.me/9779845668812
*/
// api/stream.js
import { rateLimit } from "../lib/ratelimit.js";
import {
  applySecurityHeaders,
  applyCors,
  checkOriginAndBrowser,
  requireJwt,
  parseAllowedHttpsUrl,
} from "../lib/security.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36";
const ALLOWED_SC_RE = /(^|\.)(soundcloud\.com|sndcdn\.com|soundcloud\.cloud)$/i;
const CLIENT_ID_RE = /^[A-Za-z0-9]{25,45}$/;
const first = v => Array.isArray(v) ? v[0] : v;

export default async function handler(req, res) {
  applySecurityHeaders(res, { cacheControl: "private, no-store, max-age=0" });
  applyCors(req, res, "GET, HEAD, OPTIONS", "Content-Type, Range, If-Range, Authorization, X-SoundXs-Token");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (!checkOriginAndBrowser(req, res, { strictOrigin: true })) return;
  if (!requireJwt(req, res, { allowQuery: true })) return;
  if (await rateLimit(req, res, { name: "stream", max: 180 })) return;
  if (!["GET", "HEAD"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });

  const raw = first(req.query.url);
  const clientId = first(req.query.client_id);
  const auth = first(req.query.track_authorization);

  if (!raw || !clientId || !CLIENT_ID_RE.test(String(clientId))) {
    return res.status(400).json({ error: "Missing or invalid url / client_id" });
  }
  const parsed = parseAllowedHttpsUrl(raw, ALLOWED_SC_RE);
  if (!parsed) return res.status(400).json({ error: "URL tidak diizinkan" });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let target = parsed.toString();

    if (/\/media\/soundcloud:/i.test(parsed.pathname)) {
      parsed.searchParams.set("client_id", String(clientId));
      if (auth) parsed.searchParams.set("track_authorization", String(auth).slice(0, 2048));
      const r = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": UA,
          Accept: "application/json",
          Referer: "https://soundcloud.com/",
          Origin: "https://soundcloud.com",
        },
      });
      if (r.url && !parseAllowedHttpsUrl(r.url, ALLOWED_SC_RE)) {
        return res.status(502).json({ error: "Redirect upstream tidak diizinkan" });
      }
      if (!r.ok) {
        return res.status(r.status === 401 || r.status === 403 ? 502 : r.status).json({
          error: "Gagal mengambil stream",
          upstream_status: r.status,
        });
      }
      const type = r.headers.get("content-type") || "";
      if (type.includes("application/json")) {
        const data = await r.json();
        target = data?.url;
      } else {
        target = r.url;
      }
    } else if (/\/tracks\/\d+\/stream/.test(parsed.pathname)) {
      parsed.searchParams.set("client_id", String(clientId));
      if (auth) parsed.searchParams.set("track_authorization", String(auth).slice(0, 2048));
      const r = await fetch(parsed.toString(), {
        method: req.method === "HEAD" ? "HEAD" : "GET",
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": UA,
          Referer: "https://soundcloud.com/",
          ...(req.headers.range ? { Range: req.headers.range } : {}),
        },
      });
      const location = r.headers.get("location");
      if (location && parseAllowedHttpsUrl(location, ALLOWED_SC_RE)) target = location;
      else if (r.ok && (r.headers.get("content-type") || "").startsWith("audio/")) target = r.url;
      else return res.status(r.status || 502).json({ error: "Gagal resolve stream", upstream_status: r.status });
    }

    const safeTarget = parseAllowedHttpsUrl(target, ALLOWED_SC_RE);
    if (!safeTarget) {
      return res.status(502).json({ error: "URL stream dari SoundCloud tidak valid" });
    }
    res.setHeader("Cache-Control", "private, max-age=60");
    return res.redirect(302, safeTarget.toString());
  } catch (err) {
    console.error("[stream]", err.message);
    return res.status(err.name === "AbortError" ? 504 : 502).json({
      error: err.name === "AbortError" ? "Timeout saat mengambil stream" : "Stream gagal diambil",
    });
  } finally {
    clearTimeout(timer);
  }
}
