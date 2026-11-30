'use strict';
const nodeFs = require('node:fs');
const path = require('node:path');
const { VIDEO } = require('./scanner.js');
const { episodeRefs } = require('./gaps.js');
const { normalizeFa } = require('./persian.js');

// Reads a series folder: how many seasons it holds and how many episodes each has. Read-only.
// A season folder is named "وحشی 1", "وحشی فصل اول", "Season 2", "S03" or just "2"; its episodes are the video files inside it.

const ORDINALS = { اول: 1, یکم: 1, دوم: 2, سوم: 3, چهارم: 4, پنجم: 5, ششم: 6, هفتم: 7, هشتم: 8, نهم: 9, دهم: 10, یازدهم: 11, دوازدهم: 12 };
const NOT_EPISODE = /(?:^|[\s._()[\]-])(?:sample|trailer|extras?|featurette)(?![A-Za-z\d])/i;
const SKIP_DIR = new Set(['subtitles', 'subs', 'extras', 'sample', 'samples', 'specials', '$recycle.bin', 'system volume information']);

// the season number a folder name claims, or null
function seasonNumber(name) {
  const n = normalizeFa(name).replace(/[_.]+/g, ' ').trim();
  let m = /(?:^|\s)(?:seasons?|s|فصل)\s*(\d{1,2})(?![a-z\d])/i.exec(n); // S01, Season 1, فصل 1
  if (m) return Number(m[1]);
  m = /(?:^|\s)فصل\s*(\S+)/.exec(n); // فصل اول
  if (m && ORDINALS[m[1].replace(/ام$/, '')] !== undefined) return ORDINALS[m[1].replace(/ام$/, '')];
  if (m && ORDINALS[m[1]] !== undefined) return ORDINALS[m[1]];
  m = /(?:^|[\s-])(\d{1,2})$/.exec(n); // "وحشی 2", "2"
  return m ? Number(m[1]) : null;
}

function videosUnder(fsApi, dir, depth = 3) {
  let list;
  try { list = fsApi.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const d of list) {
    if (d.isFile() && VIDEO.has(d.name.split('.').pop().toLowerCase()) && !NOT_EPISODE.test(d.name)) out.push(d.name);
    else if (d.isDirectory() && depth > 0 && !SKIP_DIR.has(d.name.toLowerCase())) out.push(...videosUnder(fsApi, path.join(dir, d.name), depth - 1));
  }
  return out;
}

// the episodes in a list of video names: distinct numbers when every name carries one (two copies of one episode count once), else the number of files
function countEpisodes(names) {
  if (!names.length) return 0;
  const nums = names.map((f) => episodeRefs(f)[0]?.ep);
  return nums.every((x) => x != null) ? new Set(nums).size : names.length;
}

// -> { ok, seasons: [{ season, episodes, folder }] } sorted by season; ok false when the folder cannot be read
function readSeriesFolder(dir, fsApi = nodeFs) {
  let list;
  try { list = fsApi.readdirSync(dir, { withFileTypes: true }); } catch { return { ok: false, seasons: [] }; }
  const found = new Map();
  for (const d of list) {
    if (!d.isDirectory() || SKIP_DIR.has(d.name.toLowerCase())) continue;
    const season = seasonNumber(d.name);
    if (season == null || season < 1) continue;
    const episodes = countEpisodes(videosUnder(fsApi, path.join(dir, d.name)));
    const have = found.get(season);
    if (!have || episodes > have.episodes) found.set(season, { season, episodes, folder: d.name }); // two folders for one season: the fuller one
  }
  if (!found.size) {
    // no season folders: the videos themselves are one season
    const episodes = countEpisodes(videosUnder(fsApi, dir));
    if (episodes) found.set(1, { season: 1, episodes, folder: '' });
  }
  return { ok: true, seasons: [...found.values()].sort((a, b) => a.season - b.season) };
}

module.exports = { readSeriesFolder, seasonNumber, countEpisodes, videosUnder };
