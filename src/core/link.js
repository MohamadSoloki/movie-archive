'use strict';

// Works for imdb.com links, omdbapi.com links and a bare id. Never reads an apikey.
function extractImdbId(link) {
  const m = /\btt\d{7,10}\b/.exec(String(link));
  return m ? m[0] : null;
}

// myanimelist.net/anime/1535/Death_Note -> '1535'
function extractMalId(link) {
  const m = /myanimelist\.net\/anime\/(\d{1,7})(?!\d)/i.exec(String(link));
  return m ? m[1] : null;
}

// {imdbId} | {malId} | null; a MyAnimeList link wins when both appear
function parseLink(link) {
  const malId = extractMalId(link);
  if (malId) return { malId };
  const imdbId = extractImdbId(link);
  return imdbId ? { imdbId } : null;
}

module.exports = { extractImdbId, extractMalId, parseLink };
