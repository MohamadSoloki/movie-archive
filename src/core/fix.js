'use strict';
const { parseLink } = require('./link.js');
const { upsertTitle } = require('./titles.js');
const { searchCached, forgetSeasons } = require('./cache.js');

// target: { titleId }, { locationId } or { locationIds } (the season folders of one series that has no title yet).
// A location that already has a title fixes that whole title. link: an IMDb link or id (OMDb), or a MyAnimeList anime link (Jikan).
async function applyFix(db, target, link, deps) {
  const parsed = parseLink(link);
  if (!parsed) return { ok: false, error: 'invalid_link' };
  const col = parsed.malId ? 'mal_id' : 'imdb_id';
  const extId = parsed.malId ?? parsed.imdbId;

  let info;
  try {
    info = parsed.malId ? await deps.jikan.byId(parsed.malId) : await deps.omdb.byId(parsed.imdbId);
  } catch (e) {
    if (e.kind) return { ok: false, error: e.kind };
    throw e;
  }
  const poster = await deps.savePoster(info.posterUrl, parsed.malId ? `mal${parsed.malId}` : parsed.imdbId);

  const first = target.locationId ?? target.locationIds?.[0] ?? null;
  const loc = first != null ? db.prepare('SELECT title_id FROM locations WHERE id = ?').get(first) : null;
  const oldTitleId = target.titleId ?? loc?.title_id ?? null;
  const locIds = oldTitleId != null
    ? db.prepare('SELECT id FROM locations WHERE title_id = ?').all(oldTitleId).map((r) => r.id)
    : (target.locationIds ?? [target.locationId]);

  db.exec('BEGIN');
  try {
    const taken = db.prepare(`SELECT id FROM titles WHERE ${col} = ?`).get(extId);
    if (!taken && oldTitleId != null) {
      // re-point the existing row at the new id; upsertTitle below then refreshes its fields
      // poster_file is cleared too: the old file belongs to a different movie
      db.prepare(`UPDATE titles SET ${col} = ?, ${parsed.malId ? 'imdb_id' : 'mal_id'} = NULL, poster_file = NULL, total_seasons = NULL WHERE id = ?`).run(extId, oldTitleId);
      db.prepare('DELETE FROM episodes WHERE title_id = ?').run(oldTitleId);
      forgetSeasons(db, oldTitleId);
    }
    const titleId = upsertTitle(db, info, poster);
    const pin = db.prepare("UPDATE locations SET title_id = ?, status = 'matched', pinned = 1, guessed = 0 WHERE id = ?");
    for (const id of locIds) pin.run(titleId, id);
    if (oldTitleId != null && oldTitleId !== titleId
      && !db.prepare('SELECT 1 FROM locations WHERE title_id = ?').get(oldTitleId)) {
      db.prepare('DELETE FROM titles WHERE id = ?').run(oldTitleId);
      db.prepare('DELETE FROM episodes WHERE title_id = ?').run(oldTitleId);
      forgetSeasons(db, oldTitleId);
    }
    db.exec('COMMIT');
    return { ok: true, titleId };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// A typed query (for example an English title for a Persian folder) is searched as typed, with no year.
function getCandidates(db, locationId, deps, query = '') {
  if (query.trim()) return deps.omdb.search(query.trim());
  const loc = db.prepare('SELECT parsed_title, parsed_year FROM locations WHERE id = ?').get(locationId);
  return searchCached(db, deps.omdb, loc.parsed_title, loc.parsed_year);
}

const pickCandidate = (db, locationId, imdbId, deps) => applyFix(db, { locationId }, imdbId, deps);

module.exports = { applyFix, getCandidates, pickCandidate };
