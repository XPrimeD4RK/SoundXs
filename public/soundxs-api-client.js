(function () {
  "use strict";
  const API = "/api";
  let clientId = null;
  let credentialsPromise = null;

  // Simpan JWT 1 menit hanya di memori (bukan localStorage/sessionStorage).
  let jwtToken = null;
  let jwtExpMs = 0;
  let tokenPromise = null;

  async function readJson(response) {
    let data;
    try { data = await response.json(); }
    catch {
      throw new Error(response.ok
        ? "Respons server tidak valid"
        : "API belum aktif. Jalankan lewat `vercel dev` atau buka versi yang sudah di-deploy.");
    }
    if (!response.ok || data?.success === false) {
      const err = new Error(data?.error || `Request gagal (${response.status})`);
      err.status = response.status;
      err.code = data?.code || null;
      throw err;
    }
    return data;
  }

  function isTokenFresh() {
    return !!jwtToken && Date.now() < (jwtExpMs - 8000);
  }

  async function getToken(force = false) {
    if (!force && isTokenFresh()) return jwtToken;
    if (!force && tokenPromise) return tokenPromise;
    tokenPromise = (async () => {
      const response = await fetch(`${API}/token`, {
        method: "POST",
        headers: { Accept: "application/json" },
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await readJson(response);
      if (typeof data.token !== "string" || data.token.split(".").length !== 3) {
        throw new Error("Token keamanan tidak valid");
      }
      jwtToken = data.token;
      const ttlSec = Number(data.expires_in) || 60;
      jwtExpMs = Date.now() + ttlSec * 1000;
      return jwtToken;
    })();
    try { return await tokenPromise; }
    finally { tokenPromise = null; }
  }

  async function authFetch(url, options = {}, _retried = false) {
    const token = await getToken(false);
    const headers = new Headers(options.headers || {});
    if (!headers.has("X-SoundXs-Token")) headers.set("X-SoundXs-Token", token);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    const response = await fetch(url, {
      ...options,
      headers,
      cache: "no-store",
      credentials: options.credentials || "same-origin",
    });
    if (response.status === 401 && !_retried) {
      let code = null;
      try {
        const clone = await response.clone().json();
        code = clone?.code || null;
      } catch {}
      if (!code || /^TOKEN_/.test(code)) {
        await getToken(true);
        return authFetch(url, options, true);
      }
    }
    return response;
  }

  async function getCredentials(force) {
    if (clientId && !force) return clientId;
    if (credentialsPromise && !force) return credentialsPromise;
    credentialsPromise = (async () => {
      const response = await authFetch(`${API}/get-credentials`, {
        headers: { Accept: "application/json" },
      });
      const data = await readJson(response);
      const id = data.client_id || data.clientId;
      if (typeof id !== "string" || id.length < 20) throw new Error("Kredensial SoundCloud tidak tersedia");
      clientId = id;
      return id;
    })();
    try { return await credentialsPromise; }
    finally { credentialsPromise = null; }
  }

  async function requestSearch(params) {
    const id = await getCredentials();
    const clean = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") clean[k] = String(v);
    }
    const query = new URLSearchParams({ ...clean, client_id: id });
    let response = await authFetch(`${API}/search?${query}`, { headers: { Accept: "application/json" } });
    if (response.status === 401) {
      await getCredentials(true);
      query.set("client_id", clientId);
      response = await authFetch(`${API}/search?${query}`, { headers: { Accept: "application/json" } });
    }
    return readJson(response);
  }

  async function appendTokenToUrl(url) {
    const token = await getToken(false);
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}token=${encodeURIComponent(token)}`;
  }

  function buildStreamUrl(track, cid) {
    const raw = track && track.stream_url;
    if (!raw || !cid) return null;
    const params = new URLSearchParams({
      url: raw,
      client_id: cid,
    });
    if (track.id) params.set("track_id", String(track.id));
    if (track.track_authorization) params.set("track_authorization", String(track.track_authorization));
    return `${API}/stream?${params.toString()}`;
  }

  window.apiClient = {
    get clientId() { return clientId; },
    set clientId(v) { clientId = v || null; },
    getToken,
    authFetch,
    appendTokenToUrl,
    getCredentials,
    search(q, opts) {
      return requestSearch({
        q: String(q || "").trim(),
        type: "tracks",
        original_only: opts && opts.originalOnly ? "1" : "",
      });
    },
    searchPlaylists(q) { return requestSearch({ q: String(q || "").trim(), type: "playlists" }); },
    searchArtists(q) { return requestSearch({ q: String(q || "").trim(), type: "users" }); },
    getPlaylistTracks(id) { return requestSearch({ playlist_id: String(id), type: "tracks" }); },
    getStreamUrl(track) {
      if (!track || !track.stream_url) return null;
      return track.stream_url;
    },
    buildStreamUrl,
  };

  window.SoundXsAPI = function SoundXsAPI() { return window.apiClient; };
})();
