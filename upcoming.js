'use strict';
// Builds the "starting within 30 days" list from TVmaze's public schedule (no API key).
// Keeps a show when an episode numbered 1 (series premiere or season premiere)
// airs in the next DAYS days, on US or UK TV or on any streaming service.
const API = 'https://api.tvmaze.com';
const DAYS = 30;
const FEEDS = ['/schedule?country=US&date=', '/schedule?country=GB&date=', '/schedule/web?date='];
const SKIP_TYPES = new Set(['News', 'Talk Show', 'Sports', 'Game Show', 'Award Show', 'Panel Show', 'Variety']);
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stripHtml = (s) => (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const trDate = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };

async function getJson(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (res.status === 429) { await sleep(3000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }
  throw new Error(`rate limited: ${url}`);
}

async function upcomingSeries() {
  const shows = new Map();
  const start = Date.now();
  for (let i = 0; i <= DAYS; i++) {
    const day = new Date(start + i * 864e5).toISOString().slice(0, 10);
    for (const feed of FEEDS) {
      const episodes = await getJson(API + feed + day);
      for (const ep of episodes) {
        const show = ep.show || (ep._embedded && ep._embedded.show);
        if (!show || ep.number !== 1) continue;
        if (ep.season > 100) continue; // year-numbered seasons of soaps and annuals
        if (SKIP_TYPES.has(show.type)) continue;
        const imdb = show.externals && show.externals.imdb;
        if (!imdb || shows.has(imdb)) continue;
        const channel = (show.network || show.webChannel || {}).name || '';
        const when = trDate(ep.airdate);
        const what = ep.season === 1 ? 'Yeni dizi' : `${ep.season}. sezon`;
        shows.set(imdb, {
          id: imdb,
          type: 'series',
          name: show.name,
          poster: show.image && (show.image.original || show.image.medium),
          genres: show.genres || [],
          releaseInfo: ep.airdate.slice(0, 4),
          description: `🗓 ${when} · ${what}${channel ? ` · ${channel}` : ''}\n\n${stripHtml(show.summary)}`,
          airdate: ep.airdate,
        });
      }
      await sleep(300); // TVmaze allows about 20 calls per 10 seconds
    }
  }
  return [...shows.values()]
    .sort((a, b) => a.airdate.localeCompare(b.airdate))
    .map(({ airdate, ...meta }) => meta);
}

module.exports = { upcomingSeries };
