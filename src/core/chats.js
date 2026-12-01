'use strict';

// Saved chats of the AI menu: each chat is its own list of messages, so topics never mix.
// A message is `ok` (text), `offtopic` (the model refused a non-film question) or `error` (content = the error kind).
// Film cards are stored as keys only and looked up again when the chat is opened, so they follow the archive.
const TITLE_MAX = 60;
const TEXT_MAX = 20000;

const clean = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const list = (db) => db.prepare('SELECT id, title, updated FROM chats ORDER BY updated DESC, id DESC').all().map((r) => ({ ...r }));
const exists = (db, id) => !!db.prepare('SELECT 1 FROM chats WHERE id = ?').get(id);

function create(db, now) {
  return { ok: true, id: Number(db.prepare('INSERT INTO chats(title, created, updated) VALUES(\'\', ?, ?)').run(now, now).lastInsertRowid) };
}

function get(db, id) {
  const chat = db.prepare('SELECT id, title, updated FROM chats WHERE id = ?').get(id);
  if (!chat) return null;
  const messages = db.prepare('SELECT role, status, content, keys FROM chat_messages WHERE chat_id = ? ORDER BY id').all(id)
    .map((m) => ({ role: m.role, status: m.status, content: m.content, keys: m.keys ? JSON.parse(m.keys) : [] }));
  return { chat: { ...chat }, messages };
}

function rename(db, id, title) {
  const t = clean(title, TITLE_MAX);
  if (!t) return { ok: false, error: 'empty' };
  if (!exists(db, id)) return { ok: false, error: 'unknown' };
  db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(t, id);
  return { ok: true };
}

function remove(db, id) {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM chat_messages WHERE chat_id = ?').run(id);
    db.prepare('DELETE FROM chats WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { ok: true };
}

// the first user message names an unnamed chat; every message moves the chat to the top of the list
function addMessage(db, id, { role, status = 'ok', content, keys = [] }, now) {
  if (!exists(db, id)) return { ok: false, error: 'unknown' };
  db.prepare('INSERT INTO chat_messages(chat_id, role, status, content, keys, created) VALUES(?, ?, ?, ?, ?, ?)')
    .run(id, role, status, String(content ?? '').slice(0, TEXT_MAX), keys.length ? JSON.stringify(keys) : null, now);
  db.prepare('UPDATE chats SET updated = ? WHERE id = ?').run(now, id);
  if (role === 'user') db.prepare('UPDATE chats SET title = ? WHERE id = ? AND title = \'\'').run(clean(content, TITLE_MAX), id);
  return { ok: true };
}

// what the model gets: the last `limit` typed turns of this chat; errors are not part of the talk, a refusal is the word the model said
function historyOf(db, id, limit = 10) {
  return db.prepare('SELECT role, status, content FROM chat_messages WHERE chat_id = ? AND status != \'error\' ORDER BY id DESC LIMIT ?').all(id, limit)
    .reverse().map((m) => ({ role: m.role, content: m.status === 'offtopic' ? 'OFFTOPIC' : m.content }));
}

module.exports = { list, exists, create, get, rename, remove, addMessage, historyOf, TITLE_MAX };
