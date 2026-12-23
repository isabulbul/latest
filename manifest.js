'use strict';
const PAGE_SIZE = 1000; // whole list in one response; no paging

// key = which list from the scraper feeds the catalog
const CATALOGS = [
  { id: 'rmz-latest-episodes', key: 'all', name: 'Son Bölümler' },
  { id: 'rmz-new-series', key: 'new', name: 'Yeni Diziler' },
  { id: 'rmz-returning-series', key: 'returning', name: 'Geri Dönen Diziler' },
  { id: 'rmz-ongoing-series', key: 'ongoing', name: 'Devam Eden Diziler' },
];
const CATALOG_ID = CATALOGS[0].id;

// Mirrors of other addons' catalogs, re-served with landscape posters.
const MIRROR_CATALOGS = [
  {
    type: 'tv',
    id: 'anthology-canli-spor',
    name: 'Canlı Spor',
    source: 'https://falsisdev.github.io/anthology/stremio/catalog/tv/anthology_canli_spor.json',
    posterShape: 'landscape',
  },
];

// Lists built from TVmaze's schedule (see upcoming.js).
const UPCOMING_CATALOGS = [
  { type: 'series', id: 'tvmaze-starting-30d', name: '2 Ay İçinde Başlayanlar' },
];

// Lists built from the user's Simkl anime lists (see simkl-anime.js).
// Watch-history lists from the user's Nuvio history (history.js). The anime
// ids keep their old simkl- names so existing collection sources still work.
const SIMKL_CATALOGS = [
  { type: 'series', id: 'simkl-anime-watching', name: 'Devam Ettiğim Animeler', key: 'animeWatching' },
  { type: 'series', id: 'simkl-anime-completed', name: 'Tamamladığım Animeler', key: 'animeCompleted' },
  { type: 'series', id: 'nuvio-shows-watching', name: 'Devam Ettiğim Diziler', key: 'showsWatching' },
  { type: 'series', id: 'nuvio-shows-completed', name: 'Tamamladığım Diziler', key: 'showsCompleted' },
  { type: 'movie', id: 'nuvio-movies-watched', name: 'İzlediğim Filmler', key: 'movies' },
];

const manifest = {
  id: 'community.rmz.latestepisodes',
  version: '1.8.0',
  name: 'Calendar Episodes',
  description: 'Shows with the newest episodes listed on rmz.cr, refreshed hourly.',
  resources: ['catalog'],
  types: ['series', 'tv', 'movie'],
  catalogs: [
    ...CATALOGS.map((c) => ({ type: 'series', id: c.id, name: c.name })),
    ...MIRROR_CATALOGS.map((c) => ({ type: c.type, id: c.id, name: c.name })),
    ...UPCOMING_CATALOGS.map((c) => ({ type: c.type, id: c.id, name: c.name })),
    ...SIMKL_CATALOGS.map((c) => ({ type: c.type, id: c.id, name: c.name })),
  ],
  idPrefixes: ['tt'],
  behaviorHints: { configurable: false },
};

// Adds a genre picker to every catalog, listing the genres present in the data.
function withGenres(lists) {
  const count = new Map();
  for (const meta of lists.all || []) for (const g of meta.genres || []) count.set(g, (count.get(g) || 0) + 1);
  const options = [...count.keys()].sort((a, b) => a.localeCompare(b));
  return {
    ...manifest,
    catalogs: manifest.catalogs.map((c) => (CATALOGS.some((x) => x.id === c.id) ? { ...c, extra: [{ name: 'genre', options, isRequired: false }] } : c)),
  };
}

const byGenre = (items, genre) => (genre ? items.filter((m) => (m.genres || []).includes(genre)) : items);

module.exports = { manifest, CATALOGS, MIRROR_CATALOGS, UPCOMING_CATALOGS, SIMKL_CATALOGS, CATALOG_ID, PAGE_SIZE, withGenres, byGenre };
