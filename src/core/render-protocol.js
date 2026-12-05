'use strict';

const REQUEST_LIMIT = 16 * 1024;
const RESPONSE_LIMIT = 16 * 1024 * 1024;
const CONTENT_TYPES = new Set(['text/html; charset=utf-8', 'application/json; charset=utf-8', 'image/jpeg', 'font/woff2']);
const ROUTES = new Set(['/', '/api/films', '/api/info', '/api/detail', '/api/seasons', '/font.woff2']);

function isCatalogRequest(method, target) {
  if (typeof target !== 'string' || target.length > 4096 || !target.startsWith('/') || /^\/[/\\]/.test(target)) return false;
  const path = target.split('?')[0];
  return method === 'POST' ? path === '/api/wish'
    : method === 'GET' && (ROUTES.has(path) || /^\/poster\/[^/\\]+$/.test(path));
}

async function readLimited(stream, limit) {
  const chunks = [];
  let size = 0;
  let over = false;
  for await (const chunk of stream ?? []) {
    size += chunk.length ?? chunk.byteLength;
    if (size > limit) { over = true; break; }
    chunks.push(Buffer.from(chunk));
  }
  if (over) throw new RangeError('Body limit exceeded');
  return Buffer.concat(chunks, size);
}

module.exports = { REQUEST_LIMIT, RESPONSE_LIMIT, CONTENT_TYPES, isCatalogRequest, readLimited };
