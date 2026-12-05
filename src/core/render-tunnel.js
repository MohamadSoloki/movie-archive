'use strict';

const { randomBytes } = require('node:crypto');
const { isIP } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { CONTENT_TYPES, RESPONSE_LIMIT, isCatalogRequest, readLimited } = require('./render-protocol');
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const WORKERS = 6;

function renderOrigin(value) {
  try {
    const url = new URL(value);
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    if (url.protocol === 'https:' && /^[a-z0-9-]+\.onrender\.com$/.test(url.hostname) && !url.port) return url.origin;
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1') return url.origin; // local pilot
  } catch { /* configuration is incomplete */ }
  return null;
}

function createRenderTunnel({
  url = process.env.MOVIE_ARCHIVE_RENDER_URL,
  token = process.env.MOVIE_ARCHIVE_RENDER_TOKEN,
  getCredentials = () => ({ url, token }),
  fetch = globalThis.fetch,
  relayFetch = fetch,
} = {}) {
  const localKey = randomBytes(32).toString('hex');
  let session = null;
  let lastHealthy = 0;
  let state = { state: 'off', url: null, error: null };
  function renderClientAddress(req) {
    if (!session || !LOOPBACK.has(req.socket.remoteAddress) || req.headers['x-movie-archive-local-key'] !== localKey) return null;
    const ip = req.headers['x-movie-archive-client-ip'];
    return isIP(String(ip ?? '')) ? ip : null;
  }
  async function relay(path, current, options = {}) {
    return relayFetch(current.base + path, {
      method: 'POST', redirect: 'error', body: options.body,
      headers: { authorization: 'Bearer ' + current.token, ...options.headers },
      signal: AbortSignal.any([current.signal, AbortSignal.timeout(options.timeout ?? 8_000)]),
    });
  }
  async function forward(current, port, job) {
    if (!/^[0-9a-f-]{36}$/.test(job?.id ?? '') || !isCatalogRequest(job.method, job.target)) return;
    let status = 502;
    let type = 'application/json; charset=utf-8';
    let body = Buffer.from('{"ok":false,"error":"catalog_response"}');
    try {
      const result = await fetch('http://127.0.0.1:' + port + job.target, {
        method: job.method, redirect: 'error', body: job.method === 'POST' ? job.body : undefined,
        headers: {
          'content-type': 'application/json',
          'x-movie-archive-local-key': localKey,
          'x-movie-archive-client-ip': isIP(String(job.ip ?? '')) ? job.ip : '',
        },
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(8_000)]),
      });
      const mime = result.headers.get('content-type');
      if (CONTENT_TYPES.has(mime)) {
        body = await readLimited(result.body, RESPONSE_LIMIT);
        status = result.status;
        type = mime;
      } else {
        await result.body?.cancel();
      }
    } catch { /* report the unsuccessful upstream request */ }
    if (!current.signal.aborted) {
      const response = await relay('/__render/result/' + job.id, current, {
        body, headers: { 'content-type': type, 'x-catalog-status': String(status) },
      });
      await response.body?.cancel();
    }
  }

  async function work(current, port) {
    while (!current.signal.aborted) {
      try {
        const response = await relay('/__render/next', current);
        if (response.status !== 200 && response.status !== 204) {
          await response.body?.cancel();
          throw new Error('Poll failed');
        }
        if (session === current) lastHealthy = Date.now();
        if (response.status === 200) await forward(current, port, await response.json());
      } catch {
        if (current.signal.aborted) break;
        try { await delay(1500, undefined, { signal: current.signal }); } catch { break; }
      }
    }
  }

  return {
    status() {
      if (state.state === 'on' && Date.now() - lastHealthy > 25_000) return { state: 'error', url: null, error: 'render_connection' };
      return { ...state };
    },
    renderClientAddress,
    async start(port) {
      if (session && state.state === 'starting') return { ok: false, error: 'render_connection' };
      if (session && Date.now() - lastHealthy <= 25_000) return { ok: true, url: session.base };
      session?.abort();
      session = null;
      const credentials = getCredentials();
      const base = renderOrigin(credentials.url);
      if (!base || typeof credentials.token !== 'string' || credentials.token.length < 32) {
        state = { state: 'error', url: null, error: 'render_config' };
        return { ok: false, error: state.error };
      }
      const controller = new AbortController();
      const current = { base, token: credentials.token, signal: controller.signal, abort: () => controller.abort() };
      session = current;
      state = { state: 'starting', url: null, error: null };
      try {
        const result = await relay('/__render/ready', current, { timeout: 75_000 });
        await result.body?.cancel();
        if (result.status !== 204) throw new Error(result.status === 401 ? 'render_auth' : 'render_connection');
        if (session !== current) return { ok: false, error: 'render_connection' };
        lastHealthy = Date.now();
        state = { state: 'on', url: base, error: null };
        for (let i = 0; i < WORKERS; i++) work(current, port);
        return { ok: true, url: base };
      } catch (error) {
        const kind = error.message === 'render_auth' ? 'render_auth' : 'render_connection';
        if (session === current) {
          session = null;
          state = { state: 'error', url: null, error: kind };
        }
        return { ok: false, error: kind };
      }
    },
    async stop() {
      session?.abort();
      session = null;
      state = { state: 'off', url: null, error: null };
    },
  };
}

module.exports = { createRenderTunnel };
