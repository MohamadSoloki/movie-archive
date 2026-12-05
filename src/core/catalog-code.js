'use strict';
const { randomInt } = require('node:crypto');

const DEFAULT_ROTATION_MINUTES = 60;
const MAX_ROTATION_MINUTES = 24 * 60;
const MAX_FAILED_ATTEMPTS = 5;
const MAX_TRACKED_ADDRESSES = 4096;

function rotationMinutes(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_ROTATION_MINUTES ? n : DEFAULT_ROTATION_MINUTES;
}

function createCatalogCode({ readSettings, clock = Date.now }) {
  let active = null;
  const failed = new Map();

  function current() {
    const settings = readSettings();
    if (!settings.enabled) {
      active = null;
      failed.clear();
      return { enabled: false };
    }
    const now = clock();
    const minutes = rotationMinutes(settings.minutes);
    if (!active || active.minutes !== minutes || active.expiresAt <= now) draw(minutes, now);
    return { enabled: true, code: active.code, expiresAt: active.expiresAt, minutes: active.minutes };
  }

  // a new code, never the same as the one before; the failed-attempt counters start again
  function draw(minutes, now) {
    const previous = active?.code;
    const n = randomInt(previous === undefined ? 101 : 100);
    active = { code: previous !== undefined && n >= previous ? n + 1 : n, minutes, expiresAt: now + minutes * 60_000 };
    failed.clear();
  }

  // the shop asks for a fresh code now (a full period again)
  function rotate() {
    if (!readSettings().enabled) return current();
    draw(rotationMinutes(readSettings().minutes), clock());
    return current();
  }

  function check(code, address) {
    const expected = current();
    if (!expected.enabled) return null;
    if (code == null) return 'shop_code_required';
    if (!Number.isInteger(code) || code < 0 || code > 100) return 'shop_code_invalid';
    const attempts = failed.get(address) ?? 0;
    if (attempts >= MAX_FAILED_ATTEMPTS || (!attempts && failed.size >= MAX_TRACKED_ADDRESSES)) return 'shop_code_locked';
    if (code === expected.code) return null;
    failed.set(address, attempts + 1);
    return 'shop_code_invalid';
  }

  return { current, check, rotate };
}

module.exports = { createCatalogCode, rotationMinutes, DEFAULT_ROTATION_MINUTES };
