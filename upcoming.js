'use strict';
// Builds the "starting within 2 months" list from TVmaze's public schedule (no API key).
// Keeps a show when an episode numbered 1 (series premiere or season premiere)
// airs in the next DAYS days, on US or UK TV or on any streaming service.
// The RMZ lists' show rules apply too (scraper.js showCheck): no reality, game
// or talk shows, no soaps, nothing on blocklist.txt or with a blocked Cinemeta genre.
const { showCheck } = require('./scraper');
const API = 'https://api.tvmaze.com';
const DAYS = 60;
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
  const seen = new Set();
  const dropped = [];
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
        if (!imdb || shows.has(imdb) || seen.has(imdb)) continue;
        seen.add(imdb);
        const check = await showCheck(imdb, show.name, show);
        if (check.reason) { dropped.push(`${show.name} [${imdb}] - ${check.reason}`); continue; }
        const channel = (show.network || show.webChannel || {}).name || '';
        const when = trDate(ep.airdate);
        const what = ep.season === 1 ? 'Yeni dizi' : `${ep.season}. sezon`;
        shows.set(imdb, {
          id: imdb,
          type: 'series',
          name: show.name,
          poster: show.image && (show.image.original || show.image.medium),
          genres: check.genres.length ? check.genres : show.genres || [],
          releaseInfo: ep.airdate.slice(0, 4),
          description: `🗓 ${when} · ${what}${channel ? ` · ${channel}` : ''}\n\n${stripHtml(show.summary)}`,
          airdate: ep.airdate,
        });
      }
      await sleep(300); // TVmaze allows about 20 calls per 10 seconds
    }
  }
  console.log(`upcoming: ${shows.size} kept, ${dropped.length} dropped:\n  ${dropped.join('\n  ')}`);
  return [...shows.values()]
    .sort((a, b) => a.airdate.localeCompare(b.airdate))
    .map(({ airdate, ...meta }) => meta);
}

module.exports = { upcomingSeries };
