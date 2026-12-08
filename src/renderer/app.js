'use strict';
(() => {
  const api = window.api;
  const $ = (id) => document.getElementById(id);
  const state = { lang: 'fa', entries: [], selected: null, cart: new Map(), lists: [], listId: null, copies: [], reports: {}, selecting: false, picked: new Set(), copyDest: '', copyPlan: null, copying: false, activeCopyListId: null, delivered: {}, removable: [], query: '', shown: 0, tab: 'all', genres: [], genreCounts: [], tags: [], tagCounts: [], countries: [], countryCounts: [], knownTags: [], attention: [], attentionCounts: { ok: 0, guess: 0, problem: 0 }, sort: 'name', rootCount: 0, copyFolder: '' };
  const t = (key, vars) => window.i18n.t(state.lang, key, vars);
  const genreName = (g) => window.i18n.genreLabel(state.lang, g);
  const countryName = (g) => window.i18n.countryLabel(state.lang, g);
  const CHUNK = 200;

  // Builds DOM with textContent only, so titles and plots from the web can never inject markup.
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  // Icons are built from fixed path data, never from web text.
  const ICONS = {
    star: '<path d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.3 6.4 20.2l1.1-6.3L2.9 9.5l6.3-.9z"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
    edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 7.5 3 3"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS[name];
    return svg;
  }

  let statusTimer = null;
  // one listener for everything the main process reports while it works; each run sets its own handler by event type
  const progressHandlers = {};
  api.onProgress((p) => progressHandlers[p.type || 'queue']?.(p));
  let planTimer = null;
  let deliveredTimer = null;
  function setStatus(text) {
    const el = $('status');
    el.textContent = text;
    el.classList.toggle('on', !!text);
    clearTimeout(statusTimer);
    if (text) statusTimer = setTimeout(() => el.classList.remove('on'), 6000);
  }

  function errText(code) {
    switch (code) {
      case 'invalid_link': return t('err_invalid_link');
      case 'not_found': return t('err_not_found');
      case 'quota': return t('err_quota');
      case 'bad_key': return t('err_bad_key');
      case 'network': return t('err_network');
      case 'no_drive': return t('err_no_drive');
      case 'drive_root': return t('err_drive_root');
      case 'is_root': return t('err_is_root');
      case 'not_folder': return t('err_not_folder');
      case 'not_media': return t('err_not_media');
      case 'offline': return t('err_open_offline');
      case 'missing': return t('err_open_missing');
      case 'unknown': return t('err_open_unknown');
      default: return String(code);
    }
  }

  function applyLang() {
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'fa' ? 'rtl' : 'ltr';
    document.title = t('app_title');
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
    $('lang-label').textContent = t('lang_toggle');
    for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
    for (const el of document.querySelectorAll('[data-i18n-label]')) {
      el.setAttribute('aria-label', t(el.dataset.i18nLabel));
      el.title = t(el.dataset.i18nLabel);
    }
    for (const el of document.querySelectorAll('.nav-btn')) el.title = el.querySelector('.nav-label').textContent; // the name stays readable when the menu is collapsed
    setSide(document.body.classList.contains('side-mini'));
  }

  // The side menu: labels beside the icons, or icons only. The choice is remembered.
  function setSide(mini, save = false) {
    document.body.classList.toggle('side-mini', mini);
    $('side-toggle').setAttribute('aria-expanded', String(!mini));
    $('side-toggle-label').textContent = t(mini ? 'nav_expand' : 'nav_collapse');
    $('side-toggle').title = $('side-toggle-label').textContent;
    if (save) { try { localStorage.setItem('sideMini', mini ? '1' : '0'); } catch { /* the choice lasts until restart */ } }
  }

  // ---- tabs, filter sheet ------------------------------------------------

  const sameGenre = (a, b) => a.toLowerCase() === b.toLowerCase();
  const hasGenre = (g) => state.genres.some((x) => sameGenre(x, g));
  const SORTS = ['name', 'year', 'rating', 'added'];
  const STATES = [['ok', 'filter_ok'], ['guess', 'filter_guess'], ['problem', 'filter_problem']];

  function toggleGenre(g) {
    state.genres = hasGenre(g) ? state.genres.filter((x) => !sameGenre(x, g)) : [...state.genres, g];
    return refresh(true);
  }

  const hasTag = (g) => state.tags.some((x) => sameGenre(x, g));

  function toggleTag(g) {
    state.tags = hasTag(g) ? state.tags.filter((x) => !sameGenre(x, g)) : [...state.tags, g];
    return refresh(true);
  }

  const hasCountry = (g) => state.countries.some((x) => sameGenre(x, g));

  function toggleCountry(g) {
    state.countries = hasCountry(g) ? state.countries.filter((x) => !sameGenre(x, g)) : [...state.countries, g];
    return refresh(true);
  }

  function toggleAttention(a) {
    state.attention = state.attention.includes(a) ? state.attention.filter((x) => x !== a) : [...state.attention, a];
    return refresh();
  }

  function clearFilters() {
    state.genres = []; state.attention = []; state.tags = []; state.countries = [];
    return refresh();
  }

  const dot = (cls, text) => h('span', { class: `dot ${cls}`, role: 'img', 'aria-label': text, title: text });
  const DOT_CLASS = { ok: 'green', guess: 'yellow', problem: 'red' };

  function chip(label, count, pressed, onclick, lead = null) {
    return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(pressed), onclick }, lead, label,
      count == null ? null : h('span', { class: 'n' }, String(count)));
  }

  // the small pills under the tabs: what is filtered right now, each removable
  function renderActive() {
    const pills = [
      ...state.attention.map((a) => h('button', { type: 'button', class: 'pill', onclick: () => toggleAttention(a) },
        dot(DOT_CLASS[a], t(STATES.find((s) => s[0] === a)[1])), t(STATES.find((s) => s[0] === a)[1]), ' ×')),
      ...state.countries.map((g) => h('button', { type: 'button', class: 'pill', onclick: () => toggleCountry(g) }, `${countryName(g)} ×`)),
      ...state.tags.map((g) => h('button', { type: 'button', class: 'pill mine', onclick: () => toggleTag(g) }, icon('tag'), `${g} ×`)),
      ...state.genres.map((g) => h('button', { type: 'button', class: 'pill', onclick: () => toggleGenre(g) }, `${genreName(g)} ×`)),
    ];
    const n = state.genres.length + state.attention.length + state.tags.length + state.countries.length;
    $('filter-badge').hidden = !n;
    $('filter-badge').textContent = String(n);
    $('active').replaceChildren(...pills);
  }

  // the filter page: state of the film, genres and sort order; it applies at once and the button shows the result count
  function renderSheet() {
    $('f-status').replaceChildren(...STATES.map(([key, label]) =>
      chip(t(label), state.attentionCounts[key], state.attention.includes(key), () => toggleAttention(key), dot(DOT_CLASS[key], ''))));
    // a selected genre stays visible even when the current tab has none of it, so it can be switched off
    const shown = [...state.genreCounts];
    for (const g of state.genres) if (!shown.some((c) => sameGenre(c.name, g))) shown.push({ name: g, count: 0 });
    $('f-genres').replaceChildren(...(shown.length
      ? shown.map((c) => chip(genreName(c.name), c.count, hasGenre(c.name), () => toggleGenre(c.name)))
      : [h('p', { class: 'help' }, t('filter_no_genres'))]));
    const places = [...state.countryCounts];
    for (const g of state.countries) if (!places.some((c) => sameGenre(c.name, g))) places.push({ name: g, count: 0 });
    $('f-countries').replaceChildren(...(places.length
      ? places.map((c) => chip(countryName(c.name), c.count, hasCountry(c.name), () => toggleCountry(c.name)))
      : [h('p', { class: 'help' }, t('filter_no_countries'))]));
    const mine = [...state.tagCounts];
    for (const g of state.tags) if (!mine.some((c) => sameGenre(c.name, g))) mine.push({ name: g, count: 0 });
    $('f-tags').replaceChildren(...(mine.length
      ? mine.map((c) => chip(c.name, c.count, hasTag(c.name), () => toggleTag(c.name), icon('tag')))
      : [h('p', { class: 'help' }, t('filter_no_tags'))]));
    $('f-sort').replaceChildren(...SORTS.map((s) => h('button', {
      type: 'button', 'aria-pressed': String(state.sort === s), onclick: () => { state.sort = s; refresh(); },
    }, t(`sort_${s}`))));
    $('filter-show').textContent = t('filter_show', { n: state.entries.length });
    $('filter-clear').disabled = !(state.genres.length || state.attention.length || state.tags.length || state.countries.length);
  }

  function renderFilters() {
    renderActive();
    renderSheet();
  }

  // ---- archive grid ----------------------------------------------------

  function flagsOf(e) {
    const flags = [];
    if (e.kind === 'collection') return flags;
    const present = e.locations.filter((l) => !l.missing);
    if (!present.length) flags.push({ cls: 'missing', text: t('badge_missing') });
    if (e.status === 'review') flags.push({ cls: 'review', text: t('badge_review') });
    if (e.status === 'pending') flags.push({ cls: 'pending', text: t('badge_pending') });
    if (e.guessed) flags.push({ cls: 'guessed', text: t('badge_guessed') });
    if (present.some((l) => l.isEmpty)) flags.push({ cls: 'empty', text: t('badge_empty') });
    if (present.length && present.every((l) => !l.online)) flags.push({ cls: 'offline', text: t('badge_offline') });
    return flags;
  }

  // the title as the owner sees it: the Persian name when the UI is Persian and one was given
  const shownTitle = (e) => (state.lang === 'fa' && e.persianName ? e.persianName : e.title);

  const posterUrl = (file) => `poster://x/${encodeURIComponent(file)}`;

  const hueOf = (text) => { let n = 0; for (const c of text) n = (n * 31 + c.codePointAt(0)) % 360; return n; };

  // A film without a poster gets a colour made from its title, so the wall never has grey holes.
  function posterEl(e) {
    if (e.posterFile) return h('img', { class: 'poster', src: posterUrl(e.posterFile), alt: '', loading: 'lazy', decoding: 'async' });
    const el = h('div', { class: 'poster none', dir: 'auto' }, h('span', {}, shownTitle(e)));
    el.style.setProperty('--h', String(hueOf(e.title)));
    return el;
  }

  const frame = (e, ...over) => h('span', { class: 'frame' }, posterEl(e), ...over);
  const topText = (e) => t(e.kind === 'series' ? 'top_award_series' : 'top_award', { n: e.top250 }); // «رتبه N از 250 فیلم/سریال برتر تاریخ»
  const rateChip = (r) => h('span', { class: 'rate', dir: 'ltr' }, icon('star'), String(r));

  // The dot beside a name: none when the film is verified, yellow when it was guessed, red when it needs attention.
  function dotOf(e) {
    if (e.attention === 'guess') return dot('yellow', t('badge_guessed'));
    if (e.attention !== 'problem') return null;
    return dot('red', t(`badge_${e.reason || 'review'}`));
  }

  // The tick beside a guessed film: the guess was right, so it becomes the verified info. A span, because a card is a button.
  function confirmTick(e) {
    const go = async (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const r = await api.confirmGuess(e.key);
      if (r.ok) await refresh(true);
    };
    return h('span', {
      class: 'confirm', role: 'button', tabindex: '0', title: t('confirm_guess'), 'aria-label': t('confirm_guess'),
      onclick: go, onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') go(ev); },
    }, icon('check'));
  }

  const inCart = (key) => state.cart.has(key);

  function card(e) {
    const mine = e.tags.map((g) => h('span', { class: 'mine', dir: 'auto' }, icon('tag'), g));
    const genres = e.genres.map((g) => h('span', {}, genreName(g)));
    const marks = (e.badges || []).map((b) => h('span', { class: `qchip q-${b}` }, t(`qb_${b}`)));
    return h('button', {
      class: `card a-${e.attention}${state.selected === e.key ? ' sel' : ''}${state.picked.has(e.key) ? ' picked' : ''}`,
      type: 'button',
      'data-key': e.key,
      onclick: () => (state.selecting ? togglePick(e.key) : select(e.key)),
    },
    frame(e,
      e.rating || marks.length ? h('span', { class: 'chips' }, e.rating ? rateChip(e.rating) : null, ...marks) : null,
      e.top250 ? h('span', { class: 'rank-chip', dir: 'ltr', title: topText(e) }, `#${e.top250}`) : null, // IMDb Top 250 rank: top-right corner, facing the rating
      inCart(e.key) ? h('span', { class: 'cart-mark' }, icon('check')) : null,
      state.picked.has(e.key) ? h('span', { class: 'pick-mark' }, icon('check')) : null,
      e.kind === 'collection' ? h('span', { class: 'stack' }, icon('layers'), t('collection_n', { n: e.members })) : null),
    h('span', { class: 'info' },
      h('span', { class: 'title-row' }, dotOf(e), h('span', { class: 'name', dir: 'auto' }, e.year ? `${shownTitle(e)} ${e.year}` : shownTitle(e)), e.attention === 'guess' ? confirmTick(e) : null), // the year is part of the name: no separate line
      e.attention === 'guess' && e.folder ? h('span', { class: 'guess-from', dir: 'auto', title: e.folder }, t('guess_folder', { name: e.folder })) : null,
      genres.length || mine.length ? h('span', { class: 'meta' }, ...mine, ...genres) : null));
  }

  //~ // ---- AI menu: saved chats, each with its own messages; the model answers from the archive only ----
  //~ let aiChats = []; // [{id, title, updated}] newest first
  //~ let aiId = null; // the open chat; null = a new chat that is not saved until the first question
  //~ let aiMsgs = []; // messages of the open chat: {role, status: ok|offtopic|error, content, items}
  //~ let aiReady = false;
  //~ const aiBusy = new Set(); // chats that wait for an answer (the owner may switch chats meanwhile)
  //~ const aiDay = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  //~ function aiGroup(updated) {
    //~ const days = Math.round((aiDay(Date.now()) - aiDay(updated)) / 86400000);
    //~ return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days <= 7 ? 'week' : 'older';
  //~ }
  //~ function aiText(m) {
    //~ return m.status === 'error' ? t(`guide_err_${m.content}`) : m.status === 'offtopic' ? t('guide_offtopic') : m.content;
  //~ }
  //~ function paintGuide() {
    //~ const log = $('guide-log');
    //~ const rows = aiMsgs.map((m) => h('div', { class: `guide-msg ${m.role === 'user' ? 'me' : 'bot'}${m.status === 'error' ? ' bad' : ''}` },
      //~ h('p', { dir: 'auto' }, aiText(m)),
      //~ m.items?.length ? h('div', { class: 'guide-cards' }, m.items.map((e) => h('button', {
        //~ type: 'button', class: 'chip', onclick: () => { $('guide-dlg').close(); select(e.key); },
      //~ }, shownTitle(e), e.year ? ` (${e.year})` : ''))) : null));
    //~ if (aiId !== null && aiBusy.has(aiId)) rows.push(h('div', { class: 'guide-msg bot' }, h('p', { dir: 'auto' }, t('guide_thinking'))));
    //~ log.replaceChildren(...rows);
    //~ log.scrollTop = log.scrollHeight;
    //~ $('guide-send').disabled = !aiReady || (aiId !== null && aiBusy.has(aiId));
    //~ $('guide-input').disabled = !aiReady;
  //~ }
  //~ function startRename(chat, nameEl) {
    //~ const input = h('input', { type: 'text', class: 'ai-rename', maxlength: '60', dir: 'auto', 'aria-label': t('ai_rename'), value: chat.title });
    //~ let done = false;
    //~ const finish = async (save) => {
      //~ if (done) return;
      //~ done = true;
      //~ const title = input.value.trim();
      //~ if (save && title && title !== chat.title) await api.renameChat(chat.id, title);
      //~ await refreshChats();
    //~ };
    //~ input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); finish(true); } else if (ev.key === 'Escape') { ev.stopPropagation(); finish(false); } });
    //~ input.addEventListener('blur', () => finish(true));
    //~ nameEl.replaceWith(input);
    //~ input.focus();
    //~ input.select();
  //~ }
  //~ async function deleteChat(chat) {
    //~ if (!await askDialog(t('ai_delete_title'), t('ai_delete_text', { title: chat.title || t('ai_untitled') }), t('ai_delete'), t('ai_cancel'))) return;
    //~ await api.deleteChat(chat.id);
    //~ aiBusy.delete(chat.id);
    //~ if (aiId === chat.id) { aiId = null; aiMsgs = []; }
    //~ await refreshChats();
    //~ paintGuide();
  //~ }
  //~ function paintChats() {
    //~ const box = $('ai-chats');
    //~ const kids = [];
    //~ let group = null;
    //~ for (const c of aiChats) {
      //~ const g = aiGroup(c.updated);
      //~ if (g !== group) { group = g; kids.push(h('h3', { class: 'ai-group' }, t(`ai_g_${g}`))); }
      //~ const name = h('span', { class: 'ai-name', dir: 'auto' }, c.title || t('ai_untitled'));
      //~ kids.push(h('div', { class: `ai-chat${c.id === aiId ? ' on' : ''}` },
        //~ h('button', { type: 'button', class: 'ai-pick', 'aria-current': c.id === aiId ? 'true' : null, onclick: () => openChat(c.id) }, name),
        //~ h('button', { type: 'button', class: 'icon-btn ai-act', 'aria-label': t('ai_rename'), title: t('ai_rename'), onclick: () => startRename(c, name) }, icon('edit')),
        //~ h('button', { type: 'button', class: 'icon-btn ai-act', 'aria-label': t('ai_delete'), title: t('ai_delete'), onclick: () => deleteChat(c) }, icon('trash'))));
    //~ }
    //~ box.replaceChildren(...kids);
  //~ }
  //~ async function refreshChats() {
    //~ aiChats = await api.getChats();
    //~ if (aiId !== null && !aiChats.some((c) => c.id === aiId)) { aiId = null; aiMsgs = []; }
    //~ paintChats();
    //~ paintGuide();
  //~ }
  //~ async function openChat(id) {
    //~ $('ai-wrap').classList.remove('list-open');
    //~ aiId = id;
    //~ aiMsgs = [];
    //~ paintChats();
    //~ paintGuide();
    //~ const r = await api.getChat(id);
    //~ if (aiId !== id) return; // the owner already opened another chat
    //~ aiMsgs = r.ok ? r.messages : [];
    //~ paintGuide();
    //~ $('guide-input').focus();
  //~ }
  //~ function newChat() {
    //~ $('ai-wrap').classList.remove('list-open');
    //~ aiId = null;
    //~ aiMsgs = [];
    //~ paintChats();
    //~ paintGuide();
    //~ $('guide-input').focus();
  //~ }
  //~ async function openGuide() {
    //~ const s = await api.getSettings();
    //~ aiReady = !!(s.aiBaseUrl && s.aiModel);
    //~ $('guide-hint').textContent = t(aiReady ? 'guide_hint' : 'guide_not_configured');
    //~ if (!$('guide-dlg').open) $('guide-dlg').showModal();
    //~ await refreshChats();
    //~ if (aiId !== null) { const r = await api.getChat(aiId); aiMsgs = r.ok ? r.messages : []; paintGuide(); }
    //~ if (aiReady) $('guide-input').focus();
  //~ }
  //~ $('guide-btn').addEventListener('click', openGuide);
  //~ $('guide-x').addEventListener('click', () => $('guide-dlg').close());
  //~ $('guide-new').addEventListener('click', newChat);
  //~ $('ai-list-toggle').addEventListener('click', () => $('ai-wrap').classList.toggle('list-open'));
  //~ $('guide-form').addEventListener('submit', async (ev) => {
    //~ ev.preventDefault();
    //~ const text = $('guide-input').value.trim();
    //~ if (!text || $('guide-send').disabled) return;
    //~ $('guide-input').value = '';
    //~ let id = aiId;
    //~ if (id === null) {
      //~ id = (await api.createChat()).id;
      //~ aiId = id;
      //~ aiChats.unshift({ id, title: text.slice(0, 60), updated: Date.now() }); // shown at once; the saved list replaces it below
    //~ }
    //~ aiMsgs.push({ role: 'user', status: 'ok', content: text, items: [] });
    //~ aiBusy.add(id);
    //~ paintChats();
    //~ paintGuide();
    //~ let r;
    //~ try { r = await api.askChat(id, text); } catch { r = { ok: false, error: 'network' }; }
    //~ aiBusy.delete(id);
    //~ await refreshChats();
    //~ if (aiId !== id) return;
    //~ // the saved chat is the truth (the owner may have left and come back while the model was thinking); a failed call was not saved
    //~ const c = await api.getChat(id);
    //~ if (aiId !== id) return;
    //~ aiMsgs = c.ok ? c.messages : aiMsgs;
    //~ if (!r.ok) aiMsgs = [...aiMsgs, { role: 'assistant', status: 'error', content: r.error, items: [] }];
    //~ paintGuide();
    //~ $('guide-input').focus();
  //~ });

  // ---- folder review: a folder that holds several titles waits here until every title is verified, then it becomes a collection ----
  let groups = []; // [{key, title, rows:[{key,title,year,kind,section,attention,reason,posterFile,titleId,locationIds,folderName,seasons}], ok, total}]
  const rowKind = (r) => (r.section === 'anime' ? t('tab_anime') : r.section === 'animation' ? t('tab_animation') : r.kind === 'series' ? t('tab_series') : t('tab_movie'));
  async function loadGroups() {
    const before = new Set(groups.map((g) => g.key));
    groups = await api.getFolderReviews();
    const now = new Set(groups.map((g) => g.key));
    $('grp-btn').hidden = !groups.length; // owner request 2026-12-07: only shown while a folder waits for review
    $('grp-badge').hidden = !groups.length;
    $('grp-badge').textContent = String(groups.length);
    $('grp-btn').title = groups.length ? t('grp_badge_title', { n: groups.length }) : '';
    // a folder that left the list became a collection (when it only vanished, e.g. its films were removed, there is no card)
    const gone = [...before].filter((k) => !now.has(k));
    const done = [];
    for (const k of gone) if (await api.getEntry(k)) done.push(k);
    if (done.length) setStatus(t('grp_created', { name: done.map((k) => k.split('|').pop().split('/').pop()).join('، ') }));
    if ($('grp-dlg').open) { if (groups.length) paintGroups(); else $('grp-dlg').close(); } // last pending folder done: nothing left to show
  }
  function groupRow(g, r) {
    const msg = h('p', { class: 'msg', role: 'alert' });
    const target = r.titleId != null ? { titleId: r.titleId } : { locationIds: r.locationIds };
    const kids = [];
    if (r.attention === 'guess') {
      kids.push(h('button', {
        type: 'button', class: 'btn primary',
        onclick: async () => { await api.confirmGuess(r.key); await refresh(true); },
      }, icon('check'), t('grp_confirm')));
    }
    if (r.attention !== 'ok' && r.reason !== 'missing' && r.reason !== 'empty') {
      const input = h('input', { type: 'text', class: 'fix-input', dir: 'ltr', placeholder: t('fix_placeholder'), 'aria-label': t('grp_link_for', { title: r.title }) });
      kids.push(h('form', {
        class: 'grp-link',
        onsubmit: async (ev) => {
          ev.preventDefault();
          if (!input.value.trim()) return;
          const x = await api.applyFix(target, input.value);
          if (!x.ok) { msg.textContent = errText(x.error); return; }
          await refresh(true);
        },
      }, input, h('button', { type: 'submit', class: 'btn' }, t('fix_apply'))));
    }
    kids.push(h('button', {
      type: 'button', class: 'btn danger', title: t('grp_remove_hint'),
      onclick: async () => {
        if (!window.confirm(t('grp_remove_confirm', { title: r.title, folder: g.title }))) return;
        const x = await api.hideLocations(r.locationIds);
        if (!x.ok) { msg.textContent = errText(x.error); return; }
        await refresh(true);
      },
    }, icon('trash'), t('grp_remove')));
    const chipState = r.attention === 'ok' ? h('span', { class: 'grp-state ok' }, icon('check'), t('grp_verified'))
      : h('span', { class: `grp-state ${r.attention === 'guess' ? 'guess' : 'bad'}` }, t(`badge_${r.reason || 'review'}`));
    return h('li', { class: 'grp-row' },
      r.posterFile ? h('img', { class: 'grp-poster', src: posterUrl(r.posterFile), alt: '', loading: 'lazy' }) : h('span', { class: 'grp-poster none' }),
      h('div', { class: 'grp-main' },
        h('div', { class: 'grp-title' }, h('strong', { dir: 'auto' }, r.title), r.year ? h('span', { class: 'year' }, ` ${r.year}`) : null, h('span', { class: 'chip' }, rowKind(r)),
          r.seasons ? h('span', { class: 'chip' }, t('grp_seasons', { n: r.seasons })) : null, chipState),
        h('div', { class: 'help', dir: 'auto' }, r.folderName),
        kids.length ? h('div', { class: 'grp-act' }, ...kids) : null, msg));
  }
  function paintGroups() {
    $('grp-empty').hidden = groups.length > 0;
    $('grp-fetch').hidden = !groups.some((g) => g.rows.some((r) => r.reason === 'pending'));
    $('grp-list').replaceChildren(...groups.map((g, i) => {
      const guesses = g.rows.filter((r) => r.attention === 'guess');
      return h('details', { class: 'grp', open: i === 0 },
        h('summary', {}, h('strong', { dir: 'auto' }, g.title), h('span', { class: 'chip' }, t('grp_progress', { ok: g.ok, total: g.total }))),
        h('ul', { class: 'plain grp-rows' }, g.rows.map((r) => groupRow(g, r))),
        guesses.length > 1 ? h('div', { class: 'row' }, h('button', {
          type: 'button', class: 'btn',
          onclick: async () => { for (const r of guesses) await api.confirmGuess(r.key); await refresh(true); },
        }, t('grp_confirm_all', { n: guesses.length }))) : null);
    }));
  }
  $('grp-btn').addEventListener('click', async () => { await loadGroups(); paintGroups(); $('grp-dlg').showModal(); });
  $('grp-x').addEventListener('click', () => $('grp-dlg').close());
  $('grp-fetch').addEventListener('click', () => { $('grp-dlg').close(); $('fetch').click(); });

  // ---- my collections: named lists with a note, films in the order the owner chose ----
  let plId = null; // the collection shown in #pl-dlg
  const plMsg = (text = '') => { $('pl-msg').textContent = text; };
  async function paintPlaylists(select = plId) {
    const lists = await api.getPlaylists();
    plId = lists.some((p) => p.id === select) ? select : (lists[0]?.id ?? null);
    $('pl-select').replaceChildren(...lists.map((p) => h('option', { value: String(p.id), selected: p.id === plId }, `${p.name} (${p.count})`)));
    $('pl-select').hidden = !lists.length;
    $('pl-form').hidden = plId == null;
    $('pl-copy').hidden = plId == null;
    $('pl-addbox').hidden = plId == null;
    if (plId == null) { $('pl-items').replaceChildren(h('li', { class: 'help' }, t('pl_empty'))); return; }
    const p = await api.getPlaylist(plId);
    if (!p.ok) return;
    if (document.activeElement !== $('pl-name')) { $('pl-name').value = p.name; $('pl-note').value = p.note ?? ''; }
    const move = async (i, d) => {
      const keys = p.items.map((x) => x.key);
      [keys[i], keys[i + d]] = [keys[i + d], keys[i]];
      await api.setPlaylistItems(plId, keys);
      await paintPlaylists();
    };
    $('pl-items').replaceChildren(...p.items.map((e, i) => h('li', { class: 'loc' },
      h('span', { class: 'name', dir: 'auto' }, shownTitle(e), e.year ? h('span', { class: 'year' }, ` ${e.year}`) : null),
      h('button', { type: 'button', class: 'icon-btn', disabled: i === 0, 'aria-label': t('pl_up'), title: t('pl_up'), onclick: () => move(i, -1) }, '↑'),
      h('button', { type: 'button', class: 'icon-btn', disabled: i === p.items.length - 1, 'aria-label': t('pl_down'), title: t('pl_down'), onclick: () => move(i, 1) }, '↓'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('pl_remove'), title: t('pl_remove'), onclick: async () => { await api.removeFromPlaylist(plId, e.key); await paintPlaylists(); } }, icon('x')))),
      ...(p.missing ? [h('li', { class: 'help' }, t('pl_missing', { n: p.missing }))] : []));
    $('pl-items').dataset.keys = p.items.map((x) => `${x.key}\t${x.title}`).join('\n');
  }
  // find a film by typing and put it in the open collection (at the end)
  let plFindTimer = 0;
  $('pl-find').addEventListener('input', () => {
    clearTimeout(plFindTimer);
    plFindTimer = setTimeout(async () => {
      const q = $('pl-find').value.trim();
      if (!q) { $('pl-found').replaceChildren(); return; }
      const { entries } = await api.getEntries({ light: true, query: q });
      if ($('pl-find').value.trim() !== q) return; // the owner typed on: this answer is old
      $('pl-found').replaceChildren(...(entries.length ? entries.slice(0, 8).map((e) => h('li', { class: 'loc' },
        h('span', { class: 'name', dir: 'auto' }, shownTitle(e), e.year ? h('span', { class: 'year' }, ` ${e.year}`) : null),
        h('button', {
          type: 'button', class: 'btn', onclick: async () => {
            const r = await api.addToPlaylist(plId, [e.key]);
            if (!r.ok) return plError(r);
            plMsg(t(r.added ? 'pl_added' : 'pl_already'));
            if (r.added) await paintPlaylists();
          },
        }, icon('check'), t('pl_add_one')))) : [h('li', { class: 'help' }, t('no_results'))]));
    }, 250);
  });
  async function openPlaylists(id = plId) {
    plMsg();
    await paintPlaylists(id);
    if (!$('pl-dlg').open) $('pl-dlg').showModal();
  }
  const plError = (r) => plMsg(t(`pl_err_${r.error}`));
  $('pl-btn').addEventListener('click', () => openPlaylists());
  $('pl-x').addEventListener('click', () => $('pl-dlg').close());
  $('pl-select').addEventListener('change', async () => { plId = Number($('pl-select').value); plMsg(); $('pl-name').blur(); await paintPlaylists(plId); });
  $('pl-new').addEventListener('click', async () => {
    const taken = new Set((await api.getPlaylists()).map((p) => p.name));
    let n = 1;
    while (taken.has(t('pl_default_name', { n }))) n += 1;
    const r = await api.createPlaylist({ name: t('pl_default_name', { n }), note: '' });
    if (!r.ok) return plError(r);
    plMsg();
    await paintPlaylists(r.id);
    $('pl-name').focus();
    $('pl-name').select();
  });
  $('pl-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const r = await api.updatePlaylist(plId, { name: $('pl-name').value, note: $('pl-note').value });
    if (!r.ok) return plError(r);
    plMsg(t('pl_saved'));
    $('pl-name').blur();
    await paintPlaylists();
  });
  $('pl-delete').addEventListener('click', async () => {
    if (!window.confirm(t('pl_delete_confirm', { name: $('pl-name').value }))) return;
    await api.deletePlaylist(plId);
    plId = null;
    plMsg();
    await paintPlaylists();
  });
  $('pl-copy').addEventListener('click', () => {
    let n = 0;
    for (const line of ($('pl-items').dataset.keys || '').split('\n').filter(Boolean)) {
      const [key, title] = line.split('\t');
      if (!inCart(key)) { toggleCart(key, title); n += 1; }
    }
    setStatus(t('sel_copied', { n }));
  });
  $('pl-picker-x').addEventListener('click', () => $('pl-picker-dlg').close());

  async function openPlaylistPicker(entry, keys = [entry.key]) {
    const dlg = $('pl-picker-dlg');
    const form = $('pl-picker-form');
    const submit = $('pl-picker-add');
    const note = $('pl-picker-note');
    const choices = h('ul', { class: 'plain' });
    const active = () => dlg.open && choices.isConnected;

    $('pl-picker-entry').textContent = shownTitle(entry);
    $('pl-picker-choices').replaceChildren(choices);
    note.textContent = t('pl_picker_loading');
    submit.disabled = true;
    form.onchange = () => { submit.disabled = false; note.textContent = ''; };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const id = new FormData(form).get('playlist');
      if (id === null) return;
      submit.disabled = true;
      const radios = Array.from(choices.querySelectorAll('input'));
      radios.forEach((radio) => { radio.disabled = true; });
      try {
        const result = await api.addToPlaylist(Number(id), keys);
        if (result.ok && result.added) {
          if (active()) dlg.close();
          setStatus(keys.length > 1 ? t('pl_added_n', { n: result.added }) : t('pl_added'));
        } else if (active()) {
          note.textContent = t(result.ok ? (keys.length > 1 ? 'pl_already_n' : 'pl_already') : `pl_err_${result.error}`);
        }
      } catch {
        if (active()) note.textContent = t('pl_picker_save_failed');
      } finally {
        if (active()) {
          radios.forEach((radio) => { radio.disabled = false; });
          submit.disabled = false;
        }
      }
    };
    dlg.showModal();

    try {
      const lists = await api.getPlaylists();
      if (!active()) return;
      note.textContent = '';
      for (const list of lists) {
        choices.append(h('li', {}, h('label', { class: 'member playlist-choice' },
          h('input', { type: 'radio', name: 'playlist', value: list.id }),
          h('span', { dir: 'auto' }, list.name))));
      }
      if (!lists.length) {
        note.textContent = t('pl_picker_empty');
        choices.replaceChildren(h('li', {}, h('button', {
          type: 'button', class: 'btn', onclick: () => { dlg.close(); openPlaylists(); },
        }, t('pl_title'))));
      }
    } catch {
      if (active()) note.textContent = t('pl_picker_load_failed');
    }
  }

  // ---- right-click menu on a card (also the Menu key / Shift+F10) --------
  // Everything here only changes the app's own data; hiding a title never touches its folder.
  function closeMenu() { document.getElementById('ctx-menu')?.remove(); }
  async function openMenu(ev, cardEl) {
    ev.preventDefault();
    closeMenu();
    const key = cardEl.dataset.key;
    const e = state.entries.find((x) => x.key === key);
    if (!e) return;
    const isCol = e.kind === 'collection';
    const full = isCol ? null : await api.getEntry(key);
    const showDetail = async () => { state.selected = key; for (const c of document.querySelectorAll('.card')) c.classList.toggle('sel', c.dataset.key === key); await renderDetail(); };
    const focusIn = async (selector) => { await showDetail(); const el = document.querySelector(selector); el?.scrollIntoView({ block: 'center' }); el?.focus(); };
    const loc = full?.locations.find((l) => l.online && !l.missing);
    const items = [
      [t('menu_details'), 'film', showDetail],
      !isCol ? [t('open_folder'), 'folder', async () => { const r = await api.openLocation(loc.id); if (!r.ok) setStatus(errText(r.error)); }, !loc] : null,
      [t(inCart(key) ? 'copy_remove' : 'copy_add'), 'layers', () => toggleCart(key, e.title)],
      // shortcut: put it in the open list, open the copy dialog and leave the focus on «Start» (the shop still presses it)
      [t('copy_now'), 'layers', () => { if (!inCart(key)) toggleCart(key, e.title); state.focusGo = true; $('copy-btn').click(); }],
      [t('pl_add'), 'check', () => openPlaylistPicker(e)],
      isCol ? [t('col_edit_info'), 'film', () => focusIn('.col-note')] : null,
      !isCol && e.attention === 'guess' ? [t('confirm_guess'), 'check', async () => { const r = await api.confirmGuess(key); if (r.ok) await refresh(true); }] : null,
      !isCol && full?.manual ? [t('menu_edit_info'), 'film', () => openManual(full)] : null,
      !isCol ? [t('menu_edit_name'), 'tag', () => focusIn('.persian-name-input')] : null,
      !isCol ? [t('online_info_fix'), 'search', () => focusIn('.fix-input')] : null,
      'sep',
      [t('menu_hide'), 'x', async () => {
        if (!window.confirm(t('menu_hide_confirm', { title: shownTitle(e) }))) return;
        const r = await api.hideEntry(key);
        if (!r.ok) return;
        if (state.selected === key) state.selected = null;
        state.cart.delete(key);
        renderPendingListsBadge();
        await refresh(true);
        setStatus(t('menu_hidden'));
      }, false, 'danger'],
    ].filter(Boolean);
    const menu = h('div', { id: 'ctx-menu', class: 'ctx-menu', role: 'menu', 'aria-label': shownTitle(e) });
    for (const it of items) {
      if (it === 'sep') { menu.append(h('hr', { role: 'separator' })); continue; }
      const [label, ic, run, disabled, tone] = it;
      menu.append(h('button', {
        type: 'button', role: 'menuitem', class: tone || '', disabled: !!disabled,
        onclick: () => { closeMenu(); run(); },
      }, icon(ic), label));
    }
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    const fromKey = ev.clientX === 0 && ev.clientY === 0; // the Menu key reports no pointer position
    const box = cardEl.getBoundingClientRect();
    const x = fromKey ? box.left + 16 : ev.clientX;
    const y = fromKey ? box.top + 16 : ev.clientY;
    menu.style.setProperty('left', `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`);
    menu.style.setProperty('top', `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`);
    menu.querySelector('button:not([disabled])')?.focus();
  }
  document.addEventListener('contextmenu', (ev) => {
    const cardEl = ev.target.closest?.('#grid .card');
    if (cardEl) openMenu(ev, cardEl); else closeMenu();
  });
  document.addEventListener('click', (ev) => { if (!ev.target.closest?.('#ctx-menu')) closeMenu(); });
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
  document.addEventListener('scroll', closeMenu, true);
  document.addEventListener('keydown', (ev) => {
    const menu = document.getElementById('ctx-menu');
    if (!menu) return;
    if (ev.key === 'Escape') { ev.preventDefault(); closeMenu(); return; }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    const list = [...menu.querySelectorAll('button:not([disabled])')];
    const at = list.indexOf(document.activeElement);
    list[(at + (ev.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
  });

  // ---- a film typed in by hand (and the same form to edit it) ------------------
  const DEFAULT_GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller', 'War', 'Western'];
  const VIDEO_EXT = ['mkv', 'mp4', 'avi', 'mov', 'wmv', 'm4v', 'ts', 'm2ts', 'mpg', 'mpeg', 'flv', 'webm', 'iso', 'vob'];
  let manualEntry = null;
  let manualGenres = new Set();
  let manualPosterUrl = null;
  let manualEnded = null; // 1/0 when an online link said the series finished or still airs; null = read the year as typed
  let manualRevision = 0;
  let manualSaving = false;
  const MANUAL_FIELDS = { title: 'title', year: 'year', runtime: 'runtime', country: 'country', director: 'director',
    actors: 'actors', plot: 'plot', rating: 'rating', rated: 'rated', awards: 'awards', totalSeasons: 'seasons' };

  function paintManualGenres() {
    $('m-genres').replaceChildren(...DEFAULT_GENRES.map((g) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(manualGenres.has(g)),
      onclick: (ev) => {
        if (manualGenres.has(g)) manualGenres.delete(g); else manualGenres.add(g);
        ev.currentTarget.setAttribute('aria-pressed', String(manualGenres.has(g)));
      },
    }, genreName(g))));
  }

  function setManualGenres(genres) {
    manualGenres = new Set(genres.filter((g) => DEFAULT_GENRES.includes(g)));
    $('m-genres-extra').value = genres.filter((g) => !DEFAULT_GENRES.includes(g)).join(', ');
    paintManualGenres();
  }

  function setManualKind(kind) {
    const series = kind === 'series';
    $('m-kind').value = series ? 'series' : 'movie';
    $('m-seasons-field').hidden = !series;
    $('m-seasons').disabled = !series;
    $('m-eps').hidden = !series;
  }

  // ---- episodes per season of a series added by hand ----
  // rows: { season, episodes: '' | digits, manual }; manual = the owner typed it (a later scan never changes it)
  let seasonRows = [];
  const latinDigits = (v) => String(v).replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632);
  function paintSeasonRows() {
    $('m-eps-rows').replaceChildren(...seasonRows.map((row) => h('label', { class: 'eps-row' },
      h('span', {}, t('manual_eps_season', { n: row.season })),
      h('input', {
        type: 'text', inputmode: 'numeric', dir: 'ltr', maxlength: '4', value: row.episodes, placeholder: '—', 'aria-label': t('manual_eps_season', { n: row.season }),
        oninput: (ev) => { row.episodes = latinDigits(ev.target.value).replace(/\D/g, ''); row.manual = true; },
      }))));
  }
  function setSeasonRows(rows) {
    seasonRows = rows;
    $('m-seasons').value = rows.length || '';
    paintSeasonRows();
  }
  // a typed season count grows or shrinks the list; the numbers already typed stay
  function resizeSeasonRows(n) {
    const count = Math.max(0, Math.min(60, Number(latinDigits(n)) || 0));
    if (count === seasonRows.length) { $('m-seasons').value = count || ''; return; } // nothing changed: do not rebuild the inputs under the owner's cursor
    setSeasonRows(Array.from({ length: count }, (_, i) => seasonRows[i] ?? { season: i + 1, episodes: '', manual: false }));
    $('m-seasons').value = count || '';
  }
  const rowsFromFolder = (seasons) => seasons.map(({ season, episodes }) => ({ season, episodes: String(episodes), manual: false }));
  function seasonRowsOf(entry) {
    const by = new Map((entry.seasonCounts ?? []).map((r) => [r.season, r]));
    const n = Math.max(Number(entry.totalSeasons) || 0, ...by.keys(), 0);
    return Array.from({ length: n }, (_, i) => {
      const r = by.get(i + 1);
      return { season: i + 1, episodes: r && r.episodes > 0 ? String(r.episodes) : '', manual: !!r?.manual };
    });
  }
  // fills the list from the folder: a picked path (new series) or the folders of the series in the archive (edit)
  async function readManualFolder(quiet = false) {
    const msg = $('m-eps-msg');
    msg.classList.remove('bad');
    msg.replaceChildren();
    const revision = manualRevision;
    let r;
    try { r = manualEntry ? await api.readSeriesOf(manualEntry.key) : await api.readSeriesFolder($('m-file').value.trim()); } catch { r = { ok: false, error: 'not_found' }; }
    if (revision !== manualRevision || !$('manual-dlg').open) return;
    if (!r.ok) { if (!quiet) { msg.classList.add('bad'); msg.textContent = t(`manual_err_${r.error}`); } return; }
    if (!r.seasons.length) { if (!quiet) { msg.classList.add('bad'); msg.textContent = t('manual_eps_none'); } return; }
    setSeasonRows(rowsFromFolder(r.seasons));
    msg.textContent = t('manual_eps_found', { seasons: r.seasons.length, episodes: r.seasons.reduce((n, x) => n + x.episodes, 0) });
  }

  function setManualLookupBusy(busy) {
    $('m-link').readOnly = busy;
    $('m-fetch').disabled = busy;
    $('m-fetch').textContent = t(busy ? 'manual_online_loading' : 'manual_fetch');
    $('m-fields').disabled = busy;
    $('manual-save').disabled = busy;
  }

  function openManual(entry = null) {
    ++manualRevision;
    manualEntry = entry;
    manualPosterUrl = null;
    manualEnded = entry?.ended == null ? null : entry.ended;
    for (const [name, id] of Object.entries(MANUAL_FIELDS)) $('m-' + id).value = entry?.[name] ?? '';
    for (const id of ['file', 'file2', 'poster', 'link']) $('m-' + id).value = '';
    setManualKind(entry?.kind);
    setSeasonRows(entry?.kind === 'series' ? seasonRowsOf(entry) : []);
    $('m-eps-msg').replaceChildren();
    setManualGenres(entry?.genreList ?? []);
    $('m-source').hidden = !!entry;
    $('m-file').disabled = !!entry;
    $('m-online').hidden = !!entry;
    $('m-newfile').hidden = !entry;
    $('m-online-poster-row').hidden = true;
    $('m-online-poster').checked = false;
    $('m-lookup-msg').replaceChildren();
    $('m-lookup-msg').classList.remove('bad');
    $('manual-msg').replaceChildren();
    $('manual-title').textContent = t(entry ? 'manual_edit' : 'manual_new');
    $('manual-save').textContent = t(entry ? 'manual_save' : 'manual_add_confirm');
    setManualLookupBusy(false);
    if (!$('manual-dlg').open) $('manual-dlg').showModal();
    $(entry ? 'm-title' : 'm-file-pick').focus();
  }

  async function lookupManual() {
    if ($('m-fetch').disabled) return;
    const revision = manualRevision;
    const msg = $('m-lookup-msg');
    const link = $('m-link');
    msg.classList.remove('bad');
    if (!link.value.trim()) {
      msg.classList.add('bad');
      msg.textContent = t('manual_online_invalid_link');
      link.focus();
      return;
    }
    msg.replaceChildren();
    setManualLookupBusy(true);
    let result;
    try { result = await api.lookupManualFilm(link.value.trim()); }
    catch { result = { ok: false, error: 'network' }; }
    if (revision !== manualRevision || !$('manual-dlg').open) return;
    setManualLookupBusy(false);
    if (!result.ok) {
      msg.classList.add('bad');
      msg.textContent = t(`manual_online_${result.error}`);
      link.focus();
      return;
    }
    for (const [name, id] of Object.entries(MANUAL_FIELDS)) {
      if (result.fields[name] != null && result.fields[name] !== '') $('m-' + id).value = result.fields[name];
    }
    setManualKind(result.fields.type);
    if (result.fields.type === 'series' && !seasonRows.some((r) => r.manual)) resizeSeasonRows($('m-seasons').value);
    if (result.fields.genres) setManualGenres(result.fields.genres.split(', '));
    manualPosterUrl = result.posterUrl;
    manualEnded = result.fields.ended ?? null;
    $('m-online-poster-row').hidden = !manualPosterUrl;
    $('m-online-poster').checked = !!manualPosterUrl;
    msg.textContent = t('manual_online_ready');
  }

  $('manual-btn').addEventListener('click', () => openManual());
  $('manual-x').addEventListener('click', () => $('manual-dlg').close());
  $('manual-cancel').addEventListener('click', () => $('manual-dlg').close());
  $('manual-dlg').addEventListener('close', () => { ++manualRevision; });
  $('manual-dlg').addEventListener('cancel', (event) => { if (manualSaving) event.preventDefault(); });
  $('m-kind').addEventListener('change', (event) => {
    setManualKind(event.target.value);
    if (event.target.value === 'series' && !seasonRows.length && !manualEntry && $('m-file').value.trim()) readManualFolder(true);
  });
  $('m-seasons').addEventListener('change', (event) => resizeSeasonRows(event.target.value));
  $('m-eps-read').addEventListener('click', () => readManualFolder());
  $('m-fetch').addEventListener('click', lookupManual);
  $('m-link').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); lookupManual(); }
  });
  const pickInto = (btn, input, name, extensions) => $(btn).addEventListener('click', async () => {
    const revision = manualRevision;
    const file = await api.pickOpenFile([{ name, extensions }]);
    if (file && revision === manualRevision && $('manual-dlg').open) $(input).value = file;
  });
  pickInto('m-file-pick', 'm-file', 'Video', VIDEO_EXT);
  pickInto('m-file2-pick', 'm-file2', 'Video', VIDEO_EXT);
  pickInto('m-poster-pick', 'm-poster', 'Image', ['jpg', 'jpeg', 'png', 'webp']);
  $('m-folder-pick').addEventListener('click', async () => {
    const revision = manualRevision;
    const folder = await api.pickFolder();
    if (folder && revision === manualRevision && $('manual-dlg').open) {
      $('m-file').value = folder;
      if ($('m-kind').value === 'series') readManualFolder(true); // the episodes are counted from the folder
    }
  });

  function setManualSaving(busy) {
    manualSaving = busy;
    for (const id of ['manual-save', 'manual-x', 'manual-cancel', 'm-fields', 'm-fetch', 'm-file-pick', 'm-folder-pick', 'm-file2-pick']) $(id).disabled = busy;
    for (const id of ['m-file', 'm-file2', 'm-link']) $(id).readOnly = busy;
    $('manual-save').textContent = t(busy ? 'manual_saving' : manualEntry ? 'manual_save' : 'manual_add_confirm');
  }

  $('manual-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if ($('manual-save').disabled || manualSaving) return;
    const msg = $('manual-msg');
    msg.replaceChildren();
    const extra = $('m-genres-extra').value.split(/[,،]/).map((x) => x.trim()).filter(Boolean);
    const info = {
      ...Object.fromEntries(Object.entries(MANUAL_FIELDS).map(([name, id]) => [name, $('m-' + id).value])),
      kind: $('m-kind').value, genres: [...manualGenres, ...extra], posterPath: $('m-poster').value.trim(), ended: manualEnded,
    };
    if (info.kind === 'series') info.seasonEpisodes = seasonRows.map((r) => ({ season: r.season, episodes: r.episodes === '' ? 0 : Number(r.episodes), manual: r.manual }));
    if (info.kind === 'series' && seasonRows.length !== (Number(latinDigits($('m-seasons').value)) || 0)) {
      resizeSeasonRows($('m-seasons').value);
      info.seasonEpisodes = seasonRows.map((r) => ({ season: r.season, episodes: r.episodes === '' ? 0 : Number(r.episodes), manual: r.manual }));
    }
    let key, result;
    setManualSaving(true);
    try {
      if (manualEntry) {
        key = manualEntry.key;
        result = await api.updateManualFilm(key, info);
        const more = $('m-file2').value.trim();
        if (result.ok && more) result = await api.addManualPath(key, more);
      } else {
        result = await api.addManualFilm({ ...info, filePath: $('m-file').value.trim(), onlinePoster: $('m-online-poster').checked ? manualPosterUrl : null });
        key = result.key;
      }
    } catch {
      result = { ok: false, error: 'save_failed' };
    } finally {
      setManualSaving(false);
    }
    if (!result.ok) { msg.textContent = t(`manual_err_${result.error}`); return; }
    $('manual-dlg').close();
    await resetView();
    state.selected = key;
    await renderDetail();
    setStatus(t(result.posterMissing ? 'manual_saved_no_poster' : 'manual_saved'));
  });

  function appendChunk() {
    const next = state.entries.slice(state.shown, state.shown + CHUNK);
    $('grid').append(...next.map(card));
    state.shown += next.length;
  }

  function renderGrid() {
    $('grid').replaceChildren();
    state.shown = 0;
    appendChunk();
    $('count').textContent = t('count', { n: state.entries.length });
    renderEmpty();
  }

  // ---- hover on a card: its plot fades in over the poster (stored text only, no network; opens after a very short pause, mouse only) ----
  const tipCache = new Map(); // key + language → text or null
  let tipTimer = null;
  let tipCard = null; // the card whose plot is on screen (or on its way)
  const hideTip = () => {
    clearTimeout(tipTimer); tipTimer = null;
    tipCard?.querySelector('.plot-over')?.classList.remove('show'); // fades out; the element stays for the next hover
    tipCard = null;
  };
  async function tipText(key) {
    const id = `${state.lang}|${key}`;
    if (!tipCache.has(id)) {
      const r = await api.getPlotPreview(key);
      tipCache.set(id, r ? (state.lang === 'fa' ? r.plotFa || r.translated || r.plot : r.plot) : null);
    }
    return tipCache.get(id);
  }
  async function showTip(card) {
    const text = await tipText(card.dataset.key);
    if (tipCard !== card || !text || !card.isConnected) return;
    let over = card.querySelector('.plot-over');
    if (!over) {
      over = h('span', { class: 'plot-over', 'aria-hidden': 'true' }, h('span', { class: 'plot-text', dir: 'auto' }, text));
      card.querySelector('.frame')?.append(over);
      over.getBoundingClientRect(); // lay it out hidden first, so the very first hover fades in too
    } else over.firstChild.textContent = text;
    over.classList.add('show');
  }
  if (window.matchMedia('(hover: hover)').matches) {
    $('grid').addEventListener('mouseover', (ev) => {
      const card = ev.target.closest?.('.card[data-key]');
      if (!card || card === tipCard || state.selecting) return;
      hideTip();
      tipCard = card;
      tipText(card.dataset.key); // start reading the plot at once, so only the short pause is left to wait
      tipTimer = setTimeout(() => showTip(card), 120);
    });
    $('grid').addEventListener('mouseout', (ev) => {
      const card = ev.target.closest?.('.card[data-key]');
      if (card && card === tipCard && !card.contains(ev.relatedTarget)) hideTip();
    });
    for (const type of ['scroll', 'click', 'contextmenu', 'keydown', 'blur']) window.addEventListener(type, hideTip, true);
  }

  function resetView() {
    state.tab = 'all'; state.genres = []; state.tags = []; state.countries = []; state.attention = []; state.query = ''; $('q').value = '';
    for (const x of document.querySelectorAll('#tabs button')) x.setAttribute('aria-selected', String(x.dataset.tab === 'all'));
    return refresh();
  }

  // Nothing to show: say why, and offer the one next step.
  function renderEmpty() {
    const box = $('empty');
    box.hidden = state.entries.length > 0;
    if (box.hidden) { box.replaceChildren(); return; }
    const filtered = state.query || state.genres.length || state.tags.length || state.countries.length || state.attention.length || state.tab !== 'all';
    const [art, title, text, label, go] = filtered
      ? ['search', 'no_results', 'no_results_hint', 'reset_view', resetView]
      : !state.rootCount
        ? ['film', 'empty_title', 'empty_add_text', 'empty_add_btn', () => $('folders-btn').click()]
        : ['film', 'empty_title', 'empty_scan_text', 'scan', () => $('scan').click()];
    box.replaceChildren(h('span', { class: 'art' }, icon(art)), h('h2', {}, t(title)), h('p', {}, t(text)),
      h('button', { type: 'button', class: 'btn primary', onclick: go }, t(label)));
  }

  let groupsLoaded = false; // the pending folders are read at start and after every change (not on each keystroke)
  async function refresh(forceDetail = false) {
    const r = await api.getEntries({ query: state.query, tab: state.tab, genres: state.genres, tags: state.tags, countries: state.countries, attention: state.attention, sort: state.sort, light: true });
    tipCache.clear(); // plots may have changed (typed text, new translation)
    state.entries = r.entries;
    state.genreCounts = r.genres;
    state.tagCounts = r.tagCounts;
    state.countryCounts = r.countryCounts;
    state.knownTags = await api.getTags();
    state.attentionCounts = r.attentionCounts;
    renderFilters();
    for (const key of [...state.picked]) if (!state.entries.some((e) => e.key === key)) state.picked.delete(key); // filtered out of view
    renderSelbar();
    if (state.selected && !state.entries.some((e) => e.key === state.selected)) state.selected = null;
    renderGrid();
    await renderDetail(forceDetail);
    if (forceDetail || !groupsLoaded) { groupsLoaded = true; await loadGroups(); }
  }

  function select(key) {
    state.selected = key;
    for (const c of document.querySelectorAll('.card')) c.classList.toggle('sel', c.dataset.key === key);
    renderDetail();
  }

  // ---- detail panel ----------------------------------------------------

  // director / cast as buttons: a click searches the archive for exactly that name (the search box gets "Name" in quotes)
  function peopleLinks(text) {
    const names = String(text ?? '').split(/\s*[,،]\s*/).map((n) => n.replace(/\s*\([^)]*\)\s*$/, '').trim()).filter(Boolean);
    if (!names.length) return null;
    const nodes = [];
    names.forEach((name, i) => {
      if (i) nodes.push(state.lang === 'fa' ? '، ' : ', ');
      nodes.push(h('button', {
        type: 'button', class: 'person', title: t('search_person', { name }),
        onclick: () => {
          $('q').value = `"${name}"`;
          state.query = $('q').value;
          state.selected = null;
          refresh(true);
        },
      }, name));
    });
    return h('span', { dir: 'auto' }, nodes);
  }

  function fixSection(e) {
    const target = e.titleId != null ? { titleId: e.titleId } : { locationId: e.locationId };
    const input = h('input', { type: 'text', class: 'fix-input', dir: 'ltr', placeholder: t('fix_placeholder'), 'aria-label': t('online_info_fix') });
    const msg = h('p', { class: 'msg', role: 'alert' });
    const form = h('form', {
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (!input.value.trim()) return;
        const r = await api.applyFix(target, input.value);
        if (!r.ok) { msg.textContent = errText(r.error); return; }
        state.selected = `t:${r.titleId}`;
        setStatus(t('fix_done'));
        await refresh(true);
      },
    }, input, h('button', { type: 'submit', class: 'btn primary' }, t('fix_apply')));
    return h('details', { class: 'fix', open: e.attention !== 'ok' },
      h('summary', {}, t('online_info_fix')), h('p', { class: 'help' }, t('fix_help')), form, msg);
  }

  function candidatesSection(e) {
    // the typed search is for folders OMDb cannot read, e.g. a Persian name: type the English title
    const input = h('input', { type: 'text', dir: 'ltr', placeholder: t('candidates_search_ph'), 'aria-label': t('candidates_search') });
    const list = h('div', {});
    const box = h('section', { class: 'cands' }, h('h3', {}, t('candidates_title')),
      h('form', { onsubmit: (ev) => { ev.preventDefault(); load(input.value); } },
        input, h('button', { type: 'submit', class: 'btn' }, t('candidates_search'))), list);
    function load(query) {
      api.getCandidates(e.locationId, query).then((r) => {
        if (state.selected !== e.key) return;
        list.replaceChildren();
        if (!r.ok) { list.append(h('p', { class: 'msg' }, errText(r.error))); return; }
        if (!r.candidates.length) { list.append(h('p', { class: 'help' }, t('candidates_none'))); return; }
        for (const c of r.candidates) {
          list.append(h('div', { class: 'cand' },
            h('span', {}, `${c.title} ${c.year}`),
            h('button', {
              type: 'button', class: 'btn',
              onclick: async () => {
                const p = await api.pickCandidate(e.locationId, c.imdbId);
                if (!p.ok) { list.append(h('p', { class: 'msg' }, errText(p.error))); return; }
                state.selected = `t:${p.titleId}`;
                setStatus(t('fix_done'));
                await refresh(true);
              },
            }, t('candidates_use'))));
        }
      });
    }
    load('');
    return box;
  }

  // Shows the English text at once and swaps in the stored or fresh Persian translation when it arrives.
  // Returns 'quota' when the daily translation limit is gone, so callers can stop asking.
  async function translateInto(el, text, still) {
    const r = await api.translate(text);
    if (!still()) return null;
    if (!r.ok) return r.error;
    el.textContent = r.text;
    return 'done';
  }

  // The plot. With the Persian UI: the owner's own Persian text if he typed one, else the machine translation.
  // Swapping one for the other (typed → machine, machine → typed) is never done at once: both texts are shown and he confirms.
  function plotBlock(e) {
    const fa = state.lang === 'fa';
    const editable = fa && e.titleId != null && e.kind !== 'collection';
    const el = h('p', { class: 'plot', dir: 'auto' }, (fa && e.plotFa) || e.plot || t('no_plot'));
    const note = h('p', { class: 'help' });
    let auto = null; // the machine translation on screen now, if there is one
    if (fa && e.plotFa) note.textContent = t('plot_manual_note');
    else if (e.plot && fa) {
      translateInto(el, e.plot, () => el.isConnected).then((r) => {
        if (r === 'done') { auto = el.textContent; note.textContent = t('plot_translated'); }
        else if (r === 'quota') note.textContent = t('translate_quota');
      });
    }
    if (!editable) return [el, note];
    const panel = h('div', { class: 'plot-panel' });
    const close = () => panel.replaceChildren();
    const done = async (r) => {
      if (!r.ok) { note.textContent = t(`plot_err_${r.error}`); return; }
      await refresh(true);
      setStatus(t('plot_saved'));
    };
    const compare = (nowLabel, now, nextLabel, next, apply) => panel.replaceChildren(
      h('div', { class: 'plot-cmp' }, h('h4', {}, nowLabel), h('p', { dir: 'auto' }, now), h('h4', {}, nextLabel), h('p', { dir: 'auto' }, next)),
      h('div', { class: 'hero-actions' },
        h('button', { type: 'button', class: 'btn', onclick: async () => done(await apply()) }, t('plot_replace')),
        h('button', { type: 'button', class: 'btn', onclick: close }, t('plot_cancel'))));
    const useAuto = async () => {
      if (!e.plot) return;
      note.textContent = t('plot_translating');
      const r = await api.translate(e.plot);
      if (!el.isConnected) return;
      note.textContent = e.plotFa ? t('plot_manual_note') : '';
      if (!r.ok) { note.textContent = r.error === 'quota' ? t('translate_quota') : t('plot_err_network'); return; }
      compare(t('plot_cmp_manual'), e.plotFa, t('plot_cmp_auto_new'), r.text, () => api.setPlotFa(e.key, ''));
    };
    const edit = () => {
      const area = h('textarea', { class: 'tag-input', rows: '6', maxlength: '4000', dir: 'rtl', 'aria-label': t('plot_manual_edit'), placeholder: t('plot_manual_placeholder') });
      area.value = e.plotFa || auto || '';
      const save = async () => {
        const text = area.value.trim();
        if (text === (e.plotFa || '')) { close(); return; }
        if (!text) { await useAuto(); return; } // emptying a typed text = going back to the machine translation: confirm
        if (!e.plotFa && auto && text !== auto) compare(t('plot_cmp_auto'), auto, t('plot_cmp_manual_new'), text, () => api.setPlotFa(e.key, text));
        else done(await api.setPlotFa(e.key, text));
      };
      panel.replaceChildren(area, h('div', { class: 'hero-actions' },
        h('button', { type: 'button', class: 'btn', onclick: save }, t('plot_save')),
        h('button', { type: 'button', class: 'btn', onclick: close }, t('plot_cancel'))));
      area.focus();
    };
    const actions = h('div', { class: 'hero-actions plot-actions' },
      h('button', { type: 'button', class: 'btn plot-manual', onclick: edit }, t(e.plotFa ? 'plot_manual_again' : 'plot_manual_edit')),
      e.plotFa && e.plot ? h('button', { type: 'button', class: 'btn plot-auto', onclick: useAuto }, t('plot_auto')) : null);
    return [el, note, actions, panel];
  }

  function hero(e, ...text) {
    const el = h('div', { class: 'hero' },
      h('button', { class: 'icon-btn close', type: 'button', 'aria-label': t('close'), title: t('close'), onclick: () => select(null) }, icon('x')),
      h('div', { class: 'hero-main' }, frame(e), h('div', { class: 'card-text' }, ...text)));
    el.style.setProperty('--hero-bg', e.posterFile ? `url("${posterUrl(e.posterFile)}")` : 'none');
    return el;
  }

  // A folder that groups several titles: its folder button and the titles inside it.
  function collectionDetail(e) {
    const c = e.collection;
    const blocked = !c.online ? t('open_offline') : (c.missing ? t('open_missing') : null);
    return [
      hero(e, h('h2', { dir: 'auto' }, e.title), h('p', { class: 'sub' }, t('collection_n', { n: e.members.length }))),
      h('div', { class: 'detail-body' },
        e.plot ? h('p', { class: 'plot', dir: 'auto' }, e.plot) : null,
        h('div', { class: 'hero-actions' }, h('button', {
          type: 'button', class: 'btn open', disabled: !!blocked, title: blocked,
          onclick: async () => { const r = await api.openCollection(c.driveSerial, c.relPath); if (!r.ok) setStatus(errText(r.error)); },
        }, icon('folder'), t('open_folder')), cartButton(e)),
        collectionInfoSection(e),
        myTagsSection(e),
        h('section', {}, h('h3', {}, t('collection_members')),
          h('ul', { class: 'plain members' }, e.members.map((m) => h('li', {}, h('button', { type: 'button', class: 'member', onclick: () => openMember(m.key) },
            h('span', { dir: 'auto' }, m.title), m.year ? h('span', { class: 'year' }, String(m.year)) : null)))))),
    ];
  }

  // The owner's own description and picture of a folder-collection. No picture = the first member's poster, as before.
  function collectionInfoSection(e) {
    const box = h('section', { class: 'mytags' });
    const note = h('p', { class: 'msg', role: 'alert' });
    const area = h('textarea', { class: 'tag-input col-note', rows: '4', maxlength: '2000', dir: 'auto', 'aria-label': t('col_info_title'), placeholder: t('col_note_placeholder') });
    area.value = e.plot ?? '';
    const done = async (r, okKey) => {
      if (!r.ok) { note.textContent = t(`col_err_${r.error}`); return; }
      await refresh(true);
      setStatus(t(okKey));
    };
    const save = h('button', { type: 'button', class: 'btn', onclick: async () => done(await api.setCollectionInfo(e.key, { note: area.value }), 'col_saved') }, t('col_save'));
    const pick = h('button', { type: 'button', class: 'btn', onclick: async () => {
      const file = await api.pickOpenFile([{ name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]);
      if (file) await done(await api.setCollectionPoster(e.key, file), 'col_saved');
    } }, t('col_poster_pick'));
    const auto = e.customPoster ? h('button', { type: 'button', class: 'btn', onclick: async () => done(await api.clearCollectionPoster(e.key), 'col_saved') }, t('col_poster_auto')) : null;
    box.append(h('h3', {}, t('col_info_title')), area, h('div', { class: 'hero-actions' }, save, pick, auto), h('small', {}, t('col_poster_note')), note);
    return box;
  }

  // the member may be hidden by the current tab, genre filter or search, so these are reset first
  async function openMember(key) {
    state.selected = key;
    await resetView();
  }

  // ---- selecting several films: tag them or put them in the copy list in one go ----

  function cardOf(key) { return [...document.querySelectorAll('.card')].find((c) => c.dataset.key === key); }

  function togglePick(key) {
    if (state.picked.has(key)) state.picked.delete(key); else state.picked.add(key);
    const el = cardOf(key);
    if (el) {
      el.classList.toggle('picked', state.picked.has(key));
      el.querySelector('.pick-mark')?.remove();
      if (state.picked.has(key)) el.querySelector('.frame').append(h('span', { class: 'pick-mark' }, icon('check')));
    }
    renderSelbar();
  }

  function renderSelbar() {
    $('selbar').hidden = !state.selecting;
    $('select-btn').setAttribute('aria-pressed', String(state.selecting));
    document.body.classList.toggle('selecting', state.selecting);
    if (!state.selecting) return;
    $('sel-count').textContent = t('select_n', { n: state.picked.size });
    const all = state.picked.size > 0 && state.picked.size === state.entries.length;
    $('sel-all').textContent = all ? t('select_none') : t('select_all', { n: state.entries.length });
    for (const id of ['sel-tag-add', 'sel-tag-remove', 'sel-pl', 'sel-copy', 'sel-hide']) $(id).disabled = !state.picked.size;
  }

  function setSelecting(on) {
    state.selecting = on;
    if (!on) state.picked.clear();
    if (on) select(null);
    for (const el of document.querySelectorAll('.card.picked')) { el.classList.remove('picked'); el.querySelector('.pick-mark')?.remove(); }
    renderSelbar();
  }

  function pickAll() {
    const all = state.picked.size === state.entries.length;
    state.picked = new Set(all ? [] : state.entries.map((e) => e.key));
    for (const el of document.querySelectorAll('.card')) {
      const on = state.picked.has(el.dataset.key);
      el.classList.toggle('picked', on);
      el.querySelector('.pick-mark')?.remove();
      if (on) el.querySelector('.frame').append(h('span', { class: 'pick-mark' }, icon('check')));
    }
    renderSelbar();
  }

  async function tagPicked(remove) {
    const text = $('sel-tag').value.trim();
    if (!text || !state.picked.size) return;
    const r = await (remove ? api.removeTags : api.addTags)([...state.picked], text);
    if (!r.ok) { setStatus(t(`tag_${r.error}`)); return; }
    $('sel-tag').value = '';
    setStatus(t(remove ? 'sel_untagged' : 'sel_tagged', { tag: text, n: r.count }));
    await refresh(true);
  }

  // remove the picked films from the app's archive (hidden, restorable in Settings); the folders on the disk are never touched
  async function hidePicked() {
    const keys = [...state.picked];
    if (!keys.length || !window.confirm(t('sel_hide_confirm', { n: keys.length }))) return;
    const r = await api.hideEntries(keys);
    if (!r.ok) return;
    for (const key of keys) { state.cart.delete(key); if (state.selected === key) state.selected = null; }
    state.picked.clear();
    renderPendingListsBadge();
    await refresh(true);
    setStatus(t('sel_hidden', { n: r.count }));
  }

  function copyPicked() {
    const titles = new Map(state.entries.map((e) => [e.key, e.title]));
    let n = 0;
    for (const key of state.picked) if (!inCart(key)) { toggleCart(key, titles.get(key) ?? ''); n += 1; }
    setStatus(t('sel_copied', { n }));
  }

  // ---- copy list: films picked here are copied (never moved) into a new folder somewhere else ----

  function cartButton(e) {
    const btn = h('button', { type: 'button', class: 'btn' });
    const paint = () => {
      btn.setAttribute('aria-pressed', String(inCart(e.key)));
      btn.replaceChildren(icon(inCart(e.key) ? 'check' : 'layers'), t(inCart(e.key) ? 'copy_remove' : 'copy_add'));
    };
    btn.addEventListener('click', () => { toggleCart(e.key, e.title); paint(); });
    paint();
    return btn;
  }

  function toggleCart(key, title) {
    if (state.cart.has(key)) { state.cart.delete(key); delete currentList()?.picks[key]; } else state.cart.set(key, title);
    renderPendingListsBadge();
    saveLists();
    const cardEl = [...document.querySelectorAll('.card')].find((c) => c.dataset.key === key);
    if (cardEl) {
      cardEl.querySelector('.cart-mark')?.remove();
      if (inCart(key)) cardEl.querySelector('.frame').append(h('span', { class: 'cart-mark' }, icon('check')));
    }
    if ($('copy-dlg').open) renderCopy();
  }

  function renderPendingListsBadge() {
    const count = state.lists.filter((list) => list.cart.size > 0 && list.id !== state.activeCopyListId).length;
    const badge = $('copy-badge');
    badge.hidden = count === 0;
    badge.textContent = String(count);
  }

  const rateOf = (n) => (n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
  const duration = (sec) => window.i18n.formatDuration(state.lang, sec);
  const size = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);
  const copyMsg = (text, bad = false) => { $('copy-msg').textContent = text; $('copy-msg').classList.toggle('bad', bad); };

  const money = (n) => `${new Intl.NumberFormat(state.lang === 'fa' ? 'fa-IR' : 'en-US').format(n)} ${t('currency')}`;
  const dateOf = (ts, long = false, numberingSystem) => new Intl.DateTimeFormat(state.lang === 'fa' ? 'fa-IR-u-ca-persian' : 'en-GB', { dateStyle: 'medium', timeStyle: long ? 'short' : undefined, numberingSystem }).format(ts);

  // The total size and the destination's free space, live while films are chosen, and the price when one is set.
  let capToken = 0;
  async function updateCapacity() {
    const mine = ++capToken;
    const keys = [...state.cart.keys()];
    const est = keys.length ? await api.estimateSize(keys, state.copyDest, picksNow()) : null;
    const free = est && state.copyDest ? await api.getFreeSpace(state.copyDest) : null;
    if (mine !== capToken) return;
    const bad = est && free !== null && est.bytes > free;
    $('copy-cap').classList.toggle('bad', !!bad);
    $('copy-cap').textContent = !est ? '' : bad ? t('copy_cap_bad', { size: size(est.bytes), free: size(free) })
      : free !== null ? t('copy_cap', { size: size(est.bytes), free: size(free) }) : t('copy_cap_nodest', { size: size(est.bytes) });
    if (est) state.holdPrice = false;
    if (!state.holdPrice) paintPrice(est?.price);
    $('copy-eta').hidden = !est?.etaSec;
    if (est?.etaSec) $('copy-eta').textContent = t('copy_eta', { time: duration(est.etaSec) });
  }

  // What the customer pays, by kind: "5 movies × 10,000", "3 seasons × 25,000", then the total.
  // After a finished copy the same block stays (state.holdPrice) until the next list is started, so it is still there beside Print invoice.
  function paintPrice(price) {
    $('copy-price').hidden = !price;
    if (!price) return;
    const lines = [['movies', 'byMovies'], ['seasons', 'bySeasons'], ['episodes', 'byEpisodes']].filter(([n]) => price[n] > 0)
      .map(([n, by]) => h('li', {}, t(`price_${n}`, { n: price[n], each: money(price[by] / price[n]) }), ' = ', h('b', {}, money(price[by]))));
    $('copy-price-lines').replaceChildren(...lines);
    $('copy-price-total').textContent = t('price_total', { n: money(price.total) });
  }

  // films this customer already received (delivery history); the warning names them and each is marked in the list
  let deliveredToken = 0;
  async function updateDelivered() {
    const mine = ++deliveredToken;
    const customer = $('copy-customer').value.trim();
    const keys = [...state.cart.keys()];
    const found = customer && keys.length ? await api.getDelivered({ customer, keys }) : {};
    if (mine !== deliveredToken) return;
    state.delivered = found;
    const titles = keys.filter((k) => found[k]).map((k) => state.cart.get(k));
    $('copy-warn').hidden = !titles.length;
    $('copy-warn').textContent = titles.length ? t('order_warn_dup', { customer, titles: joinList(titles) }) : '';
    renderCopy();
  }

  async function loadRemovable() {
    state.removable = await api.getRemovable();
    // exactly one flash drive plugged in and no destination yet (a new list): use it; chooseDest paints the chips again.
    // A destination the shop already chose, and a choice between several drives, are left alone.
    if (!state.copying && !state.copyDest && state.removable.length === 1) { chooseDest(state.removable[0].root); return; }
    $('copy-removable').replaceChildren(...state.removable.map((d) => chip(t('removable_chip', { drive: d.root.replace(/\\$/, ''), label: d.label, free: size(d.free) }), null,
      state.copyDest.toLowerCase() === d.root.toLowerCase(), () => chooseDest(d.root))));
  }

  function chooseDest(p) {
    state.copyDest = p;
    if (currentList()) { currentList().dest = p; saveLists(); }
    $('copy-dest').value = p;
    updateCopyPlan();
    loadRemovable();
  }

  let customerList = [];
  async function refreshCustomers() {
    customerList = await api.getCustomers();
    $('customer-suggest').replaceChildren(...customerList.map((c) => h('option', { value: c.name })));
    await updateDebt();
  }
  // a customer who still owes from earlier copies is shown before the next copy starts
  async function updateDebt() {
    const key = await api.customerKey($('copy-customer').value);
    const due = key ? customerList.find((c) => c.key === key)?.due ?? 0 : 0;
    $('copy-debt').hidden = due <= 0;
    $('copy-debt').textContent = due > 0 ? t('copy_debt', { n: money(due) }) : '';
  }
  $('copy-customer').addEventListener('input', updateDebt);

  let planToken = 0;
  async function updateCopyPlan() {
    clearTimeout(planTimer);
    const token = ++planToken;
    updateCapacity();
    updateDelivered();
    const name = $('copy-name').value.trim();
    const info = $('copy-info');
    const skipped = $('copy-skipped');
    state.copyPlan = null;
    info.classList.remove('bad');
    skipped.replaceChildren();
    skipped.parentElement.hidden = true;
    skipped.parentElement.open = false;

    if (!state.cart.size || !name || !state.copyDest) {
      info.textContent = !state.cart.size ? '' : t(!name ? 'copy_enter_name' : 'copy_choose_dest');
      renderCopyActions();
      return;
    }

    info.textContent = t('copy_checking_plan');
    renderCopyActions();
    let plan;
    try {
      plan = await api.planTransfer({ keys: [...state.cart.keys()], destDir: state.copyDest, name, picks: picksNow() });
    } catch {
      plan = { ok: false, error: 'busy' };
    }
    if (token !== planToken) return;
    state.copyPlan = plan;
    info.classList.toggle('bad', !plan.ok || !plan.jobs.length);
    if (!plan.ok) {
      info.textContent = t(`copy_err_${plan.error}`, plan.error === 'no_space' ? { needed: size(plan.needed), free: size(plan.free) } : {});
    } else {
      info.textContent = plan.jobs.length ? t('copy_summary', { n: plan.jobs.length, size: size(plan.bytes) }) : t('copy_err_nothing');
      skipped.replaceChildren(...plan.skipped.map((x) => h('li', { dir: 'auto' }, t('copy_skip', { title: x.title, reason: t(`copy_skip_${x.reason}`) }))));
      skipped.parentElement.hidden = !plan.skipped.length;
    }
    renderCopyActions();
    if (state.focusGo && !$('copy-go').disabled) { state.focusGo = false; $('copy-go').focus(); }
  }

  // the customer's choice of seasons / episodes, for the films that are in the list on screen
  const picksNow = () => Object.fromEntries(Object.entries(currentList()?.picks ?? {}).filter(([k]) => state.cart.has(k)));
  function pickText(p) {
    if (!p) return '';
    const parts = [];
    if (p.seasons?.length) parts.push(t('pick_seasons', { list: joinList(p.seasons.map(String)) }));
    for (const [s, eps] of Object.entries(p.episodes ?? {})) if (!p.seasons?.includes(Number(s))) parts.push(t('pick_episodes', { s, list: joinList(eps.map(String)) }));
    return parts.join(' · ');
  }

  function renderCopy() {
    renderListSelect();
    const items = $('copy-items');
    const focusedKey = items.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
    const focusedIndex = focusedKey === undefined ? -1 : [...items.children].findIndex((row) => row.dataset.key === focusedKey);
    const picks = currentList()?.picks ?? {};
    items.replaceChildren(...[...state.cart].map(([key, title]) => {
      const delivered = state.delivered[key];
      const selection = pickText(picks[key]);
      return h('li', { 'data-key': key },
        h('div', { class: 'copy-item-text' },
          h('strong', { dir: 'auto' }, title),
          selection ? h('small', { dir: 'auto' }, selection) : null,
          delivered ? h('small', { class: 'copy-duplicate', dir: 'auto' }, t('order_dup_item', { date: dateOf(delivered.created, false, 'latn') })) : null),
        h('button', { type: 'button', class: 'icon-btn x', disabled: state.copying, 'data-key': key, 'aria-label': t('copy_item_remove', { title }), title: t('copy_item_remove', { title }),
          onclick: () => { toggleCart(key, title); updateCopyPlan(); } }, icon('x')));
    }));
    if (focusedIndex >= 0 && !state.copying) {
      const buttons = [...items.querySelectorAll('button')];
      (buttons.find((button) => button.dataset.key === focusedKey) ?? buttons[Math.min(focusedIndex, buttons.length - 1)] ?? $('copy-list')).focus({ preventScroll: true });
    }
    $('copy-count').textContent = state.cart.size;
    $('copy-empty').hidden = state.cart.size > 0;
    $('copy-x').disabled = state.copying;
    $('copy-removable').inert = state.copying;
    $('copy-name').disabled = $('copy-browse').disabled = state.copying;
    for (const id of ['copy-customer', 'copy-phone', 'copy-note']) $(id).disabled = state.copying;
    renderCopyActions();
  }

  function renderCopyActions() {
    $('copy-clear').disabled = state.copying || !state.cart.size;
    $('copy-go').textContent = t(state.copying ? 'copy_cancel' : 'copy_start');
    $('copy-go').disabled = !state.copying && !(state.copyPlan?.ok && state.copyPlan.jobs.length);
  }

  // where the list being copied came from: all films sent by the customer from the phone, some of them, or none (made by hand)
  function listSource() {
    const l = currentList();
    const keys = [...state.cart.keys()];
    const fromPhone = l ? keys.filter((k) => l.phoneKeys.has(k)).length : 0;
    return !fromPhone ? 'manual' : fromPhone === keys.length ? 'customer' : 'mixed';
  }

  async function runCopy() {
    if (state.copying) { api.cancelTransfer(); return; }
    state.copying = true;
    state.activeCopyListId = state.listId;
    renderPendingListsBadge();
    copyMsg('');
    $('copy-bar').hidden = false;
    $('copy-bar').value = 0;
    $('copy-file-bar').hidden = false; // the film being copied now (above the bar for the whole copy)
    $('copy-file-bar').value = 0;
    $('copy-after').hidden = true;
    renderCopy();
    progressHandlers.copy = (p) => {
      $('copy-bar').value = p.totalBytes ? Math.round((p.doneBytes / p.totalBytes) * 100) : 0;
      $('copy-file-bar').value = p.fileTotal ? Math.min(100, Math.round((p.fileDone / p.fileTotal) * 100)) : 0;
      if (p.title) copyMsg(t('copy_progress', { i: p.index + 1, n: p.total, title: p.title, done: size(p.doneBytes), total: size(p.totalBytes) }));
      $('copy-speed').hidden = !p.title;
      $('copy-speed').textContent = p.bytesPerSec && p.etaSec !== null ? t('copy_speed', { speed: rateOf(p.bytesPerSec), eta: duration(p.etaSec) }) : t('copy_speed_wait');
    };
    let r;
    try {
      r = await api.startTransfer({ keys: [...state.cart.keys()], destDir: state.copyDest, name: $('copy-name').value.trim(), picks: picksNow(),
        customer: $('copy-customer').value.trim(), phone: $('copy-phone').value.trim(), note: $('copy-note').value.trim(), source: listSource() });
    } catch { r = { ok: false, error: 'busy' }; }
    state.copying = false;
    state.activeCopyListId = null;
    renderPendingListsBadge();
    $('copy-bar').hidden = true;
    $('copy-file-bar').hidden = true;
    $('copy-speed').hidden = true;
    await loadCopies();
    const v = r.verify;
    if (!r.ok) copyMsg(t(`copy_err_${r.error}`), true);
    else if (r.cancelled || v?.cancelled) copyMsg(t('copy_cancelled'), true);
    else if (r.failed.length) copyMsg(t('copy_failed', { titles: joinList(r.failed.map((f) => f.title)) }), true);
    else if (v?.problems.length) {
      if (state.copies.some((c) => c.id === r.copyId)) state.reports[r.copyId] = reportOf(v.problems, v.failed);
      copyMsg(t('copy_verify_bad', { titles: joinList(v.problems.map((p) => p.title)) }), true);
      renderDone();
    } else {
      copyMsg(t(v?.repaired ? 'copy_verify_fixed' : 'copy_verify_ok', { n: r.done, size: size(r.bytes), files: v?.checked ?? 0, r: v?.repaired ?? 0 }));
      afterCopy(r);
      state.holdPrice = !!r.price;
      paintPrice(r.price);
      for (const key of [...state.cart.keys()]) toggleCart(key, '');
      for (const id of ['copy-customer', 'copy-phone', 'copy-note']) $(id).value = ''; // the next customer starts empty
      if (currentList()) { Object.assign(currentList(), { customer: '', phone: '', note: '', phoneKeys: new Set() }); saveLists(); }
    }
    refreshCustomers();
    await updateCopyPlan();
  }

  // after a good copy: take the flash drive out safely (the receipt is only a shop record, printed from Reports → delivery history)
  function afterCopy(r) {
    const dest = state.copyDest;
    const drive = state.removable.find((d) => dest.toLowerCase().startsWith(d.root.toLowerCase()));
    const buttons = [];
    if (drive) {
      buttons.push(h('button', { type: 'button', class: 'btn', onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        const x = await api.ejectDrive(drive.root);
        copyMsg(x.ok ? t('eject_ok', { drive: drive.root.replace(/\\$/, '') }) : t(`eject_err_${x.error}`), !x.ok);
        ev.currentTarget.disabled = !!x.ok;
        loadRemovable();
      } }, t('eject_btn')));
    }
    $('copy-after').replaceChildren(...buttons);
    $('copy-after').hidden = !buttons.length;
  }

  // All printable reports share the print surface, which is hidden on screen.
  let deliveryPdfBusy = false;
  async function showInvoice(orderId) {
    if (deliveryPdfBusy) return;
    const order = (await api.getOrders()).find((o) => o.id === orderId);
    if (!order) return;
    const shop = (await api.getSettings()).shopName;
    if (deliveryPdfBusy) return;
    $('print-area').replaceChildren(h('article', { class: 'invoice', dir: state.lang === 'fa' ? 'rtl' : 'ltr' },
      h('header', {}, shop ? h('h1', { dir: 'auto' }, shop) : null, h('h2', {}, `${t('invoice_title')} ${order.id}`), h('p', {}, dateOf(order.created, true))),
      order.customer ? h('p', { dir: 'auto' }, `${t('order_customer')}: ${order.customer}${order.phone ? ` · ${order.phone}` : ''}`) : null,
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('invoice_col_title')), h('th', {}, t('invoice_col_detail')))),
        h('tbody', {}, order.items.map((i) => h('tr', {}, h('td', { dir: 'auto' }, i.year ? `${i.title} (${i.year})` : i.title), h('td', { dir: 'auto' }, i.detail || ''))))),
      h('p', {}, t('invoice_size', { n: order.items.length, size: size(order.bytes) })),
      order.price != null ? h('p', { class: 'total' }, t('price_total', { n: money(order.price) })) : null,
      order.due > 0 ? h('p', {}, t('invoice_paid_due', { paid: money(order.paid), due: money(order.due) })) : null,
      order.note ? h('p', { dir: 'auto' }, order.note) : null));
    // "Save as PDF" proposes the page title as the file name, so every invoice is saved as «Invoice» without asking (owner request 2026-12-07)
    const title = document.title;
    document.title = 'Invoice';
    window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
    window.print();
  }

  function deliveryReport(rows, shop) {
    const days = new Map();
    const format = new Intl.NumberFormat(state.lang === 'fa' ? 'fa-IR' : 'en', { numberingSystem: 'latn' });
    const number = (n) => format.format(n);
    const amount = (n) => `${number(n)} ${t('currency')}`;
    const isolated = (s) => h('bdi', {}, s);
    const facts = (items) => items.map(([key, value], i) => [i ? ' · ' : '', t(key), ' ', isolated(value)]).flat();
    const totals = { items: 0, price: 0, paid: 0, due: 0 };
    let priced = false;
    const missing = '—';
    for (const row of rows) {
      const day = dateOf(row.created, false, 'latn');
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(row);
      totals.items += row.items.length;
      if (row.price != null) {
        priced = true;
        totals.price += row.price;
        totals.paid += row.paid;
        totals.due += row.due;
      }
    }
    const first = dateOf(rows.at(-1).created, false, 'latn');
    const last = dateOf(rows[0].created, false, 'latn');
    const metric = (key, value) => h('div', {}, h('dt', {}, t(key)), h('dd', {}, isolated(value)));
    const orderTable = (o) => {
      const contact = [];
      if (o.phone) contact.push(h('p', {}, t('delivery_report_phone'), ' ', h('bdi', { dir: 'ltr' }, o.phone)));
      if (o.note) contact.push(h('p', {}, t('delivery_report_note'), ' ', isolated(o.note)));
      const charges = o.price == null ? [] : [
        ['sales_income', amount(o.price)], ['sales_paid', amount(o.paid)], ['delivery_report_due', amount(o.due)],
      ];
      const summary = [['delivery_report_items', number(o.items.length)], ...(o.source ? [['delivery_report_source', t(`order_source_${o.source}`)]] : []), ['delivery_report_size', o.bytes ? size(o.bytes) : missing], ...charges];
      return h('article', { class: 'delivery-order' }, h('table', {},
        h('colgroup', {}, h('col', { class: 'delivery-title-col' }), h('col', { class: 'delivery-year-col' }), h('col')),
        h('thead', {},
          h('tr', {}, h('th', { colspan: 3, class: 'delivery-order-title' },
            h('h3', {}, t('delivery_report_order', { id: o.id }), ' · ', isolated(o.customer || t('order_nameless'))),
            h('p', {}, dateOf(o.created, true, 'latn'), ' · ', facts(summary)),
            contact)),
          h('tr', { class: 'delivery-columns' },
            h('th', { scope: 'col' }, t('invoice_col_title')),
            h('th', { scope: 'col' }, t('delivery_report_year')),
            h('th', { scope: 'col' }, t('invoice_col_detail')))),
        h('tbody', {}, o.items.length ? o.items.map((item) => h('tr', {},
          h('td', {}, isolated(item.title)),
          h('td', {}, item.kind === 'series' ? null : isolated(item.year || missing)),
          h('td', {}, isolated(item.detail || missing)),
        )) : h('tr', {}, h('td', { colspan: 3 }, missing)))));
    };
    return h('article', { class: 'delivery-report', dir: state.lang === 'fa' ? 'rtl' : 'ltr' },
      h('header', { class: 'delivery-masthead' },
        h('h1', {}, t('delivery_report_title')),
        shop ? h('p', { class: 'delivery-shop' }, isolated(shop)) : null,
        h('p', {}, t('delivery_report_at'), ' ', isolated(dateOf(Date.now(), true, 'latn'))),
        h('p', {}, t('delivery_report_period'), ' ', isolated(first), first === last ? null : [' – ', isolated(last)])),
      h('dl', { class: 'delivery-totals' },
        metric('sales_orders', number(rows.length)), metric('delivery_report_items', number(totals.items)),
        metric('sales_income', priced ? amount(totals.price) : missing), metric('sales_paid', priced ? amount(totals.paid) : missing),
        metric('delivery_report_due', priced ? amount(totals.due) : missing)),
      [...days].map(([day, orders]) => h('section', { class: 'delivery-day' }, h('h2', {}, day), orders.map(orderTable))));
  }

  async function saveDeliveryReport(button, status, range) {
    if (deliveryPdfBusy) return;
    deliveryPdfBusy = true;
    const printArea = $('print-area');
    let report;
    button.disabled = true;
    status.textContent = t('delivery_pdf_busy');
    status.classList.remove('bad');
    try {
      const rows = await api.getOrders(range);
      if (!rows.length) {
        status.textContent = t(range.from != null || range.before != null ? 'delivery_pdf_empty_range' : 'delivery_pdf_empty');
        return;
      }
      report = deliveryReport(rows, (await api.getSettings()).shopName);
      printArea.replaceChildren(report);
      await document.fonts.ready;
      const result = await api.saveDeliveryPdf();
      if (result.status === 'error') throw new Error('PDF export failed');
      status.textContent = result.status === 'saved' ? t('delivery_pdf_saved') : '';
    } catch {
      status.classList.add('bad');
      status.textContent = t('delivery_pdf_error');
    } finally {
      if (report?.parentNode === printArea) report.remove();
      deliveryPdfBusy = false;
      button.disabled = false;
    }
  }

  // ---- named copy lists -----------------------------------------------------
  // Each list has a name (also the new folder's name), a destination and its films. `state.cart` and `state.copyDest`
  // always mirror the list on screen, so the rest of the copy code works on one list at a time.

  const newId = () => Math.random().toString(36).slice(2, 10);
  const currentList = () => state.lists.find((l) => l.id === state.listId);
  let saveTimer = null;

  function saveLists() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.saveCopyLists(state.lists.map((l) => ({ id: l.id, name: l.name, dest: l.dest, items: [...l.cart], customer: l.customer, phone: l.phone, note: l.note, phoneKeys: [...l.phoneKeys], picks: l.picks, wishId: l.wishId }))), 400);
  }

  // New lists start with the shop's default folder name (Settings); the customer's own name never becomes the folder name
  function makeList(name) {
    const l = { id: newId(), name: name || state.copyFolder || t('copy_list_default', { n: state.lists.length + 1 }), dest: '', cart: new Map(), customer: '', phone: '', note: '', phoneKeys: new Set(), picks: {}, wishId: null, changed: false };
    state.lists.push(l);
    return l;
  }

  function renderListSelect() {
    $('copy-list').replaceChildren(...state.lists.map((l) => h('option', { value: l.id, selected: l.id === state.listId }, `${l.changed ? '● ' : ''}${l.name}${l.customer && l.customer !== l.name ? ` — ${l.customer}` : l.wishId && !l.customer ? ` — #${l.wishId}` : ''} (${l.cart.size})`)));
    $('copy-del').disabled = state.copying || state.lists.length < 2;
    $('copy-new').disabled = state.copying;
    $('copy-list').disabled = state.copying;
  }

  function selectList(id) {
    const l = state.lists.find((x) => x.id === id) || state.lists[0];
    state.listId = l.id;
    l.changed = false;
    state.cart = l.cart;
    state.copyDest = l.dest;
    $('copy-name').value = l.name;
    $('copy-dest').value = l.dest;
    $('copy-customer').value = l.customer; // each list keeps its own customer, phone and note
    $('copy-phone').value = l.phone;
    $('copy-note').value = l.note;
    renderPendingListsBadge();
    renderGrid(); // the check marks on the cards belong to the list on screen
    renderCopy();
    updateCopyPlan();
    if ($('copy-dlg').open) loadRemovable(); // a list with no destination yet takes the only flash drive
  }

  // A list that still has the automatic name ("List 3") takes the default folder name; a name the owner typed stays.
  const autoListName = () => {
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^(?:${['fa', 'en'].map((lg) => window.i18n.t(lg, 'copy_list_default', { n: '\0' }).split('\0').map(esc).join('\\d+')).join('|')})$`);
  };
  function applyCopyFolderDefault() {
    if (!state.copyFolder) return;
    let moved = false;
    const autoName = autoListName();
    for (const l of state.lists) if (autoName.test(l.name)) { l.name = state.copyFolder; moved = true; }
    if (!moved) return;
    const cur = state.lists.find((x) => x.id === state.listId);
    if (cur && !state.copying) $('copy-name').value = cur.name;
    saveLists();
    renderListSelect();
  }
  async function loadLists() {
    state.copyFolder = (await api.getSettings()).copyFolderName || '';
    for (const x of await api.getCopyLists()) state.lists.push({ id: x.id, name: x.name, dest: x.dest, cart: new Map(x.items), customer: x.customer ?? '', phone: x.phone ?? '', note: x.note ?? '', phoneKeys: new Set(x.phoneKeys ?? []), picks: x.picks ?? {}, wishId: x.wishId ?? null, changed: false });
    if (!state.lists.length) makeList();
    applyCopyFolderDefault();
    selectList(state.lists[0].id);
  }

  // ---- finished copies: check and repair -----------------------------------------

  const reasonText = (f) => t(`copy_reason_${f.reason}`);
  const joinList = (arr) => arr.join(state.lang === 'fa' ? '، ' : ', ');

  async function loadCopies() {
    state.copies = await api.getCopies();
    renderDone();
  }

  // A check, a repair and a copy share one slot in the app; the same progress bar and cancel button serve all three.
  async function withBusy(run) {
    state.copying = true;
    copyMsg('');
    $('copy-bar').hidden = false;
    $('copy-bar').value = 0;
    renderCopy();
    renderDone();
    progressHandlers.verify = (p) => {
      $('copy-bar').value = p.totalBytes ? Math.min(100, Math.round((p.doneBytes / p.totalBytes) * 100)) : 0;
      if (p.title) copyMsg(t(p.phase === 'repair' ? 'copy_repairing' : 'copy_verifying', { i: p.index + 1, n: p.total, title: p.title }));
    };
    let r;
    try { r = await run(); } catch { r = { ok: false, error: 'busy' }; }
    state.copying = false;
    $('copy-bar').hidden = true;
    await loadCopies();
    renderCopy();
    return r;
  }

  // the details shown under a copy: what is wrong, per film
  function reportOf(problems, failed = []) {
    const why = new Map(failed.map((f) => [f.rel, t(`copy_fail_${f.reason}`)]));
    return problems.map((p) => ({
      title: p.title,
      text: joinList(p.files.slice(0, 3).map((f) => t('copies_file', { rel: f.rel, reason: why.get(f.rel) || reasonText(f) }))) + (p.files.length > 3 ? ` +${p.files.length - 3}` : ''),
    }));
  }

  async function checkCopy(c, deep) {
    const r = await withBusy(() => api.verifyCopy(c.id, { deep }));
    if (!r.ok) { copyMsg(t(`copy_err_${r.error}`), true); return; }
    if (r.cancelled) { copyMsg(t('copies_cancelled'), true); return; }
    state.reports[c.id] = reportOf(r.problems);
    copyMsg(r.problems.length ? t('copy_verify_bad', { titles: joinList(r.problems.map((p) => p.title)) }) : t('copies_ok', { n: r.checked }), r.problems.length > 0);
    renderDone();
  }

  async function repairCopy(c) {
    const r = await withBusy(() => api.repairCopy(c.id));
    if (!r.ok) { copyMsg(t(`copy_err_${r.error}`), true); return; }
    if (r.cancelled) { copyMsg(t('copies_cancelled'), true); return; }
    state.reports[c.id] = reportOf(r.verify.problems, r.failed);
    copyMsg(r.verify.problems.length ? t('copy_verify_bad', { titles: joinList(r.verify.problems.map((p) => p.title)) }) : t('copies_repaired', { n: r.repaired }), r.verify.problems.length > 0);
    renderDone();
  }

  let copyExpiryTimer;
  $('copy-dlg').addEventListener('close', () => clearTimeout(copyExpiryTimer));

  function renderDone() {
    clearTimeout(copyExpiryTimer);
    const now = Date.now();
    const recent = state.copies.filter((c) => c.expiresAt > now);
    if (recent.length && $('copy-dlg').open) {
      const expiresAt = recent.reduce((earliest, c) => Math.min(earliest, c.expiresAt), Infinity);
      copyExpiryTimer = setTimeout(renderDone, expiresAt - now);
    }
    $('copy-done-empty').hidden = recent.length > 0;
    const stateKey = (c) => (c.state === 'ok' ? 'ok' : c.state === 'problem' ? 'problem' : 'new');
    $('copy-done').replaceChildren(...recent.map((c) => {
      const report = state.reports[c.id];
      const off = state.copying;
      return h('li', { class: `done-item ${stateKey(c)}` },
        h('div', { class: 'copy-done-heading' },
          h('strong', { dir: 'auto' }, c.name),
          h('span', { class: `tag st-${stateKey(c)}` }, t(`copies_state_${stateKey(c)}`)),
          h('span', { class: 'cal-when' }, t('copies_info', { n: c.files, size: size(c.bytes) }))),
        h('div', { class: 'path', dir: 'ltr' }, c.target),
        c.state === 'problem' && !report ? h('p', { class: 'help' }, t('copies_problem_hint')) : null,
        report?.length ? h('ul', { class: 'plain problems' }, report.map((x) => h('li', { dir: 'auto' }, `${x.title}: `, h('span', { class: 'path' }, x.text)))) : null,
        h('div', { class: 'cal-actions' },
          h('button', { type: 'button', class: 'btn', disabled: off, onclick: () => checkCopy(c, true) }, t('copies_check')),
          h('button', { type: 'button', class: 'btn', disabled: off, onclick: () => checkCopy(c, false) }, t('copies_quick')),
          c.state === 'problem' ? h('button', { type: 'button', class: 'btn primary', disabled: off, onclick: () => repairCopy(c) }, t('copies_repair')) : null,
          h('button', { type: 'button', class: 'btn', disabled: off, onclick: async () => { if (window.confirm(t('copies_confirm_remove'))) { await api.removeCopy(c.id); await loadCopies(); } } }, t('copies_remove'))));
    }));
  }

  // The owner's own tags: filled accent chips (genres from OMDb stay outlined). Added with Enter or a comma, removed with the x.
  function myTagsSection(e) {
    const box = h('section', { class: 'mytags' });
    const note = h('p', { class: 'msg', role: 'alert' });
    const change = async (call, text) => {
      const r = await call(e.key, text);
      if (!r.ok) { note.textContent = t(`tag_${r.error}`); return; }
      await refresh(true);
      document.querySelector('.tag-input')?.focus();
    };
    const input = h('input', { type: 'text', class: 'tag-input', list: 'tag-suggest', maxlength: '30', 'aria-label': t('my_tags'), placeholder: t('tag_placeholder') });
    const add = () => {
      const text = input.value.replace(/[,،]+$/, '').trim();
      input.value = '';
      if (text) change(api.addTag, text);
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ',' || ev.key === '،') { ev.preventDefault(); add(); }
    });
    const have = e.userTags.map((x) => x.toLowerCase());
    $('tag-suggest').replaceChildren(...state.knownTags.filter((c) => !have.includes(c.name.toLowerCase())).map((c) => h('option', { value: c.name })));
    box.append(h('h3', {}, t('my_tags')),
      h('div', { class: 'detail-tags' }, e.userTags.map((g) => h('span', { class: 'tag mine', dir: 'auto' }, icon('tag'), g,
        h('button', { type: 'button', class: 'x', 'aria-label': t('tag_remove', { tag: g }), title: t('tag_remove', { tag: g }), onclick: () => change(api.removeTag, g) }, icon('x')))),
      input),
      note);
    return box;
  }

  // The one Persian name of a film. With the Persian UI it replaces the title on cards and in the drawer; the phone page shows it too.
  function persianNameSection(e) {
    const box = h('section', { class: 'mytags' });
    const note = h('p', { class: 'msg', role: 'alert' });
    const input = h('input', { type: 'text', class: 'tag-input persian-name-input', maxlength: '80', dir: 'rtl', value: e.persianName ?? '', 'aria-label': t('persian_name'), placeholder: t('persian_name_placeholder') });
    const save = async () => {
      const text = input.value.trim();
      if (text === (e.persianName ?? '')) return;
      const r = await api.setPersianName(e.key, text);
      if (!r.ok) { note.textContent = t(`alias_${r.error}`); return; }
      await refresh(true);
    };
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); save(); } });
    input.addEventListener('change', save);
    box.append(h('h3', {}, t('persian_name')), input, note);
    return box;
  }

  // Dub / subtitles set by hand: two toggles that show what the card says now. Choosing what the folder name already says
  // clears the mark (back to automatic); anything else is saved as a mark that survives rescans.
  function qualitySection(e) {
    const box = h('section', { class: 'mytags' });
    const toggle = (flag) => {
      const on = !!e.quality[flag];
      const marked = e.qualityMarks[flag] != null;
      return h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(on),
        title: marked ? t('qmark_manual') : t('qmark_auto'),
        onclick: async () => {
          // wanting what the folder name already says = no mark
          const r = await api.setQualityMark(e.key, flag, !on === !!e.qualityAuto[flag] ? null : !on);
          if (r.ok) await refresh(true);
        },
      }, t(`q_${flag}`), marked ? h('small', { class: 'n' }, t('qmark_manual')) : null);
    };
    box.append(h('h3', {}, t('qmark_title')), h('div', { class: 'detail-tags' }, toggle('dub'), toggle('sub')));
    return box;
  }

  function episodeFacts(e) {
    const seasons = e.episodeCounts ?? [];
    if (e.kind !== 'series' && !(e.type === 'anime' && seasons.length)) return [];
    const number = new Intl.NumberFormat(state.lang === 'fa' ? 'fa-IR' : 'en', { numberingSystem: 'latn' });
    const knownCount = seasons.reduce((sum, { count }) => sum + count, 0);
    const complete = e.totalSeasons === seasons.length && seasons.every(({ season }, i) => season === i + 1);
    const seasonCount = e.totalSeasons ? number.format(e.totalSeasons)
      : seasons.length ? t('detail_recorded_count', { n: number.format(seasons.length) }) : '—';
    const episodeCount = !knownCount ? '—' : complete ? number.format(knownCount)
      : t('detail_recorded_count', { n: number.format(knownCount) });

    const panel = h('div', { id: 'detail-episode-counts', class: 'fact-episode-breakdown', hidden: true },
      seasons.length ? h('ul', { class: 'plain' }, seasons.map(({ season, count }) =>
        h('li', {}, t('detail_season_episodes', { season: number.format(season), count: number.format(count) }))))
        : h('p', {}, t('detail_episode_counts_missing')));
    const toggle = h('button', {
      type: 'button', class: 'fact-disclosure', 'aria-expanded': 'false', 'aria-controls': panel.id,
      onclick: () => {
        panel.hidden = !panel.hidden;
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
      },
    }, t('detail_episode_count'));
    return [
      [t('detail_season_count'), seasonCount, 'fact-count'],
      [toggle, [episodeCount, panel], 'fact-count'],
    ];
  }

  // The whole entry is fetched only for the open card. Without `force` an already open detail is left alone,
  // so typing in the search box does not rebuild it.
  async function renderDetail(force = true) {
    const d = $('detail');
    const key = state.selected;
    if (!key) { d.hidden = true; d.replaceChildren(); delete d.dataset.key; return; }
    if (!force && d.dataset.key === key && !d.hidden) return;
    const e = await api.getEntry(key);
    if (state.selected !== key) return; // another card was chosen while this one loaded
    if (!e) { d.hidden = true; d.replaceChildren(); delete d.dataset.key; return; }
    d.dataset.key = key;
    d.hidden = false;
    if (e.kind === 'collection') { d.replaceChildren(...collectionDetail(e)); return; }
    const facts = [[t('runtime'), e.runtime], ...episodeFacts(e), [t('director'), peopleLinks(e.director)], [t('actors'), peopleLinks(e.actors)],
      [t('country'), e.countryList.map(countryName).join(state.lang === 'fa' ? '، ' : ', '), 'fact-country'], [t('rated'), e.rated],
      [t('awards'), [e.top250 ? topText(e) : '', e.awards].filter(Boolean).join(' · ')]].filter(([, v]) => v);
    const flags = flagsOf(e);
    const folder = e.locations.find((l) => l.online && !l.missing);
    const folderBlocked = folder ? null : t(e.locations.some((l) => !l.missing) ? 'open_offline' : 'open_missing');
    const openImdb = (event) => {
      event.preventDefault();
      api.openImdb(e.titleId);
    };
    const imdbLink = /^tt\d{7,10}$/.test(e.imdbId || '') ? h('a', {
      href: `https://www.imdb.com/title/${e.imdbId}/`,
      class: 'imdb-link', 'aria-label': t('open_imdb'), title: t('open_imdb'),
      onclick: openImdb,
      onauxclick: (event) => { if (event.button === 1) openImdb(event); },
    }, 'IMDb') : null;
    // dir="auto": English titles and plots from OMDb stay left-to-right inside the right-to-left Persian UI
    d.replaceChildren(
      hero(e,
        h('h2', { dir: 'auto' }, shownTitle(e)),
        h('p', { class: 'sub', dir: 'auto' }, [shownTitle(e) !== e.title ? e.title : null, e.year, e.type].filter(Boolean).join(' · ')),
        e.rating || imdbLink ? h('span', { class: 'score', dir: 'ltr' },
          e.rating ? icon('star') : null,
          e.rating ? h('span', { title: t('rating') }, String(e.rating)) : null,
          imdbLink) : null),
      h('div', { class: 'detail-body' }, ...[
        flags.length ? h('ul', { class: 'flags' }, flags.map((f) => h('li', { class: f.cls }, f.text))) : null,
        e.attention === 'guess' && e.locations[0]?.folderName ? h('p', { class: 'guess-from', dir: 'auto' }, t('guess_folder', { name: e.locations[0].folderName })) : null,
        e.attention === 'guess' ? h('button', { type: 'button', class: 'btn confirm-btn', onclick: async () => { if ((await api.confirmGuess(e.key)).ok) await refresh(true); } }, icon('check'), t('confirm_guess')) : null,
        h('div', { class: 'hero-actions' }, cartButton(e), h('button', {
          type: 'button', class: 'btn', disabled: !folder, title: folderBlocked,
          onclick: async () => {
            const result = await api.openLocation(folder.id);
            if (!result.ok) setStatus(errText(result.error));
          },
        }, icon('folder'), t('open_folder'))),
        e.manual ? h('div', { class: 'hero-actions hero-actions-edit' },
          h('button', { type: 'button', class: 'btn', onclick: () => openManual(e) }, icon('tag'), t('manual_edit')),
          // an entry typed by hand can still be filled from a link: the same Online Info Fix as every other title
          h('button', {
            type: 'button', class: 'btn',
            onclick: () => { const f = document.querySelector('#detail .fix'); if (f) f.open = true; const i = f?.querySelector('.fix-input'); i?.scrollIntoView({ block: 'center' }); i?.focus(); },
          }, icon('search'), t('online_info_fix'))) : null,
        h('div', { class: 'detail-editors' }, myTagsSection(e), persianNameSection(e)),
        qualitySection(e),
        e.genreList.length || e.top250 ? h('div', { class: 'detail-tags', 'aria-label': t('genres') }, e.top250 ? h('span', { class: 'tag mine top', dir: 'ltr', title: topText(e) }, `#${e.top250}`) : null, ...e.genreList.map((g) => h('button', {
          type: 'button', class: 'tag', 'aria-pressed': String(hasGenre(g)), onclick: () => { toggleGenre(g); },
        }, genreName(g)))) : null,
        facts.length ? h('dl', { class: 'facts' }, facts.flatMap(([k, v, cls = '']) => [h('dt', {}, k), h('dd', { dir: 'auto', class: cls }, v)])) : null,
        h('section', {}, h('h3', {}, t('plot')), ...plotBlock(e)),
        e.titleId != null && e.kind !== 'collection' ? relatedSection(e) : null,
        e.titleId != null && e.kind !== 'collection' ? similarSection(e) : null,
        e.titleId != null && e.kind !== 'collection' ? recommendSection(e) : null,
        e.titleId != null && e.kind !== 'movie' ? airingSection(e) : null,
        e.titleId == null && e.status === 'review' ? candidatesSection(e) : null,
        fixSection(e),
      ].filter(Boolean)));
  }

  // ---- archive folders (the drives themselves are not listed) ------------

  async function renderRoots() {
    const roots = await api.getRoots();
    state.rootCount = roots.length;
    $('roots').replaceChildren(...(roots.length
      ? roots.map((r) => h('li', { class: 'root' },
        h('span', { class: 'rpath' }, `${r.driveLabel} `, h('span', { class: 'path', dir: 'ltr' }, `/${r.relPath}`), r.single ? h('span', { class: 'tag' }, t('single_tag')) : null),
        h('button', {
          type: 'button', class: 'btn',
          onclick: async () => {
            if (!window.confirm(t('confirm_remove'))) return;
            await api.removeRoot(r.id);
            await renderRoots();
            await refresh(true);
          },
        }, t('remove'))))
      : [h('li', { class: 'none' }, t('no_folders'))]));
    renderEmpty();
    await renderGroups();
  }

  // folders the owner marked "several titles inside": listed so the mark can be taken off
  async function renderGroups() {
    const groups = await api.getGroupFolders();
    $('groups').replaceChildren(...groups.map((g) => h('li', { class: 'root' },
      h('span', { class: 'rpath' }, `${g.driveLabel} `, h('span', { class: 'path', dir: 'ltr' }, `/${g.relPath}`), h('span', { class: 'tag' }, t('group_tag'))),
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => { await api.removeGroupFolder(g.id); await runScan(); },
      }, t('group_unmark')))));
  }

  // What happened when the owner added a folder again, in plain words: items that came back, new ones, or why nothing changed.
  function addReport({ restored = 0, present = 0, added = 0 }) {
    const parts = [];
    if (restored) parts.push(t('add_restored', { n: restored }));
    if (added) parts.push(t('add_new', { n: added }));
    if (!parts.length) parts.push(present ? t('add_nothing_new', { n: present }) : t('add_nothing_found'));
    return parts.join(' ');
  }

  // ---- actions ---------------------------------------------------------

  function busy(on) {
    $('scan').disabled = on;
    $('fetch').disabled = on;
  }

  async function addRoot(single) {
    const p = $('root-path').value.trim();
    if (!p) return;
    const r = await api.addRoot(p, single);
    $('rail-msg').textContent = r.ok ? '' : errText(r.error);
    if (!r.ok) return;
    $('root-path').value = '';
    await renderRoots();
    if (r.existing) { // the folder was already in the archive: look again, so removed items return and new ones appear
      const s = await runScan();
      $('rail-msg').textContent = addReport({ restored: r.restored, present: r.present, added: s?.added ?? 0 });
    }
  }
  // a folder with several titles inside (an anime and its films, a trilogy): every subfolder becomes its own title
  $('add-group').addEventListener('click', async () => {
    const p = $('root-path').value.trim();
    if (!p) return;
    const r = await api.addGroupFolder(p);
    if (!r.ok) { $('rail-msg').textContent = errText(r.error); return; }
    $('root-path').value = '';
    await runScan();
    await renderRoots();
    $('rail-msg').textContent = t('group_done');
  });
  $('add-root').addEventListener('submit', (ev) => { ev.preventDefault(); addRoot(false); });
  $('add-single').addEventListener('click', () => addRoot(true));

  $('browse').addEventListener('click', async () => {
    const p = await api.pickFolder();
    if (p) $('root-path').value = p;
  });

  async function runScan() {
    busy(true);
    try {
      const r = await api.scan();
      await renderRoots();
      await refresh(true);
      return r;
    } catch { setStatus(t('err_unexpected')); return null; } finally { busy(false); }
  }

  $('scan').addEventListener('click', async () => {
    const r = await runScan();
    if (r) setStatus(t('scan_done', { n: r.scanned, added: r.added }));
  });
  // ---- drag and drop: folders become single archive folders, a video brings its own folder ----

  let dragDepth = 0;
  const carriesFiles = (ev) => [...(ev.dataTransfer?.types ?? [])].includes('Files');
  window.addEventListener('dragenter', (ev) => { if (carriesFiles(ev)) { dragDepth += 1; $('drop').hidden = false; } });
  window.addEventListener('dragover', (ev) => { if (carriesFiles(ev)) ev.preventDefault(); });
  window.addEventListener('dragleave', (ev) => { if (carriesFiles(ev) && (dragDepth -= 1) <= 0) { dragDepth = 0; $('drop').hidden = true; } });
  window.addEventListener('drop', async (ev) => {
    if (!carriesFiles(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    $('drop').hidden = true;
    const paths = [...ev.dataTransfer.files].map((f) => api.pathOf(f)).filter(Boolean);
    if (!paths.length) return;
    const r = await api.addDropped(paths);
    const scanned = r.added || r.already ? await runScan() : null;
    const parts = [];
    if (r.added) parts.push(t('drop_done', { added: r.added }));
    else if (r.already) parts.push(addReport({ restored: r.restored, present: r.present, added: scanned?.added ?? 0 }));
    if (r.failed.length) parts.push(t('drop_failed', { error: errText(r.failed[0].error) }));
    setStatus(parts.join(' '));
  });

  // ---- app update: a banner offers it, Update downloads with a percent, then the app restarts into it ----

  let updBusy = false;
  const updBar = $('upd-bar');
  function showUpd(children, error) {
    updBar.className = error ? 'upd err' : 'upd';
    updBar.replaceChildren(...children);
    updBar.hidden = false;
  }
  const hideUpd = () => { updBar.hidden = true; };
  async function checkUpdate(manual) {
    if (updBusy) return;
    if (manual) { $('update').disabled = true; setStatus(t('update_checking')); }
    try {
      const r = await api.checkUpdate();
      if (r.state === 'available') {
        showUpd([h('span', {}, t('upd_new', { v: r.version })), h('span', { class: 'grow' }),
          h('button', { type: 'button', class: 'btn primary', onclick: doUpdate }, t('upd_do')),
          h('button', { type: 'button', class: 'btn', onclick: hideUpd }, t('upd_later'))]);
        if (manual) setStatus('');
      } else if (manual) setStatus(t(`update_${r.state}`));
    } catch { if (manual) setStatus(t('err_unexpected')); } finally { if (manual) $('update').disabled = false; }
  }
  async function doUpdate() {
    if (updBusy) return;
    updBusy = true;
    const bar = h('progress', { max: '100', value: '0' });
    const pct = h('span', { dir: 'ltr' }, '0%');
    showUpd([h('span', {}, t('upd_downloading')), bar, pct]);
    progressHandlers.update = (p) => { bar.value = p.percent; pct.textContent = `${p.percent}%`; };
    let r;
    try { r = await api.downloadUpdate(); } catch { r = { state: 'error' }; }
    if (r.state === 'ready') {
      showUpd([h('span', {}, t('upd_installing'))]);
      await api.installUpdate();
      return;
    }
    updBusy = false;
    showUpd([h('span', {}, t('upd_failed', { e: r.message || t('update_error') })), h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn', onclick: doUpdate }, t('upd_retry'))], true);
  }
  $('update').addEventListener('click', () => checkUpdate(true));
  // silent check a few seconds after launch, then every 6 hours; only a found update shows anything
  setTimeout(() => checkUpdate(false), 4000);
  setInterval(() => checkUpdate(false), 6 * 3600 * 1000);

  $('fetch').addEventListener('click', async () => {
    busy(true);
    progressHandlers.queue = (p) => setStatus(t('progress', { done: p.processed, left: p.remaining }));
    try {
      const r = await api.startQueue();
      if (r.stoppedBy === 'quota') setStatus(t('stop_quota'));
      else if (r.stoppedBy === 'network') setStatus(r.detail ? `${t('stop_network')} (${r.detail})` : t('stop_network'));
      else if (r.stoppedBy === 'bad_key') setStatus(t('err_bad_key'));
      else setStatus(t('fetch_done'));
      await refresh(true);
    } catch { setStatus(t('err_unexpected')); } finally { busy(false); }
  });

  for (const b of document.querySelectorAll('#tabs button')) {
    b.addEventListener('click', () => {
      state.tab = b.dataset.tab;
      for (const x of document.querySelectorAll('#tabs button')) x.setAttribute('aria-selected', String(x === b));
      refresh();
    });
  }
  const sheet = $('filter-dlg');
  $('filter-open').addEventListener('click', () => { renderSheet(); sheet.showModal(); });
  $('filter-x').addEventListener('click', () => sheet.close());
  $('filter-show').addEventListener('click', () => sheet.close());
  $('filter-clear').addEventListener('click', clearFilters);
  for (const dlg of document.querySelectorAll('dialog')) dlg.addEventListener('click', (ev) => { if (ev.target === dlg && !(dlg.id === 'copy-dlg' && state.copying) && !(dlg.id === 'manual-dlg' && manualSaving)) dlg.close(); }); // the backdrop

  $('select-btn').addEventListener('click', () => setSelecting(!state.selecting));
  $('sel-done').addEventListener('click', () => setSelecting(false));
  $('sel-all').addEventListener('click', pickAll);
  $('sel-hide').addEventListener('click', hidePicked);
  $('sel-pl').addEventListener('click', () => { if (state.picked.size) openPlaylistPicker({ title: t('select_n', { n: state.picked.size }) }, [...state.picked]); });
  $('sel-tag-add').addEventListener('click', () => tagPicked(false));
  $('sel-tag-remove').addEventListener('click', () => tagPicked(true));
  $('sel-tag').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); tagPicked(false); } });
  $('sel-copy').addEventListener('click', copyPicked);
  $('copy-btn').addEventListener('click', async () => { renderCopy(); $('copy-dlg').showModal(); updateCopyPlan(); loadRemovable(); refreshCustomers(); await loadCopies(); });
  for (const [id, field] of [['copy-phone', 'phone'], ['copy-note', 'note']]) $(id).addEventListener('input', () => {
    if (id === 'copy-phone') $(id).value = $(id).value.replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace(/[^0-9]/g, ''); // digits only
    if (currentList()) { currentList()[field] = $(id).value.trim(); saveLists(); } });
  $('copy-customer').addEventListener('input', () => { if (currentList()) { currentList().customer = $('copy-customer').value.trim(); saveLists(); renderListSelect(); } clearTimeout(deliveredTimer); deliveredTimer = setTimeout(updateDelivered, 250); });
  $('copy-x').addEventListener('click', () => { if (!state.copying) $('copy-dlg').close(); });
  $('copy-dlg').addEventListener('close', () => { state.focusGo = false; });
  $('copy-dlg').addEventListener('cancel', (ev) => { if (state.copying) ev.preventDefault(); }); // Esc must not hide a running copy
  $('copy-name').addEventListener('input', () => {
    const l = currentList();
    if (l) { l.name = $('copy-name').value; saveLists(); renderListSelect(); }
    ++planToken;
    state.copyPlan = null;
    $('copy-info').classList.remove('bad');
    $('copy-info').textContent = state.cart.size ? t('copy_checking_plan') : '';
    $('copy-skipped').parentElement.hidden = true;
    renderCopyActions();
    clearTimeout(planTimer);
    planTimer = setTimeout(updateCopyPlan, 300);
  });
  $('copy-list').addEventListener('change', () => selectList($('copy-list').value));
  $('copy-new').addEventListener('click', () => { selectList(makeList().id); saveLists(); $('copy-name').focus(); });
  $('copy-del').addEventListener('click', () => {
    if (state.lists.length < 2 || !window.confirm(t('copy_confirm_delete_list'))) return;
    state.lists = state.lists.filter((l) => l.id !== state.listId);
    selectList(state.lists[0].id);
    saveLists();
  });
  $('copy-browse').addEventListener('click', async () => {
    const p = await api.pickFolder();
    if (p) chooseDest(p);
  });
  $('copy-go').addEventListener('click', runCopy);
  $('copy-clear').addEventListener('click', () => {
    if (!window.confirm(t('copy_confirm_clear'))) return;
    for (const key of [...state.cart.keys()]) toggleCart(key, '');
    updateCopyPlan();
  });
  $('folders-btn').addEventListener('click', async () => { await renderRoots(); $('folders-dlg').showModal(); });
  $('folders-x').addEventListener('click', () => $('folders-dlg').close());
  $('settings-x').addEventListener('click', () => $('settings-dlg').close());
  $('theme').addEventListener('click', () => window.theme.toggle());
  $('side-toggle').addEventListener('click', () => setSide(!document.body.classList.contains('side-mini'), true));
  try { if (localStorage.getItem('sideMini') === '1') document.body.classList.add('side-mini'); } catch { /* private mode: the menu starts open */ }

  document.addEventListener('keydown', (ev) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
    if (ev.key === '/' && !typing && !document.querySelector('dialog[open]')) { ev.preventDefault(); $('q').focus(); }
    else if (ev.key === 'Escape' && !document.querySelector('dialog[open]') && state.selecting) setSelecting(false);
    else if (ev.key === 'Escape' && !document.querySelector('dialog[open]') && state.selected) select(null);
  });

  let timer = null;
  $('q').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.query = $('q').value; refresh(); }, 150);
  });

  $('lang').addEventListener('click', async () => {
    state.lang = state.lang === 'fa' ? 'en' : 'fa';
    await api.setSettings({ language: state.lang });
    applyLang();
    await renderRoots();
    renderGrid();
    renderFilters();
    renderDetail(true);
  });

  // ---- series calendar ----------------------------------------------------

  const DAY_ORDER = { fa: [6, 0, 1, 2, 3, 4, 5], en: [1, 2, 3, 4, 5, 6, 0] }; // Saturday first in Persian, Monday first in English
  const dayName = (d) => t(`cal_day_${d}`);
  const notified = new Set(); // "id:due" of reminders already announced, so each episode is announced once
  let calEditing = null;

  function whenText(r) {
    if (r.state === 'out') return t('cal_state_out');
    if (r.state === 'paused') return t('cal_state_paused');
    if (r.state === 'today') return t('cal_state_today', { time: r.time });
    const date = new Date(r.due).toLocaleDateString(state.lang === 'fa' ? 'fa-IR' : 'en-GB', { weekday: 'long', month: 'short', day: 'numeric' });
    return t('cal_state_soon', { date, time: r.time });
  }

  // ---- air-time clock: a 24-hour dial (hour ring, then minute ring), quick times, arrow keys -------------------------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs = {}, ...kids) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.append(...kids);
    return el;
  }
  const QUICK_TIMES = ['18:00', '19:00', '20:00', '21:00', '22:00', '23:00'];
  const RING_OUT = 82, RING_IN = 52;

  // Opens the clock; answers "HH:MM", or null when it was cancelled.
  function pickTime(initial) {
    const tm = window.timeMath;
    return new Promise((resolve) => {
      let { h: hh, m: mm } = tm.split(window.timePicker.parseTime(initial) || window.timePicker.DEFAULT);
      let part = 'h';
      let handAngle = null; // keeps counting past 360, so the hand always turns the short way
      let result = null;
      const two = (n) => String(n).padStart(2, '0');

      const hBtn = h('button', { type: 'button', class: 'tp-seg', 'aria-label': t('tp_hour'), onclick: () => setPart('h') });
      const mBtn = h('button', { type: 'button', class: 'tp-seg', 'aria-label': t('tp_minute'), onclick: () => setPart('m') });
      const readout = h('div', { class: 'tp-readout', dir: 'ltr' }, hBtn, h('span', { class: 'tp-colon', 'aria-hidden': 'true' }, ':'), mBtn);
      const line = s('line', { x1: 0, y1: 0, x2: 0, y2: -RING_OUT });
      const knob = s('circle', { class: 'tp-knob', cx: 0, cy: -RING_OUT, r: 17 });
      const tip = s('circle', { class: 'tp-tip', cx: 0, cy: -RING_OUT, r: 3 });
      const hand = s('g', { class: 'tp-hand' }, line, knob, tip);
      const labels = s('g', { class: 'tp-labels' });
      const dial = s('svg', { class: 'tp-dial', viewBox: '-110 -110 220 220', role: 'img', 'aria-label': t('tp_hint') },
        s('circle', { class: 'tp-face', r: 104 }), hand, labels, s('circle', { class: 'tp-pin', r: 3 }));

      const mark = (text, angle, radius, cls) => {
        const a = (angle * Math.PI) / 180;
        return s('text', { class: cls, x: (radius * Math.sin(a)).toFixed(2), y: (-radius * Math.cos(a)).toFixed(2) }, text);
      };

      function refresh() {
        hBtn.textContent = two(hh);
        mBtn.textContent = two(mm);
        hBtn.setAttribute('aria-pressed', String(part === 'h'));
        mBtn.setAttribute('aria-pressed', String(part === 'm'));
        const marks = [];
        let target, ring = RING_OUT;
        if (part === 'h') {
          const d = tm.dialFromHour(hh);
          target = d.angle;
          if (d.inner) ring = RING_IN;
          for (let n = 0; n < 24; n++) {
            const pos = tm.dialFromHour(n);
            marks.push(mark(two(n === 12 ? 12 : n), pos.angle, pos.inner ? RING_IN : RING_OUT, `tp-n${pos.inner ? ' in' : ''}${n === hh ? ' on' : ''}`));
          }
        } else {
          target = tm.dialFromMinute(mm);
          for (let n = 0; n < 60; n += 5) marks.push(mark(two(n), tm.dialFromMinute(n), RING_OUT, `tp-n${n === mm ? ' on' : ''}`));
        }
        labels.replaceChildren(...marks);
        if (handAngle == null) handAngle = target;
        else handAngle += ((((target - handAngle) % 360) + 540) % 360) - 180;
        hand.style.setProperty('--a', `${handAngle}deg`);
        line.setAttribute('y2', -ring); knob.setAttribute('cy', -ring); tip.setAttribute('cy', -ring);
        hand.classList.toggle('odd', part === 'm' && mm % 5 !== 0); // a minute between two marks has no number inside the knob
      }
      function setPart(next) { part = next; refresh(); }

      let dragging = false;
      const pick = (ev) => {
        const box = dial.getBoundingClientRect();
        const { angle, dist } = tm.pointToDial(ev.clientX - (box.left + box.width / 2), ev.clientY - (box.top + box.height / 2));
        if (part === 'h') hh = tm.hourFromDial(angle, tm.isInner(dist * (220 / box.width), 100));
        else mm = tm.minuteFromDial(angle);
        refresh();
      };
      dial.addEventListener('pointerdown', (ev) => { dragging = true; dial.setPointerCapture(ev.pointerId); dial.classList.add('drag'); pick(ev); });
      dial.addEventListener('pointermove', (ev) => { if (dragging) pick(ev); });
      dial.addEventListener('pointerup', () => { if (!dragging) return; dragging = false; dial.classList.remove('drag'); if (part === 'h') setPart('m'); });
      dial.addEventListener('pointercancel', () => { dragging = false; dial.classList.remove('drag'); });

      const quick = h('div', { class: 'tp-quick', role: 'group', 'aria-label': t('tp_presets'), dir: 'ltr' }, QUICK_TIMES.map((q) => h('button', {
        type: 'button', class: 'chip', onclick: () => { ({ h: hh, m: mm } = tm.split(q)); part = 'h'; refresh(); },
      }, q)));

      const okBtn = h('button', { type: 'button', class: 'btn primary', autofocus: true, onclick: () => { result = tm.formatTime(hh, mm); dlg.close(); } }, icon('check'), t('tp_ok'));
      const dlg = h('dialog', { class: 'tp-dlg', 'aria-label': t('tp_title') },
        h('p', { class: 'tp-title' }, t('tp_title')), readout, dial, quick,
        h('p', { class: 'help tp-hint' }, t('tp_hint')),
        h('div', { class: 'tp-foot' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, t('tp_cancel')), okBtn));
      dlg.addEventListener('keydown', (ev) => {
        const step = ev.key === 'ArrowUp' ? 1 : ev.key === 'ArrowDown' ? -1 : 0;
        if (!step) return;
        ev.preventDefault();
        ({ h: hh, m: mm } = tm.nudge({ h: hh, m: mm }, part, part === 'm' && ev.shiftKey ? step * 5 : step));
        refresh();
      });
      dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
      document.body.append(dlg);
      refresh();
      dlg.showModal();
    });
  }

  // The air-time field: type the time (2030, 8:5, ۲۰:۳۰ all work), step it with the arrow keys, or open the clock.
  // `.value` is always a valid "HH:MM", like the old time input.
  function timeField(initial, label) {
    const tp = window.timePicker;
    let value = tp.parseTime(initial) || tp.DEFAULT;
    const input = h('input', { type: 'text', class: 'tp-input', inputmode: 'numeric', maxlength: '5', dir: 'ltr', autocomplete: 'off', 'aria-label': label, value });
    const set = (v) => { value = v; input.value = v; input.removeAttribute('aria-invalid'); };
    input.addEventListener('change', () => {
      const v = tp.parseTime(input.value);
      if (v) set(v);
      else { input.value = value; input.setAttribute('aria-invalid', 'true'); } // not a time: the last good one stays
    });
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    input.addEventListener('keydown', (ev) => {
      const dir = ev.key === 'ArrowUp' ? 1 : ev.key === 'ArrowDown' ? -1 : 0;
      if (!dir) return;
      ev.preventDefault();
      set(tp.stepTime(tp.parseTime(input.value) || value, dir * (ev.shiftKey ? 60 : 5)));
    });
    const open = h('button', {
      type: 'button', class: 'tp-open', title: t('tp_title'), 'aria-label': t('tp_title'),
      onclick: async () => { const next = await pickTime(tp.parseTime(input.value) || value); if (next) set(next); },
    }, icon('clock'));
    const box = h('div', { class: 'tp-field' }, input, open);
    Object.defineProperty(box, 'value', { get: () => tp.parseTime(input.value) || value });
    return box;
  }

  // One form for adding, editing and the series detail; `onSubmit` gets the fields and returns the api answer.
  function reminderForm(init, label, onSubmit, { withTitle = true } = {}) {
    const name = h('input', { type: 'text', maxlength: '100', dir: 'auto', value: init.title ?? '', 'aria-label': t('cal_name'), placeholder: t('cal_name') });
    const day = h('select', { 'aria-label': t('cal_day') }, DAY_ORDER[state.lang].map((d) => h('option', { value: String(d), selected: d === (init.weekday ?? 1) }, dayName(d))));
    const time = timeField(init.time ?? '20:00', t('cal_time'));
    const ep = h('input', { type: 'number', min: '1', step: '1', class: 'cal-ep', value: init.episode ?? '', 'aria-label': t('cal_episode'), placeholder: t('cal_episode') });
    const msg = h('p', { class: 'msg', role: 'alert' });
    const form = h('form', { class: 'cal-form' }, withTitle ? name : null, day, time, ep, h('button', { type: 'submit', class: 'btn primary' }, label), msg);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const r = await onSubmit({ title: name.value, weekday: Number(day.value), time: time.value, episode: ep.value === '' ? null : Number(ep.value) });
      msg.textContent = r && !r.ok ? t(`cal_err_${r.error}`) : '';
    });
    return form;
  }

  async function loadCalendar() {
    state.reminders = await api.calendarList();
    const live = state.reminders.filter((r) => r.state === 'out' || r.state === 'today').length;
    $('cal-badge').hidden = !live;
    $('cal-badge').textContent = String(live);
    if ($('cal-dlg').open) renderCal();
  }

  // `inForm`: a form shows its own error and must not be rebuilt (that would wipe the message and the typed text)
  async function calDo(call, inForm = false) {
    const r = await call();
    $('cal-note').hidden = !(r && !r.ok) || inForm;
    if (r && !r.ok) {
      if (!inForm) $('cal-note').textContent = t(`cal_err_${r.error}`);
      return r;
    }
    await loadCalendar();
    if (state.selected) renderDetail(true); // the open series shows its own reminder
    return r;
  }

  // a small question with two answers; resolves true for the first button ("ignore it")
  function askDialog(title, text, yes, no) {
    return new Promise((resolve) => {
      let answer = false;
      const dlg = h('dialog', { class: 'sheet ask-dlg', 'aria-label': title },
        h('header', { class: 'sheet-head' }, h('h2', {}, title)),
        h('div', { class: 'sheet-body' }, h('p', { dir: 'auto' }, text)),
        h('footer', { class: 'sheet-foot' },
          h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, no),
          h('button', { type: 'button', class: 'btn primary', onclick: () => { answer = true; dlg.close(); } }, yes)));
      dlg.addEventListener('close', () => { dlg.remove(); resolve(answer); });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  // "I got the new episode": the folder of the last season should hold it; if it does not, the owner decides
  async function tickEpisode(r) {
    let x = await calDo(() => api.calendarTick(r.id));
    if (x && !x.ok && x.error === 'folder_behind') {
      const ignore = await askDialog(t('cal_warn_title'), t('cal_warn_text', { episode: x.episode, season: x.season, found: x.found }), t('cal_warn_ignore'), t('cal_warn_check'));
      if (ignore) x = await calDo(() => api.calendarTick(r.id, { ignore: true }));
      else $('cal-note').hidden = true;
    }
  }

  function renderCal() {
    $('cal-empty').hidden = state.reminders.length > 0;
    $('cal-items').replaceChildren(...state.reminders.map((r) => h('li', { class: `cal-item ${r.state}` },
      calEditing === r.id
        ? reminderForm(r, t('cal_save'), async (f) => { const x = await calDo(() => api.calendarUpdate(r.id, f), true); if (x.ok) { calEditing = null; renderCal(); } return x; })
        : [
          h('div', { class: 'cal-main' },
            h('strong', { dir: 'auto' }, r.title),
            r.episode ? h('span', { class: 'tag' }, t('cal_ep', { n: r.episode })) : null,
            h('span', { class: 'cal-when' }, whenText(r))),
          h('div', { class: 'cal-actions' },
            r.state === 'out' ? h('button', { type: 'button', class: 'btn primary', onclick: () => tickEpisode(r) }, icon('check'), t('cal_done')) : null,
            r.enabled ? h('button', { type: 'button', class: 'btn', onclick: () => calDo(() => api.calendarSkip(r.id)) }, t('cal_skip')) : null,
            h('button', { type: 'button', class: 'btn', onclick: () => { calEditing = r.id; renderCal(); } }, t('cal_edit')),
            h('button', { type: 'button', class: 'btn', onclick: () => calDo(() => api.calendarUpdate(r.id, { enabled: !r.enabled })) }, r.enabled ? t('cal_pause') : t('cal_resume')),
            h('button', { type: 'button', class: 'btn', onclick: () => { if (window.confirm(t('cal_confirm_delete'))) calDo(() => api.calendarRemove(r.id)); } }, t('cal_delete'))),
        ])));
    $('cal-new').replaceChildren(reminderForm({}, t('cal_add'), async (f) => {
      const x = await calDo(() => api.calendarAdd(f), true);
      if (x.ok) renderCal();
      return x;
    }));
  }

  function openCal(note) {
    calEditing = null;
    renderCal();
    $('cal-note').hidden = !note;
    $('cal-note').textContent = note || '';
    if (!$('cal-dlg').open) $('cal-dlg').showModal();
  }

  // "Airing" on a series card: the weekly day and time, which become a reminder named after the series.
  // Films of the archive that resemble the open one, each with the reason (director, actor, genre, tag, country).
  const SIM_ORDER = ['director', 'actor', 'genre', 'tag', 'country'];
  // The same series or franchise, oldest first. Shown only when the archive has more than this film.
  function relatedSection(e) {
    const box = h('section', { class: 'similar' });
    api.getRelated(e.key).then((r) => {
      if (state.selected !== e.key || !r.ok || !r.items.length) return;
      box.append(h('h3', {}, t('rel_title')), h('div', { class: 'sim-list' }, r.items.map((x) => h('button', { type: 'button', class: 'card sim', 'data-key': x.key, onclick: () => select(x.key) },
        frame(x, x.rating ? rateChip(x.rating) : null),
        h('span', { class: 'info' }, h('span', { class: 'name', dir: 'auto' }, shownTitle(x)), x.year ? h('span', { class: 'year' }, String(x.year)) : null)))));
    });
    return box;
  }

  function similarSection(e) {
    const box = h('section', { class: 'similar' });
    api.getSimilar(e.key).then((r) => {
      if (state.selected !== e.key) return;
      box.append(h('h3', {}, t('sim_title')));
      if (!r.ok || !r.items.length) { box.append(h('p', { class: 'help' }, t('sim_none'))); return; }
      const sep = state.lang === 'fa' ? '، ' : ', ';
      const shown = { genre: genreName, country: countryName };
      const why = (x) => x.reasons
        .filter((reason) => x.kind !== 'series' || reason.type !== 'country')
        .sort((a, b) => SIM_ORDER.indexOf(a.type) - SIM_ORDER.indexOf(b.type)).slice(0, 2)
        .map((q) => t(`sim_${q.type}`, { v: q.values.slice(0, 2).map(shown[q.type] || ((v) => v)).join(sep) })).join(' · ');
      box.append(h('div', { class: 'sim-list' }, r.items.map((x) => h('button', { type: 'button', class: 'card sim', 'data-key': x.key, onclick: () => select(x.key) },
        frame(x, x.rating ? rateChip(x.rating) : null),
        h('span', { class: 'info' }, h('span', { class: 'name', dir: 'auto' }, shownTitle(x)), x.year ? h('span', { class: 'year' }, String(x.year)) : null),
        h('span', { class: 'why', dir: 'auto' }, why(x))))));
    });
    return box;
  }

  // Anime only: what MyAnimeList users recommend, split into what the archive has and what it does not.
  function recommendSection(e) {
    if (!(e.type === 'anime' || e.genreList.includes('Animation'))) return null;
    const box = h('section', { class: 'similar' });
    api.getRecommendations(e.key).then((r) => {
      if (state.selected !== e.key) return;
      if (!r.ok) {
        if (r.error === 'network') box.append(h('h3', {}, t('rec_title')), h('p', { class: 'help' }, t('rec_network')));
        return;
      }
      if (!r.inArchive.length && !r.outside.length) return;
      const tile = (x, why, onclick, tip) => h('button', { type: 'button', class: 'card sim', title: tip || '', onclick },
        frame(x, x.rating ? rateChip(x.rating) : null),
        h('span', { class: 'info' }, h('span', { class: 'name', dir: 'auto' }, shownTitle(x))),
        h('span', { class: 'why' }, why));
      box.append(h('h3', {}, t('rec_title')),
        h('div', { class: 'sim-list' },
          r.inArchive.map((x) => tile(x, `${t('rec_have')} · ${t('rec_votes', { n: x.votes })}`, () => select(x.key))),
          r.outside.map((x) => tile(x, `${t('rec_outside')} · ${t('rec_votes', { n: x.votes })}`, () => api.openMal(x.malId), t('rec_open_mal')))));
    });
    return box;
  }

  function airingSection(e) {
    const box = h('section', { class: 'airing' });
    api.getAiring(e.key).then((a) => {
      if (state.selected !== e.key) return;
      if (a.ended || (!a.canAir && !a.reminder)) {
        box.remove();
        return;
      }
      box.append(h('h3', {}, t('airing_title')));
      if (a.reminder) {
        const r = a.reminder;
        box.append(h('p', {}, icon('calendar'), ' ', r.episode
          ? t('airing_on', { day: dayName(r.weekday), time: r.time, n: r.episode })
          : t('airing_on_noep', { day: dayName(r.weekday), time: r.time })),
        h('button', { type: 'button', class: 'btn', onclick: () => openCal() }, t('airing_open')));
        return;
      }
      box.append(h('p', { class: 'help' }, t('airing_hint')),
        reminderForm({}, t('airing_enable'), (f) => calDo(() => api.calendarAdd({ ...f, key: e.key, title: e.title }), true), { withTitle: false }));
    });
    return box;
  }

  function announce(r) {
    const text = r.episode ? t('cal_out_ep', { title: r.title, n: r.episode }) : t('cal_out', { title: r.title });
    setStatus(text);
    try { new Notification(t('cal_title'), { body: text }); } catch { /* notifications can be blocked by the system */ }
  }

  // Looks at the clock every 20 s. `first` is the check at launch: what is already out goes in the summary, not in a pop-up.
  async function pollCalendar(first) {
    await loadCalendar();
    for (const r of state.reminders) {
      if (r.state !== 'out') continue;
      const k = `${r.id}:${r.due}`;
      if (notified.has(k)) continue;
      notified.add(k);
      if (!first) announce(r);
    }
    if (first && state.reminders.some((r) => r.state === 'out' || r.state === 'today')) openCal(t('cal_today_note'));
  }

  $('cal-btn').addEventListener('click', () => openCal());
  $('cal-x').addEventListener('click', () => $('cal-dlg').close());

  // ---- archive and delivery reports ----

  const REPORTS = {
    async gaps(body) {
      const r = await api.getSeriesGaps();
      body.replaceChildren(h('p', { class: 'help' }, t('rep_gaps_help')),
        r.entries.length
          ? h('ul', { class: 'plain orders' }, r.entries.map((e) => h('li', { class: 'order' },
            h('button', { type: 'button', class: 'member', onclick: () => { $('rep-dlg').close(); openMember(e.key); } }, h('span', { dir: 'auto' }, e.title)),
            ...e.seasons.map((s) => h('p', { class: 'help' }, t('gap_line', { season: s.season, have: s.have, expected: s.expected, missing: s.missing.join(', ') }))))))
          : h('p', {}, t('rep_gaps_none')),
        h('p', { class: 'help' }, t('gap_note', { checked: r.checked, offline: r.offline, unreadable: r.unreadable })));
    },
    // the same film or season in several folders: which copy is where, how big, and how much space keeping only the biggest would free
    async duplicates(body) {
      const r = await api.getDuplicates();
      body.replaceChildren(h('p', { class: 'help' }, t('rep_dup_help')),
        r.count ? h('p', { class: 'total' }, t('rep_dup_total', { n: r.count, size: size(r.reclaim) })) : h('p', {}, t('rep_dup_none')),
        ...r.groups.map((g) => h('section', { class: 'order' },
          h('div', { class: 'order-head' },
            h('button', { type: 'button', class: 'member', onclick: () => { $('rep-dlg').close(); openMember(g.key); } }, h('span', { dir: 'auto' }, g.season != null ? t('rep_dup_season', { title: g.title, n: g.season }) : g.title)),
            h('span', { class: 'price' }, t('rep_dup_reclaim', { size: size(g.reclaim) }))),
          h('ul', { class: 'plain' }, g.copies.map((c) => h('li', { class: 'loc' },
            h('span', { class: 'where', dir: 'auto' }, `${c.driveLabel || '?'} · `, h('span', { class: 'path' }, c.relPath),
              c.badges.length ? ` · ${c.badges.map((b) => (b === 'dub' || b === 'sub' || b === 'hardsub' ? t(`qb_${b}`) : b)).join(' ')}` : ''),
            h('span', { class: 'help' }, c.bytes == null ? t('rep_dup_unknown') : size(c.bytes)),
            h('button', { type: 'button', class: 'btn', disabled: !c.online, onclick: async () => { const x = await api.openLocation(c.locationId); if (!x.ok) setStatus(errText(x.error)); } }, t('open_folder'))))))));
    },
  };
  // The archive as a printable list by genre (a tab of Reports since 2026-12-07). Printing goes through the print dialog, which also saves a PDF.
  async function renderCinemaList(body) {
    const [groups, { shopName: shop }] = await Promise.all([api.getCatalog(), api.getSettings()]);
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    const line = (i) => h('li', { dir: 'auto' }, i.year ? `${i.title} (${i.year})` : i.title,
      i.badges.length ? h('small', {}, ` ${i.badges.map((b) => t(`qb_${b}`)).join(' · ')}`) : null);
    const sheet = () => h('article', { class: 'catalog', dir: state.lang === 'fa' ? 'rtl' : 'ltr' },
      h('header', {}, shop ? h('h1', { dir: 'auto' }, shop) : null, h('h2', {}, t('cat_title')), h('p', {}, `${t('count', { n: total })} · ${dateOf(Date.now())}`)),
      ...groups.map((g) => h('section', {}, h('h3', {}, g.genre ? genreName(g.genre) : t('cat_other')), h('ul', {}, g.items.map(line)))));
    body.replaceChildren(h('p', { class: 'help' }, t('cat_help', { n: total })),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: () => { if (!deliveryPdfBusy) { $('print-area').replaceChildren(sheet()); window.print(); } } }, t('cat_print'))),
      ...groups.map((g) => h('section', {}, h('h3', {}, `${g.genre ? genreName(g.genre) : t('cat_other')} (${g.items.length})`))));
  }


  // Lists customers send from the phone catalog go straight into their copy list (made on the first list, found again after).
  // A list the app has not applied yet (it also arrives while the app is closed) is applied here, oldest first.
  let wishBusy = false;
  const wishVersion = (w) => w.updated ?? w.created;
  async function pollWishes() {
    if (wishBusy) return;
    wishBusy = true;
    try {
      const rows = (await api.getWishes()).filter((w) => w.applied !== wishVersion(w)).sort((x, y) => wishVersion(x) - wishVersion(y));
      for (const w of rows) {
        await applyWish(w);
        await api.markWishApplied(w.id, wishVersion(w));
      }
    } finally { wishBusy = false; }
  }

  // The list made for a customer (found by name, the way the order history tells customers apart), if there is one.
  async function listOfCustomer(name) {
    const key = await api.customerKey(name);
    for (const l of state.lists) if (l.customer && await api.customerKey(l.customer) === key) return l;
    return null;
  }

  // Put a customer's phone selection into THEIR list (made on the first time, found again after): two customers never share a list,
  // and a second selection from the same customer replaces what that customer picked before (films the shop added by hand stay).
  async function applyWish(w) {
    const wanted = w.items.map((i) => i.key);
    const titleOf = new Map(w.items.map((i) => [i.key, i.title]));
    let l = state.lists.find((x) => x.wishId === w.id) ?? (w.name ? await listOfCustomer(w.name) : null);
    if (!l && !wanted.length) { setStatus(t('wish_cleared')); return; }
    if (!l) { l = makeList(); l.customer = w.name || ''; }
    l.wishId = w.id;
    if (!l.phone && w.phone) l.phone = w.phone;
    if (!l.note && w.note) l.note = w.note;
    const known = await Promise.all(wanted.map(async (k) => [k, !!(await api.getEntry(k))]));
    const here = new Set(known.filter(([, ok]) => ok).map(([k]) => k));
    const diff = await api.diffWish({ have: [...l.cart.keys()], fromPhone: [...l.phoneKeys], wanted: wanted.filter((k) => here.has(k)) });
    const chosen = new Map(w.items.filter((i) => i.sel && here.has(i.key)).map((i) => [i.key, i.sel]));
    const picksChanged = [...chosen].some(([k, s]) => JSON.stringify(l.picks[k]) !== JSON.stringify(s)) || [...l.cart.keys()].some((k) => l.picks[k] && here.has(k) && wanted.includes(k) && !chosen.has(k));
    if (!diff.add.length && !diff.remove.length && !picksChanged) { setStatus(t('wish_nochange', { list: l.name })); return; }
    const running = state.copying && l.id === state.listId;
    for (const k of diff.add) l.cart.set(k, titleOf.get(k) ?? k);
    for (const k of diff.remove) { l.cart.delete(k); delete l.picks[k]; }
    for (const k of wanted) { if (!l.cart.has(k)) continue; if (chosen.has(k)) l.picks[k] = chosen.get(k); else delete l.picks[k]; }
    l.phoneKeys = new Set(wanted.filter((k) => l.phoneKeys.has(k) || diff.add.includes(k)));
    l.changed = l.id !== state.listId;
    renderPendingListsBadge();
    if (l.id === state.listId) { state.cart = l.cart; renderGrid(); if ($('copy-dlg').open) { renderCopy(); updateCopyPlan(); } }
    saveLists();
    renderListSelect();
    const live = running ? await api.updateTransfer({ add: diff.add, remove: diff.remove, picks: Object.fromEntries(diff.add.filter((k) => l.picks[k]).map((k) => [k, l.picks[k]])) }) : null;
    setStatus(live?.ok ? t('wish_live', { list: l.name, a: live.added, r: live.removed, k: live.kept.length })
      : t('wish_applied', { list: l.name, a: diff.add.length, r: diff.remove.length }));
    if (l.id === state.listId) { $('copy-customer').value = l.customer; $('copy-phone').value = l.phone; $('copy-note').value = l.note; }
  }

  // a payment that comes later: the amount typed is added to what was paid
  function payRow(o, done) {
    const input = h('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', maxlength: '14', autocomplete: 'off', placeholder: t('order_pay_ph'), 'aria-label': t('order_pay_ph') });
    const msg = h('span', { class: 'help', role: 'alert' });
    const pay = async () => {
      const r = await api.payOrder(o.id, input.value.replace(/[^\d۰-۹]/g, '').replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
      if (!r.ok) { msg.textContent = t('order_pay_bad'); return; }
      done();
    };
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); pay(); } });
    return h('span', { class: 'field-row' }, input, h('button', { type: 'button', class: 'btn', onclick: pay }, t('order_pay')), msg);
  }
  const monthOf = (key) => new Intl.DateTimeFormat(state.lang === 'fa' ? 'fa-IR-u-ca-persian' : 'en-GB', { year: 'numeric', month: 'long' }).format(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 15));
  const dayOf = (key) => dateOf(new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)), 12));
  let salesDays = 30;

  Object.assign(REPORTS, {
    // income, what is still owed and the titles copied most often
    async sales(body) {
      const days = salesDays;
      const s = await api.getSales({ days });
      const ranges = h('div', { class: 'chips', role: 'group', 'aria-label': t('sales_range') }, [[30, 'sales_30'], [90, 'sales_90'], [0, 'sales_all']].map(([d, k]) => chip(t(k), null, days === d, () => { if (d !== salesDays) { salesDays = d; renderReports(); } })));
      const totals = h('dl', { class: 'report-totals' },
        [['sales_orders', String(s.totals.orders)], ['sales_income', money(s.totals.price)],
          ['sales_paid', money(s.totals.paid)], ['sales_due', money(s.totals.due)]].map(([key, value]) =>
          h('div', {}, h('dt', {}, t(key)), h('dd', {}, value))));
      const table = (rows, label) => h('div', { class: 'report-table', tabindex: '0', role: 'region', 'aria-label': label },
        h('table', { class: 'sales' },
          h('thead', {}, h('tr', {}, [label, t('sales_orders'), t('sales_income'), t('sales_paid')].map((title) => h('th', { scope: 'col' }, title)))),
          h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.name), h('td', {}, String(r.orders)), h('td', {}, money(r.price)), h('td', {}, money(r.paid)))))));
      body.replaceChildren(ranges,
        totals,
        h('h3', {}, t('sales_months')), s.months.length ? table(s.months.map((m) => ({ ...m, name: monthOf(m.month) })), t('sales_month')) : h('p', { class: 'help' }, t('sales_empty')),
        h('h3', {}, t('sales_days')), s.days.length ? table(s.days.slice(0, 31).map((d) => ({ ...d, name: dayOf(d.day) })), t('sales_day')) : h('p', { class: 'help' }, t('sales_empty')),
        h('h3', {}, t('sales_top')), s.top.length ? h('ol', { class: 'plain' }, s.top.map((x) => h('li', { dir: 'auto' }, `${x.title} · ${t('sales_top_n', { n: x.count })}`))) : h('p', { class: 'help' }, t('sales_empty')));
    },
    // every copy made for a customer, newest first, with the films in it; the same list gives the invoice again
    async orders(body) {
      await refreshCustomers();
      const dateField = (name) => h('input', {
        type: 'text', name, dir: 'ltr', maxlength: 10, autocomplete: 'off', spellcheck: 'false',
        placeholder: t('delivery_date_example'), 'aria-describedby': 'delivery-date-hint',
        oninput: (event) => event.currentTarget.removeAttribute('aria-invalid'),
      });
      const from = dateField('from');
      const to = dateField('to');
      const exportStatus = h('p', { class: 'help', role: 'status' });
      const exportButton = h('button', { type: 'submit', class: 'btn primary' }, t('delivery_pdf'));
      const rejectDate = (field, message) => {
        exportStatus.textContent = t(message);
        exportStatus.classList.add('bad');
        field.setAttribute('aria-invalid', 'true');
        field.focus();
      };
      const printForm = h('form', { onsubmit: (event) => {
        event.preventDefault();
        if (deliveryPdfBusy) return;
        from.removeAttribute('aria-invalid');
        to.removeAttribute('aria-invalid');
        const start = window.reportDates.parseDate(from.value, state.lang);
        const end = window.reportDates.parseDate(to.value, state.lang);
        if (start === null) { rejectDate(from, 'delivery_date_invalid'); return; }
        if (end === null) { rejectDate(to, 'delivery_date_invalid'); return; }
        if (start && end && start > end) { rejectDate(to, 'delivery_date_order'); return; }
        // Ending dates are inclusive, including orders close to midnight.
        if (end) end.setDate(end.getDate() + 1);
        saveDeliveryReport(exportButton, exportStatus, { from: start?.getTime(), before: end?.getTime() });
      } }, h('fieldset', { class: 'delivery-actions' },
        h('legend', {}, t('delivery_range')),
        h('div', { class: 'delivery-range' },
          h('label', {}, t('delivery_from'), from), h('label', {}, t('delivery_to'), to), exportButton),
        h('p', { class: 'help', id: 'delivery-date-hint' }, t('delivery_date_hint')),
        exportStatus));
      const filter = h('input', { type: 'search', list: 'customer-suggest', dir: 'auto', autocomplete: 'off', placeholder: t('order_filter_ph'), 'aria-label': t('order_filter_ph') });
      const list = h('ul', { class: 'plain orders' });
      let filterRequest = 0;
      const paint = async () => {
        const request = ++filterRequest;
        const name = filter.value.trim();
        let rows;
        try {
          rows = await api.getOrders(name ? { customer: name } : {});
        } catch {
          if (request === filterRequest) list.replaceChildren(h('li', { class: 'help bad', role: 'alert' }, t('rep_load_failed')));
          return;
        }
        if (request !== filterRequest) return;
        list.replaceChildren(...(rows.length ? rows.map((o) => h('li', { class: 'order' },
          h('div', { class: 'order-head' },
            h('strong', { dir: 'auto' }, o.customer || t('order_nameless')),
            h('span', { class: 'help' }, dateOf(o.created, true)),
            o.price != null ? h('span', { class: 'price' }, money(o.price)) : null,
            o.due > 0 ? h('span', { class: 'price bad' }, t('order_due', { n: money(o.due) })) : null),
          h('p', { class: 'help' }, t('order_summary', { n: o.items.length, size: size(o.bytes) }) + (o.source ? ` · ${t(`order_source_${o.source}`)}` : '') + (o.phone ? ` · ${o.phone}` : '') + (o.note ? ` · ${o.note}` : '')),
          h('details', {}, h('summary', {}, joinList(o.items.slice(0, 3).map((i) => i.title)) + (o.items.length > 3 ? '…' : '')),
            h('ul', { class: 'plain' }, o.items.map((i) => h('li', { dir: 'auto' }, i.detail ? `${i.title} · ${i.detail}` : i.title)))),
          h('div', { class: 'row' },
            o.due > 0 ? payRow(o, paint) : null,
            h('button', { type: 'button', class: 'btn', onclick: () => showInvoice(o.id) }, t('order_invoice')),
            h('button', { type: 'button', class: 'btn', onclick: async () => { if (window.confirm(t('order_confirm_delete'))) { await api.removeOrder(o.id); paint(); } } }, t('order_delete')))))
          : [h('li', { class: 'help' }, t('order_empty'))]));
      };
      filter.addEventListener('input', paint);
      await paint();
      body.replaceChildren(filter, printForm, list);
    },
    // the printable cinema list (was a sidebar button)
    cinema: renderCinemaList,
  });
  let repTab = 'gaps';
  let reportRequest = 0;

  async function renderReports() {
    const request = ++reportRequest;
    const tabs = $('rep-tabs');
    const focused = tabs.contains(document.activeElement);
    const buttons = Object.keys(REPORTS).map((key) => chip(t(`rep_tab_${key}`), null, key === repTab, () => {
      if (key !== repTab) { repTab = key; renderReports(); }
    }));
    tabs.replaceChildren(...buttons);
    if (focused) buttons.find((button) => button.getAttribute('aria-pressed') === 'true')?.focus({ preventScroll: true });
    const body = $('rep-body');
    body.scrollTop = 0;
    body.setAttribute('aria-busy', 'true');
    body.replaceChildren(h('p', { class: 'help', role: 'status' }, t('rep_loading')));
    const probe = h('div', {});
    try {
      await REPORTS[repTab](probe);
      if (request === reportRequest) body.replaceChildren(...probe.childNodes);
    } catch {
      if (request === reportRequest) body.replaceChildren(h('p', { class: 'help bad', role: 'alert' }, t('rep_load_failed')),
        h('button', { type: 'button', class: 'btn', onclick: renderReports }, t('upd_retry')));
    } finally {
      if (request === reportRequest) body.removeAttribute('aria-busy');
    }
  }

  $('rep-btn').addEventListener('click', () => { if (!$('rep-dlg').open) $('rep-dlg').showModal(); renderReports(); });
  $('rep-x').addEventListener('click', () => $('rep-dlg').close());

  // ---- backup of the owner's own data ----

  function backupNote(text) {
    $('backup-note').hidden = !text;
    $('backup-note').textContent = text || '';
  }
  $('backup-export').addEventListener('click', async () => {
    const day = new Date().toISOString().slice(0, 10);
    const file = await api.pickSaveFile(`movie-archive-backup-${day}.json`, [{ name: 'JSON', extensions: ['json'] }]);
    if (!file) return;
    const r = await api.exportBackup(file);
    backupNote(r.ok ? t('backup_exported') : t(`backup_err_${r.error}`));
  });
  $('backup-import').addEventListener('click', async () => {
    const file = await api.pickOpenFile([{ name: 'JSON', extensions: ['json'] }]);
    if (!file) return;
    const r = await api.importBackup(file);
    backupNote(r.ok ? t('backup_imported', r) : t(`backup_err_${r.error}`));
    if (r.ok) await refresh(true);
  });

  // ---- background translation of plots ----

  let translating = false;
  async function backgroundTranslate(manual) {
    if (translating) { api.stopPretranslate(); return; }
    translating = true;
    $('translate-now').textContent = t('translate_stop');
    progressHandlers.translate = (p) => { if (manual) setStatus(t('translate_progress', { done: p.done, total: p.total })); };
    let r;
    try { r = await api.startPretranslate(); } catch { r = null; }
    translating = false;
    $('translate-now').textContent = t('translate_now');
    if (!r?.ok) return;
    if (r.stoppedBy === 'quota') { if (manual || r.translated) setStatus(t('translate_bg_quota', { n: r.translated, left: r.remaining })); }
    else if (r.stoppedBy === 'network') { if (manual) setStatus(t('translate_bg_network')); }
    else if (manual && r.stoppedBy !== 'cancelled') setStatus(t('translate_bg_done', { n: r.translated }));
    if (r.translated) renderDetail(true);
  }
  api.getVersion().then((v) => { if (v) $('app-version').textContent = `v${v}`; });
  $('translate-now').addEventListener('click', () => backgroundTranslate(true));

  // phone catalog dialog (side button «کاتالوگ»): on/off for the local and the internet (Render) catalog, one big QR with a local/internet
  // choice, the link (click = open the page, icon = copy) and the current customer code. Settings keeps only the Render token and the help.
  let catWhich = 'local';
  let catShown = '';
  const NET_TEXT = { on: 'catalog_on', starting: 'catalog_starting', error: 'catalog_error', off: 'catalog_off' };
  const NET_DOT = { on: 'green', starting: 'yellow', error: 'red', off: '' };
  function setDot(el, color) { el.className = `dot${color ? ` ${color}` : ' off'}`; }
  let catNote = ''; // a start error stays on screen through the 4 s repaint until the next switch or the dialog opens again
  async function paintCatalog(note = '') {
    if (note) catNote = note;
    note = catNote;
    const [info, code] = await Promise.all([api.getCatalogInfo(), api.getCatalogCode()]);
    if (!note && info.offline) note = t('phone_no_network');
    const net = info.running ? (info.internet ?? { state: 'off' }) : { state: 'off' };
    $('phone-toggle').checked = info.running;
    setDot($('phone-dot'), info.running ? 'green' : '');
    $('phone-state').textContent = t(info.running ? 'catalog_on' : 'catalog_off');
    $('internet-toggle').checked = net.state === 'on' || net.state === 'starting';
    $('internet-toggle').disabled = !info.running || net.state === 'starting';
    setDot($('internet-dot'), NET_DOT[net.state]);
    $('internet-state').textContent = t(NET_TEXT[net.state] ?? 'catalog_off');
    // the side button shows the state at a glance: green = on, yellow = Render starting, red = Render failed
    const dot = $('catalog-dot');
    dot.hidden = !info.running;
    dot.className = `dot ${net.state === 'error' ? 'red' : net.state === 'starting' ? 'yellow' : 'green'}`;
    const both = info.running && net.state === 'on';
    $('cat-pick').hidden = !both;
    if (!both) catWhich = 'local';
    for (const r of document.querySelectorAll('input[name="cat-which"]')) r.checked = r.value === catWhich;
    const internet = both && catWhich === 'internet';
    const url = internet ? net.url : info.url;
    $('phone-box').hidden = !info.running || !url;
    if (url) {
      const qr = internet ? net.qr : info.qr;
      if (catShown !== qr) { $('cat-qr').src = qr; catShown = qr; }
      $('cat-url').textContent = url;
      $('cat-url').href = url;
    }
    $('cat-code').hidden = !code.enabled;
    $('cat-code-n').textContent = code.enabled ? String(code.code) : '';
    $('phone-note').hidden = !note;
    $('phone-note').textContent = note;
    $('internet-note').hidden = !(net.state === 'error' || net.state === 'starting');
    $('internet-note').textContent = net.state === 'error' ? t(`internet_err_${net.error}`) : t('internet_starting');
    // Settings: troubleshooting help follows the local catalog
    $('phone-help').hidden = !info.running;
    const alts = info.urls ?? [];
    $('phone-alt-h').hidden = !alts.length;
    $('phone-alt').replaceChildren(...alts.map((u) => h('li', {}, u)));
  }
  async function openCatalogLink(event) {
    event.preventDefault();
    try {
      if ((await api.openCatalogPage(catWhich)).ok) return;
    } catch {
      // Report IPC or browser-launch errors in the dialog.
    }
    const note = $('phone-note');
    note.textContent = t('phone_open_error');
    note.hidden = false;
  }
  $('cat-url').addEventListener('click', openCatalogLink);
  $('cat-url').addEventListener('auxclick', (event) => { if (event.button === 1) openCatalogLink(event); });
  $('cat-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('cat-url').textContent);
      setStatus(t('catalog_copied'));
    } catch {
      setStatus(t('phone_open_error'));
    }
  });
  for (const r of document.querySelectorAll('input[name="cat-which"]')) {
    r.addEventListener('change', () => { catWhich = r.value; paintCatalog(); });
  }
  $('catalog-btn').addEventListener('click', () => { catNote = ''; paintCatalog(); $('catalog-dlg').showModal(); });
  $('catalog-dlg-x').addEventListener('click', () => $('catalog-dlg').close());
  $('catalog-dlg-close').addEventListener('click', () => $('catalog-dlg').close());
  // the computer may join another network and the customer code changes by itself: repaint while the dialog (or Settings) is open
  setInterval(() => {
    if ($('catalog-dlg').open || $('settings-dlg').open) paintCatalog();
  }, 4000);
  setTimeout(() => paintCatalog(), 3000); // the side dot, after the catalog has had time to start at launch
  setInterval(() => { if (!$('catalog-dlg').open && !$('settings-dlg').open) paintCatalog(); }, 60_000);

  function showRenderNote(message, error = false) {
    const note = $('render-note');
    note.textContent = message;
    note.hidden = !message;
    if (error) $('render-token').setAttribute('aria-invalid', 'true');
    else $('render-token').removeAttribute('aria-invalid');
  }
  const renderToken = $('render-token');
  renderToken.addEventListener('input', () => showRenderNote(''));
  renderToken.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    $('render-save').click();
  });
  $('settings-dlg').addEventListener('close', () => { renderToken.value = ''; });
  $('render-save').addEventListener('click', async () => {
    const token = renderToken.value.trim();
    if (!token) {
      showRenderNote(t('internet_err_render_format'), true);
      renderToken.focus();
      return;
    }
    const controls = ['render-save', 'render-token', 'phone-toggle', 'internet-toggle'].map($);
    for (const control of controls) control.disabled = true;
    renderToken.value = '';
    showRenderNote(t('internet_starting'));
    try {
      const result = await api.saveRenderToken(token);
      if (result.ok) showRenderNote(t('render_connected'));
      else if (result.catalogError) showRenderNote(t(`phone_err_${result.catalogError}`));
      else showRenderNote(t(`internet_err_${result.error}`), ['render_auth', 'render_format'].includes(result.error));
      if (result.saved) renderToken.placeholder = t('render_token_saved');
    } catch {
      showRenderNote(t('internet_err_render_save'));
    } finally {
      for (const control of controls) control.disabled = false;
      await paintCatalog();
    }
  });

  $('internet-toggle').addEventListener('change', async (ev) => {
    catNote = '';
    $('internet-toggle').disabled = true;
    if (ev.target.checked) {
      $('internet-note').hidden = false;
      $('internet-note').textContent = t('internet_starting');
      await api.startInternet(); // the result, good or bad, is read back from the catalog info
    } else {
      await api.stopInternet();
    }
    await paintCatalog();
  });
  $('phone-toggle').addEventListener('change', async (ev) => {
    catNote = '';
    $('phone-toggle').disabled = true;
    const r = ev.target.checked ? await api.startCatalog() : await api.stopCatalog();
    $('phone-toggle').disabled = false;
    await paintCatalog(r?.ok === false ? t(`phone_err_${r.error}`) : '');
  });

  function syncCatalogCodeOptions() {
    const enabled = $('set-catalog-code').checked;
    $('catalog-code-options').hidden = !enabled;
    $('set-catalog-code-minutes').disabled = !enabled;
  }
  // The list code in the side menu (only while it is required): number, a ring that empties clockwise with the time left, and a refresh button.
  const RING = 2 * Math.PI * 9;
  let codeInfo = null;
  let codeTimer;
  function paintRing() {
    if (!codeInfo?.enabled) return;
    const left = codeInfo.expiresAt - Date.now();
    if (left <= 0) { loadCode(); return; } // time is up: the core has drawn the next code
    const f = Math.min(1, left / (codeInfo.minutes * 60_000));
    $('code-ring').setAttribute('stroke-dasharray', `${f * RING} ${RING}`);
    $('code-ring').setAttribute('stroke-dashoffset', String(-(1 - f) * RING));
  }
  function showCode(info) {
    codeInfo = info;
    // the box and its gear stay (the gear is the only way to turn the code on); the number row shows only while the code is required
    $('code-row').hidden = !info.enabled;
    $('code-label').textContent = t(info.enabled ? 'catalog_code_current' : 'catalog_code_off');
    clearInterval(codeTimer);
    if (!info.enabled) return;
    const value = String(info.code);
    if ($('code-number').textContent !== value) $('code-number').textContent = value;
    paintRing();
    codeTimer = setInterval(paintRing, 1000);
  }
  async function loadCode() { showCode(await api.getCatalogCode()); }
  $('code-refresh').addEventListener('click', async () => showCode(await api.refreshCatalogCode()));
  loadCode();
  $('set-catalog-code').addEventListener('change', syncCatalogCodeOptions);
  // the code's own settings (they used to sit in Settings): on/off and how often the number changes
  $('code-set').addEventListener('click', async () => {
    const s = await api.getSettings();
    $('set-catalog-code').checked = s.catalogCodeEnabled === true;
    $('set-catalog-code-minutes').value = s.catalogCodeMinutes;
    syncCatalogCodeOptions();
    $('code-dlg').showModal();
  });
  $('code-dlg-x').addEventListener('click', () => $('code-dlg').close());
  $('code-dlg-cancel').addEventListener('click', () => $('code-dlg').close());
  $('code-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const on = $('set-catalog-code').checked;
    await api.setSettings({ catalogCodeEnabled: on, ...(on ? { catalogCodeMinutes: $('set-catalog-code-minutes').valueAsNumber } : {}) });
    $('code-dlg').close();
    setStatus(t('saved'));
    loadCode(); // the number shows up, changes its period or goes away as the setting says
  });

  async function paintTop(note) {
    const i = await api.getTop250Info();
    const date = i.updated ? new Date(i.updated).toLocaleDateString(state.lang === 'fa' ? 'fa-IR' : 'en-GB') : '';
    $('top-status').textContent = note || (i.count || i.series ? t('top_status', { n: i.count, s: i.series, date }) : t('top_none'));
  }
  $('top-update').addEventListener('click', async () => {
    const btn = $('top-update');
    btn.disabled = true;
    progressHandlers.top250 = (p) => { $('top-status').textContent = t('top_busy', { p: p.percent }); };
    $('top-status').textContent = t('top_busy', { p: 0 });
    let r;
    try { r = await api.updateTop250(); } catch { r = { ok: false, error: 'network' }; }
    delete progressHandlers.top250;
    btn.disabled = false;
    if (r.ok) { await refresh(true); await paintTop(t('top_done', { n: r.count, s: r.series })); } else await paintTop(`${t(`top_err_${r.error}`)}${r.detail ? ` (${r.detail})` : ''}`);
  });
  $('settings-btn').addEventListener('click', async () => {
    const s = await api.getSettings();
    paintTop();
    renderToken.placeholder = await api.hasRenderToken() ? t('render_token_saved') : '';
    paintCatalog();
    $('set-key').value = s.omdbKey;
    //~ $('set-ai-url').value = s.aiBaseUrl || '';
    //~ $('set-ai-key').value = s.aiKey || '';
    //~ $('set-ai-model').value = s.aiModel || '';
    $('set-patterns').value = s.patterns.join('\n');
    $('set-email').value = s.translateEmail || '';
    $('set-auto-translate').checked = s.autoTranslate !== false;
    $('set-folder-name').value = s.copyFolderName || '';
    $('set-price-episode').value = s.priceEpisode || '';
    $('set-price-movie').value = s.priceMovie || '';
    $('set-price-season').value = s.priceSeason || '';
    backupNote('');
    paintCalc();
    $('settings-dlg').showModal();
  });
  // The price calculator: tries the prices typed in the form (saved or not) on a number of movies, seasons and episodes.
  async function paintCalc() {
    const num = (id) => $(id).value;
    const r = await api.calcPrice(
      { movies: num('calc-movies'), seasons: num('calc-seasons'), episodes: num('calc-episodes') },
      { priceMovie: num('set-price-movie'), priceSeason: num('set-price-season'), priceEpisode: num('set-price-episode') });
    const out = $('calc-out');
    if (r.total == null) { out.textContent = t('calc_none'); return; }
    out.textContent = t('calc_result', { m: r.movies, mp: money(r.byMovies), s: r.seasons, sp: money(r.bySeasons), e: r.episodes, ep: money(r.byEpisodes), total: money(r.total) });
  }
  for (const id of ['calc-movies', 'calc-seasons', 'calc-episodes', 'set-price-movie', 'set-price-season', 'set-price-episode']) $(id).addEventListener('input', paintCalc);

  $('settings-cancel').addEventListener('click', () => $('settings-dlg').close());
  $('settings-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const lines = (id) => $(id).value.split('\n').map((x) => x.trim()).filter(Boolean);
    await api.setSettings({
      omdbKey: $('set-key').value.trim(),
      //~ aiBaseUrl: $('set-ai-url').value,
      //~ aiKey: $('set-ai-key').value,
      //~ aiModel: $('set-ai-model').value,
      patterns: lines('set-patterns'),
      translateEmail: $('set-email').value.trim(),
      autoTranslate: $('set-auto-translate').checked,
      copyFolderName: $('set-folder-name').value,
      priceEpisode: $('set-price-episode').value,
      priceMovie: $('set-price-movie').value,
      priceSeason: $('set-price-season').value,
    });
    $('settings-dlg').close();
    setStatus(t('saved'));
    state.copyFolder = (await api.getSettings()).copyFolderName || '';
    applyCopyFolderDefault();
  });

  new IntersectionObserver((entries) => {
    if (entries.some((x) => x.isIntersecting) && state.shown < state.entries.length) appendChunk();
  }).observe($('sentinel'));

  (async function init() {
    const s = await api.getSettings();
    state.lang = s.language === 'en' ? 'en' : 'fa';
    applyLang();
    await renderRoots();
    await refresh();
    await loadLists();
    await pollCalendar(true);
    setInterval(() => pollCalendar(false), 20000);
    await pollWishes();
    setInterval(pollWishes, 15000);
    // titles linked to IMDb/MyAnimeList that still have no picture get it in the background: 30 s after launch, then every 10 minutes
    const fillPosters = async () => { try { if ((await api.fillPosters()).saved) await refresh(true); } catch { /* the next round tries again */ } };
    setTimeout(fillPosters, 30000);
    setInterval(fillPosters, 10 * 60 * 1000);
    // a few seconds after launch, so the first screen is not competing with it
    if (state.lang === 'fa' && s.autoTranslate !== false) setTimeout(() => backgroundTranslate(false), 4000);
  })();
})();
