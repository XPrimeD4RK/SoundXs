/*
Scrape by xs0ciety505/xs0cietyHUB
t.me/xs0cietyHUB
wa.me/9779845668812
*/
(function () {
  "use strict";

  const DEFAULT_ART = "data:image/svg+xml," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#1c1f26"/><circle cx="60" cy="60" r="28" fill="none" stroke="#3a404f" stroke-width="5"/><circle cx="60" cy="60" r="7" fill="#f26430"/></svg>'
  );

  const GENRES = [
    { id: "all", label: "Populer", query: "lagu indonesia hits official" },
    { id: "pop", label: "Pop Indo", query: "pop indonesia terbaru official" },
    { id: "indie", label: "Indie", query: "indie indonesia original" },
    { id: "rock", label: "Rock", query: "rock alternatif indonesia" },
    { id: "lofi", label: "Lo-fi", query: "lofi chill beats" },
    { id: "rnb", label: "R&B", query: "rnb soul official" },
    { id: "akustik", label: "Akustik", query: "akustik indonesia original" },
    { id: "hiphop", label: "Hip-Hop", query: "hip hop official audio" },
    { id: "jazz", label: "Jazz", query: "jazz indo chill" },
    { id: "jpop", label: "J-Pop", query: "jpop official audio" },
  ];

  const THEMES = [
    { id: "orange", label: "Oranye", color: "#f26430" },
    { id: "mint", label: "Mint", color: "#2ec28b" },
    { id: "cobalt", label: "Kobalt", color: "#4c8bf5" },
    { id: "gold", label: "Emas", color: "#e0a83a" },
    { id: "crimson", label: "Krimson", color: "#e54d5e" },
  ];

  const FX_PRESETS = [
    { id: "normal", label: "Normal", desc: "Suara asli seimbang", bass: 0, mid: 0, treble: 0, pan8d: false },
    { id: "bass", label: "Bass Boost", desc: "Bass lebih tebal", bass: 8, mid: -1, treble: 2, pan8d: false },
    { id: "vocal", label: "Vokal Jelas", desc: "Fokus pada penyanyi", bass: -2, mid: 5, treble: 3, pan8d: false },
    { id: "lofi", label: "Lo-Fi Hangat", desc: "Lembut & santai", bass: 4, mid: 1, treble: -6, pan8d: false },
    { id: "live", label: "Live Room", desc: "Nuansa panggung luas", bass: 3, mid: 2, treble: 4, pan8d: false },
    { id: "8d", label: "8D Spatial", desc: "Audio bergerak kiri-kanan", bass: 3, mid: 1, treble: 2, pan8d: true },
  ];

  function loadJson(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  const state = window.state = {
    view: "home",
    tracks: [],
    homeTracks: [],
    searchTracks: [],
    searchArtists: [],
    searchPlaylists: [],
    searchDetailTracks: [],
    playlists: loadJson("sp_playlists", []),
    liked: loadJson("sp_liked", []),
    downloaded: loadJson("sp_downloaded", []),
    recent: loadJson("sp_recent", null),
    history: loadJson("sp_history", []),
    currentIndex: -1,
    currentTrack: null,
    shuffle: false,
    repeat: "off", // off | all | one
    genre: "all",
    searchType: "tracks",
    searchQuery: "",
    libTab: "playlists",
    fpTab: "play",
    originalOnly: localStorage.getItem("sp_original_only") !== "0",
    theme: localStorage.getItem("sp_theme") || "orange",
    profileName: localStorage.getItem("sp_profile_name") || "Pendengar SoundXs",
    fxId: localStorage.getItem("sp_fx") || "normal",
    eq: loadJson("sp_eq", { bass: 0, mid: 0, treble: 0, speed: 1 }),
    sleepEndAt: 0,
    openSavedPlId: null,
    importPreview: null,
  };

  const audio = document.getElementById("audioEngine");
  let hlsPlayer = null;
  let playToken = 0;
  let offUrl = null;
  let searchTimer = null;
  let sleepInterval = null;
  let deferredPrompt = null;
  let toastTimer = null;

  // Lyrics state
  let lyricsData = { lines: [], plain: "", translated: [], showTr: false, offset: 0, trackId: null, loading: false };
  let lyricRaf = 0;

  // Audio graph state
  let audioCtx = null;
  let eqNodes = null;
  let panTimer = null;

  // Helpers
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function getArtistName(t) {
    if (!t) return "Unknown";
    return t.artist || (t.user && t.user.username) || "Unknown";
  }
  function getArt(t) {
    if (!t) return DEFAULT_ART;
    const raw = t.artwork_url || (t.user && t.user.avatar_url) || "";
    if (!raw) return DEFAULT_ART;
    if (raw.includes("sndcdn.com")) {
      return raw.replace(/-large\.|-t200x200\.|-t300x300\.|-small\./i, "-t500x500.");
    }
    return raw;
  }
  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  }
  function fmtDurMs(ms) {
    return fmtTime((Number(ms) || 0) / 1000);
  }
  function fmtCount(n) {
    const v = Number(n) || 0;
    if (v >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, "") + "jt";
    if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, "") + "rb";
    return String(v);
  }
  function isLiked(id) { return state.liked.some(x => x.id == id); }
  function isDownloaded(id) { return state.downloaded.some(x => x.id == id); }

  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }
  window.toast = toast;

  function canAnimate() {
    return typeof window.gsap !== "undefined"
      && !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function animateView(target) {
    if (!canAnimate() || !target) return;
    window.gsap.fromTo(target, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.28, ease: "power2.out", clearProps: "transform" });
    const cards = target.querySelectorAll(".recent-card, .stats-strip, .profile-card, .settings-group, .dev-card");
    if (cards.length) {
      window.gsap.fromTo(cards, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.34, stagger: 0.045, ease: "power2.out", clearProps: "transform" });
    }
  }
  function animateTrackRows(container) {
    if (!canAnimate() || !container) return;
    const rows = container.querySelectorAll(".track-row");
    if (!rows.length) return;
    window.gsap.fromTo(Array.from(rows).slice(0, 14),
      { opacity: 0, y: 8 },
      { opacity: 1, y: 0, duration: 0.26, stagger: 0.024, ease: "power2.out", clearProps: "transform" }
    );
  }
  function animateMiniEnter() {
    const mini = document.getElementById("miniPlayer");
    if (!canAnimate() || !mini) return;
    window.gsap.fromTo(mini, { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.3, ease: "power3.out", clearProps: "transform" });
  }
  function animateArtSwap() {
    const art = document.getElementById("fpArt");
    if (!canAnimate() || !art) return;
    window.gsap.fromTo(art, { scale: 0.95, opacity: 0.72 }, { scale: 1, opacity: 1, duration: 0.32, ease: "power2.out", clearProps: "transform" });
  }
  function animateModalSheet() {
    const box = document.getElementById("modalContent");
    if (!canAnimate() || !box) return;
    window.gsap.fromTo(box, { opacity: 0, y: 22, scale: 0.98 }, { opacity: 1, y: 0, scale: 1, duration: 0.26, ease: "power3.out", clearProps: "transform" });
  }

  function icons(node) {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons(node ? { nodes: [node] } : undefined);
    }
  }

  // Offline IndexedDB helper
  function offOpen() {
    return new Promise((res, rej) => {
      const q = indexedDB.open("sp_offline", 1);
      q.onupgradeneeded = () => {
        if (!q.result.objectStoreNames.contains("audio")) q.result.createObjectStore("audio");
      };
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  }
  async function offGet(id) {
    try {
      const db = await offOpen();
      return await new Promise((res, rej) => {
        const tx = db.transaction("audio", "readonly");
        const r = tx.objectStore("audio").get(String(id));
        tx.oncomplete = () => { db.close(); res(r.result || null); };
        tx.onerror = () => { db.close(); rej(tx.error); };
      });
    } catch { return null; }
  }

  // Theme & Original-only UI
  function applyTheme(id) {
    state.theme = THEMES.some(t => t.id === id) ? id : "orange";
    document.documentElement.setAttribute("data-theme", state.theme);
    try { localStorage.setItem("sp_theme", state.theme); } catch {}
    renderThemeSwatches();
  }
  function renderThemeSwatches() {
    const wrap = document.getElementById("themeSwatches");
    if (!wrap) return;
    wrap.innerHTML = THEMES.map(t => `
      <button type="button" class="swatch-btn ${state.theme === t.id ? "active" : ""}" onclick="setTheme('${t.id}')">
        <span class="swatch-dot" style="background:${t.color}"></span>
        <span>${t.label}</span>
      </button>
    `).join("");
  }
  window.setTheme = applyTheme;

  function updateOriginalToggles() {
    const on = state.originalOnly;
    ["homeOrigToggle", "searchOrigToggle"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle("on", on);
    });
    const sv = document.getElementById("settingOrigVal");
    if (sv) sv.textContent = on ? "Aktif" : "Mati";
    const sub = document.getElementById("homeSubtitle");
    if (sub) sub.textContent = on ? "Memprioritaskan lagu penuh dari penyanyi asli" : "Menampilkan semua hasil termasuk remix & cover";
  }
  window.toggleOriginalOnly = function () {
    state.originalOnly = !state.originalOnly;
    try { localStorage.setItem("sp_original_only", state.originalOnly ? "1" : "0"); } catch {}
    updateOriginalToggles();
    toast(state.originalOnly ? "Filter penyanyi asli aktif" : "Menampilkan semua versi lagu");
    if (state.view === "home") loadHomePicks(true);
    if (state.view === "search" && state.searchQuery) runSearch(state.searchQuery);
  };

  // Navigation
  window.switchView = function (name) {
    state.view = name;
    document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
    const target = document.getElementById(`view-${name}`);
    if (target) { target.classList.remove("hidden"); animateView(target); }
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === name));
    window.scrollTo({ top: 0, behavior: "instant" });
    if (name === "library") renderLibrary();
    if (name === "profile") updateProfileUI();
    if (name === "search") renderSearchHistory();
  };

  // Greeting
  function setGreeting() {
    const h = new Date().getHours();
    const g = h < 11 ? "Selamat pagi" : h < 15 ? "Selamat siang" : h < 19 ? "Selamat sore" : "Selamat malam";
    const el = document.getElementById("homeGreeting");
    if (el) el.textContent = g;
  }

  // Track List Rendering
  const LIST_CACHE = {};
  function renderTrackList(list, containerId, opts = {}) {
    const el = document.getElementById(containerId);
    if (!el) return;
    LIST_CACHE[containerId] = list || [];
    if (!list || !list.length) {
      el.innerHTML = `<div class="empty-state"><p>${esc(opts.emptyText || "Tidak ada lagu untuk ditampilkan.")}</p></div>`;
      return;
    }
    el.innerHTML = list.map((t, i) => {
      const active = state.currentTrack && state.currentTrack.id == t.id;
      const pausedClass = active && audio.paused ? "paused" : "";
      const liked = isLiked(t.id);
      const down = isDownloaded(t.id);
      const verifiedHtml = (t.is_verified || t.has_publisher) ? `<span class="verified-ic" title="Artis asli"><i data-lucide="badge-check" data-size="13"></i></span>` : "";
      const previewTag = t.is_preview ? `<span class="tag-mini warn">30d</span>` : "";
      return `
        <div class="track-row ${active ? "is-active" : ""} ${pausedClass}" onclick="playFromList(${i}, '${containerId}')">
          <div class="track-art-wrap">
            <img src="${esc(getArt(t))}" alt="" loading="lazy" />
            <div class="track-eq-overlay">
              <span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span>
            </div>
          </div>
          <div class="track-info">
            <h4 class="track-title">${esc(t.title)}</h4>
            <p class="track-sub">
              ${verifiedHtml}
              <span class="track-artist-text">${esc(getArtistName(t))}</span>
              ${previewTag}
            </p>
          </div>
          <div class="track-right" onclick="event.stopPropagation()">
            <span class="track-dur tabular">${fmtDurMs(t.full_duration || t.duration)}</span>
            <button class="row-btn ${liked ? "liked" : ""}" type="button" aria-label="Sukai" onclick="toggleLikeById('${esc(t.id)}', '${containerId}', ${i})">
              <i data-lucide="heart" data-size="16"></i>
            </button>
            <button class="row-btn ${down ? "downloaded" : ""}" type="button" aria-label="Menu" onclick="openRowMenu('${containerId}', ${i})">
              <i data-lucide="ellipsis" data-size="16"></i>
            </button>
          </div>
        </div>
      `;
    }).join("");
    icons(el);
    animateTrackRows(el);
  }
  window.renderTrackList = renderTrackList;

  window.playFromList = function (idx, containerId) {
    const list = LIST_CACHE[containerId] || [];
    if (!list[idx]) return;
    state.tracks = list.slice();
    playTrack(idx);
  };

  function skeletonHtml(n = 5) {
    return Array.from({ length: n }, () => `<div class="skeleton-row"></div>`).join("");
  }

  // Home View
  function renderGenres() {
    const el = document.getElementById("genrePills");
    if (!el) return;
    el.innerHTML = GENRES.map(g => `
      <button type="button" class="chip ${state.genre === g.id ? "active" : ""}" onclick="pickGenre('${g.id}')">${esc(g.label)}</button>
    `).join("");
  }
  window.pickGenre = function (id) {
    state.genre = id;
    renderGenres();
    loadHomePicks(true);
  };
  window.reloadHomePicks = function () { loadHomePicks(true); };

  function renderRecent() {
    const wrap = document.getElementById("recentCardWrap");
    if (!wrap) return;
    const t = state.recent;
    if (!t) { wrap.classList.add("hidden"); return; }
    wrap.classList.remove("hidden");
    const playing = state.currentTrack && state.currentTrack.id == t.id && !audio.paused;
    wrap.innerHTML = `
      <div class="recent-card" onclick="playRecent()">
        <img class="recent-art" src="${esc(getArt(t))}" alt="" />
        <div class="recent-meta">
          <div class="recent-label">${playing ? "Sedang diputar" : "Terakhir diputar"}</div>
          <h3 class="recent-title">${esc(t.title)}</h3>
          <p class="recent-artist">${esc(getArtistName(t))}</p>
        </div>
        <button class="play-circle" type="button" aria-label="Putar terakhir">
          <i data-lucide="${playing ? "pause" : "play"}" data-size="18"></i>
        </button>
      </div>
    `;
    icons(wrap);
  }
  window.playRecent = function () {
    if (!state.recent) return;
    if (state.currentTrack && state.currentTrack.id == state.recent.id) {
      togglePlay();
      return;
    }
    const idx = state.tracks.findIndex(t => t.id == state.recent.id);
    if (idx >= 0) playTrack(idx);
    else { state.tracks.unshift(state.recent); playTrack(0); }
  };

  async function loadHomePicks(showSkel) {
    const listEl = document.getElementById("homePicksList");
    const genreObj = GENRES.find(g => g.id === state.genre) || GENRES[0];
    const head = document.getElementById("picksHeading");
    if (head) head.textContent = state.genre === "all" ? "Pilihan Lagu" : `Pilihan ${genreObj.label}`;
    if (showSkel && listEl) listEl.innerHTML = skeletonHtml(6);

    try {
      const res = await window.apiClient.search(genreObj.query, { originalOnly: state.originalOnly });
      state.homeTracks = (res.collection || []).slice(0, 15);
      if (!state.currentTrack) state.tracks = state.homeTracks.slice();
      renderTrackList(state.homeTracks, "homePicksList", { emptyText: "Belum ada lagu tersedia." });
    } catch (err) {
      if (listEl) listEl.innerHTML = `<div class="empty-state"><p>${esc(err.message || "Gagal memuat lagu.")}</p><button class="btn btn-secondary" onclick="reloadHomePicks()">Coba lagi</button></div>`;
    }
  }

  async function loadHomePlaylists() {
    const rail = document.getElementById("homePlaylistsRail");
    if (!rail) return;
    try {
      const res = await window.apiClient.searchPlaylists("hits indonesia official");
      const items = (res.collection || []).slice(0, 10);
      rail.innerHTML = items.map(p => `
        <div class="pl-card" onclick="openRemotePlaylist('${esc(p.id)}', '${esc(p.title)}', '${esc(p.artwork_url || "")}')">
          <img src="${esc(p.artwork_url || DEFAULT_ART)}" alt="" loading="lazy" />
          <h4>${esc(p.title)}</h4>
          <p>${p.track_count || 0} lagu</p>
        </div>
      `).join("");
    } catch {
      rail.innerHTML = `<p class="setting-desc">Playlist belum bisa dimuat.</p>`;
    }
  }

  async function loadHomeArtists() {
    const rail = document.getElementById("homeArtistsRail");
    if (!rail) return;
    try {
      const res = await window.apiClient.searchArtists("Hindia Tulus Bernadya Nadin Amizah");
      const items = (res.collection || []).slice(0, 10);
      rail.innerHTML = items.map(u => `
        <div class="artist-card" onclick="openArtistSearch('${esc(u.username)}')">
          <img src="${esc(u.avatar_url || DEFAULT_ART)}" alt="" loading="lazy" />
          <h4>${esc(u.username)}</h4>
          <p>${fmtCount(u.followers_count)} pengikut</p>
        </div>
      `).join("");
    } catch {
      rail.innerHTML = `<p class="setting-desc">Artis belum bisa dimuat.</p>`;
    }
  }

  // Search View
  function renderSearchHistory() {
    const row = document.getElementById("searchHistoryRow");
    if (!row) return;
    if (!state.history.length || state.searchQuery) {
      row.classList.add("hidden");
      return;
    }
    row.classList.remove("hidden");
    row.innerHTML = state.history.slice(0, 8).map(q => `
      <button type="button" class="chip" onclick="useSearchQuery('${esc(q)}')">
        <i data-lucide="history" data-size="13"></i><span>${esc(q)}</span>
      </button>
    `).join("");
    icons(row);
  }
  window.useSearchQuery = function (q) {
    const input = document.getElementById("searchInput");
    if (input) input.value = q;
    state.searchQuery = q;
    document.getElementById("searchClearBtn").classList.remove("hidden");
    document.getElementById("searchDetailView").classList.add("hidden");
    document.getElementById("searchResults").classList.remove("hidden");
    document.getElementById("searchControls").classList.remove("hidden");
    runSearch(q);
  };
  window.clearSearch = function () {
    const input = document.getElementById("searchInput");
    if (input) { input.value = ""; input.focus(); }
    state.searchQuery = "";
    document.getElementById("searchClearBtn").classList.add("hidden");
    document.getElementById("searchDetailView").classList.add("hidden");
    document.getElementById("searchResults").innerHTML = "";
    document.getElementById("searchResults").classList.remove("hidden");
    document.getElementById("searchControls").classList.remove("hidden");
    renderSearchHistory();
  };
  window.setSearchType = function (type) {
    state.searchType = type;
    document.querySelectorAll("[data-stype]").forEach(b => b.classList.toggle("active", b.dataset.stype === type));
    document.getElementById("searchOrigToggle").classList.toggle("hidden", type !== "tracks");
    if (state.searchQuery) runSearch(state.searchQuery);
  };

  function pushHistory(q) {
    const clean = q.trim();
    if (!clean) return;
    state.history = [clean, ...state.history.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
    saveJson("sp_history", state.history);
  }

  async function runSearch(q) {
    const resEl = document.getElementById("searchResults");
    if (!resEl) return;
    const clean = String(q || "").trim();
    if (!clean) { renderSearchHistory(); return; }
    document.getElementById("searchHistoryRow").classList.add("hidden");
    document.getElementById("searchDetailView").classList.add("hidden");
    resEl.classList.remove("hidden");
    resEl.innerHTML = skeletonHtml(5);

    try {
      if (state.searchType === "tracks") {
        const res = await window.apiClient.search(clean, { originalOnly: state.originalOnly });
        state.searchTracks = res.collection || [];
        pushHistory(clean);
        renderTrackList(state.searchTracks, "searchResults", { emptyText: "Lagu tidak ditemukan. Coba matikan filter Asli saja." });
      } else if (state.searchType === "users") {
        const res = await window.apiClient.searchArtists(clean);
        state.searchArtists = res.collection || [];
        pushHistory(clean);
        if (!state.searchArtists.length) {
          resEl.innerHTML = `<div class="empty-state"><p>Artis tidak ditemukan.</p></div>`;
          return;
        }
        resEl.innerHTML = state.searchArtists.map(u => `
          <div class="saved-pl-row" onclick="openArtistSearch('${esc(u.username)}')">
            <div class="saved-pl-cover" style="border-radius:50%;"><img src="${esc(u.avatar_url || DEFAULT_ART)}" alt="" /></div>
            <div class="track-info">
              <h4 class="track-title" style="display:flex;align-items:center;gap:5px;">
                ${esc(u.username)}
                ${u.verified ? `<span class="verified-ic"><i data-lucide="badge-check" data-size="14"></i></span>` : ""}
              </h4>
              <p class="track-sub">${fmtCount(u.followers_count)} pengikut · ${u.track_count} lagu</p>
            </div>
            <i data-lucide="chevron-right" data-size="18"></i>
          </div>
        `).join("");
        icons(resEl);
      } else {
        const res = await window.apiClient.searchPlaylists(clean);
        state.searchPlaylists = res.collection || [];
        pushHistory(clean);
        if (!state.searchPlaylists.length) {
          resEl.innerHTML = `<div class="empty-state"><p>Playlist tidak ditemukan.</p></div>`;
          return;
        }
        resEl.innerHTML = state.searchPlaylists.map(p => `
          <div class="saved-pl-row" onclick="openRemotePlaylist('${esc(p.id)}', '${esc(p.title)}', '${esc(p.artwork_url || "")}')">
            <div class="saved-pl-cover"><img src="${esc(p.artwork_url || DEFAULT_ART)}" alt="" /></div>
            <div class="track-info">
              <h4 class="track-title">${esc(p.title)}</h4>
              <p class="track-sub">${esc((p.user && p.user.username) || "Playlist")} · ${p.track_count || 0} lagu</p>
            </div>
            <i data-lucide="chevron-right" data-size="18"></i>
          </div>
        `).join("");
        icons(resEl);
      }
    } catch (err) {
      resEl.innerHTML = `<div class="empty-state"><p>${esc(err.message || "Pencarian gagal.")}</p></div>`;
    }
  }
  window.renderSearch = () => { if (state.searchQuery) renderTrackList(state.searchTracks, "searchResults"); };

    window.viewOriginalArtist = function (trackArg) {
    const t = trackArg || state.currentTrack;
    if (!t) return;
    const artist = getArtistName(t);
    if (!artist || artist === "Unknown") return;
    closeFullPlayer();
    openArtistSearch(artist);
  };
  window.openArtistSearch = function (name) {
    switchView("search");
    state.searchType = "tracks";
    document.querySelectorAll("[data-stype]").forEach(b => b.classList.toggle("active", b.dataset.stype === "tracks"));
    useSearchQuery(name);
  };

  window.openRemotePlaylist = async function (id, title, art) {
    switchView("search");
    const detail = document.getElementById("searchDetailView");
    document.getElementById("searchResults").classList.add("hidden");
    document.getElementById("searchControls").classList.add("hidden");
    document.getElementById("searchHistoryRow").classList.add("hidden");
    detail.classList.remove("hidden");
    detail.innerHTML = `
      <div class="detail-head">
        <button class="icon-btn" type="button" onclick="closeSearchDetail()"><i data-lucide="chevron-left" data-size="18"></i></button>
        <img class="detail-cover" src="${esc(art || DEFAULT_ART)}" alt="" />
        <div class="detail-meta"><h2>${esc(title)}</h2><p>Memuat daftar lagu...</p></div>
      </div>
      <div id="remotePlTracks">${skeletonHtml(5)}</div>
    `;
    icons(detail);
    try {
      const res = await window.apiClient.getPlaylistTracks(id);
      const tracks = res.collection || [];
      detail.querySelector(".detail-meta p").textContent = `${tracks.length} lagu`;
      renderTrackList(tracks, "remotePlTracks", { emptyText: "Playlist kosong." });
    } catch (err) {
      document.getElementById("remotePlTracks").innerHTML = `<div class="empty-state"><p>${esc(err.message || "Gagal memuat playlist.")}</p></div>`;
    }
  };
  window.closeSearchDetail = function () {
    document.getElementById("searchDetailView").classList.add("hidden");
    document.getElementById("searchResults").classList.remove("hidden");
    document.getElementById("searchControls").classList.remove("hidden");
  };

  // Playback Core
  async function playTrack(idx, opts = {}) {
    const t = state.tracks[idx];
    if (!t) return;
    if (t.streamable === false) { toast("Lagu ini tidak bisa diputar"); return; }

    const myToken = ++playToken;
    state.currentIndex = idx;
    state.currentTrack = t;
    state.recent = t;
    saveJson("sp_recent", t);

    document.body.classList.add("has-track");
    const miniEl = document.getElementById("miniPlayer");
    const wasHidden = miniEl.classList.contains("hidden");
    miniEl.classList.remove("hidden");
    if (wasHidden) animateMiniEnter();
    animateArtSwap();

    const art = getArt(t);
    const artist = getArtistName(t);
    document.getElementById("miniArt").src = art;
    document.getElementById("miniTitle").textContent = t.title || "Untitled";
    document.getElementById("miniArtist").textContent = artist;
    document.getElementById("fpArt").src = art;
    document.getElementById("fpTitle").textContent = t.title || "Untitled";
    document.getElementById("fpArtist").innerHTML = `
      <button type="button" style="display:inline-flex;align-items:center;gap:5px;color:inherit;font:inherit;padding:0;" onclick="viewOriginalArtist()">
        ${t.is_verified || t.has_publisher ? `<span class="verified-ic"><i data-lucide="badge-check" data-size="15"></i></span>` : ""}
        <span style="text-decoration:underline;text-decoration-color:rgba(255,255,255,0.28);text-underline-offset:3px;">${esc(artist)}</span>
      </button>
      ${t.is_preview ? `<span class="tag-mini warn">Preview 30d</span>` : `<span class="tag-mini ok">Full</span>`}
    `;
    icons(document.getElementById("fpArtist"));

    updateMediaSession(t);
    updateHeartUI();
    updateDownloadUI(t.id);
    renderRecent();
    refreshActiveListHighlights();
    renderQueue();
    resetLyrics(t);

    if (hlsPlayer) { try { hlsPlayer.destroy(); } catch {} hlsPlayer = null; }
    if (offUrl) { URL.revokeObjectURL(offUrl); offUrl = null; }

    // 1. Offline blob first
    const offBlob = await offGet(t.id);
    if (myToken !== playToken) return;
    if (offBlob) {
      offUrl = URL.createObjectURL(offBlob);
      audio.src = offUrl;
      audio.playbackRate = Number(state.eq.speed) || 1;
      if (opts.resumeAt > 0) {
        audio.addEventListener("loadedmetadata", () => { try { audio.currentTime = opts.resumeAt; } catch {} }, { once: true });
      }
      audio.play().catch(() => {});
      setPlayIcons(true);
      fetchLyrics(t, myToken);
      return;
    }

    // 2. Online stream via /api/stream with track_id auto-recovery
    if (!window.apiClient.getStreamUrl(t)) {
      toast("Stream tidak tersedia untuk lagu ini");
      return;
    }
    let cid = window.apiClient.clientId;
    if (!cid || opts.forceRefreshCred) {
      try { cid = await window.apiClient.getCredentials(!!opts.forceRefreshCred); }
      catch { toast("Gagal terhubung ke server audio"); return; }
      if (myToken !== playToken) return;
    }
    let streamUrl = window.apiClient.buildStreamUrl(t, cid);
    try { streamUrl = await window.apiClient.appendTokenToUrl(streamUrl); }
    catch { toast("Gagal menyiapkan sesi aman"); return; }
    if (myToken !== playToken) return;

    const needHls = String(t.stream_url || "").includes("hls") || t.stream_type === "hls";
    if (needHls && typeof Hls !== "undefined" && Hls.isSupported()) {
      hlsPlayer = new Hls({
        startPosition: opts.resumeAt > 0 ? opts.resumeAt : -1,
        maxBufferLength: 60,
        enableWorker: true,
        manifestLoadingMaxRetry: 4,
        fragLoadingMaxRetry: 5,
      });
      hlsPlayer.loadSource(streamUrl);
      hlsPlayer.attachMedia(audio);
      hlsPlayer.on(Hls.Events.MANIFEST_PARSED, () => {
        if (myToken !== playToken) return;
        audio.playbackRate = Number(state.eq.speed) || 1;
        audio.play().catch(err => {
          if (err.name === "NotAllowedError") { setPlayIcons(false); toast("Ketuk tombol putar untuk mulai"); }
        });
      });
      hlsPlayer.on(Hls.Events.ERROR, (_, data) => {
        if (myToken !== playToken || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !opts.retried) {
          playTrack(idx, { resumeAt: audio.currentTime || 0, forceRefreshCred: true, retried: true });
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try { hlsPlayer.recoverMediaError(); } catch {}
        } else {
          toast("Lagu gagal diputar, lanjut berikutnya");
          setTimeout(() => { if (myToken === playToken) playNext(); }, 900);
        }
      });
    } else {
      audio.src = streamUrl;
      audio.playbackRate = Number(state.eq.speed) || 1;
      if (opts.resumeAt > 0) {
        audio.addEventListener("loadedmetadata", () => { try { audio.currentTime = opts.resumeAt; } catch {} }, { once: true });
      }
      audio.play().catch(err => {
        if (err.name === "AbortError") return;
        if (err.name === "NotAllowedError") {
          setPlayIcons(false);
          toast("Ketuk tombol putar untuk mulai mendengarkan");
          return;
        }
        if (myToken === playToken) {
          toast("Gagal memutar lagu. Coba pilih versi lain.");
        }
      });
    }

    setPlayIcons(true);
    fetchLyrics(t, myToken);
  }

  window.spRecoverStream = function () {
    if (!state.currentTrack || state.currentIndex < 0) return;
    playTrack(state.currentIndex, { resumeAt: audio.currentTime || 0, forceRefreshCred: true, retried: true });
  };

  function setPlayIcons(playing) {
    const name = playing ? "pause" : "play";
    ["miniPlayIcon", "fpPlayIcon"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const ni = document.createElement("i");
      ni.id = id;
      ni.setAttribute("data-lucide", name);
      ni.setAttribute("data-size", id === "fpPlayIcon" ? "26" : "20");
      el.replaceWith(ni);
      icons(ni.parentElement);
    });
    refreshActiveListHighlights();
    renderRecent();
  }

  function refreshActiveListHighlights() {
    document.querySelectorAll(".track-row").forEach(row => {
      row.classList.toggle("paused", audio.paused);
    });
    if (state.view === "home" && state.homeTracks.length) renderTrackList(state.homeTracks, "homePicksList");
  }

  window.togglePlay = function () {
    if (!state.currentTrack) return;
    if (audio.paused) {
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  };
  window.playNext = function () {
    if (!state.tracks.length) return;
    let next;
    if (state.shuffle && state.tracks.length > 1) {
      do { next = Math.floor(Math.random() * state.tracks.length); } while (next === state.currentIndex);
    } else {
      next = state.currentIndex + 1;
      if (next >= state.tracks.length) {
        if (state.repeat === "all") next = 0;
        else return;
      }
    }
    playTrack(next);
  };
  window.playPrev = function () {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (!state.tracks.length) return;
    const prev = state.currentIndex > 0 ? state.currentIndex - 1 : state.tracks.length - 1;
    playTrack(prev);
  };
  window.closeMiniPlayer = function () {
    audio.pause();
    document.body.classList.remove("has-track");
    document.getElementById("miniPlayer").classList.add("hidden");
    closeFullPlayer();
  };
  window.toggleShuffle = function () {
    state.shuffle = !state.shuffle;
    document.getElementById("fpShuffleBtn").classList.toggle("active", state.shuffle);
    toast(state.shuffle ? "Mode acak aktif" : "Mode acak nonaktif");
  };
  window.toggleRepeat = function () {
    const order = ["off", "all", "one"];
    state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
    const btn = document.getElementById("fpRepeatBtn");
    btn.classList.toggle("active", state.repeat !== "off");
    const ni = document.createElement("i");
    ni.id = "fpRepeatIcon";
    ni.setAttribute("data-lucide", state.repeat === "one" ? "repeat-1" : "repeat");
    ni.setAttribute("data-size", "20");
    document.getElementById("fpRepeatIcon").replaceWith(ni);
    icons(btn);
    toast(state.repeat === "one" ? "Ulangi satu lagu" : state.repeat === "all" ? "Ulangi semua" : "Ulangi mati");
  };

  // Full Player & Tabs
  window.openFullPlayer = function () {
    if (!state.currentTrack) return;
    document.getElementById("fullPlayer").classList.add("open");
    document.body.classList.add("lock-scroll");
    if (state.fpTab === "lyrics") startLyricLoop();
  };
  window.closeFullPlayer = function () {
    document.getElementById("fullPlayer").classList.remove("open");
    document.body.classList.remove("lock-scroll");
    stopLyricLoop();
  };
  window.switchFpTab = function (tab) {
    state.fpTab = tab;
    document.querySelectorAll("[data-fptab]").forEach(b => b.classList.toggle("active", b.dataset.fptab === tab));
    document.getElementById("fpPanePlay").classList.toggle("hidden", tab !== "play");
    document.getElementById("fpPaneLyrics").classList.toggle("hidden", tab !== "lyrics");
    document.getElementById("fpPaneQueue").classList.toggle("hidden", tab !== "queue");
    const activePane = document.getElementById(tab === "play" ? "fpPanePlay" : tab === "lyrics" ? "fpPaneLyrics" : "fpPaneQueue");
    if (canAnimate() && activePane) {
      window.gsap.fromTo(activePane, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.24, ease: "power2.out", clearProps: "transform" });
    }
    if (tab === "lyrics") startLyricLoop();
    else stopLyricLoop();
    if (tab === "queue") renderQueue();
  };

  // Queue
  function renderQueue() {
    const el = document.getElementById("queueList");
    const lbl = document.getElementById("queueCountLabel");
    if (!el || !lbl) return;
    lbl.textContent = `${state.tracks.length} lagu dalam antrean`;
    if (!state.tracks.length) {
      el.innerHTML = `<div class="empty-state"><p>Antrean kosong.</p></div>`;
      return;
    }
    el.innerHTML = state.tracks.map((t, i) => {
      const active = i === state.currentIndex;
      return `
        <div class="track-row ${active ? "is-active" : ""}" onclick="playTrack(${i})">
          <div class="track-art-wrap"><img src="${esc(getArt(t))}" alt="" loading="lazy" /></div>
          <div class="track-info">
            <h4 class="track-title">${esc(t.title)}</h4>
            <p class="track-sub">${esc(getArtistName(t))}</p>
          </div>
          <button class="row-btn" type="button" onclick="event.stopPropagation();removeFromQueue(${i})" aria-label="Hapus">
            <i data-lucide="x" data-size="16"></i>
          </button>
        </div>
      `;
    }).join("");
    icons(el);
  }
  window.playTrack = playTrack;
  window.removeFromQueue = function (i) {
    if (i === state.currentIndex) return toast("Lagu sedang diputar");
    state.tracks.splice(i, 1);
    if (i < state.currentIndex) state.currentIndex--;
    renderQueue();
  };
  window.clearUpcomingQueue = function () {
    if (!state.currentTrack) return;
    state.tracks = [state.currentTrack];
    state.currentIndex = 0;
    renderQueue();
    toast("Antrean berikutnya dikosongkan");
  };

  // Media Session API
  function updateMediaSession(t) {
    if (!("mediaSession" in navigator) || !t) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || "SoundXs",
        artist: getArtistName(t),
        album: "SoundXs",
        artwork: [{ src: getArt(t), sizes: "500x500", type: "image/jpeg" }],
      });
      navigator.mediaSession.setActionHandler("play", () => audio.play().catch(() => {}));
      navigator.mediaSession.setActionHandler("pause", () => audio.pause());
      navigator.mediaSession.setActionHandler("previoustrack", () => window.playPrev());
      navigator.mediaSession.setActionHandler("nexttrack", () => window.playNext());
      navigator.mediaSession.setActionHandler("seekto", (d) => {
        if (Number.isFinite(d.seekTime)) audio.currentTime = d.seekTime;
      });
    } catch {}
  }

  // Audio events
  let audioRetryToken = -1;
  audio.addEventListener("error", () => {
    if (!state.currentTrack || !audio.src) return;
    if (audioRetryToken !== playToken) {
      audioRetryToken = playToken;
      playTrack(state.currentIndex, { resumeAt: audio.currentTime || 0, forceRefreshCred: true, retried: true });
      return;
    }
    setPlayIcons(false);
    toast("Stream audio tidak bisa dimuat saat ini");
  });
  audio.addEventListener("play", () => setPlayIcons(true));
  audio.addEventListener("pause", () => setPlayIcons(false));
  audio.addEventListener("ended", () => {
    if (state.repeat === "one") { audio.currentTime = 0; audio.play().catch(() => {}); }
    else window.playNext();
  });
  audio.addEventListener("timeupdate", () => {
    const cur = audio.currentTime || 0;
    const dur = audio.duration || ((state.currentTrack?.full_duration || state.currentTrack?.duration || 0) / 1000);
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    document.getElementById("miniProgressFill").style.width = `${pct}%`;
    const scrub = document.getElementById("fpScrubber");
    if (scrub && !scrub.dataset.dragging) scrub.value = Math.round(pct * 10);
    document.getElementById("fpCurTime").textContent = fmtTime(cur);
    document.getElementById("fpDurTime").textContent = fmtTime(dur);
  });

  const scrubber = document.getElementById("fpScrubber");
  if (scrubber) {
    scrubber.addEventListener("input", () => { scrubber.dataset.dragging = "1"; });
    scrubber.addEventListener("change", () => {
      delete scrubber.dataset.dragging;
      const dur = audio.duration || 0;
      if (dur > 0) audio.currentTime = (Number(scrubber.value) / 1000) * dur;
    });
  }

  // Likes & Offline
  window.toggleLikeById = function (id, containerId, idx) {
    const list = containerId ? (LIST_CACHE[containerId] || []) : state.tracks;
    const t = list[idx] || state.tracks.find(x => x.id == id) || state.liked.find(x => x.id == id) || state.currentTrack;
    if (!t) return;
    if (isLiked(t.id)) {
      state.liked = state.liked.filter(x => x.id != t.id);
      toast("Dihapus dari Disukai");
    } else {
      state.liked.unshift(t);
      toast("Ditambahkan ke Disukai");
    }
    saveJson("sp_liked", state.liked);
    updateHeartUI();
    updateLibCounts();
    if (containerId && LIST_CACHE[containerId]) renderTrackList(LIST_CACHE[containerId], containerId);
    if (state.view === "library" && state.libTab === "liked") renderLibrary();
  };
  window.toggleLikeCurrent = function () {
    if (state.currentTrack) window.toggleLikeById(state.currentTrack.id);
  };
  function updateHeartUI() {
    const btn = document.getElementById("fpLikeBtn");
    if (!btn || !state.currentTrack) return;
    btn.classList.toggle("active", isLiked(state.currentTrack.id));
  }

  window.downloadCurrent = function () {
    if (!state.currentTrack) return;
    if (typeof window.downloadTrackById === "function") {
      window.downloadTrackById(state.currentTrack.id);
    } else {
      toast("Fitur offline belum siap");
    }
  };
  function updateDownloadUI(id) {
    const btn = document.getElementById("fpDownloadBtn");
    const lbl = document.getElementById("fpDownloadLabel");
    if (!btn || !lbl) return;
    const down = isDownloaded(id);
    btn.classList.toggle("active", down);
    lbl.textContent = down ? "Tersimpan" : "Offline";
  }
  window.updateDownloadUI = updateDownloadUI;

  // Library View
  function updateLibCounts() {
    const sp = document.getElementById("statPlaylists");
    const sl = document.getElementById("statLiked");
    const so = document.getElementById("statOffline");
    if (sp) sp.textContent = String(state.playlists.length);
    if (sl) sl.textContent = String(state.liked.length);
    if (so) so.textContent = String(state.downloaded.length);
    const ps = document.getElementById("profileStats");
    if (ps) ps.textContent = `${state.liked.length} disukai · ${state.downloaded.length} offline · ${state.playlists.length} playlist`;
  }
  window.refreshOfflineCount = updateLibCounts;
  window.renderOffline = () => { if (state.view === "library" && state.libTab === "offline") renderLibrary(); };

  window.setLibTab = function (tab) {
    state.libTab = tab;
    state.openSavedPlId = null;
    document.querySelectorAll("[data-ltab]").forEach(b => b.classList.toggle("active", b.dataset.ltab === tab));
    renderLibrary();
  };

  function renderLibrary() {
    updateLibCounts();
    const detail = document.getElementById("libDetailView");
    const content = document.getElementById("libContent");
    if (state.openSavedPlId) {
      const pl = state.playlists.find(p => p.id === state.openSavedPlId);
      if (pl) {
        content.classList.add("hidden");
        detail.classList.remove("hidden");
        detail.innerHTML = `
          <div class="detail-head">
            <button class="icon-btn" type="button" onclick="closeSavedPlaylist()"><i data-lucide="chevron-left" data-size="18"></i></button>
            <div class="detail-meta"><h2>${esc(pl.name)}</h2><p>${(pl.tracks || []).length} lagu</p></div>
            <button class="icon-btn" type="button" onclick="deleteSavedPlaylist('${esc(pl.id)}')" aria-label="Hapus playlist"><i data-lucide="trash-2" data-size="16"></i></button>
          </div>
          <div class="lib-actions">
            <button class="btn btn-primary" type="button" onclick="playSavedPlaylist('${esc(pl.id)}')"><i data-lucide="play" data-size="15"></i>Putar semua</button>
          </div>
          <div id="savedPlTracks"></div>
        `;
        icons(detail);
        renderTrackList(pl.tracks || [], "savedPlTracks", { emptyText: "Belum ada lagu di playlist ini." });
        return;
      }
      state.openSavedPlId = null;
    }

    detail.classList.add("hidden");
    content.classList.remove("hidden");

    if (state.libTab === "playlists") {
      content.innerHTML = `
        <div class="lib-actions">
          <button class="btn btn-primary" type="button" onclick="openCreatePlaylistModal()"><i data-lucide="plus" data-size="16"></i>Buat playlist</button>
          <button class="btn btn-secondary" type="button" onclick="openImportModal()"><i data-lucide="import" data-size="16"></i>Impor</button>
        </div>
        ${state.playlists.length ? state.playlists.map(p => {
          const art = p.tracks && p.tracks[0] ? getArt(p.tracks[0]) : "";
          return `
            <div class="saved-pl-row" onclick="openSavedPlaylist('${esc(p.id)}')">
              <div class="saved-pl-cover">${art ? `<img src="${esc(art)}" alt="" />` : `<i data-lucide="list-music" data-size="20"></i>`}</div>
              <div class="track-info">
                <h4 class="track-title">${esc(p.name)}</h4>
                <p class="track-sub">${(p.tracks || []).length} lagu</p>
              </div>
              <i data-lucide="chevron-right" data-size="18"></i>
            </div>
          `;
        }).join("") : `<div class="empty-state"><h3>Belum ada playlist</h3><p>Buat playlist baru atau impor tautan playlist favoritmu.</p></div>`}
      `;
      icons(content);
    } else if (state.libTab === "liked") {
      content.innerHTML = `<div id="libLikedList"></div>`;
      renderTrackList(state.liked, "libLikedList", { emptyText: "Belum ada lagu yang disukai." });
    } else {
      content.innerHTML = `
        ${state.downloaded.length ? `<div class="lib-actions"><button class="btn btn-primary" type="button" onclick="playAllOffline()"><i data-lucide="play" data-size="15"></i>Putar semua offline</button></div>` : ""}
        <div id="libOfflineList"></div>
      `;
      icons(content);
      renderTrackList(state.downloaded, "libOfflineList", { emptyText: "Belum ada lagu tersimpan offline." });
    }
  }
  window.openSavedPlaylist = function (id) { state.openSavedPlId = id; renderLibrary(); };
  window.closeSavedPlaylist = function () { state.openSavedPlId = null; renderLibrary(); };
  window.playSavedPlaylist = function (id) {
    const pl = state.playlists.find(p => p.id === id);
    if (!pl || !pl.tracks || !pl.tracks.length) return;
    state.tracks = pl.tracks.slice();
    playTrack(0);
  };
  window.deleteSavedPlaylist = function (id) {
    state.playlists = state.playlists.filter(p => p.id !== id);
    saveJson("sp_playlists", state.playlists);
    state.openSavedPlId = null;
    toast("Playlist dihapus");
    renderLibrary();
  };
  window.playAllOffline = function () {
    if (!state.downloaded.length) return;
    state.tracks = state.downloaded.slice();
    playTrack(0);
  };

  // Lyrics & Translation
  function resetLyrics(t) {
    stopLyricLoop();
    lyricsData = { lines: [], plain: "", translated: [], showTr: false, offset: 0, trackId: t ? t.id : null, loading: false };
    document.getElementById("lyricOffsetLabel").textContent = "0.0d";
    document.getElementById("lyricTrBtn").classList.remove("outline-active");
    document.getElementById("lyricsBody").innerHTML = `<div class="empty-state"><p>Memuat lirik...</p></div>`;
  }
  function parseLrc(lrc) {
    const out = [];
    for (const line of String(lrc || "").split(/\r?\n/)) {
      const m = line.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
      if (!m) continue;
      const frac = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
      const t = Number(m[1]) * 60 + Number(m[2]) + frac;
      const text = m[4].trim();
      if (text) out.push({ time: t, text });
    }
    return out;
  }
  async function fetchLyrics(t, token, manualQuery) {
    if (!t) return;
    const qs = new URLSearchParams({
      title: manualQuery ? manualQuery.title : (t.title || ""),
      artist: manualQuery ? (manualQuery.artist || "") : getArtistName(t),
      duration: String(Math.round((t.full_duration || t.duration || 0) / 1000)),
    });
    try {
      const r = await window.apiClient.authFetch(`/api/lyrics?${qs.toString()}`);
      const d = await r.json();
      if (token && token !== playToken) return;
      const hasArrayLines = Array.isArray(d?.lines) && d.lines.length > 0;
      const hasLegacy = !!(d?.syncedLyrics || d?.plainLyrics || (typeof d?.synced === "string" && d.synced) || d?.plain);
      if (!d || d.success === false || (!hasArrayLines && !hasLegacy)) {
        document.getElementById("lyricsBody").innerHTML = `<div class="empty-state"><h3>Lirik belum tersedia</h3><p>Coba cari judul lagu secara manual.</p><button class="btn btn-secondary" onclick="openManualLyricsSearch()">Cari lirik</button></div>`;
        return;
      }
      if (hasArrayLines) {
        if (d.synced) {
          lyricsData.lines = d.lines
            .filter(l => l && typeof l.text === "string" && l.text.trim())
            .map(l => ({ time: Number(l.time) || 0, text: l.text.trim() }));
          lyricsData.plain = "";
        } else {
          lyricsData.lines = [];
          lyricsData.plain = d.lines.map(l => (l && l.text) ? String(l.text) : "").filter(Boolean).join("\n");
        }
      } else {
        const syncedRaw = d.syncedLyrics || (typeof d.synced === "string" ? d.synced : "");
        const plainRaw = d.plainLyrics || d.plain || "";
        lyricsData.lines = syncedRaw ? parseLrc(syncedRaw) : [];
        lyricsData.plain = plainRaw;
      }
      lyricsData.translated = [];
      renderLyricsBody();
      if (state.fpTab === "lyrics") startLyricLoop();
    } catch {
      document.getElementById("lyricsBody").innerHTML = `<div class="empty-state"><p>Gagal memuat lirik.</p></div>`;
    }
  }
  function renderLyricsBody() {
    const body = document.getElementById("lyricsBody");
    if (!body) return;
    if (lyricsData.lines.length) {
      body.innerHTML = lyricsData.lines.map((l, i) => `
        <div class="lyric-line" data-li="${i}" onclick="seekLyric(${l.time})">
          <div>${esc(l.text)}</div>
          ${lyricsData.showTr && lyricsData.translated[i] ? `<div class="lyric-tr">${esc(lyricsData.translated[i])}</div>` : ""}
        </div>
      `).join("");
    } else if (lyricsData.plain) {
      body.innerHTML = `<div class="lyric-plain">${esc(lyricsData.plain)}</div>`;
    }
  }
  window.seekLyric = function (sec) { audio.currentTime = Math.max(0, sec - lyricsData.offset); };
  window.shiftLyricOffset = function (delta) {
    lyricsData.offset = Math.max(-10, Math.min(10, Math.round((lyricsData.offset + delta) * 10) / 10));
    document.getElementById("lyricOffsetLabel").textContent = `${lyricsData.offset > 0 ? "+" : ""}${lyricsData.offset.toFixed(1)}d`;
  };
  function startLyricLoop() {
    stopLyricLoop();
    if (!lyricsData.lines.length) return;
    let lastIdx = -1;
    const tick = () => {
      const now = (audio.currentTime || 0) + lyricsData.offset;
      let idx = -1;
      for (let i = 0; i < lyricsData.lines.length; i++) {
        if (lyricsData.lines[i].time <= now) idx = i;
        else break;
      }
      if (idx !== lastIdx) {
        lastIdx = idx;
        document.querySelectorAll(".lyric-line").forEach(el => el.classList.toggle("active", Number(el.dataset.li) === idx));
        const activeEl = document.querySelector(`.lyric-line[data-li="${idx}"]`);
        if (activeEl) activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      lyricRaf = requestAnimationFrame(tick);
    };
    lyricRaf = requestAnimationFrame(tick);
  }
  function stopLyricLoop() {
    if (lyricRaf) { cancelAnimationFrame(lyricRaf); lyricRaf = 0; }
  }
  window.toggleTranslateLyrics = async function () {
    const btn = document.getElementById("lyricTrBtn");
    if (!lyricsData.lines.length) return toast("Terjemahan tersedia untuk lirik sinkron");
    if (lyricsData.showTr) {
      lyricsData.showTr = false;
      btn.classList.remove("outline-active");
      renderLyricsBody();
      return;
    }
    if (!lyricsData.translated.length) {
      toast("Menerjemahkan lirik...");
      try {
        const r = await window.apiClient.authFetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lines: lyricsData.lines.map(l => l.text), to: "id" }),
        });
        const d = await r.json();
        if (d && d.success !== false && Array.isArray(d.lines)) lyricsData.translated = d.lines;
        else if (Array.isArray(d?.translated)) lyricsData.translated = d.translated;
        else return toast("Gagal menerjemahkan lirik");
      } catch {
        return toast("Terjemahan belum tersedia");
      }
    }
    lyricsData.showTr = true;
    btn.classList.add("outline-active");
    renderLyricsBody();
  };

  // Modals
  function openModal(html) {
    const bg = document.getElementById("modalBackdrop");
    const box = document.getElementById("modalContent");
    box.innerHTML = html;
    bg.classList.remove("hidden");
    icons(box);
    animateModalSheet();
  }
  window.closeModal = function () {
    document.getElementById("modalBackdrop").classList.add("hidden");
  };

  window.openManualLyricsSearch = function () {
    const t = state.currentTrack;
    openModal(`
      <div class="modal-head"><h3>Cari lirik manual</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <input id="manLyrTitle" class="input-field" placeholder="Judul lagu" value="${esc(t ? t.title : "")}" />
      <input id="manLyrArtist" class="input-field" placeholder="Nama penyanyi" value="${esc(t ? getArtistName(t) : "")}" />
      <button class="btn btn-primary btn-block" onclick="submitManualLyrics()">Cari</button>
    `);
  };
  window.submitManualLyrics = function () {
    const title = document.getElementById("manLyrTitle").value.trim();
    const artist = document.getElementById("manLyrArtist").value.trim();
    if (!title) return;
    closeModal();
    fetchLyrics(state.currentTrack, playToken, { title, artist });
  };

  window.openCreatePlaylistModal = function () {
    openModal(`
      <div class="modal-head"><h3>Playlist baru</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <input id="newPlName" class="input-field" placeholder="Nama playlist" />
      <button class="btn btn-primary btn-block" onclick="createPlaylistNow()">Simpan</button>
    `);
  };
  window.createPlaylistNow = function () {
    const name = document.getElementById("newPlName").value.trim();
    if (!name) return toast("Masukkan nama playlist");
    state.playlists.unshift({ id: "pl_" + Date.now(), name, tracks: [] });
    saveJson("sp_playlists", state.playlists);
    closeModal();
    toast(`Playlist "${name}" dibuat`);
    renderLibrary();
  };

  window.openAddCurrentToPlaylist = function () {
    if (state.currentTrack) openAddTrackModal(state.currentTrack);
  };
  function openAddTrackModal(track) {
    openModal(`
      <div class="modal-head"><h3>Tambah ke playlist</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <p class="setting-desc" style="margin-bottom:12px;">${esc(track.title)} — ${esc(getArtistName(track))}</p>
      <div class="menu-list">
        ${state.playlists.map(p => `
          <button class="menu-item" type="button" onclick="addTrackToPl('${esc(p.id)}')">
            <i data-lucide="list-music" data-size="18"></i>
            <span>${esc(p.name)} (${(p.tracks || []).length})</span>
          </button>
        `).join("") || `<p class="setting-desc">Belum ada playlist.</p>`}
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;">
        <input id="quickPlName" class="input-field" style="margin:0;" placeholder="Buat playlist baru..." />
        <button class="btn btn-primary" onclick="quickCreateAndAdd()">Buat</button>
      </div>
    `);
    window._pendingTrack = track;
  }
  window.addTrackToPl = function (plId) {
    const pl = state.playlists.find(p => p.id === plId);
    const t = window._pendingTrack;
    if (!pl || !t) return;
    pl.tracks = pl.tracks || [];
    if (!pl.tracks.some(x => x.id == t.id)) pl.tracks.push(t);
    saveJson("sp_playlists", state.playlists);
    closeModal();
    updateLibCounts();
    toast(`Ditambahkan ke "${pl.name}"`);
  };
  window.quickCreateAndAdd = function () {
    const name = document.getElementById("quickPlName").value.trim();
    const t = window._pendingTrack;
    if (!name || !t) return;
    const pl = { id: "pl_" + Date.now(), name, tracks: [t] };
    state.playlists.unshift(pl);
    saveJson("sp_playlists", state.playlists);
    closeModal();
    updateLibCounts();
    toast(`Disimpan ke "${name}"`);
  };

  window.openRowMenu = function (containerId, idx) {
    const t = (LIST_CACHE[containerId] || [])[idx];
    if (!t) return;
    window._menuTrack = t;
    openTrackMenu(t);
  };
  window.openTrackMenu = function (trackArg) {
    const t = trackArg || state.currentTrack;
    if (!t) return;
    window._menuTrack = t;
    const down = isDownloaded(t.id);
    openModal(`
      <div class="modal-head"><h3>${esc(t.title)}</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <div class="menu-list">
        <button class="menu-item" type="button" onclick="closeModal();viewOriginalArtist(window._menuTrack)"><i data-lucide="user-round" data-size="18"></i>Lihat artis: ${esc(getArtistName(t))}</button>
        <button class="menu-item" type="button" onclick="closeModal();openAddTrackModal(window._menuTrack)"><i data-lucide="list-plus" data-size="18"></i>Tambah ke playlist</button>
        <button class="menu-item" type="button" onclick="closeModal();if(window.downloadTrackById)downloadTrackById(window._menuTrack.id)"><i data-lucide="download" data-size="18"></i>${down ? "Hapus dari Offline" : "Simpan Offline"}</button>
        <button class="menu-item" type="button" onclick="closeModal();copyTrackLink(window._menuTrack)"><i data-lucide="link" data-size="18"></i>Salin tautan</button>

      </div>
    `);
  };
  window.openAddTrackModal = openAddTrackModal;
  window.copyTrackLink = function (t) {
    const q = t ? `${t.title || ""} ${getArtistName(t)}`.trim() : "";
    const base = location.origin && location.origin !== "null" ? location.origin : "https://soundxs.web.id";
    const url = q ? `${base}/?q=${encodeURIComponent(q)}` : base;
    navigator.clipboard?.writeText(url).then(() => toast("Tautan SoundXs disalin")).catch(() => toast("Gagal menyalin"));
  };

  // Import External Playlist Modal
  window.openImportModal = function () {
    openModal(`
      <div class="modal-head"><h3>Impor playlist</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <p class="setting-desc" style="margin-bottom:10px;">Tempel tautan playlist publik dari Spotify, YouTube, Deezer, atau Apple Music.</p>
      <input id="importUrlInput" class="input-field" placeholder="https://open.spotify.com/playlist/..." />
      <button class="btn btn-primary btn-block" onclick="runImportPlaylist()">Ambil daftar lagu</button>
      <div id="importStatus" style="margin-top:12px;"></div>
    `);
  };
  window.runImportPlaylist = async function () {
    const url = document.getElementById("importUrlInput").value.trim();
    const st = document.getElementById("importStatus");
    if (!url) return toast("Tempel tautan playlist terlebih dahulu");
    st.innerHTML = `<p class="setting-desc">Memeriksa playlist...</p>`;
    try {
      const r = await window.apiClient.authFetch(`/api/import-playlist?url=${encodeURIComponent(url)}`);
      const d = await r.json();
      if (!r.ok || !d.tracks || !d.tracks.length) {
        st.innerHTML = `<p class="setting-desc" style="color:var(--danger);">${esc(d.error || "Playlist tidak bisa dibaca.")}</p>`;
        return;
      }
      st.innerHTML = `<p class="setting-desc">Ditemukan ${d.tracks.length} lagu. Mencocokkan penyanyi asli...</p>`;
      const matched = [];
      for (const item of d.tracks.slice(0, 25)) {
        const q = `${item.title || ""} ${item.artist || ""}`.trim();
        if (!q) continue;
        try {
          const sr = await window.apiClient.search(q, { originalOnly: true });
          if (sr.collection && sr.collection[0]) matched.push(sr.collection[0]);
        } catch {}
      }
      if (!matched.length) {
        st.innerHTML = `<p class="setting-desc" style="color:var(--warn);">Tidak ada lagu yang cocok.</p>`;
        return;
      }
      const pl = { id: "imp_" + Date.now(), name: d.name || d.title || "Playlist Impor", tracks: matched };
      state.playlists.unshift(pl);
      saveJson("sp_playlists", state.playlists);
      closeModal();
      updateLibCounts();
      toast(`Berhasil impor ${matched.length} lagu ke "${pl.name}"`);
      switchView("library");
      setLibTab("playlists");
    } catch {
      st.innerHTML = `<p class="setting-desc" style="color:var(--danger);">Gagal menghubungi server impor.</p>`;
    }
  };

  // Audio FX / EQ Modal (Web Audio API)
  function canUseWebAudioEq() {
    const src = audio.currentSrc || audio.src || "";
    return src.startsWith("blob:") || src.startsWith(location.origin);
  }
  function ensureEq() {
    if (eqNodes) return eqNodes;
    if (!canUseWebAudioEq()) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
      const src = audioCtx.createMediaElementSource(audio);
      const bass = audioCtx.createBiquadFilter(); bass.type = "lowshelf"; bass.frequency.value = 180;
      const mid = audioCtx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 1100; mid.Q.value = 1;
      const treble = audioCtx.createBiquadFilter(); treble.type = "highshelf"; treble.frequency.value = 4200;
      const panner = audioCtx.createStereoPanner ? audioCtx.createStereoPanner() : null;
      src.connect(bass);
      bass.connect(mid);
      mid.connect(treble);
      if (panner) { treble.connect(panner); panner.connect(audioCtx.destination); }
      else treble.connect(audioCtx.destination);
      eqNodes = { bass, mid, treble, panner };
      return eqNodes;
    } catch { return null; }
  }
  function applyEqValues() {
    const nodes = ensureEq();
    if (nodes) {
      nodes.bass.gain.value = Number(state.eq.bass) || 0;
      nodes.mid.gain.value = Number(state.eq.mid) || 0;
      nodes.treble.gain.value = Number(state.eq.treble) || 0;
    }
    audio.playbackRate = Number(state.eq.speed) || 1;
    saveJson("sp_eq", state.eq);
    clearInterval(panTimer); panTimer = null;
    if (state.fxId === "8d" && nodes && nodes.panner) {
      let phase = 0;
      panTimer = setInterval(() => {
        phase += 0.08;
        nodes.panner.pan.value = Math.sin(phase) * 0.78;
      }, 60);
    } else if (nodes && nodes.panner) {
      nodes.panner.pan.value = 0;
    }
  }
  window.openFxModal = function () {
    openModal(`
      <div class="modal-head"><h3>Gaya suara &amp; equalizer</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <div class="option-grid">
        ${FX_PRESETS.map(p => `
          <button type="button" class="opt-card ${state.fxId === p.id ? "active" : ""}" onclick="selectFxPreset('${p.id}')">
            <strong>${esc(p.label)}</strong><span>${esc(p.desc)}</span>
          </button>
        `).join("")}
      </div>
      <div class="slider-group">
        <div class="slider-label"><span>Bass</span><span class="tabular" id="lblBass">${state.eq.bass} dB</span></div>
        <input class="scrubber" type="range" min="-10" max="10" step="1" value="${state.eq.bass}" oninput="setEqBand('bass', this.value)" />
      </div>
      <div class="slider-group">
        <div class="slider-label"><span>Mid (Vokal)</span><span class="tabular" id="lblMid">${state.eq.mid} dB</span></div>
        <input class="scrubber" type="range" min="-10" max="10" step="1" value="${state.eq.mid}" oninput="setEqBand('mid', this.value)" />
      </div>
      <div class="slider-group">
        <div class="slider-label"><span>Treble</span><span class="tabular" id="lblTreble">${state.eq.treble} dB</span></div>
        <input class="scrubber" type="range" min="-10" max="10" step="1" value="${state.eq.treble}" oninput="setEqBand('treble', this.value)" />
      </div>
      <div class="slider-group">
        <div class="slider-label"><span>Kecepatan putar</span><span class="tabular" id="lblSpeed">${state.eq.speed}x</span></div>
        <div class="chip-row" style="margin:6px 0 0;">
          ${[0.75, 1, 1.25, 1.5].map(s => `<button type="button" class="chip ${Number(state.eq.speed) === s ? "active" : ""}" onclick="setSpeed(${s})">${s}x</button>`).join("")}
        </div>
      </div>
    `);
  };
  window.selectFxPreset = function (id) {
    const p = FX_PRESETS.find(x => x.id === id);
    if (!p) return;
    state.fxId = p.id;
    state.eq.bass = p.bass;
    state.eq.mid = p.mid;
    state.eq.treble = p.treble;
    try { localStorage.setItem("sp_fx", p.id); } catch {}
    applyEqValues();
    updateProfileUI();
    openFxModal();
  };
  window.setEqBand = function (band, val) {
    state.eq[band] = Number(val);
    const lbl = document.getElementById("lbl" + band.charAt(0).toUpperCase() + band.slice(1));
    if (lbl) lbl.textContent = `${val} dB`;
    applyEqValues();
  };
  window.setSpeed = function (val) {
    state.eq.speed = Number(val);
    applyEqValues();
    openFxModal();
  };

  // Sleep Timer
  window.openSleepModal = function () {
    const mins = [0, 15, 30, 45, 60];
    openModal(`
      <div class="modal-head"><h3>Sleep timer</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <div class="menu-list">
        ${mins.map(m => `<button class="menu-item" type="button" onclick="setSleepTimer(${m})"><i data-lucide="clock" data-size="18"></i>${m === 0 ? "Matikan timer" : `${m} menit`}</button>`).join("")}
      </div>
    `);
  };
  window.setSleepTimer = function (mins) {
    clearInterval(sleepInterval); sleepInterval = null;
    if (!mins) {
      state.sleepEndAt = 0;
      document.getElementById("fpSleepLabel").textContent = "Timer";
      document.getElementById("fpSleepBtn").classList.remove("active");
      document.getElementById("settingSleepVal").textContent = "Mati";
      closeModal();
      toast("Sleep timer dimatikan");
      return;
    }
    state.sleepEndAt = Date.now() + mins * 60000;
    document.getElementById("fpSleepBtn").classList.add("active");
    const tick = () => {
      const rem = Math.max(0, Math.ceil((state.sleepEndAt - Date.now()) / 60000));
      document.getElementById("fpSleepLabel").textContent = `${rem}m`;
      document.getElementById("settingSleepVal").textContent = `${rem} menit`;
      if (Date.now() >= state.sleepEndAt) {
        clearInterval(sleepInterval);
        audio.pause();
        state.sleepEndAt = 0;
        document.getElementById("fpSleepLabel").textContent = "Timer";
        document.getElementById("fpSleepBtn").classList.remove("active");
        document.getElementById("settingSleepVal").textContent = "Mati";
        toast("Pemutaran dihentikan oleh sleep timer");
      }
    };
    tick();
    sleepInterval = setInterval(tick, 15000);
    closeModal();
    toast(`Timer aktif: ${mins} menit`);
  };

  // Profile
  function updateProfileUI() {
    document.getElementById("profileName").textContent = state.profileName;
    const fx = FX_PRESETS.find(p => p.id === state.fxId);
    document.getElementById("settingFxVal").textContent = fx ? fx.label : "Normal";
    updateLibCounts();
    renderThemeSwatches();
    updateOriginalToggles();
  }
  window.editProfileName = function () {
    openModal(`
      <div class="modal-head"><h3>Ubah nama</h3><button class="icon-btn plain" onclick="closeModal()"><i data-lucide="x" data-size="20"></i></button></div>
      <input id="editNameInput" class="input-field" value="${esc(state.profileName)}" />
      <button class="btn btn-primary btn-block" onclick="saveProfileName()">Simpan</button>
    `);
  };
  window.saveProfileName = function () {
    const v = document.getElementById("editNameInput").value.trim();
    if (!v) return;
    state.profileName = v;
    try { localStorage.setItem("sp_profile_name", v); } catch {}
    closeModal();
    updateProfileUI();
  };

  // Network & PWA
  function updateNet() {
    const on = navigator.onLine;
    const dot = document.getElementById("netDot");
    if (dot) { dot.classList.toggle("offline", !on); dot.title = on ? "Online" : "Offline"; }
    const sn = document.getElementById("settingNetVal");
    if (sn) sn.textContent = on ? "Online" : "Offline";
  }
  window.clearAppCache = async function () {
    if (!("caches" in window)) return toast("Cache dibersihkan");
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !k.includes("audio")).map(k => caches.delete(k)));
    toast("Cache sementara dibersihkan");
  };
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById("btnInstallPwa")?.classList.remove("hidden");
  });
  window.installPWA = async function () {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    document.getElementById("btnInstallPwa")?.classList.add("hidden");
  };

  // Search Input Binding
  const searchInput = document.getElementById("searchInput");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      const v = searchInput.value;
      state.searchQuery = v.trim();
      document.getElementById("searchClearBtn").classList.toggle("hidden", !v);
      clearTimeout(searchTimer);
      if (!state.searchQuery) { renderSearchHistory(); return; }
      searchTimer = setTimeout(() => runSearch(state.searchQuery), 380);
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { clearTimeout(searchTimer); runSearch(searchInput.value); }
    });
  }

  // Init
  function init() {
    applyTheme(state.theme);
    setGreeting();
    updateOriginalToggles();
    renderGenres();
    renderRecent();
    updateLibCounts();
    updateNet();
    icons();

    window.addEventListener("online", updateNet);
    window.addEventListener("offline", updateNet);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    if (navigator.onLine) {
      const sharedQ = new URLSearchParams(location.search).get("q");
      if (sharedQ && sharedQ.trim()) {
        switchView("search");
        useSearchQuery(sharedQ.trim());
      } else {
        loadHomePicks(true);
        loadHomePlaylists();
        loadHomeArtists();
      }
    } else {
      document.getElementById("homePicksList").innerHTML = `<div class="empty-state"><h3>Kamu sedang offline</h3><p>Putar lagu yang sudah tersimpan di tab Koleksi → Offline.</p></div>`;
    }
  }

  init();
})();
