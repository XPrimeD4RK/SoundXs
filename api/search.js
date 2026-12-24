/*
Scrape by xs0ciety505/xs0cietyHUB
t.me/xs0cietyHUB
wa.me/9779845668812
*/
// api/search.js
import { rateLimit } from "../lib/ratelimit.js";
import { applySecurityHeaders, applyCors, checkOriginAndBrowser, requireJwt } from "../lib/security.js";

const CLIENT_ID_RE = /^[A-Za-z0-9]{25,45}$/;
const PLAYLIST_ID_RE = /^\d{1,20}$/;

const UNOFFICIAL_RE = /\b(cover|remix|sped\s*up|speed\s*up|slowed|reverb|nightcore|8d|bass\s*boost(?:ed)?|karaoke|instrumental|tribute|mashup|bootleg|parody|chipmunk|pitch\s*shift|jedag\s*jedug|\bjj\b|koplo|tiktok|rework|flip|edit|bootleg|fandub|piano\s+ver|guitar\s+ver|acoustic\s+cover|drum\s+cover|vocal\s+cover|live\s+cover|minus\s*one|backing\s*track)\b/i;
const DJ_RE = /\b(dj|remix|mixtape)\b/i;
const OFFICIAL_TITLE_RE = /\b(official\s*(audio|music|video|lyric)|original\s*(mix|version|audio)|album\s*version)\b/i;

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value) {
  return normalizeText(value)
    .split(" ")
    .filter(w => w.length >= 2);
}

function upgradeArtwork(url) {
  if (!url || typeof url !== "string") return null;
  if (!url.includes("sndcdn.com")) return url;
  return url.replace(/-large\.|-t200x200\.|-t300x300\.|-badge\.|-small\.|-mini\./i, "-t500x500.");
}

function extractPolicy(track) {
  if (!track) return "";
  if (typeof track.policy === "string") return track.policy.toUpperCase();
  if (track.policy && typeof track.policy.policy === "string") {
    return track.policy.policy.toUpperCase();
  }
  return "";
}

function isPreviewTranscoding(t) {
  if (!t || !t.url) return true;
  if (t.snipped === true) return true;
  if (/\/preview\b/i.test(t.url)) return true;
  return false;
}

function pickBestTranscodings(track) {
  const list = Array.isArray(track?.media?.transcodings) ? track.media.transcodings : [];
  const valid = list.filter(t => t && typeof t.url === "string" && t.url.startsWith("https://"));

  const full = valid.filter(t => !isPreviewTranscoding(t));
  const preview = valid.filter(t => isPreviewTranscoding(t));

  const rank = (t) => {
    const proto = t?.format?.protocol || "";
    const mime = t?.format?.mime_type || "";
    const preset = String(t?.preset || "").toLowerCase();
    const urlStr = String(t?.url || "").toLowerCase();
    const isEncrypted = proto.includes("encrypted") || /encrypted|cbc|ctr|drm/i.test(preset + " " + mime + " " + urlStr);
    if (isEncrypted) return -100;
    if (proto === "progressive" && mime.includes("mpeg")) return 100;
    if (proto === "progressive") return 90;
    if (proto === "hls" && mime.includes("mpeg")) return 80;
    if (proto === "hls" && (mime.includes("ogg") || preset.includes("opus"))) return 65;
    if (proto === "hls" && mime.includes("mp4")) return 60;
    if (proto === "hls") return 50;
    return 10;
  };

  full.sort((a, b) => rank(b) - rank(a));
  preview.sort((a, b) => rank(b) - rank(a));

  if (full.length > 0) {
    return { chosen: full[0], all: full.slice(0, 3), usingPreview: false };
  }
  if (preview.length > 0) {
    return { chosen: preview[0], all: preview.slice(0, 2), usingPreview: true };
  }
  return { chosen: null, all: [], usingPreview: false };
}

function enhanceTrack(track) {
  const policy = extractPolicy(track);
  const blocked = policy === "BLOCK";
  const durationMs = Number(track.duration) || 0;
  const fullDurationMs = Number(track.full_duration) || durationMs;

  let streamUrl = null;
  let streamType = null;
  let usingPreview = false;
  let fallbackTranscodings = [];

  const picked = pickBestTranscodings(track);
  if (picked.chosen) {
    streamUrl = picked.chosen.url;
    streamType = picked.chosen.format?.protocol === "progressive" ? "progressive" : "hls";
    usingPreview = picked.usingPreview;
    fallbackTranscodings = picked.all.map(t => ({
      url: t.url,
      type: t.format?.protocol === "progressive" ? "progressive" : "hls",
    }));
  } else if (track.stream_url) {
    streamUrl = track.stream_url;
    streamType = "progressive";
  }

  const isPreview =
    usingPreview ||
    policy === "SNIP" ||
    track.snipped === true ||
    (durationMs > 0 && durationMs <= 35000 && fullDurationMs >= 45000);

  const streamable = track.streamable !== false && !!streamUrl && !blocked;

  const publisherArtist = typeof track.publisher_metadata?.artist === "string"
    ? track.publisher_metadata.artist.trim()
    : "";
  const username = typeof track.user?.username === "string"
    ? track.user.username.trim()
    : "Unknown";
  const resolvedArtist = publisherArtist || username;
  const isVerified = Boolean(track.user?.verified);
  const hasPublisher = Boolean(publisherArtist);
  const normUser = normalizeText(username);
  const normArtist = normalizeText(resolvedArtist);
  const isArtistMatch = isVerified || hasPublisher;

  return {
    id: track.id,
    title: track.title || "Untitled",
    artist: resolvedArtist,
    uploader: username,
    is_artist_match: isArtistMatch,
    user: track.user ? {
      id: track.user.id,
      username,
      full_name: track.user.full_name || "",
      avatar_url: upgradeArtwork(track.user.avatar_url),
      verified: isVerified,
      permalink_url: track.user.permalink_url || null,
    } : { username: "Unknown", verified: false },
    artwork_url: upgradeArtwork(track.artwork_url) || upgradeArtwork(track.user?.avatar_url) || null,
    duration: durationMs,
    full_duration: fullDurationMs,
    playback_count: Number(track.playback_count) || 0,
    likes_count: Number(track.likes_count) || 0,
    genre: track.genre || "",
    permalink_url: track.permalink_url || null,
    track_authorization: track.track_authorization || null,
    stream_url: streamUrl,
    stream_type: streamType,
    transcodings: fallbackTranscodings,
    streamable,
    is_preview: isPreview,
    is_verified: isVerified,
    has_publisher: hasPublisher,
    policy: policy || "ALLOW",
    _monetization: track.monetization_model || "",
    _release_title: track.publisher_metadata?.release_title || "",
  };
}

function classifyAndScore(track, queryText) {
  const normQuery = normalizeText(queryText);
  const qTokens = tokenize(queryText);
  const titleRaw = String(track.title || "");
  const artistRaw = String(track.artist || "");
  const userRaw = String(track.user?.username || "");
  const normTitle = normalizeText(titleRaw);
  const normArtist = normalizeText(artistRaw);
  const normUser = normalizeText(userRaw);
  const combined = `${normTitle} ${normArtist} ${normUser}`;

  const queryWantsUnofficial = UNOFFICIAL_RE.test(queryText);
  const queryWantsDj = DJ_RE.test(queryText);
  const titleLooksUnofficial = UNOFFICIAL_RE.test(titleRaw) || (DJ_RE.test(titleRaw) && !queryWantsDj);
  const userLooksFan = /\b(lyrics?|lirik|cover|channel|music\s*hub|slowed|sped\s*up|nightcore|remix(?:er)?|editz?|clips?|archives?|repost|vault|fanpage|karaoke)\b/i.test(userRaw);

  let score = 0;

  // Hard preference for streamable, non-preview full tracks
  if (!track.streamable) score -= 500;
  if (track.is_preview) score -= 220;
  if (track.full_duration >= 90000 && track.full_duration <= 660000) score += 28;
  else if (track.full_duration > 0 && track.full_duration < 45000) score -= 80;

  // Verified / official artist / publisher signals
  if (track.is_verified) score += 120;
  if (track.has_publisher) score += 80;
  if (OFFICIAL_TITLE_RE.test(titleRaw)) score += 20;

  // Detect probable fan re-upload ("Title - Artist" or "Artist - Title" uploaded by unrelated account)
  const titleHasDash = /\s[-–—]\s/.test(titleRaw);
  const uploaderMatchesTitle = normUser.length >= 3 && normTitle.includes(normUser);
  if (titleHasDash && !track.is_verified && !track.has_publisher && !uploaderMatchesTitle) {
    score -= 45;
  }

  // Penalize unofficial versions unless user explicitly searched for them
  const isLikelyUnofficial = !queryWantsUnofficial && (titleLooksUnofficial || (userLooksFan && !track.is_verified && !track.has_publisher));
  if (isLikelyUnofficial) {
    score -= titleLooksUnofficial ? 140 : 65;
  }

  // Exact/token matching with query
  if (normQuery) {
    if (normTitle === normQuery) score += 55;
    else if (normTitle.includes(normQuery)) score += 35;

    if (qTokens.length > 0) {
      let matched = 0;
      for (const tok of qTokens) {
        if (combined.includes(tok)) matched++;
      }
      score += (matched / qTokens.length) * 60;

      // Extra reward when uploader/artist directly matches part of the query
      const userMatched = qTokens.some(tok => tok.length >= 3 && (normUser.includes(tok) || normArtist.includes(tok)));
      if (userMatched) score += 30;
    }
  }

  // Popularity signals (original releases generally have far higher play/like counts)
  if (track.playback_count > 0) {
    score += Math.min(48, Math.log10(track.playback_count + 1) * 7.5);
  }
  if (track.likes_count > 0) {
    score += Math.min(24, Math.log10(track.likes_count + 1) * 5.0);
  }

  // Progressive full MP3 slightly preferred for instant reliable playback
  if (!track.is_preview && track.stream_type === "progressive") score += 12;

  const isOriginal = !isLikelyUnofficial && !track.is_preview && (
    track.is_verified ||
    track.has_publisher ||
    track.playback_count >= 25000 ||
    !userLooksFan
  );

  const clean = { ...track };
  delete clean._monetization;
  delete clean._release_title;

  return {
    ...clean,
    is_original: isOriginal,
    _score: Math.round(score),
  };
}

export default async function handler(req, res) {
  applySecurityHeaders(res, { cacheControl: "private, no-store, max-age=0" });
  applyCors(req, res, "GET, OPTIONS");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (!checkOriginAndBrowser(req, res, { strictOrigin: true })) return;
  if (!requireJwt(req, res)) return;
  if (req.method !== "GET") return res.status(405).json({ success: false, error: "Method not allowed" });
  if (await rateLimit(req, res, { name: "search", max: 120 })) return;

  const { q, client_id, type = "tracks", playlist_id, original_only } = req.query;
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

      const tracks = data.tracks
        .filter(Boolean)
        .map(enhanceTrack)
        .map(tr => classifyAndScore(tr, ""));

      return res.status(200).json({
        success: true,
        playlist: {
          id: data.id,
          title: data.title,
          user: data.user,
          artwork_url: upgradeArtwork(data.artwork_url),
          track_count: data.track_count,
          description: data.description,
        },
        collection: tracks,
        _stats: {
          total: tracks.length,
          streamable: tracks.filter(t => t.streamable).length,
          original: tracks.filter(t => t.is_original).length,
          preview: tracks.filter(t => t.is_preview).length,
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
    return res.status(400).json({ success: false, error: "Missing query" });
  }

  const allowedTypes = ["tracks", "playlists", "users", "albums"];
  const safeType = allowedTypes.includes(type) ? type : "tracks";
  const limit = safeType === "tracks" ? 40 : 20;
  const filterOriginalOnly = String(Array.isArray(original_only) ? original_only[0] : original_only || "") === "1";

  try {
    const searchUrl = `https://api-v2.soundcloud.com/search/${safeType}?q=${encodeURIComponent(queryText)}&client_id=${encodeURIComponent(cid)}&limit=${limit}`;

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
      let ranked = data.collection
        .map(enhanceTrack)
        .filter(t => t.streamable)
        .map(t => classifyAndScore(t, queryText))
        .sort((a, b) => b._score - a._score);

      const originalCount = ranked.filter(t => t.is_original).length;
      const previewCount = ranked.filter(t => t.is_preview).length;

      if (filterOriginalOnly) {
        const filtered = ranked.filter(t => t.is_original);
        if (filtered.length > 0) ranked = filtered;
      }

      data.collection = ranked.slice(0, 25);

      return res.status(200).json({
        success: true,
        type: safeType,
        collection: data.collection,
        _stats: {
          total: data.collection.length,
          original: originalCount,
          preview: previewCount,
          filtered_original_only: filterOriginalOnly,
        },
      });
    } else if (safeType === "playlists") {
      data.collection = data.collection.map(p => ({
        id: p.id,
        title: p.title,
        user: p.user,
        artwork_url: upgradeArtwork(p.artwork_url),
        track_count: p.track_count,
        description: p.description,
        created_at: p.created_at,
        genre: p.genre,
        permalink_url: p.permalink_url,
      }));
    } else if (safeType === "users") {
      data.collection = data.collection
        .map(u => ({
          id: u.id,
          username: u.username,
          avatar_url: upgradeArtwork(u.avatar_url),
          full_name: u.full_name,
          followers_count: Number(u.followers_count) || 0,
          track_count: Number(u.track_count) || 0,
          permalink_url: u.permalink_url,
          verified: Boolean(u.verified),
        }))
        .sort((a, b) => (Number(b.verified) - Number(a.verified)) || (b.followers_count - a.followers_count));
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