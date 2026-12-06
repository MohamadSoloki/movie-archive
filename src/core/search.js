'use strict';
const Fuse = require('fuse.js');
const { normalizeFa } = require('./persian.js');
const { listEntries, folderReviews, compareTitles: byName } = require('./library.js');

const num = (v) => { const n = parseFloat(v); return Number.isNaN(n) ? null : n; };
// numbers descending, entries without a number last
const byNumberDesc = (get) => (a, b) => {
  const x = get(a); const y = get(b);
  if (x === y) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  return y - x;
};
// quality filter flags; a chosen set must ALL hold
// two genre chips of their own in the filter sheet: the films / the TV series of the IMDb Top 250 (core/top250.js), listed from rank 1 down
const TOP_GENRES = { top250: 'movie', 'top250 series': 'series' };
const TOP_NAMES = { movie: 'Top250', series: 'Top250 Series' };
const QUALITY = {
  dub: (q) => q.dub, sub: (q) => q.sub, hardsub: (q) => q.hardsub,
  hd: (q) => q.res === '1080p' || q.res === '4K', '4k': (q) => q.res === '4K',
};
const SORTS = {
  name: byName,
  year: byNumberDesc((e) => num(e.year)),
  rating: byNumberDesc((e) => num(e.rating)),
  added: byNumberDesc((e) => e.addedOrder),
};

function createSearch(db) {
  let all = null;
  let byKey = null;
  let fuse = null;
  let exact = null;
  const build = () => {
    all = listEntries(db);
    byKey = new Map(all.map((e) => [e.key, e]));
    fuse = null;
    exact = null;
  };
  // "Christopher Nolan" in double quotes: only entries whose title, Persian name, folder name, director or cast contain exactly that text
  const exactSearch = (needle) => {
    exact ??= all.map((e) => ({
      e, text: [e.title, ...e.aliases, ...e.locations.map((l) => l.folderName), ...(e.memberTitles ?? []), e.kind === 'collection' ? e.plot : null, e.director, e.actors].filter(Boolean).map(normalizeFa).join(' | '),
    }));
    const n = normalizeFa(needle).trim();
    return n ? exact.filter((x) => x.text.includes(n)).map((x) => x.e) : [];
  };
  // the fuzzy index is only built when somebody types something
  const fuzzy = () => {
    // searched text is normalised (ي/ی, digits, half-space...) in a side copy, so the entries themselves stay as they are
    const norm = (list) => list.map((x) => normalizeFa(x));
    fuse ??= new Fuse(all.map((e) => ({
      e, title: normalizeFa(e.title), folders: norm(e.locations.map((l) => l.folderName)), aliases: norm(e.aliases),
      members: norm(e.memberTitles ?? []), note: e.kind === 'collection' ? normalizeFa(e.plot) : '',
      tags: norm(e.userTags), countries: norm(e.countryList), genres: normalizeFa(e.genres), actors: normalizeFa(e.actors), director: normalizeFa(e.director),
    })), {
      keys: [{ name: 'title', weight: 3 }, { name: 'aliases', weight: 3 }, { name: 'folders', weight: 2 },
        { name: 'members', weight: 1.5 }, { name: 'note', weight: 1 }, { name: 'tags', weight: 2 }, { name: 'countries', weight: 1 }, { name: 'genres', weight: 1 }, { name: 'actors', weight: 1 }, { name: 'director', weight: 1.5 }],
      threshold: 0.35,
      ignoreLocation: true,
    });
    return fuse;
  };
  return {
    query({ query = '', tab = 'all', genres = [], tags = [], countries = [], attention = [], quality = [], sort = 'name' } = {}) {
      if (!all) build();
      const q = query.trim();
      const quoted = /^"(.+)"$/.exec(q);
      let list = quoted ? exactSearch(quoted[1]) : q ? fuzzy().search(normalizeFa(q)).map((r) => r.item.e) : [...all];
      // animation and anime are tabs of their own; the movie and series tabs keep what is left
      if (tab === 'animation' || tab === 'anime') list = list.filter((e) => e.section === tab);
      else if (tab !== 'all') list = list.filter((e) => e.kind === tab && !e.section);

      const wanted = genres.map((g) => g.toLowerCase());
      const wantTop = wanted.some((g) => g in TOP_GENRES);
      const hasGenres = (e) => wanted.every((g) => (g in TOP_GENRES ? e.top250 != null && e.kind === TOP_GENRES[g] : e.genreList.some((x) => x.toLowerCase() === g)));
      const wantedTags = tags.map((g) => g.toLowerCase());
      const hasTags = (e) => wantedTags.every((g) => e.userTags.some((x) => x.toLowerCase() === g));
      const wantedCountries = countries.map((g) => g.toLowerCase());
      // a film made in several countries matches when it is from ANY chosen one
      const hasCountries = (e) => !wantedCountries.length || e.countryList.some((x) => wantedCountries.includes(x.toLowerCase()));
      const hasAttention = (e) => !attention.length || attention.includes(e.attention);
      const hasQuality = (e) => quality.every((f) => QUALITY[f]?.(e.quality));
      const qualityCounts = Object.fromEntries(Object.keys(QUALITY).map((f) => [f, 0]));

      // each group of counts ignores its own filter, so a chip keeps its number while others of its group are selected
      const attentionCounts = { ok: 0, guess: 0, problem: 0 };
      for (const e of list) if (hasGenres(e) && hasTags(e) && hasCountries(e) && hasQuality(e)) attentionCounts[e.attention] += 1;
      for (const e of list) {
        if (!(hasGenres(e) && hasTags(e) && hasCountries(e) && hasAttention(e))) continue;
        for (const f of Object.keys(QUALITY)) if (QUALITY[f](e.quality)) qualityCounts[f] += 1;
      }
      const countOf = (pick, keep) => {
        const counts = new Map();
        for (const e of list.filter(keep)) {
          for (const g of pick(e)) {
            const c = counts.get(g.toLowerCase()) || { name: g, count: 0 };
            c.count += 1;
            counts.set(g.toLowerCase(), c);
          }
        }
        return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      };
      const keepForGenres = (e) => hasAttention(e) && hasTags(e) && hasCountries(e) && hasQuality(e);
      const genreCounts = countOf((e) => e.genreList, keepForGenres);
      for (const kind of ['series', 'movie']) { // unshift: films first, then series, both before the real genres
        const n = list.filter((e) => keepForGenres(e) && e.top250 != null && e.kind === kind).length;
        if (n) genreCounts.unshift({ name: TOP_NAMES[kind], count: n });
      }
      const tagCounts = countOf((e) => e.userTags, (e) => hasAttention(e) && hasGenres(e) && hasCountries(e) && hasQuality(e));
      const countryCounts = countOf((e) => e.countryList, (e) => hasAttention(e) && hasGenres(e) && hasTags(e) && hasQuality(e));

      list = list.filter((e) => hasGenres(e) && hasTags(e) && hasCountries(e) && hasAttention(e) && hasQuality(e));
      // the second comparison keeps equal entries in alphabetical order
      const cmp = SORTS[sort] || byName;
      list.sort(wantTop ? (a, b) => a.top250 - b.top250 : (a, b) => cmp(a, b) || byName(a, b)); // the Top 250 genre lists by rank, whatever the sort is
      return { entries: list, genres: genreCounts, tagCounts, countryCounts, attentionCounts, qualityCounts };
    },
    // every manual tag with the number of entries that carry it, for suggestions
    tagList() {
      if (!all) build();
      const counts = new Map();
      for (const e of all) {
        for (const g of e.userTags) {
          const c = counts.get(g.toLowerCase()) || { name: g, count: 0 };
          c.count += 1;
          counts.set(g.toLowerCase(), c);
        }
      }
      return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    },
    find(key) {
      if (!all) build();
      return byKey.get(key) ?? null;
    },
    // folders of several titles that still wait for the owner (a guess or a problem inside)
    reviews() {
      if (!all) build();
      return folderReviews(all);
    },
    invalidate() { all = null; byKey = null; fuse = null; },
  };
}

module.exports = { createSearch };
