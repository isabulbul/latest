'use strict';
// Watch-history lists built from the user's Nuvio watch history (profile 1):
//   anime-watching / anime-completed, shows-watching / shows-completed, movies.
// A series is "watching" when an aired episode (season > 0) is not in the
// history, or when it is still running; otherwise "completed". Anime is told
// apart with the public Fribb anime-lists IMDb mapping. Names, posters and
// episode lists come from the user's AIOMetadata addon (keeps the XRDB look).
//
// Secrets: NUVIO_EMAIL, NUVIO_PASSWORD, AIOMETA_URL.
const NUVIO = 'https://api.nuvio.tv';
// Nuvio's public (anon) Supabase key, as shipped in nuvio.tv's own web app.
const NUVIO_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzgxNTIxMzQ2LCJleHAiOjE5MzkyMDEzNDZ9.tmQaj682pwzehpqlgCDMnySOqiUvpgRbrE43T4VJpDI';
const PROFILE_ID = 1;
const FRIBB = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json';
const AIOMETA = (process.env.AIOMETA_URL || '').replace(/\/manifest\.json$/, '').replace(/\/$/, '');
const STILL_AIRING = /continu|returning|currently airing|in production/i;

async function json(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000), ...opts });
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(`HTTP ${res.status} for ${url.split('?')[0]}: ${body}`);
  }
  return res.json();
}

async function nuvioHistory() {
  const { NUVIO_EMAIL: email, NUVIO_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('NUVIO_EMAIL / NUVIO_PASSWORD not set');
  const auth = await json(`${NUVIO}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: NUVIO_ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const headers = { apikey: NUVIO_ANON, Authorization: `Bearer ${auth.access_token}`, 'Content-Type': 'application/json' };
  const rows = [];
  for (let page = 1; page < 500; page++) {
    const batch = await json(`${NUVIO}/rest/v1/rpc/sync_pull_watched_items`, {
      method: 'POST', headers, body: JSON.stringify({ p_profile_id: PROFILE_ID, p_page: page, p_page_size: 1000 }),
    });
    if (!Array.isArray(batch) || !batch.length) break;
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  return rows.filter((r) => /^tt\d+$/.test(r.content_id || ''));
}

async function animeIds() {
  const list = await json(FRIBB);
  return new Set(list.flatMap((x) => [].concat(x.imdb_id || [])));
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

const slim = (m, type) => ({
  id: m.id,
  type,
  name: m.name,
  poster: m.poster,
  background: m.background,
  logo: m.logo,
  description: m.description,
  genres: m.genres,
  releaseInfo: m.releaseInfo,
  imdbRating: m.imdbRating,
});

async function watchHistory() {
  if (!AIOMETA) throw new Error('AIOMETA_URL is not set');
  const [rows, anime] = [await nuvioHistory(), await animeIds()];

  // content id -> { type, last, seasons: { season: Set(episode) } }
  const items = new Map();
  for (const r of rows) {
    const type = r.content_type === 'movie' ? 'movie' : 'series';
    if (!items.has(r.content_id)) items.set(r.content_id, { id: r.content_id, type, last: 0, seasons: {} });
    const it = items.get(r.content_id);
    it.last = Math.max(it.last, Number(r.watched_at) || 0);
    if (type === 'series' && r.season > 0 && r.episode != null) (it.seasons[r.season] ??= new Set()).add(Number(r.episode));
  }

  const now = Date.now();
  const out = { animeWatching: [], animeCompleted: [], showsWatching: [], showsCompleted: [], movies: [] };
  let failed = 0;
  await pool([...items.values()], 8, async (it) => {
    let meta;
    try { meta = (await json(`${AIOMETA}/meta/${it.type}/${it.id}.json`)).meta; } catch { meta = null; }
    if (!meta || !meta.name) { failed++; return; }
    const entry = { last: it.last, meta: slim({ ...meta, id: it.id }, it.type) };
    const isAnime = anime.has(it.id);
    if (it.type === 'movie') {
      (isAnime ? out.animeCompleted : out.movies).push(entry);
      return;
    }
    const unwatched = (meta.videos || []).some((v) => v.season > 0 && v.released && Date.parse(v.released) < now
      && !(it.seasons[v.season] && it.seasons[v.season].has(Number(v.episode))));
    const watching = unwatched || STILL_AIRING.test(String(meta.status || ''));
    const key = `${isAnime ? 'anime' : 'shows'}${watching ? 'Watching' : 'Completed'}`;
    out[key].push(entry);
  });
  for (const k of Object.keys(out)) out[k] = out[k].sort((a, b) => b.last - a.last).map((e) => e.meta);
  console.log(`nuvio history: ${rows.length} rows, ${items.size} titles, ${failed} without metadata; `
    + Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(', '));
  return out;
}

module.exports = { watchHistory };
