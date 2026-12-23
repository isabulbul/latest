'use strict';
// "Devam Ettiğim Animeler" and "Tamamladığım Animeler", built from the user's
// Simkl anime lists as AIOMetadata serves them. Simkl keeps one entry per anime
// season, AIOMetadata folds them into one IMDb series, so a series can be both
// "completed" (an old season) and "watching" (the current one). Here:
//   watching  = Simkl watching, plus completed series that are still running
//   completed = Simkl completed, minus anything in watching
// AIOMETA_URL (GitHub secret) is the user's AIOMetadata addon base URL; it
// stays out of the repo because it exposes the user's Simkl lists.
const BASE = (process.env.AIOMETA_URL || '').replace(/\/manifest\.json$/, '').replace(/\/$/, '');
const LISTS = {
  watching: 'simkl.watchlist.anime.watching',
  completed: 'simkl.watchlist.anime.completed',
};
// Only series that are known to be still running move over; films and
// series with no status stay where Simkl put them.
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
  const airing = completed.filter((m) => !watchIds.has(m.id) && STILL_AIRING.test(String(m.status || '')));
  const airingIds = new Set(airing.map((m) => m.id));
  const done = completed.filter((m) => !watchIds.has(m.id) && !airingIds.has(m.id));
  console.log(`simkl anime: ${watching.length} watching + ${airing.length} still airing -> ${watching.length + airing.length}; ${done.length} completed (dropped ${completed.length - done.length})`);
  console.log(`  moved to watching: ${airing.map((m) => m.name).join(', ')}`);
  return { watching: [...watching, ...airing].map(slim), completed: done.map(slim) };
}

module.exports = { simklAnime };
