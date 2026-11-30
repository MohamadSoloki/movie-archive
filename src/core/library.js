'use strict';
const { qualityOf, mergeQuality } = require('./quality.js');
const { splitCountries } = require('./countries.js');

// one shared collator: building it per comparison is what made sorting thousands of titles slow
const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
const compareTitles = (a, b) => collator.compare(a.title, b.title);

function listEntries(db) {
  const locs = db.prepare(`SELECT l.*, d.label AS drive_label, COALESCE(d.online, 0) AS drive_online
    FROM locations l LEFT JOIN drives d ON d.serial = l.drive_serial WHERE l.hidden = 0 ORDER BY l.id`).all();
  const titles = new Map(db.prepare('SELECT * FROM titles').all().map((t) => [t.id, t]));
  const tagsByLoc = new Map();
  for (const r of db.prepare('SELECT location_id, tag FROM tags').all()) {
    if (!tagsByLoc.has(r.location_id)) tagsByLoc.set(r.location_id, []);
    tagsByLoc.get(r.location_id).push(r.tag);
  }
  const aliasesByLoc = new Map();
  for (const r of db.prepare('SELECT location_id, alias FROM aliases').all()) {
    if (!aliasesByLoc.has(r.location_id)) aliasesByLoc.set(r.location_id, []);
    aliasesByLoc.get(r.location_id).push(r.alias);
  }
  const marksByLoc = new Map();
  for (const r of db.prepare('SELECT location_id, flag, value FROM quality_marks').all()) {
    if (!marksByLoc.has(r.location_id)) marksByLoc.set(r.location_id, {});
    marksByLoc.get(r.location_id)[r.flag] = !!r.value;
  }
  const countsByTitle = new Map();
  for (const r of db.prepare('SELECT title_id, season, episodes, manual FROM season_counts ORDER BY season').all()) {
    if (!countsByTitle.has(r.title_id)) countsByTitle.set(r.title_id, []);
    countsByTitle.get(r.title_id).push({ season: r.season, episodes: r.episodes, manual: !!r.manual });
  }
  const shape = (l) => ({
    id: l.id, driveSerial: l.drive_serial, driveLabel: l.drive_label || '', online: !!l.drive_online,
    relPath: l.rel_path, folderName: l.folder_name, season: l.season, isEmpty: !!l.is_empty, missing: !!l.missing,
    collection: l.collection,
  });

  // anime: found through Jikan, or an animated title made in Japan; animation: any other animated title
  const sectionOf = (t, genreList, countryList) => {
    if (t.mal_id != null || t.type === 'anime') return 'anime';
    if (!genreList.some((g) => g.toLowerCase() === 'animation')) return null;
    return countryList.some((c) => c.toLowerCase() === 'japan') ? 'anime' : 'animation';
  };
  const kindOf = (type) => (type === 'movie' || type === 'series' ? type : 'other');
  const entries = [];
  const byTitle = new Map();
  for (const l of locs) {
    const t = l.title_id != null ? titles.get(l.title_id) : null;
    if (!t) {
      entries.push({
        key: `l:${l.id}`, titleId: null, locationId: l.id, title: l.parsed_title || l.folder_name, year: l.parsed_year,
        type: null, plot: null, genres: null, rating: null, runtime: null, actors: null, posterFile: null,
        status: l.status, guessed: !!l.guessed, locations: [shape(l)],
        imdbId: null, genreList: [], director: null, awards: null, rated: null, country: null, countryList: [], totalSeasons: null,
        kind: l.season ? 'series' : 'movie', section: null, addedOrder: l.id, userTags: [],
      });
      continue;
    }
    let e = byTitle.get(t.id);
    if (!e) {
      e = {
        key: `t:${t.id}`, titleId: t.id, locationId: null, title: t.title, year: t.year, type: t.type, plot: t.plot,
        genres: t.genres, rating: t.rating, runtime: t.runtime, actors: t.actors, posterFile: t.poster_file,
        status: 'matched', guessed: false, locations: [],
        imdbId: t.imdb_id, genreList: t.genres ? t.genres.split(', ') : [], director: t.director, awards: t.awards,
        rated: t.rated, country: t.country, countryList: splitCountries(t.country), totalSeasons: t.total_seasons, kind: kindOf(t.type), addedOrder: l.id, userTags: [],
        manual: t.source === 'manual', // typed by the owner, not found online
        seasonCounts: countsByTitle.get(t.id) ?? [], // episodes per season the owner typed or the folder showed
      };
      e.section = sectionOf(t, e.genreList, e.countryList);
      byTitle.set(t.id, e);
      entries.push(e);
    }
    e.locations.push(shape(l));
    if (l.guessed) e.guessed = true;
  }
  // the tags of an entry's folders, once each (any letter case), in alphabetical order
  for (const e of entries) {
    const seen = new Map();
    for (const l of e.locations) for (const tag of tagsByLoc.get(l.id) ?? []) if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    e.userTags = [...seen.values()].sort((a, b) => collator.compare(a, b));
    const names = new Map();
    for (const l of e.locations) for (const a of aliasesByLoc.get(l.id) ?? []) if (!names.has(a.toLowerCase())) names.set(a.toLowerCase(), a);
    e.aliases = [...names.values()].sort((a, b) => collator.compare(a, b));
    e.persianName = e.aliases[0] ?? null; // the one Persian name the owner gave (older data may hold several: the first is shown)
  }
  for (const e of entries) {
    e.attention = attentionOf(e);
    const auto = e.locations.map((l) => qualityOf(l.relPath));
    const marks = e.locations.map((l) => marksByLoc.get(l.id) ?? {});
    e.qualityAuto = mergeQuality(auto);
    e.quality = mergeQuality(auto.map((q, i) => applyMarks(q, marks[i])));
    e.qualityMarks = Object.assign({}, ...marks);
  }
  entries.push(...collectionEntries(entries));
  return entries.sort(compareTitles);
}

// What the owner said by hand wins over the folder name; no sub left means no burned-in sub either.
function applyMarks(q, marks) {
  const sub = marks.sub ?? q.sub;
  return { res: q.res, dub: marks.dub ?? q.dub, sub, hardsub: sub && q.hardsub };
}

// What the owner should look at: 'problem' (unsure or broken), 'guess' (auto-picked, check it), 'ok' (verified).
// A drive that is only unplugged is not a problem.
function attentionOf(e) {
  const present = e.locations.filter((l) => !l.missing);
  if (e.status !== 'matched' || !present.length || present.some((l) => l.isEmpty)) return 'problem';
  return e.guessed ? 'guess' : 'ok';
}

// A folder that groups two or more titles (Batman Trilogy/...) is shown as one more entry that lists them.
function collectionEntries(entries) {
  const groups = new Map();
  for (const e of entries) {
    for (const l of e.locations) {
      if (!l.collection) continue;
      const key = `${l.driveSerial}|${l.collection}`;
      if (!groups.has(key)) groups.set(key, { l, members: new Map(), locs: [] });
      const g = groups.get(key);
      g.members.set(e.key, e);
      g.locs.push(l);
    }
  }
  return [...groups.values()].filter((g) => g.members.size >= 2).map(({ l, members, locs }) => {
    const list = [...members.values()].sort(compareTitles);
    // the tags every film of the pack has, so tagging the pack and filtering by that tag both work
    const shared = list[0].userTags.filter((g) => list.every((m) => m.userTags.some((x) => x.toLowerCase() === g.toLowerCase())));
    return {
      key: `c:${l.driveSerial}|${l.collection}`, kind: 'collection', titleId: null, locationId: null,
      title: l.collection.split('/').pop(), year: null, type: 'collection', plot: null, genres: null, rating: null, runtime: null,
      actors: null, posterFile: list.find((m) => m.posterFile)?.posterFile ?? null, status: 'matched', guessed: false, locations: [],
      imdbId: null, genreList: [], director: null, awards: null, rated: null, country: null, countryList: [], totalSeasons: null, attention: 'ok', userTags: shared, aliases: [], persianName: null, section: null,
      quality: mergeQuality(list.map((m) => m.quality)), qualityAuto: mergeQuality(list.map((m) => m.qualityAuto)), qualityMarks: {},
      addedOrder: Math.min(...locs.map((x) => x.id)),
      collection: { driveSerial: l.driveSerial, relPath: l.collection, online: l.online, missing: locs.every((x) => x.missing) },
      members: list.map((m) => ({ key: m.key, title: m.title, year: m.year, posterFile: m.posterFile, status: m.status, kind: m.kind })),
    };
  });
}

// Why an entry shows a dot, as the key of its badge text; same order the detail view lists its flags.
function reasonOf(e) {
  if (e.attention === 'guess') return 'guessed';
  if (e.attention !== 'problem') return null;
  const present = e.locations.filter((l) => !l.missing);
  if (!present.length) return 'missing';
  if (e.status === 'review') return 'review';
  if (e.status === 'pending') return 'pending';
  return 'empty';
}

// the short badge list a card shows: resolution, then dub, then subtitles (glued ones named apart)
function badgesOf(q) {
  const out = [];
  if (q.res === '4K' || q.res === '1080p') out.push(q.res);
  if (q.dub) out.push('dub');
  if (q.hardsub) out.push('hardsub'); else if (q.sub) out.push('sub');
  return out;
}

// What a grid card needs. The whole entry (plot, cast, folders) is asked for when one is opened.
function lightOf(e) {
  return {
    key: e.key, title: e.title, persianName: e.persianName ?? null, year: e.year, rating: e.rating, posterFile: e.posterFile, kind: e.kind,
    attention: e.attention, genres: e.genreList.slice(0, 2), tags: e.userTags.slice(0, 2), reason: reasonOf(e), badges: badgesOf(e.quality), members: e.members ? e.members.length : 0,
  };
}

module.exports = { listEntries, reasonOf, lightOf, compareTitles, badgesOf };
