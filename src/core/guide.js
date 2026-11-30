'use strict';

// The film guide: a chat model (any service that speaks the OpenAI "chat completions" protocol, or a local one such as Ollama)
// answers questions like "something scary and short". It can only look at the archive through the `search_archive` tool,
// so it recommends films the shop really has. What leaves the computer: the typed questions and the short facts of the films the tool returns
// (title, year, genres, rating, director, a plot snippet), never a path, a drive, a customer or an order.

const MAX_ROUNDS = 4;
const LIMIT = 15;

const SYSTEM = `You are the film guide of a small film shop. The shop owner asks you what to watch or what to offer a customer.
You may recommend ONLY titles that exist in the shop's archive. Always look them up with the search_archive tool first (you can call it several times with different filters) and never invent a title.
Use English genre and country names exactly as in the lists below. A "query" is matched against titles, cast and director, so use it for names, not for moods: for moods use genres.
Answer briefly in the language the owner writes (Persian if he writes Persian): one short reason per film. End the answer with a single line "KEYS: key1,key2" holding the "key" values of the films you recommend (at most 6). If nothing fits, say so and suggest another search.`;

const TOOL = {
  type: 'function',
  function: {
    name: 'search_archive',
    description: 'Search the shop archive. Returns up to 15 films or series that match every filter given.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'part of a title, an actor or a director' },
        kind: { type: 'string', enum: ['movie', 'series', 'anime', 'animation'], description: 'leave out for any' },
        genres: { type: 'array', items: { type: 'string' }, description: 'English genre names; a film must have all of them' },
        countries: { type: 'array', items: { type: 'string' }, description: 'English country names; a film from any of them matches' },
        year_from: { type: 'integer' }, year_to: { type: 'integer' },
        min_rating: { type: 'number', description: 'IMDb rating 0-10' },
        sort: { type: 'string', enum: ['rating', 'year', 'name', 'added'] },
        limit: { type: 'integer', description: 'default 10, at most 15' },
      },
    },
  },
};

const endpointOf = (base) => `${String(base).trim().replace(/\/+$/, '')}/chat/completions`;
const validBase = (base) => { try { return ['http:', 'https:'].includes(new URL(String(base).trim()).protocol); } catch { return false; } };

async function post({ baseUrl, key, model }, messages, fetch) {
  let res;
  try {
    res = await fetch(endpointOf(baseUrl), {
      method: 'POST', signal: AbortSignal.timeout(90_000),
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model, messages, tools: [TOOL], tool_choice: 'auto', temperature: 0.4 }),
    });
  } catch { return { error: 'network' }; }
  if (res.status === 401 || res.status === 403) return { error: 'bad_key' };
  if (res.status === 429) return { error: 'quota' };
  if (!res.ok) return { error: 'http' };
  let data;
  try { data = await res.json(); } catch { return { error: 'bad_answer' }; }
  const message = data?.choices?.[0]?.message;
  return message ? { message } : { error: 'bad_answer' };
}

// "...text...\nKEYS: t:4,t:9" -> { text, keys }
function splitAnswer(content) {
  const text = String(content ?? '');
  const m = /^\s*KEYS:\s*(.*)$/im.exec(text);
  const keys = m ? m[1].split(/[,\s]+/).map((k) => k.trim()).filter(Boolean) : [];
  return { text: text.replace(/^\s*KEYS:.*$/gim, '').trim(), keys };
}

// cfg: { baseUrl, key, model }; history: [{role, content}] ending with the owner's question;
// archive: { search(args) -> [short film facts], hints: { genres: [], countries: [] } }
async function askGuide({ cfg, history, archive, fetch = globalThis.fetch }) {
  if (!validBase(cfg.baseUrl) || !String(cfg.model ?? '').trim()) return { ok: false, error: 'not_configured' };
  const hints = `Genres in the archive: ${archive.hints.genres.join(', ') || '-'}.\nCountries in the archive: ${archive.hints.countries.join(', ') || '-'}.`;
  const messages = [{ role: 'system', content: `${SYSTEM}\n\n${hints}` }, ...history];
  const seen = new Set();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const r = await post(cfg, messages, fetch);
    if (r.error) return { ok: false, error: r.error };
    const calls = r.message.tool_calls ?? [];
    if (!calls.length) {
      const { text, keys } = splitAnswer(r.message.content);
      if (!text) return { ok: false, error: 'bad_answer' };
      return { ok: true, text, keys: [...new Set(keys)].filter((k) => seen.has(k)).slice(0, 6) }; // only films the tool really returned
    }
    messages.push({ role: 'assistant', content: r.message.content ?? '', tool_calls: calls });
    for (const call of calls) {
      let args = {};
      try { args = JSON.parse(call.function?.arguments || '{}'); } catch { /* an unreadable call searches with no filter */ }
      const found = call.function?.name === 'search_archive' ? archive.search(args) : [];
      for (const f of found) seen.add(f.key);
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(found) });
    }
  }
  return { ok: false, error: 'bad_answer' }; // it kept searching and never answered
}

module.exports = { askGuide, validBase, LIMIT };
