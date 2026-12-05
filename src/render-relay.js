'use strict';

const http = require('node:http');
const { isIP } = require('node:net');
const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const { REQUEST_LIMIT, RESPONSE_LIMIT, CONTENT_TYPES, isCatalogRequest, readLimited } = require('./core/render-protocol');

const OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>کاتالوگ در دسترس نیست</title><main dir="rtl" style="font:18px system-ui;max-width:36rem;margin:10vh auto;padding:1rem"><h1>کاتالوگ در دسترس نیست</h1><p>برنامهٔ متصدی به سایت متصل نیست. بعداً دوباره امتحان کنید.</p></main>';
const POLL_WAIT = 4500;
const REQUEST_WAIT = 12_000;
const LIMIT = 32;
const sha = (s) => createHash('sha256').update(s).digest();

function reply(res, status, body, type = 'application/json; charset=utf-8') {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

function createRelay({ token, behindRender = false }) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('Set MOVIE_ARCHIVE_RENDER_TOKEN to a secret of at least 32 characters.');
  const expected = sha('Bearer ' + token);
  const jobs = new Map(), polls = new Set();
  const fail = (res, status, error) => reply(res, status, JSON.stringify({ ok: false, error }));
  const offline = (res, path) => path === '/' ? reply(res, 503, OFFLINE, 'text/html; charset=utf-8') : fail(res, 503, 'catalog_offline');
  function clientIp(req) {
    // When deployed on Render take the edge-appended address, never a caller's initial XFF entry.
    const forwarded = behindRender ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '';
    return isIP(forwarded) ? forwarded : req.socket.remoteAddress;
  }
  function dispatch() {
    for (const [id, job] of jobs) {
      if (!polls.size) break;
      if (!job.request) continue;
      const send = polls.values().next().value;
      polls.delete(send);
      send(id, job.request);
      job.request = null;
    }
  }

  async function handle(req, res) {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/healthz') return reply(res, 200, '{"ok":true}');
    if (path.startsWith('/__render/')) {
      if (!timingSafeEqual(expected, sha(String(req.headers.authorization ?? '')))) return fail(res, 401, 'unauthorized');
      if (req.method !== 'POST') return fail(res, 405, 'method');
      if (path === '/__render/ready') return reply(res, 204);
      if (path === '/__render/next') {
        if (polls.size >= 12) return fail(res, 429, 'poll_limit');
        const cleanup = () => { clearTimeout(timer); polls.delete(send); };
        const send = (id, request) => { cleanup(); reply(res, 200, JSON.stringify({ id, ...request })); };
        const timer = setTimeout(() => { cleanup(); reply(res, 204); }, POLL_WAIT);
        res.once('close', cleanup);
        polls.add(send);
        return dispatch();
      }
      const match = /^\/__render\/result\/([0-9a-f-]{36})$/.exec(path);
      if (!match) return fail(res, 404, 'not_found');
      const job = jobs.get(match[1]);
      if (!job || job.request) return fail(res, 404, 'not_found');
      const status = Number(req.headers['x-catalog-status']);
      const type = req.headers['content-type'];
      if (!Number.isInteger(status) || status < 200 || status > 599 || !CONTENT_TYPES.has(type)) {
        job.finish(502, '{"ok":false,"error":"catalog_response"}');
        return fail(res, 400, 'catalog_response');
      }
      try {
        const data = await readLimited(req, RESPONSE_LIMIT);
        job.finish(status, data, type);
        return reply(res, 204);
      } catch {
        job.finish(502, '{"ok":false,"error":"catalog_response"}');
        return fail(res, 413, 'body_limit');
      }
    }

    if (!isCatalogRequest(req.method, req.url)) return fail(res, 404, 'not_found');
    if (!polls.size && !jobs.size) return offline(res, path);
    let body;
    try {
      body = req.method === 'POST' ? (await readLimited(req, REQUEST_LIMIT)).toString('utf8') : undefined;
    } catch { return fail(res, 413, 'body_limit'); }
    if (res.destroyed) return;
    if (jobs.size >= LIMIT) return fail(res, 503, 'busy');
    if (!polls.size && !jobs.size) return offline(res, path);
    const id = randomUUID();
    const cleanup = () => { clearTimeout(timer); jobs.delete(id); };
    const timer = setTimeout(() => { cleanup(); offline(res, path); }, REQUEST_WAIT);
    res.once('close', cleanup);
    jobs.set(id, {
      request: { method: req.method, target: req.url, body, ip: clientIp(req) },
      finish: (status, data, type) => { cleanup(); reply(res, status, data, type); },
    });
    dispatch();
  }

  return http.createServer({ requestTimeout: 15_000 }, (req, res) => {
    handle(req, res).catch(() => fail(res, 500, 'relay_error'));
  });
}

if (require.main === module) {
  createRelay({ token: process.env.MOVIE_ARCHIVE_RENDER_TOKEN, behindRender: process.env.RENDER === 'true' })
    .listen(Number(process.env.PORT ?? 10000), '0.0.0.0');
}

module.exports = { createRelay };
