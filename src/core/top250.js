'use strict';

// IMDb Top 250 films and Top 250 TV series worked out from IMDb's own free datasets (https://developer.imdb.com/non-commercial-datasets/), not scraped:
// title.ratings.tsv.gz (rating + votes) and title.basics.tsv.gz (title type: feature films, TV series, mini-series). One download feeds both lists.
// IMDb's real list uses a private vote weighting, so this ranking is close to it, not identical.
const zlib = require('node:zlib');
const readline = require('node:readline');
const { Readable } = require('node:stream');
const { ProviderError } = require('./errors.js');

const BASE = 'https://datasets.imdbws.com/';
const MIN_VOTES = 25000; // IMDb's own minimum for the list
const SIZE = 250;

async function openTsv(fetch, name, onBytes) {
  let res;
  try { res = await fetch(BASE + name); } catch (e) { throw new ProviderError('network', `IMDb dataset: ${e.cause?.code || e.message}`); }
  if (!res.ok || !res.body) throw new ProviderError('network', `IMDb dataset: HTTP ${res.status}`);
  const total = Number(res.headers?.get?.('content-length')) || 0;
  let done = 0;
  const src = Readable.fromWeb(res.body);
  const gunzip = zlib.createGunzip();
  src.on('data', (c) => { done += c.length; onBytes?.(done, total); });
  src.on('error', (e) => gunzip.destroy(e));
  gunzip.on('error', () => {}); // the reader below sees the same error
  return src.pipe(gunzip);
}

// one callback per data row (header skipped); a dropped connection or a bad gzip throws a network error
async function eachRow(stream, fn) {
  let header = true;
  try {
    for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      if (header) { header = false; continue; }
      fn(line.split('\t'));
    }
  } catch (e) { throw new ProviderError('network', `IMDb dataset: ${e.cause?.code || e.code || e.message}`); }
}

// IMDb title types of each list: feature films, and TV series (a mini-series counts as a series, like IMDb's Top Rated TV)
const KIND_OF = { movie: 'movie', tvSeries: 'series', tvMiniSeries: 'series' };

// ratings: [{id, rating, votes}] with ≥ MIN_VOTES; kinds: Map id → 'movie' | 'series' → the top `SIZE` of each kind by IMDb's weighted rating
function rankTop(ratings, kinds) {
  const out = [];
  for (const kind of ['movie', 'series']) {
    const pool = ratings.filter((r) => kinds.get(r.id) === kind);
    if (!pool.length) continue;
    const mean = pool.reduce((s, r) => s + r.rating, 0) / pool.length;
    const score = (r) => (r.votes / (r.votes + MIN_VOTES)) * r.rating + (MIN_VOTES / (r.votes + MIN_VOTES)) * mean;
    pool.map((r) => ({ ...r, score: score(r) })).sort((a, b) => b.score - a.score || b.votes - a.votes).slice(0, SIZE)
      .forEach((r, i) => out.push({ imdbId: r.id, rank: i + 1, rating: r.rating, votes: r.votes, kind }));
  }
  return out;
}

async function buildTop250({ fetch, onProgress }) {
  const report = (from, to) => (done, total) => { if (total) onProgress?.({ type: 'top250', percent: Math.min(99, Math.round(from + (done / total) * (to - from))) }); };
  const ratings = [];
  await eachRow(await openTsv(fetch, 'title.ratings.tsv.gz', report(0, 5)), ([id, rating, votes]) => {
    if (Number(votes) >= MIN_VOTES) ratings.push({ id, rating: Number(rating), votes: Number(votes) });
  });
  const wanted = new Set(ratings.map((r) => r.id));
  const kinds = new Map();
  await eachRow(await openTsv(fetch, 'title.basics.tsv.gz', report(5, 100)), ([id, type, , , adult]) => {
    if (KIND_OF[type] && adult !== '1' && wanted.has(id)) kinds.set(id, KIND_OF[type]);
  });
  const list = rankTop(ratings, kinds);
  for (const kind of ['movie', 'series']) if (list.filter((r) => r.kind === kind).length < SIZE) throw new ProviderError('bad_data', `IMDb dataset: too few ${kind} titles`);
  return list;
}

function saveTop250(db, list, at = Date.now()) {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM top250');
    const ins = db.prepare('INSERT INTO top250(imdb_id, rank, rating, votes, updated, kind) VALUES(?,?,?,?,?,?)');
    for (const r of list) ins.run(r.imdbId, r.rank, r.rating, r.votes, at, r.kind);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const rankMap = (db) => new Map(db.prepare('SELECT imdb_id, rank FROM top250').all().map((r) => [r.imdb_id, r.rank]));

function top250Info(db) {
  const r = db.prepare("SELECT COALESCE(SUM(kind = 'movie'), 0) AS films, COALESCE(SUM(kind = 'series'), 0) AS series, MAX(updated) AS updated FROM top250").get();
  return { count: r.films, series: r.series, updated: r.updated ?? null }; // count = films (the first version's field)
}

module.exports = { buildTop250, saveTop250, rankMap, top250Info, rankTop, MIN_VOTES, SIZE };
