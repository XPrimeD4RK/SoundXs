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
const TRACK_ID_RE = /^\d{1,20}$/;
const first = v => Array.isArray(v) ? v[0] : v;

function isPreviewTranscoding(t) {
  if (!t || !t.url) return true;
  if (t.snipped === true) return true;
  if (/\/preview\b/i.test(t.url)) return true;
  return false;
}

function pickBestTrackMedia(track) {
  const list = Array.isArray(track?.media?.transcodings) ? track.media.transcodings : [];
  const valid = list.filter(t => t && typeof t.url === "string" && t.url.startsWith("https://"));
  const full = valid.filter(t => !isPreviewTranscoding(t));
  const pool = full.length > 0 ? full : valid;

  const rank = (t) => {
    const proto = t?.format?.protocol || "";
    const mime = t?.format?.mime_type || "";
    if (proto === "progressive" && mime.includes("mpeg")) return 100;
    if (proto === "progressive") return 90;
    if (proto === "hls" && mime.includes("mpeg")) return 80;
    if (proto === "hls" && mime.includes("ogg")) return 65;
    if (proto === "hls") return 50;
    return 10;
  };
  pool.sort((a, b) => rank(b) - rank(a));
  return pool[0]?.url || track?.stream_url || null;
}

async function resolveMediaUrl(rawUrl, clientId, auth, signal, reqMethod, rangeHeader) {
  const parsed = parseAllowedHttpsUrl(rawUrl, ALLOWED_SC_RE);
  if (!parsed) return { error: "URL tidak diizinkan", status: 400 };

  let target = parsed.toString();

  if (/\/media\/soundcloud:/i.test(parsed.pathname)) {
    parsed.searchParams.set("client_id", String(clientId));
    if (auth) parsed.searchParams.set("track_authorization", String(auth).slice(0, 200));
    const r = await fetch(parsed.toString(), {
      signal,
      redirect: "follow",
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        Referer: "https://soundcloud.com/",
        Origin: "https://soundcloud.com",
      },
    });
    if (r.url && !parseAllowedHttpsUrl(r.url, ALLOWED_SC_RE)) {
      return { error: "Redirect upstream tidak diizinkan", status: 502 };
    }
    if (!r.ok) {
      return {
        error: "Gagal mengambil stream",
        status: r.status === 401 || r.status === 403 ? 502 : r.status,
        upstream_status: r.status,
      };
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
    if (auth) parsed.searchParams.set("track_authorization", String(auth).slice(0, 200));
    const r = await fetch(parsed.toString(), {
      method: reqMethod === "HEAD" ? "HEAD" : "GET",
      signal,
      redirect: "manual",
      headers: {
        "User-Agent": UA,
        Referer: "https://soundcloud.com/",
        ...(rangeHeader ? { Range: rangeHeader } : {}),
      },
    });
    const location = r.headers.get("location");
    if (location && parseAllowedHttpsUrl(location, ALLOWED_SC_RE)) target = location;
    else if (r.ok && (r.headers.get("content-type") || "").startsWith("audio/")) target = r.url;
    else {
      return {
        error: "Gagal resolve stream",
        status: r.status || 502,
        upstream_status: r.status,
      };
    }
  }

  const safeTarget = parseAllowedHttpsUrl(target, ALLOWED_SC_RE);
  if (!safeTarget) {
    return { error: "URL stream dari SoundCloud tidak valid", status: 502 };
  }
  return { url: safeTarget.toString() };
}

async function fetchFreshTrack(trackId, clientId, signal) {
  const url = `https://api-v2.soundcloud.com/tracks/${encodeURIComponent(trackId)}?client_id=${encodeURIComponent(clientId)}`;
  const r = await fetch(url, {
    signal,
    headers: {
      "User-Agent": UA,
      Accept: "application/json",
      Referer: "https://soundcloud.com/",
      Origin: "https://soundcloud.com",
    },
  });
  if (!r.ok) return null;
  const track = await r.json();
  const policy = typeof track?.policy === "string"
    ? track.policy.toUpperCase()
    : String(track?.policy?.policy || "").toUpperCase();
  if (policy === "BLOCK") return { blocked: true };
  return {
    streamUrl: pickBestTrackMedia(track),
    auth: track?.track_authorization || null,
    blocked: false,
  };
}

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
  const trackId = first(req.query.track_id);

  if (!raw || !clientId || !CLIENT_ID_RE.test(String(clientId))) {
    return res.status(400).json({ error: "Missing or invalid url / client_id" });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let result = await resolveMediaUrl(raw, clientId, auth, controller.signal, req.method, req.headers.range);

    // If the passed media URL or track_authorization expired, refresh metadata from track_id
    if (
      !result.url &&
      trackId &&
      TRACK_ID_RE.test(String(trackId)) &&
      [401, 403, 404, 502].includes(result.status)
    ) {
      const fresh = await fetchFreshTrack(String(trackId), String(clientId), controller.signal);
      if (fresh?.blocked) {
        return res.status(403).json({ error: "Lagu ini diblokir oleh pemilik hak cipta", code: "BLOCKED" });
      }
      if (fresh?.streamUrl) {
        result = await resolveMediaUrl(fresh.streamUrl, clientId, fresh.auth, controller.signal, req.method, req.headers.range);
      }
    }

    if (!result.url) {
      return res.status(result.status || 502).json({
        error: result.error || "Gagal mengambil stream",
        upstream_status: result.upstream_status,
      });
    }

    res.setHeader("Cache-Control", "private, max-age=60");
    return res.redirect(302, result.url);
  } catch (err) {
    console.error("[stream]", err.message);
    return res.status(err.name === "AbortError" ? 504 : 502).json({
      error: err.name === "AbortError" ? "Timeout saat mengambil stream" : "Stream gagal diambil",
    });
  } finally {
    clearTimeout(timer);
  }
}
