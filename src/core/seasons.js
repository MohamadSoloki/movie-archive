'use strict';
const nodeFs = require('node:fs');
const path = require('node:path');
const { episodeRefs } = require('./gaps.js');


// every file under a season folder, as paths relative to it with `/` (episodes may sit in subfolders)
function filesUnder(fsApi, dir, rel = '', depth = 3) {
  let list;
  try { list = fsApi.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return null; }
  const out = [];
  for (const d of list) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isFile()) out.push(r);
    else if (d.isDirectory() && depth > 0) out.push(...(filesUnder(fsApi, dir, r, depth - 1) ?? []));
  }
  return out;
}

// The episode numbers a season folder holds, read from file names; null when the folder cannot be read or no name carries a number
// (then only the whole season can be chosen).
function episodesIn(dir, fsApi = nodeFs) {
  const files = filesUnder(fsApi, dir);
  if (!files) return null;
  const eps = [...new Set(files.flatMap((f) => episodeRefs(f).map((r) => r.ep)))].sort((a, b) => a - b);
  return eps.length ? eps : null;
}

// A file belongs to an episode when its path (inside the season folder) names one of the wanted numbers: the subtitle of an episode goes with it.
function episodeFilter(wanted) {
  const set = new Set(wanted);
  return (rel) => episodeRefs(rel).some((r) => set.has(r.ep));
}

module.exports = { episodesIn, episodeFilter, filesUnder };
