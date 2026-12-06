'use strict';
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { genreLabel } = require('./renderer/i18n.js');
const { getSetting, setSetting } = require('./core/db.js');
const { listDrivesHere: defaultListDrives, refreshDrives, toDriveRel, listRemovableHere: defaultListRemovable, ejectDrive: defaultEject } = require('./core/drives.js');
const { scanFolder, VIDEO } = require('./core/scanner.js');
const { syncScan } = require('./core/sync.js');
const { createOmdb } = require('./core/omdb.js');
const { createJikan } = require('./core/jikan.js');
const { savePoster } = require('./core/posters.js');
const { runQueue, fetchMissingPosters } = require('./core/pipeline.js');
const { focusFolderWindow } = require('./core/explorer.js');
const { buildTop250, saveTop250, top250Info } = require('./core/top250.js');
const fs = require('node:fs');
const fix = require('./core/fix.js');
const { createTranslator, translateCached, readTranslation, pretranslate } = require('./core/translate.js');
const { forgetSeasons, getCache, putCache, cached } = require('./core/cache.js');
const { createSearch } = require('./core/search.js');
const { lightOf, badgesOf } = require('./core/library.js');
const { createCatalogServer } = require('./core/catalog-server.js');
const { createCatalogCode, rotationMinutes } = require('./core/catalog-code.js');
const { catalogDetail } = require('./core/catalog-details.js');
const { createRenderTunnel } = require('./core/render-tunnel.js');
const tags = require('./core/tags.js');
const transfer = require('./core/transfer.js');
const { createCalendar, isEnded } = require('./core/calendar.js');
const copies = require('./core/copies.js');
const { verifyFiles } = require('./core/verify.js');
const { createRate } = require('./core/rate.js');
const { similarTo } = require('./core/similar.js');
const playlists = require('./core/playlists.js');
const { relatedTo, relatedMap, franchiseKey } = require('./core/related');
const { seriesGaps } = require('./core/gaps.js');
const { catalogByGenre, duplicates } = require('./core/reports.js');
const { exportData, importData } = require('./core/backup.js');
const orders = require('./core/orders.js');
const { normalizeFa } = require('./core/persian.js');
const { diffWish, saveWish, unchangedReceipt } = require('./core/lists.js');
const { episodesIn, episodeFilter } = require('./core/seasons.js');
const { readSeriesFolder, countEpisodes, videosUnder } = require('./core/series-folder.js');
const seasonCounts = require('./core/seasoncounts.js');
const { askGuide, LIMIT: GUIDE_LIMIT } = require('./core/guide.js');
const chats = require('./core/chats.js');
const { extractMalId, parseLink } = require('./core/link.js');
const { ProviderError } = require('./core/errors.js');
// IPv4 addresses of this computer, best first: what a phone on the same Wi-Fi is most likely to reach.
// Link-local (169.254.x) is dropped; VPN / virtual adapters (Hyper-V, WSL, VirtualBox, Docker, Tailscale...) go last.
const VIRTUAL_NIC = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|veth|br-|tailscale|zerotier|vpn|tun|tap|loopback|bluetooth/i;
function lanRank(name, address) {
  const [a, b] = address.split('.').map(Number);
  let rank = a === 192 && b === 168 ? 0 : a === 10 ? 1 : a === 172 && b >= 16 && b <= 31 ? 2 : 3;
  if (VIRTUAL_NIC.test(name)) rank += 10;
  else if (/wi-?fi|wlan|wireless|ethernet|^en\d|^eth/i.test(name)) rank -= 0.5;
  return rank;
}
function lanCandidates(interfaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const i of list ?? []) {
      if (i.family !== 'IPv4' || i.internal || i.address.startsWith('169.254.')) continue;
      found.push({ address: i.address, name, rank: lanRank(name, i.address) });
    }
  }
  return found.sort((x, y) => x.rank - y.rank).map(({ address, name }) => ({ address, name }));
}
function defaultLanAddress() {
  return lanCandidates()[0]?.address ?? '127.0.0.1';
}
const defaultQr = (text) => require('qrcode').toDataURL(text, { margin: 1, width: 240 });

const WISH_LIMIT = 300;
// words of a folder name that say how the copy is, not what the film is called
const NOT_A_NAME = new Set(['دوبله', 'فارسی', 'زیرنویس', 'چسبیده', 'فصل', 'قسمت', 'دو', 'زبانه', 'کامل', 'سریال', 'فیلم']);
// Persian film names kept in folder names, so a customer typing the Persian name finds a film OMDb knows in English
function persianNames(e) {
  const out = new Set();
  for (const l of e.locations) {
    for (const m of l.folderName.matchAll(/[\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+)*/g)) {
      const words = m[0].split(/\s+/).filter((w) => !NOT_A_NAME.has(w));
      if (words.length) out.add(words.join(' '));
    }
  }
  return [...out];
}

// what the phone page gets for one film: names, genres and ratings only; nothing about folders or drives
function catalogRow(e, lang) {
  const seasons = new Set(e.locations.filter((l) => !l.missing && l.season).map((l) => String(l.season))).size || (e.seasonCounts?.length ?? 0);
  const na = (v) => (v && v !== 'N/A' ? v : null);
  return {
    k: e.key, t: e.title, f: e.persianName ?? null, y: e.year ?? null, g: e.genreList.map((g) => genreLabel(lang, g)), r: na(e.rating), b: badgesOf(e.quality),
    a: [...e.aliases, ...persianNames(e), ...[na(e.director), na(e.actors)].filter(Boolean)], p: !!e.posterFile,
    kd: e.section ?? (e.kind === 'other' ? 'anime' : e.kind), s: e.kind === 'series' ? seasons : 0, o: e.addedOrder, d: na(e.director), tp: e.top250 ?? null,
  };
}

// "The Batman!" and "the batman" are the same name
const nameKey = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const SETTING_KEYS = ['language', 'omdbKey', 'aiBaseUrl', 'aiKey', 'aiModel', 'patterns', 'ignore', 'collections', 'translateEmail', 'autoTranslate', 'priceMovie', 'priceSeason', 'priceEpisode', 'shopName', 'copyFolderName', 'phoneCatalog', 'phoneInternet', 'catalogPort', 'catalogCodeEnabled', 'catalogCodeMinutes'];
const PRICE_KEYS = ['priceMovie', 'priceSeason', 'priceEpisode'];
const RECENT_COPY_MS = 30 * 60 * 1000;

function createApi({
  db, userDataDir, fetch = globalThis.fetch, listDrives = defaultListDrives, listRemovable = defaultListRemovable, eject = defaultEject,
  openPath = async () => '', openExternal = async () => {}, focusFolder = focusFolderWindow,
  updater = { check: async () => ({ state: 'dev' }), download: async () => ({ state: 'dev' }), install() {} },
  concurrency = 5, translatePause = 700, now = () => Date.now(), clock = () => Date.now(), version = '',
  qr = defaultQr, lanAddress = defaultLanAddress, tunnel = createRenderTunnel(),
  freeSpace = (dir) => { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; } },
}) {
  const search = createSearch(db);
  const calendar = createCalendar(db);
  const postersDir = path.join(userDataDir, 'posters');
  const jikan = createJikan({ fetch, minGap: 350 });
  const key = () => getSetting(db, 'omdbKey');
  const deps = () => ({
    omdb: createOmdb({ apiKey: key(), fetch }),
    jikan,
    savePoster: (url, k) => savePoster(url, postersDir, k, fetch),
    concurrency,
  });
  let queueRunning = false; // the matching queue and the poster job never run together
  let postersBusy = false;
  let top250Busy = false;
  const pendingCount = () => db.prepare("SELECT COUNT(*) c FROM locations WHERE status = 'pending' AND missing = 0").get().c;

  // is this folder (drive + relative path) inside an archive folder, or itself a single archive folder?
  function isCovered(roots, hit) {
    const low = hit.relPath.toLowerCase();
    return roots.some((r) => r.drive_serial === hit.serial && (r.single
      ? r.rel_path.toLowerCase() === low
      : !r.rel_path || low === r.rel_path.toLowerCase() || low.startsWith(`${r.rel_path.toLowerCase()}/`)));
  }
  const under = (rel, base) => { const a = rel.toLowerCase(); const b = base.toLowerCase(); return !b || a === b || a.startsWith(`${b}/`); };
  // locations the owner removed from the archive ("hidden") under a folder come back; `only` = just these exact paths (a dropped video file)
  function restoreHiddenUnder(serial, rel, only = null) {
    const exact = only?.map((x) => x.toLowerCase());
    let n = 0;
    for (const l of db.prepare('SELECT id, rel_path FROM locations WHERE drive_serial = ? AND hidden = 1').all(serial)) {
      if (exact ? exact.includes(l.rel_path.toLowerCase()) : under(l.rel_path, rel)) { db.prepare('UPDATE locations SET hidden = 0 WHERE id = ?').run(l.id); n += 1; }
    }
    return n;
  }
  const countShownUnder = (serial, rel) => db.prepare('SELECT rel_path FROM locations WHERE drive_serial = ? AND hidden = 0 AND missing = 0').all(serial).filter((l) => under(l.rel_path, rel)).length;

  async function getDrives() {
    try {
      refreshDrives(db, await listDrives());
    } catch {
      // drive listing failed: keep the last known online state rather than marking everything offline
    }
    return db.prepare('SELECT serial, label, root, online FROM drives ORDER BY label').all()
      .map((d) => ({ ...d, online: !!d.online }));
  }

  // Opens a stored folder in the file manager. A file (one film inside a collection folder) opens the folder that holds it.
  const opening = new Map(); // folder path → the open in progress
  async function openRel(serial, relPath) {
    const d = db.prepare('SELECT root, online FROM drives WHERE serial = ?').get(serial);
    // the stored online flag can be stale: the drive may have been unplugged since the last refresh
    if (!d || !d.online || !fs.existsSync(d.root)) return { ok: false, error: 'offline' };
    let abs = path.join(d.root, relPath);
    if (!fs.existsSync(abs)) return { ok: false, error: 'missing' };
    if (fs.statSync(abs).isFile()) abs = path.dirname(abs);
    // one window per folder (owner request 2026-12-06): a folder Explorer already shows is brought to the front instead of opened again;
    // clicks that arrive while the same folder is still being opened share that one answer
    if (opening.has(abs)) return opening.get(abs);
    const job = (async () => {
      if (await focusFolder(abs)) return { ok: true };
      // shell.openPath answers with an error text, or '' on success
      return (await openPath(abs)) ? { ok: false, error: 'missing' } : { ok: true };
    })();
    opening.set(abs, job);
    try { return await job; } finally { opening.delete(abs); }
  }

  async function fixLocation(target, link) {
    if (!key() && !extractMalId(link)) return { ok: false, error: 'bad_key' }; // a MyAnimeList link needs no OMDb key
    const r = await fix.applyFix(db, target, link, deps());
    search.invalidate();
    return r;
  }

  // ---- copy list: copy-only, sources are read, the target is always outside the archive folders ----

  let transferAbort = null;
  let translating = null;
  const sanitize = (text) => String(text).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || '_';

  const priceSettings = () => ({ priceMovie: getSetting(db, 'priceMovie'), priceSeason: getSetting(db, 'priceSeason'), priceEpisode: getSetting(db, 'priceEpisode') });

  // How a title is told apart across rescans and fixes: imdb id, MyAnimeList id, or its name and year
  function refOfEntry(e) {
    if (e.imdbId) return e.imdbId;
    const mal = e.titleId != null ? db.prepare('SELECT mal_id FROM titles WHERE id = ?').get(e.titleId)?.mal_id : null;
    return mal ? `mal:${mal}` : `n:${orders.nameKey(e.title)}|${e.year ?? ''}`;
  }

  // the titles one finished copy job handed over: a collection folder hands over each film in it
  function itemsOfJob(j) {
    const e = search.find(j.key);
    if (!e) return [];
    const item = (x, detail) => ({ ref: refOfEntry(x), title: x.title, year: x.year, kind: x.kind, detail });
    if (e.kind === 'collection') return e.members.map((m) => search.find(m.key)).filter(Boolean).map((x) => item(x, ''));
    return [item(e, j.season != null ? path.basename(j.src) + (j.only ? ` (E${j.only.join(',')})` : '') : '')];
  }

  // What the customer chose of a series: { seasons: [1, 2], episodes: { 3: [1, 2, 5] } }. No choice = everything.
  // Returns the locations to copy, each with `only` (episode numbers) when just some episodes of that season are wanted.
  const cleanPick = (p) => {
    const nums = (a) => [...new Set((Array.isArray(a) ? a : []).filter((n) => Number.isInteger(n) && n > 0 && n < 10000))].slice(0, 1000);
    const episodes = {};
    for (const [s, list] of Object.entries(p?.episodes && typeof p.episodes === 'object' ? p.episodes : {})) if (/^\d{1,4}$/.test(s) && nums(list).length) episodes[Number(s)] = nums(list);
    return { seasons: nums(p?.seasons), episodes };
  };
  function chosenLocations(e, picks, destDrive, rootOf) {
    const { picks: locs, reason } = transfer.pickLocations(e.locations, destDrive);
    const sel = picks?.[e.key] ? cleanPick(picks[e.key]) : null;
    if (!sel) return { chosen: locs.map((l) => ({ l, only: null })), reason };
    const chosen = [];
    for (const l of locs) {
      if (l.season == null) { chosen.push({ l, only: null }); continue; }
      const n = Number(l.season);
      if (sel.seasons.includes(n)) { chosen.push({ l, only: null }); continue; }
      if (!sel.episodes[n]) continue;
      const have = rootOf.has(l.driveSerial) ? episodesIn(path.join(rootOf.get(l.driveSerial), l.relPath)) : null;
      const only = have ? sel.episodes[n].filter((x) => have.includes(x)) : [];
      if (only.length) chosen.push({ l, only });
    }
    return { chosen, reason };
  }

  async function planTransfer({ keys = [], destDir, name, skipSpaceCheck = false, picks = null }) {
    const folder = transfer.cleanName(name);
    if (!folder) return { ok: false, error: 'bad_name' };
    if (!destDir || !fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) return { ok: false, error: 'bad_dest' };
    const target = path.join(destDir, folder);
    const drives = await getDrives();
    search.invalidate(); // online flags may have just changed
    const rootOf = new Map(drives.map((d) => [d.serial, d.root]));
    for (const r of db.prepare('SELECT drive_serial, rel_path FROM roots').all()) {
      const root = rootOf.get(r.drive_serial);
      if (root && transfer.isInside(path.join(root, r.rel_path), target)) return { ok: false, error: 'inside_archive' };
    }
    const destDrive = drives.find((d) => transfer.isInside(d.root, destDir))?.serial;
    const jobs = [];
    const skipped = [];
    const used = new Set();
    for (const key of keys) {
      const e = search.find(key);
      if (!e) continue;
      if (e.kind === 'collection') { // the whole folder, as one item
        const c = e.collection;
        const src = rootOf.has(c.driveSerial) ? path.join(rootOf.get(c.driveSerial), c.relPath) : null;
        if (!c.online || !src) { skipped.push({ key, title: e.title, reason: 'offline' }); continue; }
        if (c.missing || !fs.existsSync(src)) { skipped.push({ key, title: e.title, reason: 'missing' }); continue; }
        if (transfer.isInside(src, target)) { skipped.push({ key, title: e.title, reason: 'dest_inside_source' }); continue; }
        let rel = path.basename(c.relPath);
        for (let n = 2; used.has(rel.toLowerCase()); n += 1) rel = `${rel.replace(/ \(\d+\)$/, '')} (${n})`;
        used.add(rel.toLowerCase());
        jobs.push({ key, title: e.title, locationId: null, season: null, driveSerial: c.driveSerial, srcRoot: rootOf.get(c.driveSerial), src, dest: path.join(target, rel), bytes: transfer.treeSize(src) });
        continue;
      }
      const { chosen, reason } = chosenLocations(e, picks, destDrive, rootOf);
      if (!chosen.length) { skipped.push({ key, title: e.title, reason: reason ?? 'no_episodes' }); continue; } // a choice nothing on disk matches is said, not dropped
      for (const { l, only } of chosen) {
        const src = path.join(rootOf.get(l.driveSerial), l.relPath);
        if (!fs.existsSync(src)) { skipped.push({ key, title: e.title, reason: 'missing' }); continue; }
        if (transfer.isInside(src, target)) { skipped.push({ key, title: e.title, reason: 'dest_inside_source' }); continue; }
        let rel = l.season == null ? path.basename(l.relPath) : path.join(sanitize(e.title), path.basename(l.relPath));
        for (let n = 2; used.has(rel.toLowerCase()); n += 1) rel = `${rel.replace(/ \(\d+\)$/, '')} (${n})`;
        used.add(rel.toLowerCase());
        jobs.push({ key, title: e.title, locationId: l.id, season: l.season ?? null, driveSerial: l.driveSerial, srcRoot: rootOf.get(l.driveSerial), src, dest: path.join(target, rel),
          bytes: transfer.treeSize(src, only ? episodeFilter(only) : undefined), ...(only ? { only, episodes: only.length } : {}) });
      }
    }
    if (!jobs.length && !skipped.length) return { ok: false, error: 'nothing' };
    // a film that lies inside a collection folder in the same list is already part of that copy
    for (let i = jobs.length - 1; i >= 0; i -= 1) {
      if (jobs.some((o, j) => j !== i && o.src !== jobs[i].src && transfer.isInside(o.src, jobs[i].src))) jobs.splice(i, 1);
    }
    jobs.sort((a, b) => a.driveSerial.localeCompare(b.driveSerial)); // read one disk at a time, front to back
    const bytes = jobs.reduce((n, j) => n + j.bytes, 0);
    const free = freeSpace(destDir);
    if (!skipSpaceCheck && bytes > free) return { ok: false, error: 'no_space', needed: bytes, free };
    return { ok: true, target, jobs, skipped, bytes, free, price: orders.priceOf(jobs, priceSettings()) };
  }

  // remove the empty folders left under `dir` (children first), then `dir` itself and its empty parents up to, not including, `stop`
  function pruneEmpty(dir, stop) {
    const walk = (d) => {
      let names;
      try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const n of names) {
        if (!n.isDirectory()) continue;
        walk(path.join(d, n.name));
        try { fs.rmdirSync(path.join(d, n.name)); } catch { /* not empty */ }
      }
    };
    walk(dir);
    for (let d = dir; d.length > stop.length; d = path.dirname(d)) { try { fs.rmdirSync(d); } catch { break; } }
  }

  let liveTransfer = null; // the running copy's list, see updateTransfer

  // Copy, verify and repair share one slot: only one of them runs at a time, and cancelTransfer stops whichever it is.
  async function exclusive(run) {
    if (transferAbort) return { ok: false, error: 'busy' };
    const ac = new AbortController();
    transferAbort = ac; // taken before the first await, so a second call sees it
    try {
      return await run(ac);
    } finally {
      transferAbort = null;
    }
  }

  // the drive a folder lives on, the key of the speed memory
  const driveOf = (dir) => path.parse(path.resolve(dir)).root.toLowerCase();

  const startTransfer = (request, onProgress = () => {}) => exclusive((ac) => runTransfer(request, onProgress, ac));

  async function runTransfer(request, onProgress, ac) {
    const plan = await planTransfer(request);
    if (!plan.ok) return plan;
    if (!plan.jobs.length) return { ok: false, error: 'nothing' };
    const result = { ok: true, done: 0, failed: [], skipped: plan.skipped, cancelled: false, bytes: 0 };
    const manifest = [];
    const okJobs = [];
    let copiedAny = false;
    let doneBytes = 0;
    let last = 0;
    const rate = createRate();
    const startedAt = clock();
    // The list of jobs can change while the copy runs (updateTransfer): `queue` is what is still to do, `current` the one being copied.
    const queue = plan.jobs.slice();
    const doneKeys = new Set();
    let totalBytes = plan.bytes;
    let finished = 0;
    let current = null;
    let currentDone = 0; // bytes written for the film being copied now
    const pending = new Set();
    const emit = (index, title, force) => {
      const at = clock();
      if (!force && at - last < 250) return;
      last = at;
      onProgress({ type: 'copy', index, total: finished + queue.length + (current ? 1 : 0), title, doneBytes, totalBytes, fileDone: current ? currentDone : 0, fileTotal: current ? current.job.bytes : 0, ...rate.sample(at, doneBytes, totalBytes) });
    };
    liveTransfer = {
      request,
      remove(keys) {
        const gone = new Set(keys);
        let removed = 0;
        const kept = [];
        for (let i = queue.length - 1; i >= 0; i -= 1) {
          if (gone.has(queue[i].key)) { totalBytes -= queue[i].bytes; queue.splice(i, 1); removed += 1; }
        }
        if (current && gone.has(current.job.key)) { current.stop.abort(); current.removed = true; removed += 1; }
        for (const k of gone) if (doneKeys.has(k)) kept.push(k);
        return { removed, kept };
      },
      async add(keys, picks = null) {
        const have = new Set([...doneKeys, ...queue.map((j) => j.key), ...(current ? [current.job.key] : [])]);
        const fresh = keys.filter((k) => !have.has(k));
        // planned together with the films already in this copy, so folder names are chosen the same way and never collide
        const planned = await planTransfer({ ...request, keys: [...have, ...fresh], picks: { ...request.picks, ...picks }, skipSpaceCheck: true });
        if (!planned.ok) return 0;
        const jobs = planned.jobs.filter((j) => fresh.includes(j.key));
        queue.push(...jobs);
        totalBytes += jobs.reduce((n, j) => n + j.bytes, 0);
        return new Set(jobs.map((j) => j.key)).size;
      },
      track(promise) { pending.add(promise); promise.finally(() => pending.delete(promise)).catch(() => {}); return promise; },
    };
    fs.mkdirSync(plan.target, { recursive: true });
    for (;;) {
      if (!queue.length) {
        if (!pending.size) break;
        await Promise.allSettled([...pending]); // an update that is still being planned may add films
        continue;
      }
      const j = queue.shift();
      if (ac.signal.aborted) break;
      const stop = new AbortController();
      const onAbort = () => stop.abort();
      ac.signal.addEventListener('abort', onAbort);
      current = { job: j, stop, removed: false };
      currentDone = 0;
      const i = finished;
      emit(i, j.title, true);
      let copiedHere = 0;
      try {
        const r = await transfer.copyTree(j.src, j.dest, { signal: stop.signal, filter: j.only ? episodeFilter(j.only) : undefined, onBytes: (n) => { doneBytes += n; copiedHere += n; currentDone = copiedHere; emit(i, j.title, false); } });
        if (current.removed) { // taken off the list while it was being copied: what this job wrote is taken away again
          for (const f of r.files) fs.rmSync(f.dest, { force: true });
          doneBytes -= copiedHere;
          totalBytes -= j.bytes;
          pruneEmpty(j.dest, plan.target);
          continue;
        }
        for (const f of r.files) {
          manifest.push({ rel: path.relative(plan.target, f.dest).split(path.sep).join('/'), size: f.size, sha: f.sha, title: j.title,
            driveSerial: j.driveSerial, srcRel: path.relative(j.srcRoot, f.src).split(path.sep).join('/') });
        }
        if (r.cancelled) break;
        copiedAny ||= r.copied > 0;
        result.done += 1;
        finished += 1;
        doneKeys.add(j.key);
        okJobs.push(j);
      } catch (e) {
        result.failed.push({ key: j.key, title: j.title, error: e.code || 'error' });
        finished += 1;
      } finally {
        ac.signal.removeEventListener('abort', onAbort);
        current = null;
      }
    }
    liveTransfer = null;
    result.cancelled = ac.signal.aborted;
    result.bytes = doneBytes;
    const seconds = (clock() - startedAt) / 1000;
    if (!result.cancelled && doneBytes > 0 && seconds > 0) {
      setSetting(db, 'copySpeeds', { ...getSetting(db, 'copySpeeds'), [driveOf(plan.target)]: Math.round(doneBytes / seconds) });
    }
    onProgress({ type: 'copy', index: finished, total: finished, title: '', doneBytes, totalBytes, ...rate.sample(clock(), doneBytes, totalBytes) });
    if (okJobs.length) {
      const price = orders.priceOf(okJobs, priceSettings());
      result.price = price;
      result.orderId = orders.recordOrder(db, { customer: request.customer, phone: request.phone, note: request.note,
        items: okJobs.flatMap(itemsOfJob), bytes: doneBytes, price: price ? price.total : null,
        paid: paidOf(request.paid), source: request.source }, now());
    }
    if (manifest.length) {
      const id = copies.saveCopy(db, { name: path.basename(plan.target), target: plan.target, files: manifest }, now());
      result.copyId = id;
      if (!result.cancelled) {
        result.verify = await checkAndFix(id, ac, onProgress);
        if (!result.verify.cancelled && result.verify.state === 'ok' && (copiedAny || result.verify.repaired > 0)) {
          copies.markSuccessful(db, id, now());
        }
      }
    }
    return result;
  }

  // ---- checking copies ----

  const copyRow = (id) => copies.listCopies(db).find((c) => c.id === id);
  const itemsOf = (c, files) => files.map((f) => ({ ...f, dest: copies.destOf(c.target, f.rel) }));

  function progressFor(onProgress, phase, total) {
    let last = 0;
    let doneBytes = 0;
    return {
      onFile: (index, n, f) => { last = 0; onProgress({ type: 'verify', phase, index, total: n, title: f.title, doneBytes, totalBytes: total }); },
      onBytes: (n) => {
        doneBytes += n;
        const t = Date.now();
        if (t - last >= 250) { last = t; onProgress({ type: 'verify', phase, index: -1, total: 0, title: '', doneBytes, totalBytes: total }); }
      },
    };
  }

  // Checks the copy and stores the verdict. Returns the raw problems too so a repair can start from them.
  async function checkCopy(c, { deep, signal, onProgress }) {
    const files = copies.copyFiles(db, c.id);
    const items = itemsOf(c, files);
    const r = await verifyFiles(items, { deep, signal, ...progressFor(onProgress, 'check', deep ? c.bytes : 0) });
    return { files, items, problems: r.problems, cancelled: r.cancelled };
  }

  // Copies each broken file again from its source. A damaged file is replaced only once its source is known to be readable.
  async function repairFiles(c, files, problems, { signal, onProgress }) {
    const drives = await getDrives();
    const rootOf = new Map(drives.filter((d) => d.online).map((d) => [d.serial, d.root]));
    const bad = new Set(problems.map((p) => p.dest));
    const failed = [];
    const fixed = [];
    const todo = files.filter((f) => bad.has(copies.destOf(c.target, f.rel)));
    const total = todo.reduce((n, f) => n + f.size, 0);
    const prog = progressFor(onProgress, 'repair', total);
    for (const [i, f] of todo.entries()) {
      if (signal.aborted) break;
      const dest = copies.destOf(c.target, f.rel);
      if (f.rel.split('/').includes('..') || !transfer.isInside(c.target, dest) || path.resolve(dest) === path.resolve(c.target)) { failed.push({ title: f.title, rel: f.rel, reason: 'bad_path' }); continue; }
      const root = rootOf.get(f.driveSerial);
      if (!root) { failed.push({ title: f.title, rel: f.rel, reason: 'offline' }); continue; }
      const src = path.join(root, ...f.srcRel.split('/'));
      if (!fs.existsSync(src)) { failed.push({ title: f.title, rel: f.rel, reason: 'source_missing' }); continue; }
      prog.onFile(i, todo.length, f);
      fs.rmSync(dest, { force: true });
      try {
        const r = await transfer.copyTree(src, dest, { signal, onBytes: prog.onBytes });
        if (r.cancelled) break;
        const got = r.files[0];
        db.prepare('UPDATE copy_files SET size = ?, sha = ? WHERE copy_id = ? AND rel = ?').run(got.size, got.sha, c.id, f.rel);
        fixed.push({ ...f, size: got.size, sha: got.sha });
      } catch (e) {
        failed.push({ title: f.title, rel: f.rel, reason: e.code || 'error' });
      }
    }
    return { fixed, failed };
  }

  // Deep check; whatever is wrong is copied again once, and only the repaired files are read again.
  async function checkAndFix(id, ac, onProgress) {
    const c = copyRow(id);
    const first = await checkCopy(c, { deep: true, signal: ac.signal, onProgress });
    if (first.cancelled) return { state: null, cancelled: true, checked: 0, problems: [], repaired: 0, failed: [] };
    let remaining = first.problems.map((p) => ({ ...p }));
    let repaired = 0;
    let failed = [];
    if (first.problems.length) {
      const fx = await repairFiles(c, first.files, first.problems, { signal: ac.signal, onProgress });
      failed = fx.failed;
      const again = await verifyFiles(itemsOf(c, fx.fixed), { deep: true, signal: ac.signal });
      repaired = fx.fixed.length - again.problems.length;
      const stillBad = new Set([...again.problems.map((p) => p.dest), ...first.files.filter((f) => failed.some((x) => x.rel === f.rel)).map((f) => copies.destOf(c.target, f.rel))]);
      remaining = first.problems.filter((p) => stillBad.has(p.dest)).map((p) => (again.problems.find((a) => a.dest === p.dest) || p));
    }
    const state = remaining.length ? 'problem' : 'ok';
    copies.markChecked(db, id, state, now());
    return { state, cancelled: ac.signal.aborted, checked: first.files.length, problems: copies.problemsByTitle(first.files, c.target, remaining), repaired, failed };
  }


  // the folders a tag lands on: the entry's own, or every film's of a collection
  const tagTargets = (e) => (e.kind === 'collection'
    ? e.members.flatMap((m) => search.find(m.key)?.locations ?? []).map((l) => l.id)
    : e.locations.map((l) => l.id));

  function changeTags(keys, text, apply, max) {
    const tag = tags.normalizeTag(text, max);
    if (tag === null) return { ok: false, error: 'empty' };
    if (tag === 'too_long') return { ok: false, error: 'too_long' };
    let count = 0;
    for (const key of keys) {
      const e = search.find(key);
      if (!e) continue;
      apply(db, tagTargets(e), tag);
      count += 1;
    }
    search.invalidate();
    return { ok: true, count };
  }

  function changeTag(key, text, apply, max) {
    const r = changeTags([key], text, apply, max);
    return !r.ok ? r : r.count ? { ok: true } : { ok: false, error: 'unknown' };
  }

  const manyTags = (keys, text, apply) => (keys.length ? changeTags(keys, text, apply) : { ok: false, error: 'nothing' });

  // the seasons of an entry that the archive holds, with the episode numbers read from file names (null: only the whole season can be chosen)
  async function seasonsOf(key, includeBytes = true) {
    const e = search.find(key);
    if (!e || e.kind === 'collection') return { ok: false, error: 'unknown' };
    const rootOf = new Map((await getDrives()).filter((d) => d.online).map((d) => [d.serial, d.root]));
    const seasons = new Map();
    for (const l of e.locations) {
      if (l.season == null || l.missing) continue;
      const n = Number(l.season);
      const src = rootOf.has(l.driveSerial) ? path.join(rootOf.get(l.driveSerial), l.relPath) : null;
      const have = seasons.get(n);
      if (have?.episodes && (!includeBytes || have.bytes !== null)) continue; // one readable copy of the season is enough
      if (!src && have) continue; // keep a connected copy ahead of an offline one
      const row = { season: n, episodes: src ? episodesIn(src) : null };
      if (includeBytes) row.bytes = src && fs.existsSync(src) ? transfer.treeSize(src) : null;
      seasons.set(n, row);
    }
    return { ok: true, seasons: [...seasons.values()].sort((a, b) => a.season - b.season) };
  }

  // what the shop typed as "paid now": digits only (Persian digits and separators allowed); nothing typed = the whole price
  const paidOf = (v) => {
    const d = normalizeFa(String(v ?? '')).replace(/[^\d]/g, '');
    return d === '' ? null : Number(d);
  };

  // ---- my collections: the owner's named lists --------------------------------
  // a collection key stands for every film inside it; unknown keys and unmatched folders are left out
  function playlistRefs(keys) {
    const refs = [];
    for (const k of Array.isArray(keys) ? keys : []) {
      const e = search.find(k);
      if (!e) continue;
      for (const f of e.kind === 'collection' ? e.members.map((m) => search.find(m.key)).filter(Boolean) : [e]) if (f.titleId != null) refs.push(refOfEntry(f));
    }
    return refs;
  }
  // the automatic collection of the IMDb Top 250 (owner request 2026-12-06): rewritten from the ranking on every update; films are stored by
  // imdb id, so the ones that are in the archive show up in rank order by themselves and the others are counted as missing
  const TOP250_LISTS = [['movie', 'IMDb Top 250'], ['series', 'IMDb Top 250 Series']];
  function syncTop250Playlist() {
    for (const [kind, name] of TOP250_LISTS) {
      const refs = db.prepare('SELECT imdb_id FROM top250 WHERE kind = ? ORDER BY rank').all(kind).map((r) => r.imdb_id);
      if (!refs.length) continue;
      const found = playlists.list(db).find((p) => p.name === name);
      const id = found ? found.id : playlists.create(db, { name, note: 'خودکار: با هر به‌روزرسانی رتبه‌ها دوباره ساخته می‌شود.' }, now()).id;
      if (id != null) playlists.setRefs(db, id, refs);
    }
  }
  function playlistView(id) {
    const refs = playlists.refsOf(db, id);
    const byRef = new Map();
    for (const e of search.query({}).entries) if (e.kind !== 'collection' && e.titleId != null) byRef.set(refOfEntry(e), e);
    const items = refs.map((r) => byRef.get(r)).filter(Boolean);
    return { items: items.map(lightOf), missing: refs.length - items.length };
  }

  // ---- films added by hand: the owner types the facts and picks the picture and the file ----
  const IMAGE = new Set(['png', 'jpg', 'jpeg', 'webp']);
  const manualText = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const manualGenres = (g) => [...new Set((Array.isArray(g) ? g : String(g ?? '').split(/[,،]/)).map((x) => manualText(x, 40)).filter(Boolean))].slice(0, 12).join(', ') || null;
  const isDir = (p) => { try { return fs.statSync(String(p)).isDirectory(); } catch { return false; } };
  // ---- seasons and episodes of a series, read from its folder ----
  const onlineRoots = async () => new Map((await getDrives()).filter((d) => d.online).map((d) => [d.serial, d.root]));
  // the seasons a series' folders show on disk -> Map season -> episodes; offline: some folder sits on an unplugged drive
  async function seasonsOnDisk(e) {
    const roots = await onlineRoots();
    const counts = new Map();
    let offline = false;
    const put = (season, episodes) => counts.set(season, Math.max(counts.get(season) ?? 0, episodes));
    for (const l of e.locations) {
      if (l.missing) continue;
      const root = roots.get(l.driveSerial);
      if (!root) { offline = true; continue; }
      const abs = path.join(root, l.relPath);
      let st;
      try { st = fs.statSync(abs); } catch { continue; }
      if (!st.isDirectory()) continue;
      if (l.season != null) put(Number(l.season), countEpisodes(videosUnder(fs, abs)));
      else if (e.kind === 'series') for (const s of readSeriesFolder(abs).seasons) put(s.season, s.episodes);
    }
    return { counts, offline };
  }
  // a manual series: new seasons found in its folder are added, an automatic number may grow, the owner's numbers stay
  async function refreshSeriesFolder(e) {
    const { counts } = await seasonsOnDisk(e);
    if (!counts.size) return false;
    const changed = seasonCounts.merge(db, e.titleId, [...counts].map(([season, episodes]) => ({ season, episodes })));
    if (changed) search.invalidate();
    return changed;
  }
  async function refreshSeriesFolders() {
    for (const row of db.prepare("SELECT id FROM titles WHERE source = 'manual' AND type = 'series'").all()) {
      const e = search.find(`t:${row.id}`);
      if (e) await refreshSeriesFolder(e);
    }
  }
  // the last season of a series and how many episodes its folder holds; null when that cannot be told (nothing readable, or the folder is on an unplugged drive)
  async function lastSeasonOnDisk(e) {
    const { counts, offline } = await seasonsOnDisk(e);
    if (!counts.size) return null;
    const stored = e.manual ? Math.max(0, ...e.seasonCounts.map((r) => r.season)) : 0;
    const last = Math.max(stored, ...counts.keys());
    if (!counts.has(last) && offline) return null;
    return { season: last, episodes: counts.get(last) ?? 0 };
  }

  // the file the owner picked: a video (or a folder) on a plugged-in drive → where it is stored; otherwise the reason
  async function manualPlace(filePath) {
    let st;
    try { st = fs.statSync(filePath); } catch { return { error: 'not_found' }; }
    if (st.isFile() && !VIDEO.has(path.extname(filePath).slice(1).toLowerCase())) return { error: 'not_media' };
    if (!st.isFile() && !st.isDirectory()) return { error: 'not_found' };
    const hit = toDriveRel((await getDrives()).filter((d) => d.online), filePath);
    if (!hit || !hit.relPath) return { error: 'no_drive' };
    return { serial: hit.serial, relPath: hit.relPath, name: path.basename(filePath) };
  }
  // the picture is copied into the archive's own poster folder under a new name, so a replaced picture never shows a stale cache
  function manualPoster(titleId, picked) {
    const ext = path.extname(String(picked || '')).slice(1).toLowerCase();
    if (!picked || !IMAGE.has(ext)) return null;
    try {
      fs.mkdirSync(postersDir, { recursive: true });
      const file = `manual-${titleId}-${Date.now()}.${ext}`;
      fs.copyFileSync(picked, path.join(postersDir, file));
      return file;
    } catch { return null; }
  }
  // `c:<drive serial>|<folder path>` of a collection card that exists now
  function collectionOf(key) {
    const e = typeof key === 'string' ? search.find(key) : null;
    return e?.kind === 'collection' ? { serial: e.collection.driveSerial, relPath: e.collection.relPath } : null;
  }
  // only the given fields change; a row with neither text nor picture is removed
  function writeCollectionInfo(c, patch) {
    const row = db.prepare('SELECT note, poster_file FROM collection_info WHERE drive_serial = ? AND rel_path = ?').get(c.serial, c.relPath) ?? {};
    const note = 'note' in patch ? patch.note : (row.note ?? null);
    const poster = 'poster' in patch ? patch.poster : (row.poster_file ?? null);
    if (!note && !poster) db.prepare('DELETE FROM collection_info WHERE drive_serial = ? AND rel_path = ?').run(c.serial, c.relPath);
    else db.prepare('INSERT INTO collection_info(drive_serial, rel_path, note, poster_file) VALUES(?,?,?,?) ON CONFLICT(drive_serial, rel_path) DO UPDATE SET note = excluded.note, poster_file = excluded.poster_file').run(c.serial, c.relPath, note, poster);
    search.invalidate();
  }
  // a picture this app copied into its own poster folder
  function dropPosterFile(file) {
    if (!file) return;
    try { fs.unlinkSync(path.join(postersDir, path.basename(file))); } catch { /* already gone */ }
  }
  function manualPosterUrl(value) {
    try {
      const url = new URL(value);
      const hosts = ['m.media-amazon.com', 'ia.media-imdb.com', 'images-na.ssl-images-amazon.com', 'cdn.myanimelist.net'];
      return url.protocol === 'https:' && hosts.includes(url.host) && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  const manualFields = (f) => ({
    title: manualText(f.title, 200), year: manualText(f.year, 9) || null, type: f.kind === 'series' ? 'series' : 'movie',
    plot: manualText(f.plot, 4000) || null, genres: manualGenres(f.genres), director: manualText(f.director, 200) || null,
    actors: manualText(f.actors, 400) || null, runtime: manualText(f.runtime, 30) || null, country: manualText(f.country, 120) || null,
    rating: manualText(f.rating, 10) || null, rated: manualText(f.rated, 30) || null, awards: manualText(f.awards, 500) || null,
    totalSeasons: f.kind === 'series' && /^[0-9]{1,4}$/.test(String(f.totalSeasons)) && Number(f.totalSeasons) > 0 ? Number(f.totalSeasons) : null,
    // finished or still airing, only when an online link said so; null = unknown (the year as typed decides)
    ended: f.ended === true || f.ended === 1 ? 1 : f.ended === false || f.ended === 0 ? 0 : null,
  });

  // ---- phone catalog: a read-only page on the shop network, customers send back the films they want ----
  const isPublicTitle = (entry) => entry?.attention === 'ok' && entry.kind !== 'collection';
  const publicTitles = () => search.query({}).entries.filter(isPublicTitle);
  const findPublicTitle = (key) => {
    const entry = search.find(key);
    return isPublicTitle(entry) ? entry : null;
  };
  const catalogCode = createCatalogCode({
    readSettings: () => ({ enabled: getSetting(db, 'catalogCodeEnabled') === true, minutes: getSetting(db, 'catalogCodeMinutes') }),
    clock,
  });
  const catalogServer = createCatalogServer({
    checkWishCode: catalogCode.check,
    renderClientAddress: (req) => tunnel.renderClientAddress?.(req),
    films: (lang) => {
      const list = publicTitles();
      const rel = relatedMap(list);
      return list.map((e) => {
        const row = catalogRow(e, lang);
        const rl = (rel.get(e.key) || []).slice(0, 12).map((x) => x.key); // keys only: the page filters its own list
        return rl.length ? { ...row, rl } : row;
      });
    },
    posterFile: (k) => {
      const f = findPublicTitle(k)?.posterFile;
      if (!f) return null;
      try { return fs.readFileSync(path.join(postersDir, path.basename(f))); } catch { return null; }
    },
    font: () => { try { return fs.readFileSync(path.join(__dirname, 'renderer', 'fonts', 'Vazirmatn-Variable.woff2')); } catch { return null; } },
    detail: async (k) => {
      const entry = findPublicTitle(k);
      if (!entry) return null;
      const archive = entry.locations.some((l) => l.season != null && !l.missing) ? (await seasonsOf(k, false)).seasons : [];
      const current = findPublicTitle(k);
      return current ? catalogDetail(db, current, archive, publicTitles()) : null;
    },
    known: (k) => { const e = findPublicTitle(k); return e ? { key: e.key, title: e.title, year: e.year } : null; },
    submit: (w) => saveWish(db, w, now(), WISH_LIMIT),
    unchangedReceipt: (w) => unchangedReceipt(db, w),
    info: () => ({ prices: { movie: getSetting(db, 'priceMovie'), season: getSetting(db, 'priceSeason'), episode: getSetting(db, 'priceEpisode') }, shop: getSetting(db, 'shopName'), requiresCode: getSetting(db, 'catalogCodeEnabled') === true }),
    // only a film that has season folders answers; the page then offers the seasons and episodes to pick from
    seasons: async (k) => {
      if (!findPublicTitle(k)) return null;
      const r = await seasonsOf(k, false);
      return r.ok && r.seasons.length && findPublicTitle(k) ? r.seasons : null;
    },
    clock,
  });
  let catalogPortNow = 0;
  // The address is read from the network cards every time it is asked for, never kept: the computer may join another Wi-Fi after the catalog started
  const catalogUrlNow = () => (catalogServer.running ? `http://${lanAddress()}:${catalogPortNow}` : null);

  // the internet part of the catalog info: the tunnel's state and, when it is on, its address with a QR
  async function internetInfo() {
    const s = tunnel.status();
    return { state: s.state, url: s.url, qr: s.url ? await qr(s.url) : null, error: s.error };
  }
  async function catalogInfo() {
    const catalogUrl = catalogUrlNow();
    if (!catalogUrl) return { running: false };
    // other addresses of this computer, for when the first one is a VPN / virtual adapter the phone cannot reach
    const urls = lanCandidates().map((c) => `http://${c.address}:${catalogPortNow}`).filter((u) => u !== catalogUrl);
    return { running: true, url: catalogUrl, urls, offline: !urls.length && catalogUrl.startsWith('http://127.0.0.1:'), qr: await qr(catalogUrl), internet: await internetInfo() };
  }

  // The AI menu (owner only): the typed turns [{role, content}] go to a chat model that looks things up in the archive through one search tool.
  // -> {ok, text, items, offTopic?} or {ok:false, error}
  async function guideAnswer(turns) {
    const names = (list) => list.slice(0, 40).map((x) => x.name);
    const all = search.query({});
    const num = (v) => { const n = parseFloat(v); return Number.isNaN(n) ? null : n; };
    const archive = {
      hints: { genres: names(all.genres), countries: names(all.countryCounts) },
      search: (a) => {
        const tab = ['movie', 'series', 'anime', 'animation'].includes(a.kind) ? a.kind : 'all';
        const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 6) : []);
        const sort = ['rating', 'year', 'name', 'added'].includes(a.sort) ? a.sort : 'rating';
        const from = Number.isFinite(+a.year_from) ? +a.year_from : null;
        const to = Number.isFinite(+a.year_to) ? +a.year_to : null;
        const min = Number.isFinite(+a.min_rating) ? +a.min_rating : null;
        const limit = Math.max(1, Math.min(GUIDE_LIMIT, Math.trunc(+a.limit) || 10));
        return search.query({ query: typeof a.query === 'string' ? a.query.slice(0, 100) : '', tab, genres: list(a.genres), countries: list(a.countries), sort }).entries
          .filter((e) => e.kind !== 'collection' && e.status === 'matched')
          .filter((e) => (from == null || num(e.year) >= from) && (to == null || num(e.year) <= to) && (min == null || num(e.rating) >= min))
          .slice(0, limit)
          .map((e) => ({ key: e.key, title: e.title, persianName: e.persianName ?? undefined, year: e.year, kind: e.section ?? e.kind, genres: e.genreList, rating: e.rating,
            director: e.director, runtime: e.runtime, countries: e.countryList, plot: e.plot ? String(e.plot).slice(0, 160) : undefined }));
      },
    };
    const cfg = { baseUrl: getSetting(db, 'aiBaseUrl'), key: getSetting(db, 'aiKey'), model: getSetting(db, 'aiModel') };
    const r = await askGuide({ cfg, history: turns, archive, fetch });
    if (!r.ok) return r;
    const items = r.keys.map((k) => search.find(k)).filter(Boolean).map(lightOf);
    return { ok: true, text: r.text, items, ...(r.offTopic ? { offTopic: true } : {}) };
  }

  return {
    async getSettings() {
      return Object.fromEntries(SETTING_KEYS.map((k) => [k, getSetting(db, k)]));
    },
    async setSettings(partial) {
      for (const k of SETTING_KEYS) {
        if (!(k in partial)) continue;
        let v = partial[k];
        if (PRICE_KEYS.includes(k)) { v = Number(v); v = Number.isFinite(v) && v > 0 ? v : 0; }
        if (k === 'shopName' || k === 'copyFolderName') v = String(v ?? '').trim().slice(0, 80);
        if (k === 'aiBaseUrl' || k === 'aiKey' || k === 'aiModel') v = String(v ?? '').trim().slice(0, k === 'aiKey' ? 300 : 200);
        if (k === 'phoneCatalog' || k === 'phoneInternet' || k === 'catalogCodeEnabled') v = !!v;
        if (k === 'catalogCodeMinutes') v = rotationMinutes(v);
        if (k === 'catalogPort') { v = Number(v); v = Number.isInteger(v) && v >= 0 && v <= 65535 ? v : 8787; }
        setSetting(db, k, v);
      }
      if ('catalogCodeEnabled' in partial || 'catalogCodeMinutes' in partial) catalogCode.current();
      search.invalidate();
    },
    getDrives,
    // single = this one folder is a title (or a series), not a folder that holds titles.
    // A folder that is already an archive folder is not an error: what the owner removed from the archive under it comes back
    // (`restored`) and the caller scans for new items; `present` = items of it already shown.
    async addRoot(absPath, single = false) {
      const hit = toDriveRel((await getDrives()).filter((d) => d.online), absPath);
      if (!hit) return { ok: false, error: 'no_drive' };
      if (single) {
        if (!hit.relPath) return { ok: false, error: 'drive_root' };
        let isDir = false;
        try { isDir = fs.statSync(absPath).isDirectory(); } catch { /* not there */ }
        if (!isDir) return { ok: false, error: 'not_folder' };
      }
      const made = db.prepare('INSERT OR IGNORE INTO roots(drive_serial, rel_path, single) VALUES(?, ?, ?)').run(hit.serial, hit.relPath, single ? 1 : 0);
      if (made.changes) return { ok: true, existing: false, restored: 0, present: 0 };
      const restored = restoreHiddenUnder(hit.serial, hit.relPath);
      if (restored) search.invalidate();
      return { ok: true, existing: true, restored, present: countShownUnder(hit.serial, hit.relPath) };
    },
    // A folder the owner says holds several titles (an anime and its films, a trilogy): the scan always opens it and every subfolder
    // becomes its own title, all members of one folder collection. Added as a single archive folder when no root covers it yet.
    async addGroupFolder(absPath) {
      const online = (await getDrives()).filter((d) => d.online);
      const hit = toDriveRel(online, absPath);
      if (!hit) return { ok: false, error: 'no_drive' };
      if (!hit.relPath) return { ok: false, error: 'drive_root' };
      let isDir = false;
      try { isDir = fs.statSync(absPath).isDirectory(); } catch { /* not there */ }
      if (!isDir) return { ok: false, error: 'not_folder' };
      const roots = db.prepare('SELECT drive_serial, rel_path, single FROM roots').all();
      const low = hit.relPath.toLowerCase();
      // the folder of titles itself (a normal root) is already opened by the scan: its subfolders are the titles
      if (roots.some((r) => r.drive_serial === hit.serial && !r.single && r.rel_path.toLowerCase() === low)) return { ok: false, error: 'is_root' };
      const newRoot = !isCovered(roots, hit);
      if (newRoot) await this.addRoot(absPath, true);
      db.prepare('INSERT OR IGNORE INTO group_folders(drive_serial, rel_path) VALUES(?, ?)').run(hit.serial, hit.relPath);
      const restored = restoreHiddenUnder(hit.serial, hit.relPath);
      search.invalidate();
      return { ok: true, newRoot, restored };
    },
    async getGroupFolders() {
      return db.prepare(`SELECT g.id, g.rel_path AS relPath, d.label AS driveLabel FROM group_folders g LEFT JOIN drives d ON d.serial = g.drive_serial ORDER BY g.id`).all()
        .map((g) => ({ ...g, driveLabel: g.driveLabel || '' }));
    },
    // the folder is no longer forced open; the next scan reads it by its contents again
    async removeGroupFolder(id) {
      db.prepare('DELETE FROM group_folders WHERE id = ?').run(id);
      return { ok: true };
    },
    // Files or folders dropped on the window. A folder becomes a single archive folder; a video file brings its own folder.
    async addDropped(paths) {
      const res = { added: 0, already: 0, restored: 0, present: 0, failed: [] };
      const online = (await getDrives()).filter((d) => d.online);
      const roots = db.prepare('SELECT drive_serial, rel_path, single FROM roots').all();
      for (const p of paths) {
        let st;
        try { st = fs.statSync(p); } catch { res.failed.push({ path: p, error: 'not_found' }); continue; }
        if (st.isFile() && !VIDEO.has(path.extname(p).slice(1).toLowerCase())) { res.failed.push({ path: p, error: 'not_media' }); continue; }
        if (!st.isFile() && !st.isDirectory()) { res.failed.push({ path: p, error: 'not_found' }); continue; }
        const dir = st.isFile() ? path.dirname(p) : p;
        const hit = toDriveRel(online, dir);
        if (!hit) { res.failed.push({ path: p, error: 'no_drive' }); continue; }
        if (isCovered(roots, hit)) {
          res.already += 1;
          // the owner dropped it again on purpose: what was removed from the archive under it comes back
          const own = toDriveRel(online, p);
          // a dropped video file brings back only itself (or its own folder), never its siblings
          res.restored += st.isFile() ? restoreHiddenUnder(hit.serial, '', [own.relPath, hit.relPath]) : restoreHiddenUnder(hit.serial, own.relPath);
          res.present += countShownUnder(hit.serial, own.relPath) || (st.isFile() && db.prepare('SELECT 1 FROM locations WHERE drive_serial = ? AND rel_path = ? AND hidden = 0').get(hit.serial, hit.relPath) ? 1 : 0);
          continue;
        }
        const r = await this.addRoot(dir, true);
        if (!r.ok) { res.failed.push({ path: p, error: r.error }); continue; }
        roots.push({ drive_serial: hit.serial, rel_path: hit.relPath, single: 1 });
        res.added += 1;
      }
      return res;
    },
    async removeRoot(id) {
      const root = db.prepare('SELECT drive_serial, rel_path, single FROM roots WHERE id = ?').get(id);
      if (!root) return;
      const prefix = root.rel_path ? `${root.rel_path}/` : '';
      db.exec('BEGIN');
      try {
        const drop = db.prepare('DELETE FROM locations WHERE id = ?');
        for (const l of db.prepare('SELECT id, rel_path FROM locations WHERE drive_serial = ?').all(root.drive_serial)) {
          if (l.rel_path.startsWith(prefix) || (root.single && l.rel_path.toLowerCase() === root.rel_path.toLowerCase())) drop.run(l.id);
        }
        for (const o of db.prepare('SELECT id FROM titles WHERE id NOT IN (SELECT title_id FROM locations WHERE title_id IS NOT NULL)').all()) forgetSeasons(db, o.id);
        db.exec('DELETE FROM titles WHERE id NOT IN (SELECT title_id FROM locations WHERE title_id IS NOT NULL)');
        db.exec('DELETE FROM episodes WHERE title_id NOT IN (SELECT id FROM titles)');
        for (const g of db.prepare('SELECT id, rel_path FROM group_folders WHERE drive_serial = ?').all(root.drive_serial)) {
          if (g.rel_path.startsWith(prefix) || (root.single && g.rel_path.toLowerCase() === root.rel_path.toLowerCase())) db.prepare('DELETE FROM group_folders WHERE id = ?').run(g.id);
        }
        db.exec('DELETE FROM tags WHERE location_id NOT IN (SELECT id FROM locations)');
        db.exec('DELETE FROM aliases WHERE location_id NOT IN (SELECT id FROM locations)');
        db.exec('DELETE FROM quality_marks WHERE location_id NOT IN (SELECT id FROM locations)');
        db.prepare('DELETE FROM roots WHERE id = ?').run(id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      search.invalidate();
    },
    async getRoots() {
      return db.prepare(`SELECT r.id, r.drive_serial AS driveSerial, d.label AS driveLabel, r.rel_path AS relPath, r.single,
        COALESCE(d.online, 0) AS online FROM roots r LEFT JOIN drives d ON d.serial = r.drive_serial ORDER BY r.id`).all()
        .map((r) => ({ ...r, driveLabel: r.driveLabel || '', online: !!r.online, single: !!r.single }));
    },
    async scan() {
      await getDrives();
      const roots = db.prepare(`SELECT r.drive_serial, r.rel_path, r.single, d.root FROM roots r
        JOIN drives d ON d.serial = r.drive_serial WHERE d.online = 1`).all();
      const opts = { ignore: getSetting(db, 'ignore'), collections: getSetting(db, 'collections') };
      const patterns = getSetting(db, 'patterns');
      let added = 0;
      for (const r of roots) {
        let scan;
        opts.groups = db.prepare('SELECT rel_path FROM group_folders WHERE drive_serial = ?').all(r.drive_serial).map((g) => g.rel_path);
        if (r.single) { // scan the parent, keeping only this folder
          const i = r.rel_path.lastIndexOf('/');
          const parent = i < 0 ? '' : r.rel_path.slice(0, i);
          scan = scanFolder(path.join(r.root, parent), parent, { ...opts, only: r.rel_path.slice(i + 1) });
        } else {
          scan = scanFolder(path.join(r.root, r.rel_path), r.rel_path, opts);
        }
        added += syncScan(db, { driveSerial: r.drive_serial, rootRel: r.rel_path, scan, patterns });
      }
      search.invalidate();
      await refreshSeriesFolders();
      return { scanned: roots.length, added };
    },
    async startQueue(onProgress) {
      if (!key()) return { processed: 0, remaining: pendingCount(), stoppedBy: 'bad_key', episodes: 0 };
      queueRunning = true;
      try {
        const r = await runQueue(db, deps(), onProgress);
        search.invalidate();
        return r;
      } finally { queueRunning = false; }
    },
    // the background poster job (the renderer calls it every 10 minutes): titles linked to IMDb/MyAnimeList that still have no picture
    async fillPosters() {
      if (queueRunning || postersBusy) return { saved: 0, skipped: true };
      postersBusy = true;
      try {
        const saved = await fetchMissingPosters(db, deps());
        if (saved) search.invalidate();
        return { saved, skipped: false };
      } catch { return { saved: 0, skipped: false }; } finally { postersBusy = false; }
    },
    // IMDb Top 250 (owner request 2026-12-06): worked out from IMDb's free datasets, stored in `top250`, shown as `#N` on cards
    async getTop250Info() { return top250Info(db); },
    async updateTop250(onProgress) {
      if (top250Busy) return { ok: false, error: 'busy' };
      top250Busy = true;
      try {
        saveTop250(db, await buildTop250({ fetch, onProgress }), now());
        syncTop250Playlist();
        search.invalidate();
        return { ok: true, ...top250Info(db) };
      } catch (e) { return { ok: false, error: e.kind || 'network', detail: e.message }; } finally { top250Busy = false; }
    },
    // light: the grid only needs small entries; the whole one comes from getEntry when a card is opened
    async getEntries(opts = {}) {
      const r = search.query(opts);
      return opts.light ? { ...r, entries: r.entries.map(lightOf) } : r;
    },
    async getEntry(key) {
      let entry = search.find(key);
      if (entry?.manual && entry.kind === 'series') {
        // a new season folder may have appeared since the last scan
        if (await refreshSeriesFolder(entry)) entry = search.find(key);
        return { ...entry, episodeCounts: entry.seasonCounts.filter((r) => r.episodes > 0).map((r) => ({ season: r.season, count: r.episodes })) };
      }
      if (entry?.titleId == null || (entry.kind !== 'series' && entry.type !== 'anime')) return entry;
      const episodeCounts = db.prepare(`SELECT season, COUNT(*) count FROM episodes
        WHERE title_id = ? AND season > 0 AND number > 0 GROUP BY season ORDER BY season`).all(entry.titleId);
      return { ...entry, episodeCounts };
    },
    // AI menu chats (owner only): each chat keeps its own messages; film cards are stored as keys and looked up again here
    async getChats() { return chats.list(db); },
    async createChat() { return chats.create(db, now()); },
    async getChat(id) {
      const c = chats.get(db, id);
      if (!c) return { ok: false, error: 'unknown' };
      const messages = c.messages.map((m) => ({ role: m.role, status: m.status, content: m.content, items: m.keys.map((k) => search.find(k)).filter(Boolean).map(lightOf) }));
      return { ok: true, chat: c.chat, messages };
    },
    async renameChat(id, title) { return chats.rename(db, id, title); },
    async deleteChat(id) { return chats.remove(db, id); },
    // one question in a chat: saved, answered from the last 10 turns of THAT chat, the answer (or the error) saved too
    // -> {ok:true, message:{role, status, content, items}} (status ok|offtopic|error; an error message holds the error kind in content)
    async askChat(id, text) {
      if (!chats.exists(db, id)) return { ok: false, error: 'unknown' };
      const q = String(text ?? '').trim().slice(0, 1000);
      if (!q) return { ok: false, error: 'empty' };
      chats.addMessage(db, id, { role: 'user', content: q }, now());
      let r;
      try { r = await guideAnswer(chats.historyOf(db, id)); } catch { r = { ok: false, error: 'network' }; }
      const reply = r.ok
        ? { role: 'assistant', status: r.offTopic ? 'offtopic' : 'ok', content: r.offTopic ? '' : r.text, items: r.items }
        : { role: 'assistant', status: 'error', content: r.error, items: [] };
      // the chat may have been deleted while the model was thinking
      if (chats.exists(db, id)) chats.addMessage(db, id, { ...reply, keys: reply.items.map((e) => e.key) }, now());
      return { ok: true, message: reply };
    },
    // films of the archive that resemble this one, with why (genre, director, actors, country, tags)
    // the same series or franchise (by name, or the same owner folder), oldest first; shown before the similar list
    async getRelated(key) {
      const base = search.find(key);
      if (!base) return { ok: false, error: 'unknown' };
      return { ok: true, items: relatedTo(base, search.query({}).entries).map(lightOf) };
    },
    async getSimilar(key, limit = 12) {
      const base = search.find(key);
      if (!base) return { ok: false, error: 'unknown' };
      const { entries } = search.query({});
      const related = new Set(relatedTo(base, entries).map((x) => x.key)); // already in its own list
      return { ok: true, items: similarTo(base, entries.filter((x) => !related.has(x.key)), { limit }).map((r) => ({ ...lightOf(r.entry), score: r.score, reasons: r.reasons })) };
    },
    // Anime that MyAnimeList users recommend after this one (Jikan). Those already in the archive come back as card entries,
    // the others with a poster saved next to the archive posters. Answers are stored, so a title is asked for once.
    async getRecommendations(key, limit = 12) {
      const e = search.find(key);
      if (!e || e.titleId == null) return { ok: false, error: 'unknown' };
      let malId = db.prepare('SELECT mal_id FROM titles WHERE id = ?').get(e.titleId)?.mal_id ?? null;
      if (!malId && !(e.type === 'anime' || e.genreList.includes('Animation'))) return { ok: false, error: 'not_anime' };
      try {
        if (!malId) {
          // an OMDb animation: use the MyAnimeList entry only when its name is exactly this title's name
          malId = getCache(db, `mal-of:${e.titleId}`) ?? null;
          if (!malId) {
            const hit = await jikan.searchAnime(e.title, e.year ? String(e.year).slice(0, 4) : null);
            if (!hit || nameKey(hit.title) !== nameKey(e.title)) return { ok: false, error: 'not_found' };
            malId = hit.malId;
            putCache(db, `mal-of:${e.titleId}`, malId);
          }
        }
        const recs = await cached(db, `mal-rec:${malId}`, () => jikan.recommendations(malId, 25));
        const keyOfMal = new Map(db.prepare('SELECT id, mal_id FROM titles WHERE mal_id IS NOT NULL').all().map((r) => [r.mal_id, `t:${r.id}`]));
        const byName = new Map(search.query({}).entries.filter((x) => x.status === 'matched' && x.kind !== 'collection').map((x) => [nameKey(x.title), x]));
        const inArchive = [];
        const outside = [];
        for (const r of recs) {
          const mine = search.find(keyOfMal.get(r.malId)) ?? byName.get(nameKey(r.title));
          if (mine) { if (mine.key !== e.key && inArchive.length < limit) inArchive.push({ ...lightOf(mine), votes: r.votes }); } else if (outside.length < limit) outside.push(r);
        }
        const withPoster = await Promise.all(outside.map(async (r) => {
          const name = `mal${r.malId}`;
          const posterFile = fs.existsSync(path.join(postersDir, `${name}.jpg`)) ? `${name}.jpg` : await savePoster(r.posterUrl, postersDir, name, fetch);
          return { malId: r.malId, title: r.title, votes: r.votes, posterFile };
        }));
        return { ok: true, inArchive, outside: withPoster };
      } catch (err) {
        if (err instanceof ProviderError) return { ok: false, error: err.kind };
        throw err;
      }
    },
    async openMal(malId) {
      if (!Number.isInteger(malId) || malId < 1) return { ok: false };
      await openExternal(`https://myanimelist.net/anime/${malId}`);
      return { ok: true };
    },
    // manual tags belong to the folders of an entry, so they survive rescans and online fixes
    async addTag(key, text) {
      return changeTag(key, text, tags.addTag);
    },
    async removeTag(key, text) {
      return changeTag(key, text, tags.removeTag);
    },
    // seasons whose folder lacks episodes that have aired (folders of plugged-in drives only; names must carry episode numbers)
    async getSeriesGaps() {
      const r = seriesGaps(db, { today: new Date(now()).toISOString().slice(0, 10) });
      return { ...r, entries: r.entries.map((e) => ({ ...e, key: `t:${e.titleId}` })) };
    },
    // films and series that live on one drive only, per drive: what would be lost with it
    async getCatalog() {
      return catalogByGenre(search.query({}).entries);
    },
    // copies of the same film or season in several folders, with sizes read from the plugged-in drives (report only: nothing is deleted)
    async getDuplicates() {
      const rootOf = new Map((await getDrives()).map((d) => [d.serial, d.root]));
      return duplicates(search.query({}).entries, (l) => {
        const root = l.online ? rootOf.get(l.driveSerial) : null;
        if (!root) return null;
        const p = path.join(root, l.relPath);
        try { return fs.existsSync(p) ? transfer.treeSize(p) : null; } catch { return null; }
      });
    },
    // what the owner made by hand (tags, other names, lists, calendar, copies), to a file and back; the archive itself is rescanned
    async exportBackup(file) {
      try {
        fs.writeFileSync(file, JSON.stringify(exportData(db, { now: now(), postersDir }), null, 1));
        return { ok: true };
      } catch {
        return { ok: false, error: 'unwritable' };
      }
    },
    async importBackup(file) {
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, error: 'unreadable' }; }
      try {
        const r = importData(db, JSON.parse(text), { postersDir });
        search.invalidate();
        return { ok: true, ...r };
      } catch {
        return { ok: false, error: 'not_a_backup' };
      }
    },
    // the size and price of a list before a destination exists: the same copy choice the plan makes, without a destination
    async estimateSize(keys = [], destDir = '', picks = null) {
      const drives = await getDrives();
      search.invalidate();
      const rootOf = new Map(drives.map((d) => [d.serial, d.root]));
      const jobs = [];
      for (const key of keys) {
        const e = search.find(key);
        if (!e) continue;
        if (e.kind === 'collection') {
          const c = e.collection;
          const src = c.online && !c.missing && rootOf.has(c.driveSerial) ? path.join(rootOf.get(c.driveSerial), c.relPath) : null;
          if (src && fs.existsSync(src)) jobs.push({ bytes: transfer.treeSize(src), season: null });
          continue;
        }
        for (const { l, only } of chosenLocations(e, picks, undefined, rootOf).chosen) {
          const src = path.join(rootOf.get(l.driveSerial), l.relPath);
          if (fs.existsSync(src)) jobs.push({ bytes: transfer.treeSize(src, only ? episodeFilter(only) : undefined), season: l.season ?? null, ...(only ? { episodes: only.length } : {}) });
        }
      }
      const bytes = jobs.reduce((n, j) => n + j.bytes, 0);
      if (!jobs.length) return { bytes, count: 0, price: null };
      const speed = destDir ? getSetting(db, 'copySpeeds')[driveOf(destDir)] : 0;
      return { bytes, count: jobs.length, price: orders.priceOf(jobs, priceSettings()), etaSec: speed > 0 ? Math.max(1, Math.round(bytes / speed)) : null };
    },
    // free bytes of the folder's disk, null when the folder is not there
    async getFreeSpace(dir) {
      if (!dir || !fs.existsSync(dir)) return null;
      const n = freeSpace(dir);
      return Number.isFinite(n) ? n : null;
    },
    // ---- customers: orders, delivery history, requests, flash drives ----
    async getOrders(opts = {}) {
      return orders.listOrders(db, opts);
    },
    async getCustomers() {
      return orders.customers(db);
    },
    // money: what is still owed, payments that come later, and income / demand over the last N days (no N: everything)
    async getDebtors() { return orders.debtors(db); },
    async payOrder(id, amount) { return orders.payOrder(db, id, amount); },
    async setOrderPaid(id, amount) { return orders.setPaid(db, id, amount); },
    async getSales({ days = 0 } = {}) {
      const n = Number(days);
      return orders.salesReport(db, { since: n > 0 ? now() - n * 86400000 : 0 });
    },
    // which of these entries this customer already received: { [key]: { created, orderId } }
    async getDelivered({ customer, keys = [] } = {}) {
      const out = {};
      for (const key of keys) {
        const e = search.find(key);
        if (!e) continue;
        const members = e.kind === 'collection' ? e.members.map((m) => search.find(m.key)).filter(Boolean) : [e];
        const seen = [...orders.deliveredTo(db, customer, members.map(refOfEntry)).values()];
        if (seen.length) out[key] = seen.reduce((a, b) => (b.created > a.created ? b : a));
      }
      return out;
    },
    // removes the record only; nothing on any disk is touched
    async removeOrder(id) {
      orders.removeOrder(db, id);
      return { ok: true };
    },
    async getRemovable() {
      return listRemovable();
    },
    // only a drive that is listed as removable right now can be ejected
    async ejectDrive(root) {
      const hit = (await listRemovable()).find((d) => d.root.toLowerCase() === String(root).toLowerCase());
      return hit ? eject(hit.root) : { ok: false, error: 'not_removable' };
    },
    // description and picture of a folder-collection (key `c:<drive>|<folder>`); only a collection that exists can get them
    async setCollectionInfo(key, { note = '' } = {}) {
      const c = collectionOf(key);
      if (!c) return { ok: false, error: 'unknown' };
      writeCollectionInfo(c, { note: manualText(note, 2000) || null });
      return { ok: true };
    },
    async setCollectionPoster(key, file) {
      const c = collectionOf(key);
      if (!c) return { ok: false, error: 'unknown' };
      const made = manualPoster(`c${crypto.createHash('sha1').update(key).digest('hex').slice(0, 8)}`, file);
      if (!made) return { ok: false, error: 'bad_image' };
      const old = db.prepare('SELECT poster_file FROM collection_info WHERE drive_serial = ? AND rel_path = ?').get(c.serial, c.relPath)?.poster_file;
      writeCollectionInfo(c, { poster: made });
      if (old !== made) dropPosterFile(old);
      return { ok: true };
    },
    async clearCollectionPoster(key) {
      const c = collectionOf(key);
      if (!c) return { ok: false, error: 'unknown' };
      const old = db.prepare('SELECT poster_file FROM collection_info WHERE drive_serial = ? AND rel_path = ?').get(c.serial, c.relPath)?.poster_file;
      writeCollectionInfo(c, { poster: null });
      dropPosterFile(old);
      return { ok: true };
    },
    // pending folders for the review dialog: each with its rows (members) and how many are verified
    async getFolderReviews() { return search.reviews(); },
    // the owner ticks a guessed match: it becomes verified and is pinned, so no later rescan or queue run touches it
    async confirmGuess(key) {
      const e = search.find(key);
      if (!e || e.kind === 'collection') return { ok: false, error: 'unknown' };
      const ids = tagTargets(e);
      db.exec('BEGIN');
      try {
        for (const id of ids) db.prepare('UPDATE locations SET guessed = 0, pinned = 1 WHERE id = ?').run(id);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      search.invalidate();
      return { ok: true };
    },
    // the form shows what a picked folder holds before the series is saved: -> {ok, seasons:[{season, episodes}]} (nothing is written)
    async readSeriesFolder(dir) {
      const place = await manualPlace(String(dir ?? ''));
      if (place.error) return { ok: false, error: place.error };
      if (!isDir(dir)) return { ok: false, error: 'not_folder' };
      const r = readSeriesFolder(String(dir));
      return { ok: r.ok, seasons: r.seasons.map(({ season, episodes }) => ({ season, episodes })) };
    },
    // the same for a series already in the archive: what its folders show now (the form's "read from folder" button)
    async readSeriesOf(key) {
      const e = search.find(key);
      if (!e || e.kind !== 'series') return { ok: false, error: 'unknown' };
      const { counts } = await seasonsOnDisk(e);
      return { ok: true, seasons: [...counts].sort((a, b) => a[0] - b[0]).map(([season, episodes]) => ({ season, episodes })) };
    },
    async lookupManualFilm(link) {
      const parsed = parseLink(link);
      if (!parsed) return { ok: false, error: 'invalid_link' };
      if (parsed.imdbId && !key()) return { ok: false, error: 'bad_key' };
      try {
        const info = parsed.malId
          ? await jikan.byId(parsed.malId)
          : await createOmdb({ apiKey: key(), fetch: (url) => fetch(url, { signal: AbortSignal.timeout(12_000) }) }).byId(parsed.imdbId);
        if (!info.title) return { ok: false, error: 'not_found' };
        const kind = parsed.malId ? info.format : info.type; // an anime is a film or a series by its MyAnimeList format
        if (kind !== 'movie' && kind !== 'series') return { ok: false, error: 'unsupported' };
        const fields = manualFields({ ...info, kind });
        return { ok: true, fields, posterUrl: manualPosterUrl(info.posterUrl) };
      } catch (error) {
        return { ok: false, error: ['not_found', 'bad_key', 'quota'].includes(error.kind) ? error.kind : 'network' };
      }
    },
    // A film the owner types in: facts + picture + the file. It is a verified entry (pinned), so no scan, queue or fix run touches it;
    // it changes only through updateManualFilm or an Online Info Fix link the owner gives.
    async addManualFilm(f) {
      const v = manualFields(f ?? {});
      if (!v.title) return { ok: false, error: 'no_title' };
      const place = await manualPlace(String(f.filePath ?? ''));
      if (place.error) return { ok: false, error: place.error };
      if (db.prepare('SELECT 1 FROM locations WHERE drive_serial = ? AND rel_path = ?').get(place.serial, place.relPath)) return { ok: false, error: 'already' };
      // a series: the numbers the owner typed, else what its folder shows
      let rows = null;
      if (v.type === 'series') {
        rows = seasonCounts.clean(f.seasonEpisodes ?? []);
        if (rows === null) return { ok: false, error: 'bad_seasons' };
        if (!rows.length && isDir(f.filePath)) rows = readSeriesFolder(String(f.filePath)).seasons.map(({ season, episodes }) => ({ season, episodes, manual: false }));
      }
      let titleId;
      db.exec('BEGIN');
      try {
        titleId = Number(db.prepare(`INSERT INTO titles(source, title, year, type, plot, genres, director, actors, runtime, country, rating, rated, awards, total_seasons, ended)
          VALUES('manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            v.title, v.year, v.type, v.plot, v.genres, v.director, v.actors, v.runtime, v.country, v.rating, v.rated, v.awards, v.totalSeasons, v.ended).lastInsertRowid);
        db.prepare(`INSERT INTO locations(drive_serial, rel_path, folder_name, parsed_title, parsed_year, title_id, status, pinned)
          VALUES(?, ?, ?, ?, ?, ?, 'matched', 1)`).run(place.serial, place.relPath, place.name, v.title, v.year, titleId);
        if (rows?.length) seasonCounts.replace(db, titleId, rows);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      const onlinePoster = !f.posterPath && manualPosterUrl(f.onlinePoster);
      const poster = onlinePoster
        ? await savePoster(onlinePoster, postersDir, `manual-${titleId}-${Date.now()}`, (url) => fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12_000) }))
        : manualPoster(titleId, f.posterPath);
      if (poster) db.prepare('UPDATE titles SET poster_file = ? WHERE id = ?').run(poster, titleId);
      else if (onlinePoster) db.prepare('UPDATE titles SET poster_url = ? WHERE id = ?').run(onlinePoster, titleId); // the background job tries again
      search.invalidate();
      return { ok: true, key: `t:${titleId}`, posterMissing: Boolean(onlinePoster && !poster) };
    },
    // only what the owner typed: the fields sent replace the old ones, the others stay
    async updateManualFilm(key, f) {
      const e = search.find(key);
      if (!e) return { ok: false, error: 'unknown' };
      if (e.titleId == null) return { ok: false, error: 'not_manual' };
      const row = db.prepare('SELECT source, poster_file FROM titles WHERE id = ?').get(e.titleId);
      if (row?.source !== 'manual') return { ok: false, error: 'not_manual' };
      const v = manualFields({ ...e, kind: e.kind, ...f, genres: f.genres ?? e.genres });
      if (!v.title) return { ok: false, error: 'no_title' };
      const rows = v.type === 'series' && f.seasonEpisodes !== undefined ? seasonCounts.clean(f.seasonEpisodes) : undefined;
      if (rows === null) return { ok: false, error: 'bad_seasons' };
      db.prepare('UPDATE titles SET title = ?, year = ?, type = ?, plot = ?, genres = ?, director = ?, actors = ?, runtime = ?, country = ?, rating = ?, rated = ?, awards = ?, total_seasons = ?, ended = ? WHERE id = ?')
        .run(v.title, v.year, v.type, v.plot, v.genres, v.director, v.actors, v.runtime, v.country, v.rating, v.rated, v.awards, v.totalSeasons, v.ended, e.titleId);
      db.prepare('UPDATE locations SET parsed_title = ?, parsed_year = ? WHERE title_id = ?').run(v.title, v.year, e.titleId);
      if (rows) seasonCounts.replace(db, e.titleId, rows);
      if (f.posterPath) {
        const poster = manualPoster(e.titleId, f.posterPath);
        if (poster) {
          db.prepare('UPDATE titles SET poster_file = ? WHERE id = ?').run(poster, e.titleId);
          if (row.poster_file?.startsWith('manual-')) fs.rmSync(path.join(postersDir, path.basename(row.poster_file)), { force: true });
        }
      }
      search.invalidate();
      return { ok: true };
    },
    // the file moved: the same manual film also lives at the new path (the old location stays and shows as missing/offline until removed)
    async addManualPath(key, filePath) {
      const e = search.find(key);
      if (!e) return { ok: false, error: 'unknown' };
      if (e.titleId == null || db.prepare('SELECT source FROM titles WHERE id = ?').get(e.titleId)?.source !== 'manual') return { ok: false, error: 'not_manual' };
      const place = await manualPlace(String(filePath ?? ''));
      if (place.error) return { ok: false, error: place.error };
      if (!db.prepare('SELECT 1 FROM locations WHERE drive_serial = ? AND rel_path = ?').get(place.serial, place.relPath)) {
        db.prepare(`INSERT INTO locations(drive_serial, rel_path, folder_name, parsed_title, parsed_year, title_id, status, pinned)
          VALUES(?, ?, ?, ?, ?, ?, 'matched', 1)`).run(place.serial, place.relPath, place.name, e.title, e.year, e.titleId);
        search.invalidate();
      }
      return { ok: true };
    },
    async getPlaylists() { return playlists.list(db); },
    async getPlaylist(id) {
      const p = db.prepare('SELECT id, name, note FROM playlists WHERE id = ?').get(id);
      return p ? { ok: true, ...p, ...playlistView(id) } : { ok: false, error: 'unknown' };
    },
    async createPlaylist(f) { return playlists.create(db, f ?? {}, now()); },
    async updatePlaylist(id, f) { return playlists.update(db, id, f ?? {}); },
    async deletePlaylist(id) { return playlists.remove(db, id) ? { ok: true } : { ok: false, error: 'unknown' }; },
    async addToPlaylist(id, keys) {
      if (!playlists.exists(db, id)) return { ok: false, error: 'unknown' };
      return { ok: true, added: playlists.addRefs(db, id, playlistRefs(keys)) };
    },
    async setPlaylistItems(id, keys) {
      if (!playlists.exists(db, id)) return { ok: false, error: 'unknown' };
      playlists.setRefs(db, id, playlistRefs(keys));
      return { ok: true };
    },
    async removeFromPlaylist(id, key) {
      if (!playlists.exists(db, id)) return { ok: false, error: 'unknown' };
      const e = search.find(key);
      if (e) for (const r of playlistRefs([key])) playlists.removeRef(db, id, r);
      return { ok: true };
    },
    // a collection named after the film, holding it and the other films of its series, oldest first
    async createPlaylistFromRelated(key) {
      const e = search.find(key);
      if (!e || e.kind === 'collection' || e.titleId == null) return { ok: false, error: 'unknown' };
      const same = [e, ...relatedTo(e, search.query({}).entries)].sort((a, b) => (/\d{4}/.exec(a.year)?.[0] ?? 9999) - (/\d{4}/.exec(b.year)?.[0] ?? 9999));
      const made = playlists.create(db, { name: franchiseKey(e.title).replace(/(^|\s)\S/g, (c) => c.toUpperCase()) || e.title, note: '' }, now());
      if (!made.ok) return made;
      playlists.setRefs(db, made.id, playlistRefs(same.map((x) => x.key)));
      return made;
    },
    // "Remove" from the archive view: only the app forgets to show it, the folder on the disk is never touched and a rescan keeps it hidden
    async hideEntry(key) {
      const e = search.find(key);
      if (!e) return { ok: false, error: 'unknown' };
      for (const id of tagTargets(e)) db.prepare('UPDATE locations SET hidden = 1 WHERE id = ?').run(id);
      search.invalidate();
      return { ok: true };
    },
    // bulk "remove from archive": same as hideEntry for each key; nothing on the disk is touched
    async hideEntries(keys) {
      let count = 0;
      for (const key of (Array.isArray(keys) ? keys : []).slice(0, 5000)) {
        const e = typeof key === 'string' ? search.find(key) : null;
        if (!e) continue;
        for (const id of tagTargets(e)) db.prepare('UPDATE locations SET hidden = 1 WHERE id = ?').run(id);
        count += 1;
      }
      search.invalidate();
      return { ok: true, count };
    },
    // "Remove" on a folder-review row: hides the row's folders (same as hideEntry); the disk is never touched, restore in Settings or by adding the folder again
    async hideLocations(ids) {
      let count = 0;
      for (const id of (Array.isArray(ids) ? ids : []).slice(0, 500)) {
        if (Number.isInteger(id)) count += db.prepare('UPDATE locations SET hidden = 1 WHERE id = ? AND hidden = 0').run(id).changes;
      }
      search.invalidate();
      return { ok: count > 0, count, ...(count ? {} : { error: 'unknown' }) };
    },
    async getHidden() {
      return db.prepare(`SELECT l.id, l.rel_path AS relPath, COALESCE(d.label, l.drive_serial) AS driveLabel, COALESCE(t.title, l.parsed_title, l.folder_name) AS title
        FROM locations l LEFT JOIN drives d ON d.serial = l.drive_serial LEFT JOIN titles t ON t.id = l.title_id
        WHERE l.hidden = 1 ORDER BY title COLLATE NOCASE`).all().map((r) => ({ ...r }));
    },
    async unhide(id) {
      const r = db.prepare('UPDATE locations SET hidden = 0 WHERE id = ? AND hidden = 1').run(id);
      if (!r.changes) return { ok: false, error: 'unknown' };
      search.invalidate();
      return { ok: true };
    },
    // dub / sub set by hand on every folder of the entry (a collection: of every film in it). value true/false, or null = automatic again
    async setQualityMark(key, flag, value) {
      if (flag !== 'dub' && flag !== 'sub') return { ok: false, error: 'bad_flag' };
      const e = search.find(key);
      if (!e) return { ok: false, error: 'unknown' };
      const ids = tagTargets(e);
      if (!ids.length) return { ok: false, error: 'unknown' };
      const del = db.prepare('DELETE FROM quality_marks WHERE location_id = ? AND flag = ?');
      const put = db.prepare('INSERT OR REPLACE INTO quality_marks(location_id, flag, value) VALUES(?, ?, ?)');
      for (const id of ids) {
        if (value === null || value === undefined) del.run(id, flag); else put.run(id, flag, value ? 1 : 0);
      }
      search.invalidate();
      return { ok: true };
    },
    // other names (Persian ones, mostly) the film can be found by; they stay with the folder like tags do
    // the price calculator in the invoice settings: what would this many movies, seasons and single episodes cost
    // `prices` (typed in the form, not saved yet) win over the saved ones; trying them saves nothing
    async calcPrice(counts = {}, prices = {}) {
      const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
      const price = (k) => (prices[k] == null || prices[k] === '' ? getSetting(db, k) : (Number(prices[k]) > 0 ? Number(prices[k]) : 0));
      const r = orders.priceCount({ movies: n(counts.movies), seasons: n(counts.seasons), episodes: n(counts.episodes) },
        { priceMovie: price('priceMovie'), priceSeason: price('priceSeason'), priceEpisode: price('priceEpisode') });
      return r ? { ok: true, ...r } : { ok: true, total: null };
    },
    // the one Persian name of a film: replaces whatever was there; empty text removes it
    async setPersianName(key, text) {
      const name = tags.normalizeTag(text, tags.ALIAS_MAX);
      if (name === 'too_long') return { ok: false, error: 'too_long' };
      const e = search.find(key);
      if (!e || e.kind === 'collection') return { ok: false, error: 'unknown' };
      const ids = tagTargets(e);
      db.exec('BEGIN');
      try {
        for (const id of ids) db.prepare('DELETE FROM aliases WHERE location_id = ?').run(id);
        if (name) tags.addAlias(db, ids, name);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      search.invalidate();
      return { ok: true };
    },
    planTransfer,
    startTransfer,
    // the owner's named copy lists (what is in each and where it goes); the renderer keeps them in memory and saves on change
    async getCopyLists() {
      return getSetting(db, 'copyLists') ?? [];
    },
    async saveCopyLists(lists) {
      const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
      const clean = (Array.isArray(lists) ? lists : []).slice(0, 30).flatMap((l) => {
        const id = str(l?.id, 40);
        const name = str(l?.name, 100);
        if (!id || name === null) return [];
        const items = (Array.isArray(l.items) ? l.items : []).slice(0, 5000)
          .filter((x) => Array.isArray(x) && str(x[0], 300) && typeof x[1] === 'string')
          .map((x) => [x[0], x[1].slice(0, 200)]);
        const phoneKeys = (Array.isArray(l.phoneKeys) ? l.phoneKeys : []).slice(0, 5000).filter((k) => str(k, 300));
        // the seasons / episodes the customer chose, per film (see cleanPick)
        const picks = {};
        for (const [k, v] of Object.entries(l.picks && typeof l.picks === 'object' ? l.picks : {}).slice(0, 5000)) {
          const p = cleanPick(v);
          if (str(k, 300) && (p.seasons.length || Object.keys(p.episodes).length)) picks[k] = p;
        }
        return [{ id, name, dest: str(l.dest, 500) ?? '', items, customer: str(l.customer, 80) ?? '', phone: str(l.phone, 30) ?? '', note: str(l.note, 200) ?? '', phoneKeys, picks, wishId: Number.isInteger(l.wishId) && l.wishId > 0 ? l.wishId : null }];
      });
      setSetting(db, 'copyLists', clean);
      return { ok: true };
    },
    async getCopies() {
      const until = now();
      return copies.listCopies(db, { after: until - RECENT_COPY_MS, until })
        .map((copy) => ({ ...copy, expiresAt: copy.lastSuccess + RECENT_COPY_MS }));
    },
    // read-only check of a finished copy; `deep` re-reads every file and compares its SHA-256
    verifyCopy(id, { deep = true } = {}, onProgress = () => {}) {
      return exclusive(async (ac) => {
        const c = copyRow(id);
        if (!c) return { ok: false, error: 'unknown' };
        const r = await checkCopy(c, { deep, signal: ac.signal, onProgress });
        if (r.cancelled) return { ok: true, cancelled: true };
        const state = r.problems.length ? 'problem' : 'ok';
        copies.markChecked(db, id, state, now());
        return { ok: true, cancelled: false, state, checked: r.files.length, problems: copies.problemsByTitle(r.files, c.target, r.problems) };
      });
    },
    // check deeply, copy broken or missing files again from their sources, check those again
    repairCopy(id, onProgress = () => {}) {
      return exclusive(async (ac) => {
        if (!copyRow(id)) return { ok: false, error: 'unknown' };
        const v = await checkAndFix(id, ac, onProgress);
        return { ok: true, repaired: v.repaired, failed: v.failed, cancelled: v.cancelled, verify: v };
      });
    },
    async removeCopy(id) {
      copies.removeCopy(db, id);
      return { ok: true };
    },
    // while a copy runs: films added to / taken off its list. Not yet copied ones are dropped, the one being copied is stopped
    // and its files removed; a film already on the drive stays there (`kept`).
    async updateTransfer({ add = [], remove = [], picks = null } = {}) {
      if (!liveTransfer) return { ok: false, error: 'idle' };
      const live = liveTransfer;
      const { removed, kept } = live.remove(remove);
      const added = add.length ? await live.track(live.add(add, picks)) : 0;
      return { ok: true, added, removed, kept };
    },
    // see seasonsOf
    async getSeasons(key) { return seasonsOf(key); },
    // the same customer? (name compared the way the order history does)
    async customerKey(name) { return orders.customerKey(String(name ?? '')); },
    // what a customer's new selection changes in the list already made for them
    async diffWish(arg) { return diffWish(arg ?? {}); },
    async cancelTransfer() {
      transferAbort?.abort();
    },
    async addTags(keys, text) {
      return manyTags(keys, text, tags.addTag);
    },
    async removeTags(keys, text) {
      return manyTags(keys, text, tags.removeTag);
    },
    async getTags() {
      return search.tagList();
    },
    // ---- series calendar ----
    async getVersion() {
      return version;
    },
    async calendarList() {
      return calendar.list(now());
    },
    async calendarAdd(data) {
      let title = data.title;
      if (data.key) {
        const e = search.find(data.key);
        if (!e) return { ok: false, error: 'unknown' };
        title = title || e.title;
      }
      return calendar.add({ ...data, title }, now());
    },
    async calendarUpdate(id, patch) {
      return calendar.update(id, patch, now());
    },
    // "the new episode is downloaded": the last season's folder should hold that episode; if it does not, the owner is told first
    // (ignore: true = he says it is fine, whatever the folder holds). A manual series then counts the episode too.
    async calendarTick(id, { ignore = false } = {}) {
      const r = calendar.list(now()).find((x) => x.id === id);
      if (!r) return { ok: false, error: 'unknown' };
      const e = r.key ? search.find(r.key) : null;
      if (e && r.episode != null && !ignore) {
        const disk = await lastSeasonOnDisk(e);
        if (disk && disk.episodes < r.episode) return { ok: false, error: 'folder_behind', episode: r.episode, found: disk.episodes, season: disk.season };
      }
      const res = calendar.tick(id, now());
      if (res.ok && e?.manual && e.kind === 'series' && r.episode != null && seasonCounts.reach(db, e.titleId, r.episode)) search.invalidate();
      return res;
    },
    async calendarSkip(id) {
      return calendar.skip(id);
    },
    async calendarRemove(id) {
      calendar.remove(id);
      return { ok: true };
    },
    // a series (or anime) that OMDb does not say has finished can be put on the calendar
    async getAiring(key) {
      const e = search.find(key);
      // the online source's own word wins (a link on an entry typed by hand brings it); no word = read the year as written
      const ended = !!e && (e.ended ?? isEnded(e.year));
      const canAir = !!e && (e.kind === 'series' || e.type === 'anime') && !ended;
      return { canAir, ended, reminder: calendar.forKey(key) };
    },
    async getEpisodes(titleId) {
      const seasons = new Map();
      for (const e of db.prepare('SELECT season, number, name, released, rating, plot FROM episodes WHERE title_id = ? ORDER BY season, number').all(titleId)) {
        if (!seasons.has(e.season)) seasons.set(e.season, { season: e.season, episodes: [] });
        seasons.get(e.season).episodes.push({ number: e.number, name: e.name, released: e.released, rating: e.rating, plot: e.plot || null });
      }
      return [...seasons.values()];
    },
    // translates stored plots in the background; the renderer starts it on launch and from the settings
    async startPretranslate(onProgress = () => {}) {
      if (translating) return { ok: false, error: 'busy' };
      translating = new AbortController();
      try {
        const translator = createTranslator({ fetch, email: getSetting(db, 'translateEmail') });
        const r = await pretranslate(db, translator, {
          pause: translatePause, signal: translating.signal, onProgress: (p) => onProgress({ type: 'translate', ...p }),
        });
        return { ok: true, ...r };
      } finally {
        translating = null;
      }
    },
    async stopPretranslate() {
      translating?.abort();
    },
    // Hover preview of a card: the plot as it is stored (no network; a translation only if one is already stored). `null` = nothing to show.
    async getPlotPreview(key) {
      const e = typeof key === 'string' ? search.find(key) : null;
      if (!e || !e.plot) return null;
      return { plot: e.plot, plotFa: e.plotFa || null, translated: e.plotFa ? null : readTranslation(db, e.plot) };
    },
    async translate(text) {
      try {
        const translator = createTranslator({ fetch, email: getSetting(db, 'translateEmail') });
        return { ok: true, text: await translateCached(db, translator, text) };
      } catch (e) {
        if (e.kind) return { ok: false, error: e.kind };
        throw e;
      }
    },
    // The Persian plot typed by the owner; empty text clears it (the machine translation shows again). The renderer asks him to confirm
    // before it replaces a translation with a typed text or the other way round, so nothing is swapped here without that.
    async setPlotFa(key, text) {
      const e = typeof key === 'string' ? search.find(key) : null;
      if (!e || e.kind === 'collection' || e.titleId == null) return { ok: false, error: 'unknown' };
      const clean = String(text ?? '').replace(/\r\n?/g, '\n').trim();
      if (clean.length > 4000) return { ok: false, error: 'too_long' };
      db.prepare('UPDATE titles SET plot_fa = ? WHERE id = ?').run(clean || null, e.titleId);
      search.invalidate();
      return { ok: true };
    },
    async openLocation(locationId) {
      const l = db.prepare('SELECT drive_serial, rel_path FROM locations WHERE id = ?').get(locationId);
      return l ? openRel(l.drive_serial, l.rel_path) : { ok: false, error: 'unknown' };
    },
    // only a folder that some stored location names as its collection can be opened this way
    async openCollection(driveSerial, relPath) {
      const known = db.prepare('SELECT 1 FROM locations WHERE drive_serial = ? AND collection = ?').get(driveSerial, relPath);
      return known ? openRel(driveSerial, relPath) : { ok: false, error: 'unknown' };
    },
    async openImdb(titleId) {
      const id = db.prepare('SELECT imdb_id FROM titles WHERE id = ?').get(titleId)?.imdb_id;
      if (!/^tt\d{7,10}$/.test(id || '')) return { ok: false };
      await openExternal(`https://www.imdb.com/title/${id}/`);
      return { ok: true };
    },
    checkUpdate: () => updater.check(),
    downloadUpdate: (onProgress = () => {}) => updater.download(onProgress),
    installUpdate() { updater.install(); },
    applyFix: fixLocation,
    async getCandidates(locationId, query = '') {
      if (!key()) return { ok: false, error: 'bad_key' };
      try {
        return { ok: true, candidates: await fix.getCandidates(db, locationId, deps(), query) };
      } catch (e) {
        if (e.kind) return { ok: false, error: e.kind };
        throw e;
      }
    },
    async pickCandidate(locationId, imdbId) {
      return fixLocation({ locationId }, imdbId);
    },
    async getCatalogInfo() {
      return catalogInfo();
    },
    getCatalogCode: catalogCode.current,
    refreshCatalogCode: catalogCode.rotate,
    async openCatalogPage(destination = 'local') {
      const catalogUrl = destination === 'internet' ? tunnel.status().url : catalogUrlNow();
      if (!catalogUrl) return { ok: false };
      await openExternal(catalogUrl);
      return { ok: true };
    },
    async startCatalog() {
      try {
        const { port } = await catalogServer.start(getSetting(db, 'catalogPort'));
        catalogPortNow = port;
      } catch (e) {
        return { ok: false, error: e.code === 'EADDRINUSE' ? 'port_busy' : 'start_failed' };
      }
      setSetting(db, 'phoneCatalog', true);
      return { ok: true, ...(await catalogInfo()) };
    },
    // reachable from a customer's own mobile data: a public HTTPS address on Render that forwards to the catalog
    async startInternet() {
      if (!catalogServer.running) return { ok: false, error: 'catalog_off' };
      const r = await tunnel.start(catalogPortNow);
      if (r.ok) setSetting(db, 'phoneInternet', true);
      return r.ok ? { ok: true, internet: await internetInfo() } : { ok: false, error: r.error, internet: await internetInfo() };
    },
    async stopInternet() {
      await tunnel.stop();
      setSetting(db, 'phoneInternet', false);
      return { ok: true, internet: await internetInfo() };
    },
    async stopCatalog() {
      await tunnel.stop();
      setSetting(db, 'phoneInternet', false);
      await catalogServer.stop();
      setSetting(db, 'phoneCatalog', false);
      return { ok: true };
    },
    // at launch: bring the catalog back when it was left on
    async initCatalog() {
      if (getSetting(db, 'phoneCatalog')) {
        await this.startCatalog();
        if (getSetting(db, 'phoneInternet')) this.startInternet().catch(() => {}); // takes a few seconds: the window does not wait for it
      }
      return catalogInfo();
    },
    async getWishes() {
      return db.prepare('SELECT id, name, phone, note, created, updated, applied, items FROM wishes ORDER BY COALESCE(updated, created) DESC, id DESC').all()
        .map((w) => ({ ...w, items: JSON.parse(w.items) }));
    },
    // a customer's list was moved into a copy list (version = updated ?? created); applied lists older than two weeks are dropped so the inbox never fills up
    async markWishApplied(id, version) {
      if (!Number.isFinite(version)) return { ok: false };
      db.prepare('UPDATE wishes SET applied = ? WHERE id = ? AND COALESCE(updated, created) = ?').run(version, id, version);
      db.prepare('DELETE FROM wishes WHERE applied IS NOT NULL AND COALESCE(updated, created) < ?').run(now() - 14 * 86400000);
      return { ok: true };
    },
    async removeWish(id) {
      db.prepare('DELETE FROM wishes WHERE id = ?').run(id);
      return { ok: true };
    },
    posterPath(file) {
      return path.join(postersDir, path.basename(file));
    },
  };
}

module.exports = { createApi };
