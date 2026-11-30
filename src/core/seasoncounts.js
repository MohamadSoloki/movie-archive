'use strict';

// Episodes per season of a series the owner added by hand (or that a scan of its folder found).
// manual = 1: the owner typed or confirmed the number, so a later scan never lowers or replaces it.

const MAX_SEASONS = 60;
const MAX_EPISODES = 9999;

const list = (db, titleId) => db.prepare('SELECT season, episodes, manual FROM season_counts WHERE title_id = ? ORDER BY season').all(titleId)
  .map((r) => ({ season: r.season, episodes: r.episodes, manual: !!r.manual }));

const lastOf = (rows) => rows.reduce((a, r) => (!a || r.season > a.season ? r : a), null);

// rows from a form: [{season, episodes}] -> clean rows (season 1..60, episodes 0..9999; 0 = not known), or null when something is not a number
function clean(rows) {
  if (!Array.isArray(rows)) return null;
  const out = new Map();
  for (const r of rows) {
    const season = Number(r?.season);
    const episodes = r?.episodes === '' || r?.episodes == null ? 0 : Number(r.episodes);
    if (!Number.isInteger(season) || season < 1 || season > MAX_SEASONS || !Number.isInteger(episodes) || episodes < 0 || episodes > MAX_EPISODES) return null;
    out.set(season, { season, episodes, manual: !!r?.manual });
  }
  return [...out.values()].sort((a, b) => a.season - b.season);
}

// The owner's numbers replace everything (a row with manual = true is never changed by a scan); the season count of the title follows.
function replace(db, titleId, rows) {
  db.prepare('DELETE FROM season_counts WHERE title_id = ?').run(titleId);
  const add = db.prepare('INSERT INTO season_counts(title_id, season, episodes, manual) VALUES(?,?,?,?)');
  for (const r of rows) add.run(titleId, r.season, r.episodes, r.manual ? 1 : 0);
  db.prepare('UPDATE titles SET total_seasons = ? WHERE id = ?').run(rows.length || null, titleId);
}

// What a fresh read of the folder found: new seasons are added (so the season count grows), an automatic number may only grow, the owner's numbers stay.
// -> true when something changed
function merge(db, titleId, found) {
  const have = new Map(list(db, titleId).map((r) => [r.season, r]));
  let changed = false;
  const put = db.prepare('INSERT INTO season_counts(title_id, season, episodes, manual) VALUES(?,?,?,0) ON CONFLICT(title_id, season) DO UPDATE SET episodes = excluded.episodes');
  for (const f of found) {
    if (f.episodes < 1) continue; // an empty season folder is not a season that arrived yet
    const old = have.get(f.season);
    if (!old || (!old.manual && f.episodes > old.episodes)) { put.run(titleId, f.season, f.episodes); changed = true; }
  }
  if (changed) {
    const n = db.prepare('SELECT COUNT(*) n FROM season_counts WHERE title_id = ?').get(titleId).n;
    db.prepare('UPDATE titles SET total_seasons = ? WHERE id = ?').run(n || null, titleId);
  }
  return changed;
}

// The owner got episode `number` of the last season: that season has at least that many episodes now.
function reach(db, titleId, number) {
  const rows = list(db, titleId);
  const last = lastOf(rows);
  if (!last) return false;
  if (last.episodes >= number && last.manual) return false;
  db.prepare('UPDATE season_counts SET episodes = ?, manual = 1 WHERE title_id = ? AND season = ?').run(Math.max(last.episodes, number), titleId, last.season);
  return true;
}

module.exports = { list, lastOf, clean, replace, merge, reach, MAX_SEASONS };
