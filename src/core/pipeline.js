'use strict';
const { upsertTitle } = require('./titles.js');
const { searchCached, getCache, putCache } = require('./cache.js');
const { pickConfident } = require('./match.js');
const { runEpisodes } = require('./episodes.js');
const { pool, STOP } = require('./pool.js');

const ARABIC = /\p{Script=Arabic}/u;
const LATIN = /[A-Za-z]/;
const STOPS = new Set(['quota', 'network', 'bad_key']);

// Jikan is a best-effort fallback: its failure must not stop the queue or look like "no internet"
async function animeOrNull(jikan, title, year) {
  try {
    return await jikan.searchAnime(title, year);
  } catch {
    return null;
  }
}

// Titles whose poster download failed earlier. Stops at the first failure: the host is probably unreachable.
async function backfillPosters(db, deps) {
  const rows = db.prepare('SELECT id, imdb_id, mal_id, poster_url FROM titles WHERE poster_file IS NULL AND poster_url IS NOT NULL').all();
  const save = db.prepare('UPDATE titles SET poster_file = ? WHERE id = ?');
  let saved = 0;
  await pool(rows, deps.concurrency ?? 1, async (r) => {
    const file = await deps.savePoster(r.poster_url, r.imdb_id ?? (r.mal_id != null ? `mal${r.mal_id}` : `manual-${r.id}`));
    if (!file) return STOP;
    save.run(file, r.id);
    saved += 1;
    return undefined;
  });
  return saved;
}

const RETRY_MS = 6 * 60 * 60 * 1000;

// The background job (the app calls it every 10 minutes): downloads the posters whose address is stored, then, for titles that have an
// IMDb or MyAnimeList id but never stored an address (older rows), asks the source for it again. At most `limit` such asks per call and
// each title at most once per 6 hours, so a title without any poster (OMDb "N/A") does not use the daily OMDb quota. Returns the number saved.
async function fetchMissingPosters(db, deps, { limit = 5, now = Date.now } = {}) {
  let saved = await backfillPosters(db, deps);
  const rows = db.prepare(`SELECT id, imdb_id, mal_id FROM titles
    WHERE poster_file IS NULL AND poster_url IS NULL AND (imdb_id IS NOT NULL OR mal_id IS NOT NULL) ORDER BY id`).all();
  let asked = 0;
  for (const r of rows) {
    if (asked >= limit) break;
    const stamp = `poster-try:${r.id}`;
    const last = getCache(db, stamp);
    if (last !== undefined && now() - last < RETRY_MS) continue;
    asked += 1;
    putCache(db, stamp, now());
    try {
      const info = r.imdb_id ? await deps.omdb.byId(r.imdb_id) : await deps.jikan.byId(r.mal_id);
      if (!info.posterUrl) continue;
      db.prepare('UPDATE titles SET poster_url = ? WHERE id = ?').run(info.posterUrl, r.id);
      const file = await deps.savePoster(info.posterUrl, r.imdb_id ?? `mal${r.mal_id}`);
      if (file) { db.prepare('UPDATE titles SET poster_file = ? WHERE id = ?').run(file, r.id); saved += 1; }
    } catch (e) {
      if (STOPS.has(e.kind)) break; // no key, no quota or no network: the next call tries again
    }
  }
  return saved;
}

async function resolveLocation(db, id, deps) {
  const loc = db.prepare('SELECT * FROM locations WHERE id = ?').get(id);
  const setStatus = (status, titleId = null) =>
    db.prepare('UPDATE locations SET status = ?, title_id = ? WHERE id = ?').run(status, titleId, id);
  const t = loc.parsed_title || '';

  // another location already matched the same title: no request needed
  const twin = db.prepare(`SELECT title_id FROM locations WHERE id != ? AND status = 'matched' AND title_id IS NOT NULL
    AND lower(parsed_title) = lower(?) AND parsed_year IS ? AND (season IS NULL) = (? IS NULL)`).get(id, t, loc.parsed_year, loc.season);
  if (twin) { setStatus('matched', twin.title_id); return 'matched'; }

  // an IMDb id written in a note file of the folder is exact: no title guessing, and a Persian-only name does not matter.
  // A season folder needs a series, never an episode id.
  if (loc.imdb_hint) {
    try {
      const hinted = await deps.omdb.byId(loc.imdb_hint);
      if (hinted.type === 'series' || (hinted.type === 'movie' && !loc.season)) {
        const poster = await deps.savePoster(hinted.posterUrl, hinted.imdbId);
        setStatus('matched', upsertTitle(db, hinted, poster));
        db.prepare('UPDATE locations SET guessed = 0 WHERE id = ?').run(id);
        return 'matched';
      }
    } catch (e) {
      if (STOPS.has(e.kind)) { if (deps.stopInfo) deps.stopInfo.detail ??= e.message; return e.kind; } // stays pending, retried on the next run
      if (e.kind !== 'not_found') throw e;
    }
  }

  // OMDb and Jikan only know English titles
  if (ARABIC.test(t) && !LATIN.test(t)) { setStatus('review'); return 'review'; }

  try {
    let info;
    try {
      info = await deps.omdb.byTitle(t, loc.parsed_year, loc.season ? 'series' : null);
    } catch (e) {
      if (e.kind !== 'not_found') throw e;
      const candidates = await searchCached(db, deps.omdb, t, loc.parsed_year);
      if (candidates.length) {
        const pick = pickConfident({ title: t, year: loc.parsed_year, season: loc.season }, candidates);
        if (!pick) { setStatus('review'); return 'review'; }
        try {
          info = await deps.omdb.byId(pick.imdbId);
        } catch (e2) {
          if (e2.kind !== 'not_found') throw e2;
          setStatus('review');
          return 'review';
        }
        db.prepare('UPDATE locations SET guessed = 1 WHERE id = ?').run(id);
      } else {
        info = await animeOrNull(deps.jikan, t, loc.parsed_year);
        if (!info) { setStatus('review'); return 'review'; }
      }
    }
    const poster = await deps.savePoster(info.posterUrl, info.imdbId ?? `mal${info.malId}`);
    setStatus('matched', upsertTitle(db, info, poster));
    return 'matched';
  } catch (e) {
    if (STOPS.has(e.kind)) { if (deps.stopInfo) deps.stopInfo.detail ??= e.message; return e.kind; } // stays pending, retried on the next run
    throw e;
  }
}

async function runQueue(db, deps, onProgress) {
  await backfillPosters(db, deps);
  const ids = db.prepare("SELECT id FROM locations WHERE status = 'pending' AND missing = 0 ORDER BY id").all().map((r) => r.id);
  let processed = 0;
  let stoppedBy = null;
  const stopInfo = {}; // why the queue stopped (the provider's own error text), shown to the owner
  // two folders of one film running together would ask twice: the second waits for the first, then finds it as a twin
  const inflight = new Map();
  const keyOf = (id) => {
    const l = db.prepare('SELECT parsed_title t, parsed_year y, season s FROM locations WHERE id = ?').get(id);
    return `${(l.t || '').toLowerCase()}|${l.y ?? ''}|${l.s == null ? '' : 's'}`;
  };
  const run = async (id) => {
    const key = keyOf(id);
    const prior = inflight.get(key);
    if (prior) await prior.catch(() => {});
    const p = resolveLocation(db, id, { ...deps, stopInfo });
    inflight.set(key, p);
    try {
      return await p;
    } finally {
      if (inflight.get(key) === p) inflight.delete(key);
    }
  };
  await pool(ids, deps.concurrency ?? 1, async (id) => {
    const r = await run(id);
    if (STOPS.has(r)) { stoppedBy ??= r; return STOP; }
    processed += 1;
    if (onProgress) onProgress({ processed, remaining: ids.length - processed });
    return undefined;
  });
  const eps = stoppedBy ? { fetched: 0, stoppedBy } : await runEpisodes(db, deps);
  return { processed, remaining: ids.length - processed, stoppedBy: stoppedBy ?? eps.stoppedBy, episodes: eps.fetched, detail: stopInfo.detail ?? eps.detail };
}

module.exports = { resolveLocation, runQueue, fetchMissingPosters };
