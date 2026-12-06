'use strict';
const { ProviderError } = require('./errors.js');

const BASE = 'https://www.omdbapi.com/';
const na = (v) => (v == null || v === 'N/A' ? null : v);

function errorFor(message = '') {
  if (/limit/i.test(message)) return new ProviderError('quota', message);
  if (/api key/i.test(message)) return new ProviderError('bad_key', message);
  return new ProviderError('not_found', message);
}

function toInfo(b) {
  return {
    source: 'omdb', imdbId: b.imdbID, malId: null, title: b.Title, year: na(b.Year), type: na(b.Type),
    plot: na(b.Plot), genres: na(b.Genre), rating: na(b.imdbRating), runtime: na(b.Runtime),
    actors: na(b.Actors), posterUrl: na(b.Poster),
    director: na(b.Director), awards: na(b.Awards), rated: na(b.Rated), country: na(b.Country),
    totalSeasons: Number.isInteger(+b.totalSeasons) && +b.totalSeasons > 0 ? +b.totalSeasons : null,
    // a series written "2019–2022" has finished, "2019–" still runs, a bare "2019" ran and ended within that year (a mini-series); a film has no such state
    ended: b.Type === 'series' ? /^\s*\d{4}\s*$|[–—-]\s*\d{4}\s*$/.test(String(b.Year ?? '')) : null,
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createOmdb({ apiKey, fetch = globalThis.fetch, sleep = wait }) {
  // a dropped connection or a non-JSON answer (a busy proxy, a filter hiccup) is tried again twice before it counts as a network error
  async function call(params) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await callOnce(params);
      } catch (e) {
        if (e.kind !== 'network' || attempt >= 2) throw e;
        await sleep(400 * 3 ** attempt);
      }
    }
  }

  async function callOnce(params) {
    const url = new URL(BASE);
    url.searchParams.set('apikey', apiKey);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    let res;
    try {
      res = await fetch(url);
    } catch (e) {
      throw new ProviderError('network', `OMDb: ${e.cause?.code || e.message}`);
    }
    // OMDb reports errors as JSON, sometimes with HTTP 401, so read the body before judging the status
    const text = await res.text().catch(() => '');
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON: a block page, a proxy or an empty answer */ }
    if (body && body.Response === 'False') throw errorFor(body.Error);
    if (!res.ok || !body) {
      // say what came back instead of JSON (a filter's page usually names itself in its <title>), so the owner can tell it from a real outage
      const shown = (/<title[^>]*>([^<]*)/i.exec(text)?.[1] || text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 80);
      throw new ProviderError('network', `OMDb: HTTP ${res.status}${body ? '' : shown ? ` not JSON: ${shown}` : ' empty answer'}`);
    }
    return body;
  }

  async function search(title, year = null) {
    try {
      const body = await call({ s: title, y: year });
      return (body.Search || []).map((r) => ({
        imdbId: r.imdbID, title: r.Title, year: r.Year, type: r.Type, posterUrl: na(r.Poster),
      }));
    } catch (e) {
      if (e.kind !== 'not_found') throw e;
      // a folder year that is off by one would otherwise hide every candidate
      return year ? search(title, null) : [];
    }
  }

  return {
    async byTitle(title, year = null, type = null) {
      return toInfo(await call({ t: title, y: year, type, plot: 'full' }));
    },
    async byId(imdbId) {
      return toInfo(await call({ i: imdbId, plot: 'full' }));
    },
    async season(imdbId, season) {
      const b = await call({ i: imdbId, Season: season });
      return {
        totalSeasons: Number.isInteger(+b.totalSeasons) && +b.totalSeasons > 0 ? +b.totalSeasons : null,
        episodes: (b.Episodes || []).map((e) => ({
          number: Number(e.Episode), name: e.Title, released: na(e.Released), rating: na(e.imdbRating), imdbId: e.imdbID,
        })),
      };
    },
    search,
  };
}

module.exports = { createOmdb };
