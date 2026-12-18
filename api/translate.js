import { rateLimit } from "../lib/ratelimit.js";
import {
  applySecurityHeaders,
  applyCors,
  checkOriginAndBrowser,
  requireJwt,
  parseJsonBody,
} from "../lib/security.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36";
const LANGS = new Set(["id", "en", "ms", "ja", "ko", "zh-CN", "es", "ar"]);
const MAX_LINES = 400;
const MAX_LINE_CHARS = 300;
const CHUNK_CHARS = 1200;
const REQ_TIMEOUT = 6000;
const BUDGET_MS = 9000;
const MM_CONCURRENCY = 5;

async function timedFetch(url, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REQ_TIMEOUT);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function gtx(text, to) {
  try {
    const qs = new URLSearchParams({ client: "gtx", sl: "auto", tl: to, dt: "t", q: text });
    const r = await timedFetch(`https://translate.googleapis.com/translate_a/single?${qs}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!r.ok) return null;
    const data = await r.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    return data[0].map(seg => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : "")).join("");
  } catch (err) {
    console.error("[translate] gtx error", err.name);
    return null;
  }
}

async function mymemory(text, to) {
  try {
    const qs = new URLSearchParams({ q: text, langpair: `Autodetect|${to}` });
    const r = await timedFetch(`https://api.mymemory.translated.net/get?${qs}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!r.ok) return null;
    const d = await r.json();
    if (d.responseStatus !== 200 || typeof d.responseData?.translatedText !== "string") return null;
    return d.responseData.translatedText.trim();
  } catch (err) {
    console.error("[translate] mymemory error", err.name);
    return null;
  }
}

function chunkLines(items) {
  const chunks = [];
  let cur = [], len = 0;
  for (const it of items) {
    if (cur.length && len + it.text.length + 1 > CHUNK_CHARS) { chunks.push(cur); cur = []; len = 0; }
    cur.push(it);
    len += it.text.length + 1;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

async function translateAll(items, to, out, deadline) {
  for (const chunk of chunkLines(items)) {
    if (Date.now() > deadline) break;
    const res = await gtx(chunk.map(c => c.text).join("\n"), to);
    if (res !== null) {
      const parts = res.split("\n").map(s => s.trim());
      if (parts.length === chunk.length) {
        chunk.forEach((c, k) => { out[c.i] = parts[k]; });
        continue;
      }
    }
    for (let k = 0; k < chunk.length && Date.now() < deadline; k += MM_CONCURRENCY) {
      const slice = chunk.slice(k, k + MM_CONCURRENCY);
      const results = await Promise.all(slice.map(c => mymemory(c.text, to)));
      slice.forEach((c, j) => { if (results[j]) out[c.i] = results[j]; });
    }
  }
}

export default async function handler(req, res) {
  applySecurityHeaders(res, { cacheControl: "no-store, max-age=0" });
  applyCors(req, res, "POST, OPTIONS");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (!checkOriginAndBrowser(req, res, { strictOrigin: true })) return;
  if (!requireJwt(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ success: false, error: "Method not allowed" });
  if (await rateLimit(req, res, { name: "translate", max: 30 })) return;

  const parsed = parseJsonBody(req);
  if (!parsed.ok) return res.status(400).json({ success: false, error: parsed.error });
  const body = parsed.data;

  const to = typeof body?.to === "string" ? body.to : "id";
  if (!LANGS.has(to)) return res.status(400).json({ success: false, error: "Bahasa tujuan tidak didukung" });
  if (!Array.isArray(body?.lines) || !body.lines.length) {
    return res.status(400).json({ success: false, error: "lines wajib berupa array" });
  }

  const lines = body.lines.slice(0, MAX_LINES).map(v =>
    String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, MAX_LINE_CHARS)
  );
  const out = new Array(lines.length).fill("");
  const items = lines.map((text, i) => ({ i, text })).filter(x => x.text);

  try {
    await translateAll(items, to, out, Date.now() + BUDGET_MS);
    if (items.length && !out.some(Boolean)) {
      return res.status(502).json({ success: false, error: "Sumber terjemahan tidak merespons" });
    }
    return res.status(200).json({ success: true, lines: out });
  } catch (err) {
    console.error("[translate] unexpected", err.message);
    return res.status(500).json({ success: false, error: "Terjemahan gagal" });
  }
}
