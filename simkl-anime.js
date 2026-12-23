'use strict';
// "Devam Ettiğim Animeler" and "Tamamladığım Animeler".
//
// The series (posters, names, IMDb ids) come from the user's Simkl anime lists
// as AIOMetadata serves them: AIOMetadata folds Simkl's one-entry-per-season
// anime into one IMDb series. Which list a series goes to is decided from
// Simkl's own API (watched / aired episode counts per season entry):
//   watching  = any Simkl season entry with aired episodes still unwatched,
//               or an aired season newer than every season tracked on Simkl,
//               or the series is still running (caught up, more to come)
//   completed = everything else
// Without SIMKL_REFRESH_TOKEN it falls back to the AIOMetadata buckets.
//
// Secrets: AIOMETA_URL (user's AIOMetadata addon URL) and SIMKL_REFRESH_TOKEN
// (read-only Simkl grant, non-rotating, 180-day sliding expiry; every hourly
// run refreshes it). The client id is public by design.
const BASE = (process.env.AIOMETA_URL || '').replace(/\/manifest\.json$/, '').replace(/\/$/, '');
const SIMKL_CLIENT_ID = 'a4d0ec22a8c220992bcf5b061ca47ef2070688c36c69b8cd03580c76d01e43fa';
const SIMKL_APP = 'calendar-episodes';
const SIMKL_VERSION = '1.0';
const LISTS = {
  watching: 'simkl.watchlist.anime.watching',
  completed: 'simkl.watchlist.anime.completed',
};
const STILL_AIRING = /continu|returning|currently airing|in production/i;

async function fetchList(catalogId) {
  const out = [];
  while (out.length < 2000) {
    const url = `${BASE}/catalog/anime/${catalogId}${out.length ? `/skip=${out.length}` : ''}.json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${catalogId}`);
    const metas = (await res.json()).metas || [];
    const fresh = metas.filter((m) => !out.some((o) => o.id === m.id));
    out.push(...fresh);
    if (!fresh.length || metas.length < 20) break;
  }
  return out;
}

async function fetchMeta(id) {
  try {
    const res = await fetch(`${BASE}/meta/series/${encodeURIComponent(id)}.json`, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return {};
    return (await res.json()).meta || {};
  } catch { return {}; }
}

async function simklEntries(refreshToken) {
  const ua = `${SIMKL_APP}/${SIMKL_VERSION}`;
  const tok = await fetch('https://api.simkl.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: SIMKL_CLIENT_ID, refresh_token: refreshToken }),
    signal: AbortSignal.timeout(30000),
  });
  const t = await tok.json().catch(() => ({}));
  if (!t.access_token) throw new Error(`Simkl token refresh failed: HTTP ${tok.status} ${t.error || ''}`);
  const q = new URLSearchParams({ extended: 'full_anime_seasons', client_id: SIMKL_CLIENT_ID, 'app-name': SIMKL_APP, 'app-version': SIMKL_VERSION });
  const res = await fetch(`https://api.simkl.com/sync/all-items/anime/?${q}`, {
    headers: { Authorization: `Bearer ${t.access_token}`, 'User-Agent': ua },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Simkl all-items HTTP ${res.status}`);
  return ((await res.json()).anime || []).filter((e) => e.status === 'watching' || e.status === 'completed');
}

// Season entries of one series share a TVDB (or TMDB) id.
function groupEntries(entries) {
  const groups = new Map();
  for (const e of entries) {
    const ids = e.show.ids || {};
    const key = ids.tvdb ? `tvdb:${ids.tvdb}` : ids.tmdb ? `tmdb:${ids.tmdb}` : `simkl:${ids.simkl}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const byId = new Map();
  for (const g of groups.values()) {
    for (const e of g) {
      const ids = e.show.ids || {};
      if (ids.imdb) byId.set(ids.imdb, g);
      if (ids.mal) byId.set(`mal:${ids.mal}`, g);
      if (ids.kitsu) byId.set(`kitsu:${ids.kitsu}`, g);
    }
  }
  return byId;
}

function classify(group, meta) {
  const now = Date.now();
  const unwatched = group.filter((e) => e.watched_episodes_count < (e.total_episodes_count || 0) - (e.not_aired_episodes_count || 0));
  if (unwatched.length) return { bucket: 'watching', why: unwatched.map((e) => `${e.show.title} ${e.watched_episodes_count}/${e.total_episodes_count - (e.not_aired_episodes_count || 0)}`).join('; ') };
  const covered = group.flatMap((e) => e.mapped_tvdb_seasons || []);
  if (covered.length) {
    const top = Math.max(...covered);
    const aired = new Set((meta.videos || [])
      .filter((v) => v.season > top && v.released && Date.parse(v.released) < now)
      .map((v) => v.season));
    if (aired.size) return { bucket: 'watching', why: `S${[...aired].join(',')} not on Simkl` };
  }
  if (STILL_AIRING.test(String(meta.status || ''))) return { bucket: 'watching', why: 'still running' };
  return { bucket: 'completed' };
}

async function pool(items, n, fn) {
  const queue = items.map((x, i) => [x, i]);
  const out = new Array(items.length);
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) { const [x, i] = queue.shift(); out[i] = await fn(x); }
  }));
  return out;
}

const slim = (m) => ({
  id: m.id,
  type: 'series',
  name: m.name,
  poster: m.poster,
  background: m.background,
  logo: m.logo,
  description: m.description,
  genres: m.genres,
  releaseInfo: m.releaseInfo,
  imdbRating: m.imdbRating,
});

async function simklAnime() {
  if (!BASE) throw new Error('AIOMETA_URL is not set');
  const [watching, completed] = [await fetchList(LISTS.watching), await fetchList(LISTS.completed)];
  const watchIds = new Set(watching.map((m) => m.id));
  const metas = [...watching, ...completed.filter((m) => !watchIds.has(m.id))];

  let byId = null;
  if (process.env.SIMKL_REFRESH_TOKEN) {
    try { byId = groupEntries(await simklEntries(process.env.SIMKL_REFRESH_TOKEN)); } catch (err) { console.error(`simkl api: ${err.message}; using AIOMetadata buckets`); }
  } else {
    console.log('simkl api: SIMKL_REFRESH_TOKEN not set; using AIOMetadata buckets');
  }

  const result = { watching: [], completed: [] };
  const moved = [];
  await pool(metas, 6, async (m) => {
    const meta = await fetchMeta(m.id);
    const status = meta.status || m.status;
    const group = byId && byId.get(m.id);
    let c;
    if (group) c = classify(group, meta);
    else c = (watchIds.has(m.id) || STILL_AIRING.test(String(status || ''))) ? { bucket: 'watching', why: byId ? 'no Simkl match' : 'fallback' } : { bucket: 'completed' };
    if (c.bucket === 'watching' && !watchIds.has(m.id)) moved.push(`${m.name} (${c.why})`);
    result[c.bucket].push(m);
  });
  const order = new Map(metas.map((m, i) => [m.id, i]));
  for (const k of Object.keys(result)) result[k].sort((a, b) => order.get(a.id) - order.get(b.id));
  console.log(`simkl anime: ${result.watching.length} watching, ${result.completed.length} completed`);
  if (moved.length) console.log(`  moved to watching: ${moved.join(', ')}`);
  return { watching: result.watching.map(slim), completed: result.completed.map(slim) };
}

module.exports = { simklAnime };
