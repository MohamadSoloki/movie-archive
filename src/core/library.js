'use strict';
const { qualityOf, mergeQuality } = require('./quality.js');
const { splitCountries } = require('./countries.js');
const { rankMap } = require('./top250.js');

// one shared collator: building it per comparison is what made sorting thousands of titles slow
const collator = new Intl.Collator(undefined, { sensitivity: 'base' });
const compareTitles = (a, b) => collator.compare(a.title, b.title);

function listEntries(db) {
  const locs = db.prepare(`SELECT l.*, d.label AS drive_label, COALESCE(d.online, 0) AS drive_online
    FROM locations l LEFT JOIN drives d ON d.serial = l.drive_serial WHERE l.hidden = 0 ORDER BY l.id`).all();
  const titles = new Map(db.prepare('SELECT * FROM titles').all().map((t) => [t.id, t]));
  const top = rankMap(db); // imdb id → rank in the IMDb Top 250 (empty until the owner updates it)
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
        key: `t:${t.id}`, titleId: t.id, locationId: null, title: t.title, year: t.year, type: t.type, plot: t.plot, plotFa: t.plot_fa || null,
        genres: t.genres, rating: t.rating, runtime: t.runtime, actors: t.actors, posterFile: t.poster_file,
        status: 'matched', guessed: false, locations: [],
        imdbId: t.imdb_id, top250: top.get(t.imdb_id) ?? null, genreList: t.genres ? t.genres.split(', ') : [], director: t.director, awards: t.awards,
        rated: t.rated, country: t.country, countryList: splitCountries(t.country), totalSeasons: t.total_seasons, ended: t.ended == null ? null : !!t.ended, kind: kindOf(t.type), addedOrder: l.id, userTags: [],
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
  const info = new Map(db.prepare('SELECT drive_serial, rel_path, note, poster_file FROM collection_info').all().map((r) => [`${r.drive_serial}|${r.rel_path}`, r]));
  entries.push(...collectionEntries(entries, info));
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

// The folders that group two or more titles (Batman Trilogy/...), each with its member entries.
function collectionGroups(entries) {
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
  return [...groups.values()].filter((g) => g.members.size >= 2);
}

// A group is a collection only once every member is verified (matched, not a guess, folder fine); until then it is a pending folder (folderReviews).
const verified = (g) => [...g.members.values()].every((m) => m.attention === 'ok');

// Each verified group is shown as one more entry that lists its titles.
function collectionEntries(entries, info = new Map()) {
  return collectionGroups(entries).filter(verified).map(({ l, members, locs }) => {
    const list = [...members.values()].sort(compareTitles);
    const meta = info.get(`${l.driveSerial}|${l.collection}`); // the owner's description and picture
    // the tags every film of the pack has, so tagging the pack and filtering by that tag both work
    const shared = list[0].userTags.filter((g) => list.every((m) => m.userTags.some((x) => x.toLowerCase() === g.toLowerCase())));
    return {
      key: `c:${l.driveSerial}|${l.collection}`, kind: 'collection', titleId: null, locationId: null,
      title: l.collection.split('/').pop(), year: null, type: 'collection', plot: meta?.note || null, genres: null, rating: null, runtime: null,
      actors: null, posterFile: meta?.poster_file || (list.find((m) => m.posterFile)?.posterFile ?? null), customPoster: !!meta?.poster_file,
      status: 'matched', guessed: false, locations: [],
      // so a search for a film also finds its collection
      memberTitles: list.flatMap((m) => [m.title, m.persianName]).filter(Boolean),
      imdbId: null, genreList: [], director: null, awards: null, rated: null, country: null, countryList: [], totalSeasons: null, attention: 'ok', userTags: shared, aliases: [], persianName: null, section: null,
      quality: mergeQuality(list.map((m) => m.quality)), qualityAuto: mergeQuality(list.map((m) => m.qualityAuto)), qualityMarks: {},
      addedOrder: Math.min(...locs.map((x) => x.id)),
      collection: { driveSerial: l.driveSerial, relPath: l.collection, online: l.online, missing: locs.every((x) => x.missing) },
      members: list.map((m) => ({ key: m.key, title: m.title, year: m.year, posterFile: m.posterFile, status: m.status, kind: m.kind })),
    };
  });
}

// Folders that wait for the owner: a group with a member that is a guess or a problem. `entries` = every entry (listEntries output).
// The season folders of one series that has no title yet are one row (they are fixed together by one link).
function folderReviews(entries) {
  const dirOf = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf('/')));
  return collectionGroups(entries.filter((e) => e.kind !== 'collection')).filter((g) => !verified(g)).map(({ l, members }) => {
    const rows = [];
    const bySeries = new Map();
    for (const m of members.values()) {
      const loc = m.locations[0];
      const orphanSeason = m.titleId == null && m.locations.length === 1 && loc.season != null;
      const row = {
        key: m.key, title: m.title, year: m.year, kind: m.kind, section: m.section, status: m.status, attention: m.attention,
        reason: reasonOf(m), posterFile: m.posterFile, titleId: m.titleId, locationIds: m.locations.map((x) => x.id),
        folderName: loc.folderName, seasons: m.titleId == null ? 0 : m.locations.filter((x) => x.season != null).length,
      };
      if (orphanSeason) {
        const sk = `${loc.driveSerial}|${dirOf(loc.relPath)}`;
        const hit = bySeries.get(sk);
        if (hit) { hit.locationIds.push(loc.id); hit.seasons += 1; continue; }
        row.seasons = 1;
        bySeries.set(sk, row);
      }
      rows.push(row);
    }
    // what needs a look first (problem), then guesses, then verified; by title inside each
    const need = (r) => (r.attention === 'problem' ? 0 : r.attention === 'guess' ? 1 : 2);
    rows.sort((a, b) => need(a) - need(b) || collator.compare(a.title, b.title));
    return {
      key: `c:${l.driveSerial}|${l.collection}`, title: l.collection.split('/').pop(), relPath: l.collection, driveSerial: l.driveSerial,
      online: l.online, rows, ok: rows.filter((r) => r.attention === 'ok').length, total: rows.length,
    };
  }).sort((a, b) => collator.compare(a.title, b.title));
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
    folder: e.attention === 'guess' ? (e.locations[0]?.folderName ?? null) : null, // a guess shows the folder it was made from
    attention: e.attention, top250: e.top250 ?? null, genres: e.genreList.slice(0, 2), tags: e.userTags.slice(0, 2), reason: reasonOf(e), badges: badgesOf(e.quality), members: e.members ? e.members.length : 0,
  };
}

module.exports = { listEntries, folderReviews, reasonOf, lightOf, compareTitles, badgesOf };
