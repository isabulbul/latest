'use strict';
// Scrapes once and writes the addon as static files (for GitHub Pages).
// Usage: node build-static.js <output-dir>
const fs = require('fs');
const path = require('path');
const { scrape, tvmazeCache } = require('./scraper');
const { CATALOGS, MIRROR_CATALOGS, UPCOMING_CATALOGS, SIMKL_CATALOGS, PAGE_SIZE, withGenres, byGenre } = require('./manifest');
const { upcomingSeries } = require('./upcoming');
const { watchHistory } = require('./history');
const SITE = 'https://isabulbul.github.io/latest';
const EXTRA_EMPTY_PAGES = 200; // empty pages beyond the end of each list
const GENRE_EXTRA_PAGES = 20;  // same, for genre-filtered lists
const COMMON_STEPS = [20, 25, 50, 100]; // page sizes clients commonly ask with

(async () => {
  const out = path.resolve(process.argv[2] || 'public');
  const lists = await scrape(); // throws on failure -> nothing is written, old site stays live
  const metas = lists.all;
  const dir = path.join(out, 'catalog', 'series');
  const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj));
  fs.mkdirSync(dir, { recursive: true });

  const manifest = withGenres(lists);
  write(path.join(out, 'manifest.json'), manifest);
  const genres = manifest.catalogs.find((c) => c.extra).extra[0].options;

  // Static hosting cannot answer arbitrary ?skip values, and some clients
  // (Nuvio) ask for the next page even when the first one held everything.
  // Write an answer for every skip a client could send: the rest of the list
  // or an empty page, which tells the client the list ended.
  const skips = (len, extra) => {
    const set = new Set();
    for (let s = 1; s <= len + extra; s++) set.add(s);
    for (const step of COMMON_STEPS) for (let s = step; s <= len + 100; s += step) set.add(s);
    return [...set];
  };

  let files = 0;
  for (const cat of CATALOGS) {
    const all = lists[cat.key] || [];
    fs.mkdirSync(path.join(dir, cat.id), { recursive: true });
    write(path.join(dir, `${cat.id}.json`), { metas: all.slice(0, PAGE_SIZE) });
    for (const s of skips(all.length, EXTRA_EMPTY_PAGES)) {
      write(path.join(dir, cat.id, `skip=${s}.json`), { metas: all.slice(s, s + PAGE_SIZE) });
      files++;
    }
    for (const g of genres) {
      const items = byGenre(all, g);
      write(path.join(dir, cat.id, `genre=${g}.json`), { metas: items.slice(0, PAGE_SIZE) });
      for (const s of skips(items.length, GENRE_EXTRA_PAGES)) {
        write(path.join(dir, cat.id, `genre=${g}&skip=${s}.json`), { metas: items.slice(s, s + PAGE_SIZE) });
        files++;
      }
    }
  }
  console.log(`genres: ${genres.join(', ')} (${files} page files)`);

  // Mirrored catalogs: fetch the source list and re-serve it with our poster shape.
  // A failed fetch writes an empty list so the rest of the addon still deploys.
  for (const cat of MIRROR_CATALOGS) {
    let items = [];
    try {
      const res = await fetch(cat.source, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      items = ((await res.json()).metas || []).map((m) => ({ ...m, posterShape: cat.posterShape }));
    } catch (err) {
      console.error(`Mirror ${cat.id} failed: ${err.message}`);
    }
    const mdir = path.join(out, 'catalog', cat.type);
    fs.mkdirSync(path.join(mdir, cat.id), { recursive: true });
    write(path.join(mdir, `${cat.id}.json`), { metas: items.slice(0, PAGE_SIZE) });
    for (const s of skips(items.length, EXTRA_EMPTY_PAGES)) {
      write(path.join(mdir, cat.id, `skip=${s}.json`), { metas: items.slice(s, s + PAGE_SIZE) });
    }
    console.log(`mirror ${cat.id}: ${items.length} items`);
  }
  // TVmaze-based lists. If TVmaze fails, keep serving the list that is live now.
  for (const cat of UPCOMING_CATALOGS) {
    let items = [];
    try {
      items = await upcomingSeries();
    } catch (err) {
      console.error(`Upcoming ${cat.id} failed: ${err.message}; reusing the live list`);
      try {
        const res = await fetch(`${SITE}/catalog/${cat.type}/${cat.id}.json`, { signal: AbortSignal.timeout(30000) });
        if (res.ok) items = (await res.json()).metas || [];
      } catch (e) { /* nothing live yet */ }
    }
    const udir = path.join(out, 'catalog', cat.type);
    fs.mkdirSync(path.join(udir, cat.id), { recursive: true });
    write(path.join(udir, `${cat.id}.json`), { metas: items.slice(0, PAGE_SIZE) });
    for (const s of skips(items.length, EXTRA_EMPTY_PAGES)) {
      write(path.join(udir, cat.id, `skip=${s}.json`), { metas: items.slice(s, s + PAGE_SIZE) });
    }
    console.log(`upcoming ${cat.id}: ${items.length} items`);
  }
  // Watch-history lists from Nuvio. If they fail, keep serving the lists that are live now.
  let simkl = null;
  try { simkl = await watchHistory(); } catch (err) { console.error(`Watch history failed: ${err.message}; reusing the live lists`); }
  for (const cat of SIMKL_CATALOGS) {
    let items = simkl ? simkl[cat.key] : [];
    if (!simkl) {
      try {
        const res = await fetch(`${SITE}/catalog/${cat.type}/${cat.id}.json`, { signal: AbortSignal.timeout(30000) });
        if (res.ok) items = (await res.json()).metas || [];
      } catch (e) { /* nothing live yet */ }
    }
    const sdir = path.join(out, 'catalog', cat.type);
    fs.mkdirSync(path.join(sdir, cat.id), { recursive: true });
    write(path.join(sdir, `${cat.id}.json`), { metas: items.slice(0, PAGE_SIZE) });
    for (const s of skips(items.length, EXTRA_EMPTY_PAGES)) {
      write(path.join(sdir, cat.id, `skip=${s}.json`), { metas: items.slice(s, s + PAGE_SIZE) });
    }
    console.log(`history ${cat.id}: ${items.length} items`);
  }
  fs.writeFileSync(path.join(out, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>${manifest.name}</title><p>${manifest.name} — ${metas.length} shows, updated ${new Date().toISOString()}</p><p>Install: add this site's <a href="manifest.json">manifest.json</a> URL in Nuvio or Stremio.</p>`);
  write(path.join(out, 'tvmaze-cache.json'), tvmazeCache); // reused by the next run
  console.log(`Wrote ${metas.length} shows to ${out}`);
})().catch((err) => { console.error('Build failed:', err.message); process.exit(1); });
