// api/search.js
import { rateLimit } from "../lib/ratelimit.js";
import { applySecurityHeaders, applyCors, checkOriginAndBrowser, requireJwt } from "../lib/security.js";

const CLIENT_ID_RE = /^[A-Za-z0-9]{25,45}$/;
const PLAYLIST_ID_RE = /^\d{1,20}$/;

export default async function handler(req, res) {
  applySecurityHeaders(res, { cacheControl: "private, no-store, max-age=0" });
  applyCors(req, res, "GET, OPTIONS");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (!checkOriginAndBrowser(req, res, { strictOrigin: true })) return;
  if (!requireJwt(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ success: false, error: "Method not allowed" });
  if (await rateLimit(req, res, { name: "search", max: 120 })) return;

  const { q, client_id, type = "tracks", playlist_id } = req.query;
  const cid = Array.isArray(client_id) ? client_id[0] : client_id;
  if (!cid || typeof cid !== "string" || !CLIENT_ID_RE.test(cid)) {
    return res.status(400).json({ success: false, error: "Invalid client_id format" });
  }

  const UA = "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

  // MODE 1: Fetch playlist detail by ID
  if (playlist_id) {
    const pid = Array.isArray(playlist_id) ? playlist_id[0] : playlist_id;
    if (typeof pid !== "string" || !PLAYLIST_ID_RE.test(pid)) {
      return res.status(400).json({ success: false, error: "Invalid playlist_id" });
    }
    try {
      const url = `https://api-v2.soundcloud.com/playlists/${encodeURIComponent(pid)}?client_id=${encodeURIComponent(cid)}&representation=full`;
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 10000);
      let r;
      try {
        r = await fetch(url, {
          signal: controller.signal,
          headers: { "User-Agent": UA, Accept: "application/json" },
        });
      } finally {
        clearTimeout(t);
      }

      if (!r.ok) {
        return res.status(r.status).json({
          success: false,
          error: `SoundCloud playlist error: ${r.status}`,
        });
      }

      const data = await r.json();
      if (!data || !Array.isArray(data.tracks)) {
        return res.status(502).json({ success: false, error: "Invalid playlist response" });
      }

      data.tracks = data.tracks.filter(Boolean).map(enhanceTrack);

      return res.status(200).json({
        success: true,
        playlist: {
          id: data.id,
          title: data.title,
          user: data.user,
          artwork_url: data.artwork_url,
          track_count: data.track_count,
          description: data.description,
        },
        collection: data.tracks,
        _stats: {
          total: data.tracks.length,
          streamable: data.tracks.filter(t => t.streamable).length,
        },
      });
    } catch (err) {
      return res.status(err.name === "AbortError" ? 504 : 500).json({
        success: false,
        error: "Terjadi kesalahan di server",
      });
    }
  }

  // MODE 2: Search
  const queryText = String(Array.isArray(q) ? q[0] : (q || "")).trim().slice(0, 120);
  if (!queryText) {
    return res.status(400).json({
      success: false,
      error: "Missing query",
    });
  }

  const allowedTypes = ["tracks", "playlists", "users", "albums"];
  const safeType = allowedTypes.includes(type) ? type : "tracks";

  try {
    const searchUrl = `https://api-v2.soundcloud.com/search/${safeType}?q=${encodeURIComponent(queryText)}&client_id=${encodeURIComponent(cid)}&limit=20`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    let scRes;
    try {
      scRes = await fetch(searchUrl, {
        signal: controller.signal,
        headers: { "User-Agent": UA, Accept: "application/json" },
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!scRes.ok) {
      if (scRes.status === 401 || scRes.status === 403) {
        return res.status(401).json({
          success: false,
          error: "Invalid or expired client_id",
          status: scRes.status,
          hint: "Refresh credentials from /api/get-credentials",
        });
      }
      if (scRes.status === 429) {
        return res.status(429).json({
          success: false,
          error: "Rate limited by SoundCloud",
          status: scRes.status,
          retry_after: scRes.headers.get("retry-after") || "60",
        });
      }
      return res.status(scRes.status).json({
        success: false,
        error: `SoundCloud API error: ${scRes.status}`,
        status: scRes.status,
      });
    }

    let data;
    try { data = await scRes.json(); }
    catch { return res.status(502).json({ success: false, error: "Invalid JSON from SoundCloud" }); }

    if (!data || !Array.isArray(data.collection)) {
      data = { collection: [] };
    }

    data.collection = data.collection.filter(Boolean);

    if (safeType === "tracks") {
      data.collection = data.collection.map(enhanceTrack);
    } else if (safeType === "playlists") {
      data.collection = data.collection.map(p => ({
        id: p.id,
        title: p.title,
        user: p.user,
        artwork_url: p.artwork_url,
        track_count: p.track_count,
        description: p.description,
        created_at: p.created_at,
        genre: p.genre,
        permalink_url: p.permalink_url,
      }));
    } else if (safeType === "users") {
      data.collection = data.collection.map(u => ({
        id: u.id,
        username: u.username,
        avatar_url: u.avatar_url,
        full_name: u.full_name,
        followers_count: u.followers_count,
        track_count: u.track_count,
        permalink_url: u.permalink_url,
        verified: u.verified,
      }));
    }

    return res.status(200).json({
      success: true,
      type: safeType,
      collection: data.collection,
      _stats: { total: data.collection.length },
    });
  } catch (err) {
    console.error("[search] Error:", err.message);
    if (err.name === "AbortError") {
      return res.status(504).json({ success: false, error: "Request timeout" });
    }
    return res.status(500).json({ success: false, error: "Terjadi kesalahan di server" });
  }
}

function enhanceTrack(track) {
  let streamUrl = null;
  let streamType = null;

  if (track.stream_url) {
    streamUrl = track.stream_url;
    streamType = "progressive";
  }

  if (!streamUrl && Array.isArray(track.media?.transcodings)) {
    const prog = track.media.transcodings.find(t =>
      t?.format?.protocol === "progressive" || t?.format?.mime_type === "audio/mpeg"
    );

    if (prog?.url) {
      streamUrl = prog.url;
      streamType = "progressive";
    } else {
      const hls = track.media.transcodings.find(t => t?.format?.protocol === "hls");
      if (hls?.url) {
        streamUrl = hls.url;
        streamType = "hls";
      }
    }
  }

  const blocked = track?.policy?.policy === "BLOCK";
  const streamable = track.streamable !== false && !!streamUrl && !blocked;

  return {
    id: track.id,
    title: track.title,
    user: track.user,
    artwork_url: track.artwork_url,
    duration: track.duration,
    playback_count: track.playback_count,
    likes_count: track.likes_count,
    genre: track.genre,
    permalink_url: track.permalink_url,
    track_authorization: track.track_authorization || null,
    stream_url: streamUrl,
    stream_type: streamType,
    streamable,
    policy: track.policy,
  };
}