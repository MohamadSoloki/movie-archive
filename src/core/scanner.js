'use strict';
const nodeFs = require('node:fs');
const path = require('node:path');

const DEFAULT_IGNORE = ['$recycle.bin', 'system volume information', 'subtitles', 'subs', 'extras', 'sample', 'specials'];
const DISC = /^(cd|disc|disk)[\s._-]?\d+$/i;
const VIDEO = new Set(['mkv', 'mp4', 'avi', 'mov', 'wmv', 'm4v', 'ts', 'm2ts', 'mpg', 'mpeg', 'flv', 'webm', 'iso', 'vob']);
// "S01", "Season 1", "فصل 1"; a letter or digit after the number rules out names like S1mone
const SEASON = /(?:^|[\s._-])(?:s|seasons?[\s._-]?|فصل[\s._-]?)(\d{1,2})(?![A-Za-z\d])/iu;
// "S01-S10", "Seasons 1-5": one folder holding many seasons
const RANGE = /^\s*[-–~]\s*(?:s|seasons?[\s._-]?)?\d/iu;
const joinRel = (a, b) => (a ? `${a}/${b}` : b);
const YEAR = /(?<!\d)((?:18|19|20)\d{2})(?!\d)/;
const hasYear = (name) => YEAR.test(name);
// files that are not a movie of their own: samples, trailers, episodes, disc parts
const NOT_A_MOVIE = /(?:^|[\s._()[\]-])(?:sample|trailer|extras?|featurette|(?:cd|disc|disk|part|pt)[\s._-]?\d+)(?![A-Za-z\d])|s\d{1,2}[\s._-]?e\d{1,3}|\b\d{1,2}x\d{2}\b/i;
// Episode markers in a file or folder name: E05, EP05, Episode 5, قسمت 5 (S01E05 and 1x05 never reach here, NOT_A_MOVIE drops them).
const EP_WORD = /(?:^|[\s._\-[(])(?:e\d{1,3}|ep\.?[\s._-]?\d{1,3}|episode[\s._-]?\d{1,3}|قسمت[\s._-]?\d{1,3})(?=$|[\s._\-\])])/i;
// a bare number between separators after the show name: "Naruto - 05 - Title", "Naruto - 05"
const EP_BARE = /\s-\s\d{1,3}(?:v\d)?(?=\s|\.|\[|\(|$)/;
// Loose video files that are the episodes of ONE series, not separate films. Two ways to tell:
// (1) most names carry an episode marker (any year in the name is the show's year, not a film's);
// (2) five or more names that differ only by a number and carry no year ("Evangelion - 01.mkv", "Evangelion - 02.mkv"...).
function episodic(files) {
  const bare = files.map((f) => stem(f).replace(/\[[^\]]*\]/g, ' ')); // [Group] and [1920x1080] tags hold numbers that are not the name
  const marked = bare.filter((n) => EP_WORD.test(n) || (!hasYear(n) && EP_BARE.test(n))).length;
  if (marked >= 2 && marked >= bare.length * 0.6) return true;
  if (files.length < 5 || bare.some(hasYear)) return false;
  return new Set(bare.map((n) => n.replace(/\([^)]*\)/g, ' ').replace(/\d+/g, '#').replace(/[\s._-]+/g, ' ').trim().toLowerCase())).size === 1;
}
// a folder that holds one subfolder per episode ("Episode 1", "EP02", "قسمت 3") is a series, not a collection of films
const episodeDirs = (dirs) => dirs.length >= 3 && dirs.filter((n) => EP_WORD.test(n) || /^\d{1,3}$/.test(n)).length >= dirs.length * 0.6;
const isVideo = (d) => d.isFile() && VIDEO.has(d.name.split('.').pop().toLowerCase());
const stem = (file) => file.slice(0, file.lastIndexOf('.'));

function seasonOf(name) {
  const m = SEASON.exec(name);
  if (!m) return null;
  const prefix = name.slice(0, m.index).replace(/[\s._-]+$/, '').trim();
  return { n: m[1], prefix, range: RANGE.test(name.slice(m.index + m[0].length)) };
}

// An IMDb id (tt1234567) written in a .nfo or .url file of a folder: downloads usually carry one, and it is exact.
// Read-only; at most 4 small files per folder. `ls` = the folder's entries.
const IMDB_ID = /(?<![A-Za-z\d])tt\d{7,9}(?!\d)/;
function imdbIdIn(fsApi, abs, ls) {
  if (!ls) return null;
  let tried = 0;
  for (const d of ls) {
    if (!d.isFile() || !/\.(?:nfo|url)$/i.test(d.name) || tried >= 4) continue;
    tried += 1;
    try {
      const file = path.join(abs, d.name);
      if (fsApi.statSync(file).size > 262144) continue;
      const found = IMDB_ID.exec(String(fsApi.readFileSync(file, 'latin1')));
      if (found) return found[0].toLowerCase();
    } catch {
      // an unreadable note is just no hint
    }
  }
  return null;
}

// Directory entries, or null when the directory cannot be read.
function list(fsApi, dir) {
  try {
    return fsApi.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
}

/**
 * Walks the folders under absPath and returns one entry per title folder or season folder.
 * A season folder is never opened. A folder is opened (and is no entry itself) when it holds season
 * folders, is listed in `collections`, or holds only subfolders with no year in its name.
 */
function scanFolder(absPath, relPath, { ignore = [], collections = [], groups = [], fsApi = nodeFs, maxDepth = 8, only = null } = {}) {
  // folders the owner marked as "several titles inside": always opened, never one title, even if the name or the contents say otherwise
  const forced = new Set(groups.map((g) => g.toLowerCase()));
  const skip = new Set([...DEFAULT_IGNORE, ...ignore.map((s) => s.toLowerCase())]);
  const skipped = (name) => skip.has(name.toLowerCase()) || DISC.test(name);
  const top = list(fsApi, absPath);
  if (!top) return { ok: false, entries: [], unreadable: [] };

  const entries = [];
  // folders that exist but could not be read: the sync must not call them missing
  const unreadable = [];

  // collection: the folder that groups the titles around this one, or null
  function walk(abs, rel, name, parentName, depth, collection = null) {
    const ls = list(fsApi, abs);
    if (!ls) { unreadable.push(rel); return; }
    const isEmpty = ls.length === 0;

    const parsed = seasonOf(name);
    const season = parsed && !parsed.range ? parsed : null;
    const shown = parsed?.range ? parsed.prefix || parentName || name : name; // clean show name for a multi-season folder
    if (season) {
      // the series' own note sits in the folder above its seasons; a season folder may hold per-episode notes, so the parent comes first
      const imdbId = imdbIdIn(fsApi, path.dirname(abs), list(fsApi, path.dirname(abs))) || imdbIdIn(fsApi, abs, ls);
      entries.push({ name, relPath: rel, isEmpty, season: season.n, titleName: season.prefix || parentName || name, collection, imdbId });
      return;
    }
    const dirs = ls.filter((d) => d.isDirectory() && !skipped(d.name)).map((d) => d.name);
    const hasVideo = ls.some(isVideo);
    const seasonChild = dirs.some((n) => seasonOf(n) && !seasonOf(n).range);
    // several separate movie files: a year-less folder name, or different years in the file names
    const films = ls.filter((d) => isVideo(d) && !NOT_A_MOVIE.test(d.name)).map((d) => d.name);
    const years = new Set(films.map((f) => YEAR.exec(f)?.[1]).filter(Boolean));
    const split = !seasonChild && films.length >= 2 && !episodic(films) && (!hasYear(name) || years.size >= 2);
    const group = forced.has(rel.toLowerCase());
    const opens = group || (!episodeDirs(dirs) && (seasonChild || split || collections.includes(rel)
      || (!hasVideo && dirs.filter(hasYear).length >= 2)
      || (dirs.length > 0 && !hasVideo && !hasYear(name))));
    if (opens && depth < maxDepth) {
      // a series folder is not a collection: its seasons stay members of the collection around it
      const inner = seasonChild ? collection : rel;
      if (split || (group && films.length > 0 && !episodic(films))) {
        for (const f of films) entries.push({ name: stem(f), relPath: joinRel(rel, f), isEmpty: false, season: null, titleName: stem(f), collection: inner });
      }
      for (const sub of dirs) walk(path.join(abs, sub), joinRel(rel, sub), sub, shown, depth + 1, inner);
      return;
    }
    entries.push({ name, relPath: rel, isEmpty, season: null, titleName: shown, collection, imdbId: imdbIdIn(fsApi, abs, ls) });
  }

  const rootName = path.basename(absPath);
  for (const d of top) {
    if (only && d.name.toLowerCase() !== only.toLowerCase()) continue; // single-folder root
    if (d.isDirectory() && !skipped(d.name)) walk(path.join(absPath, d.name), joinRel(relPath, d.name), d.name, rootName, 1, null);
  }
  return { ok: true, entries, unreadable };
}

module.exports = { scanFolder, VIDEO };
