// Deck Builder: browse every card, filter and sort, and manage saved decks.

import { app } from '../core/state.js';
import { h, clear, fill, ls, toast, debounce, confirmDlg, promptDlg, contextMenu, copyText, clamp } from '../core/util.js';
import { fieldStats, val } from '../core/data.js';
import { setThumb, cancelThumb } from '../core/thumbs.js';
import { loadDecks, saveDecks, deckSize, newDeck, limitFor, deckIssues, encodeDeck, decodeDeck, deckText } from '../core/decks.js';

export function mount(view) {
  const st = {
    decks: loadDecks(), cur: ls.get('ccg.decks.cur'), q: '', facets: new Map(), costs: new Set(),
    sort: ls.get('ccg.db.sort') || { field: '', dir: 1 }, size: ls.get('ccg.db.size') || 190, showFilters: ls.get('ccg.db.showFilters') ?? true,
    list: [], inDeckOnly: false,
  };
  const deck = () => st.decks.find(d => d.id === st.cur) || null;
  const persist = () => { saveDecks(st.decks); ls.set('ccg.decks.cur', st.cur); };

  const filters = h('div.db-filters'), sizer = h('div.sizer'), grid = h('div.db-grid', sizer), side = h('div.db-side');
  const zoom = h('img.zoom-card', { hidden: true, alt: '' });
  const root = h('div.decks', filters, grid, side, zoom);
  view.append(root);

  // ---- filtering -------------------------------------------------------------------
  function facetFields() {
    const set = app.project.settings.facets;
    if (set && set.length) return set.filter(f => app.fields.includes(f));
    const R = app.roles, skip = new Set([R.id, R.name, R.cost]);
    const first = [R.faction, R.type, R.rarity].filter(Boolean);
    const rest = app.rawFields.filter(f => !skip.has(f) && !first.includes(f)).filter(f => { const s = fieldStats(f); return s.multi || (!s.numeric && s.distinct >= 2 && s.distinct <= 12); });
    return [...first, ...rest].slice(0, 8);
  }
  const facetValues = (f) => { const s = fieldStats(f); return [...(s.multi ? s.tags : s.counts).keys()].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })); };
  const costOf = (r) => { const v = parseFloat(val(r, 'cost')); return isNaN(v) ? null : v; };

  function applyFilters() {
    const q = st.q.trim().toLowerCase(), d = deck();
    const active = [...st.facets].filter(([, s]) => s.size);
    let list = app.rows.filter(r => {
      if (st.inDeckOnly && !(d && d.cards[r._id])) return false;
      for (const [f, set] of active) {
        const v = r[f] ?? '';
        if (fieldStats(f).multi) { const tags = String(v).split(',').map(t => t.trim()); if (!tags.some(t => set.has(t))) return false; }
        else if (!set.has(v)) return false;
      }
      if (st.costs.size) { const c = costOf(r); if (c == null || !st.costs.has(c >= 7 ? 7 : Math.max(0, Math.floor(c)))) return false; }
      if (q) { let hit = false; for (const f of app.rawFields) { if (String(r[f]).toLowerCase().includes(q)) { hit = true; break; } } if (!hit) return false; }
      return true;
    });
    const R = app.roles, sf = st.sort.field || R.cost || R.name, dir = st.sort.dir;
    const cmp = (a, b, f) => { const x = a[f] ?? '', y = b[f] ?? ''; const nx = x !== '' && !isNaN(x), ny = y !== '' && !isNaN(y); if (nx && ny) return x - y; if (nx !== ny) return nx ? -1 : 1; return String(x).localeCompare(String(y)); };
    list.sort((a, b) => (sf ? cmp(a, b, sf) * dir : 0) || (R.cost && sf !== R.cost ? cmp(a, b, R.cost) : 0) || String(a._name).localeCompare(String(b._name)));
    st.list = list;
    layoutGrid(true);
    const cnt = filters.querySelector('#db-count'); if (cnt) cnt.textContent = `${list.length} of ${app.rows.length} cards`;
  }

  function drawFilters() {
    const R = app.roles;
    const search = h('input', { type: 'search', placeholder: 'Search name, rules text, anything…', value: st.q, style: { width: '280px' }, oninput: debounce((e) => { st.q = e.target.value; applyFilters(); }, 120) });
    const sortSel = h('select', { title: 'Sort by', onchange: (e) => { st.sort.field = e.target.value; ls.set('ccg.db.sort', st.sort); applyFilters(); } },
      app.rawFields.filter(f => { const s = fieldStats(f); return s.numeric || s.distinct <= 40 || f === R.name; }).map(f => h('option', { value: f, selected: (st.sort.field || R.cost || R.name) === f }, f)));
    const anyActive = st.q || st.costs.size || [...st.facets.values()].some(s => s.size) || st.inDeckOnly;
    const rows = [h('div.frow',
      search, h('span.flabel', { style: { minWidth: 0 } }, 'Sort'), sortSel,
      h('button.icon-btn', { title: 'Reverse the order', onclick: () => { st.sort.dir *= -1; ls.set('ccg.db.sort', st.sort); drawFilters(); applyFilters(); } }, st.sort.dir > 0 ? '↑' : '↓'),
      h('button.small' + (st.showFilters ? '.primary' : ''), { onclick: () => { st.showFilters = !st.showFilters; ls.set('ccg.db.showFilters', st.showFilters); drawFilters(); layoutGrid(); } }, 'Filters'),
      anyActive && h('button.small', { onclick: () => { st.q = ''; st.costs.clear(); st.facets.clear(); st.inDeckOnly = false; drawFilters(); applyFilters(); } }, 'Clear filters'),
      h('span.spacer'), h('span#db-count.muted'),
      h('input', { type: 'range', min: 110, max: 320, value: st.size, title: 'Card size', style: { width: '110px' }, oninput: (e) => { st.size = +e.target.value; ls.set('ccg.db.size', st.size); layoutGrid(true); } }),
    )];
    if (st.showFilters) {
      if (R.cost) rows.push(h('div.frow', h('span.flabel', R.cost),
        [0, 1, 2, 3, 4, 5, 6, 7].map(c => h('span.tag' + (st.costs.has(c) ? '.on' : ''), { onclick: (e) => { if (st.costs.has(c)) st.costs.delete(c); else st.costs.add(c); e.target.classList.toggle('on'); applyFilters(); } }, c === 7 ? '7+' : c)),
        h('span.tag' + (st.inDeckOnly ? '.on' : ''), { style: { marginLeft: '14px' }, onclick: (e) => { st.inDeckOnly = !st.inDeckOnly; e.target.classList.toggle('on'); applyFilters(); } }, 'In this deck')));
      for (const f of facetFields()) {
        const set = st.facets.get(f) || new Set(); st.facets.set(f, set);
        rows.push(h('div.frow', h('span.flabel', f), facetValues(f).map(v => h('span.tag' + (set.has(v) ? '.on' : ''), { onclick: (e) => { if (set.has(v)) set.delete(v); else set.add(v); e.target.classList.toggle('on'); applyFilters(); } }, v === '' ? '(none)' : v))));
      }
    }
    fill(filters, rows);
  }

  // ---- virtualized grid ----------------------------------------------------------------
  const cells = new Map(); let geo = null;
  function layoutGrid(reset) {
    const W = grid.clientWidth - 28, gap = 16, cw = st.size, chh = Math.round(cw * 1.4);
    const cols = Math.max(1, Math.floor((W + gap) / (cw + gap))), rowsN = Math.ceil(st.list.length / cols);
    const x0 = 14 + Math.max(0, (W - (cols * cw + (cols - 1) * gap)) / 2);
    geo = { cols, cw, chh, gap, x0, rowH: chh + gap + 8 };
    sizer.style.height = (rowsN * geo.rowH + 24) + 'px';
    if (reset) { for (const [, el] of cells) { cancelThumb(el.dataset.id, thumbW()); el.remove(); } cells.clear(); }
    renderVisible();
    if (!st.list.length && !sizer.querySelector('.empty')) sizer.append(h('div.empty', h('h2', app.rows.length ? 'No cards match these filters' : 'No cards loaded'), h('p', app.rows.length ? 'Clear a filter or change the search.' : 'Set a card data source on the Game data page.')));
    else if (st.list.length) sizer.querySelector('.empty')?.remove();
  }
  const thumbW = () => st.size <= 160 ? 160 : st.size <= 240 ? 240 : 320;
  function renderVisible() {
    if (!geo) return;
    const top = grid.scrollTop, hgt = grid.clientHeight;
    const r0 = Math.max(0, Math.floor((top - 16) / geo.rowH) - 1), r1 = Math.floor((top + hgt) / geo.rowH) + 1;
    const i0 = r0 * geo.cols, i1 = Math.min(st.list.length, (r1 + 1) * geo.cols);
    for (const [i, el] of cells) if (i < i0 || i >= i1) { cancelThumb(el.dataset.id, thumbW()); el.remove(); cells.delete(i); }
    const d = deck();
    for (let i = i0; i < i1; i++) {
      if (cells.has(i)) continue;
      const r = st.list[i], img = h('img', { alt: r._name, draggable: false });
      const el = h('div.db-card', { dataset: { id: r._id }, style: { left: geo.x0 + (i % geo.cols) * (geo.cw + geo.gap) + 'px', top: 16 + Math.floor(i / geo.cols) * geo.rowH + 'px', width: geo.cw + 'px', height: geo.chh + 'px' } }, img);
      setThumb(img, r._id, thumbW());
      badge(el, r, d);
      sizer.append(el); cells.set(i, el);
    }
  }
  function badge(el, r, d) {
    const c = d ? (d.cards[r._id] || 0) : 0;
    let b = el.querySelector('.cnt');
    if (c) { if (!b) { b = h('span.cnt'); el.append(b); } b.textContent = '×' + c; } else b?.remove();
    el.classList.toggle('maxed', c >= limitFor(r));
  }
  const refreshBadges = () => { const d = deck(); for (const [i, el] of cells) badge(el, st.list[i], d); };
  grid.addEventListener('scroll', () => { renderVisible(); hideZoom(); }, { passive: true });
  const cardFromEvent = (e) => { const el = e.target.closest('.db-card'); return el ? app.byId.get(el.dataset.id) : null; };
  grid.addEventListener('click', (e) => { const r = cardFromEvent(e); if (r) addCard(r._id, 1); });
  grid.addEventListener('contextmenu', (e) => { const r = cardFromEvent(e); if (r) { e.preventDefault(); addCard(r._id, -1); } });

  // hover zoom
  let zoomT = 0;
  function showZoom(id, x, y, xLeft = x) {
    clearTimeout(zoomT);
    zoomT = setTimeout(() => {
      zoomT = 0; setThumb(zoom, id, 330); zoom.hidden = false;
      const w = 330, hh = 462, left = x + 24 + w > innerWidth - 340 ? xLeft - w - 24 : x + 24;
      zoom.style.left = clamp(left, 8, innerWidth - w - 8) + 'px'; zoom.style.top = clamp(y - hh / 2, 8, innerHeight - hh - 8) + 'px';
    }, 380);
  }
  function hideZoom() { clearTimeout(zoomT); zoomT = 0; zoom.hidden = true; zoom.dataset.cid = ''; }
  grid.addEventListener('mousemove', (e) => { const el = e.target.closest('.db-card'); if (el) { if (zoom.dataset.cid !== el.dataset.id || (zoom.hidden && !zoomT)) { const r = el.getBoundingClientRect(); zoom.dataset.cid = el.dataset.id; showZoom(el.dataset.id, r.right - 12, r.top + r.height / 2, r.left + 12); } } else hideZoom(); });
  grid.addEventListener('mouseleave', hideZoom);

  // ---- deck operations ---------------------------------------------------------------------
  function addCard(id, n) {
    let d = deck();
    if (!d) { if (n < 0) return; d = newDeck(); st.decks.unshift(d); st.cur = d.id; }
    const c = Math.max(0, (d.cards[id] || 0) + n);
    if (c) d.cards[id] = c; else delete d.cards[id];
    d.updated = Date.now(); persist(); drawSide(); refreshBadges();
    if (st.inDeckOnly) applyFilters();
  }
  function openDeck(id) { st.cur = id; persist(); drawSide(); refreshBadges(); if (st.inDeckOnly) applyFilters(); }

  function drawSide() {
    const d = deck();
    if (!d) return drawDeckList();
    const R = app.roles, entries = Object.entries(d.cards).map(([id, c]) => ({ id, c, row: app.byId.get(id) }));
    entries.sort((a, b) => ((costOf(a.row || {}) ?? 99) - (costOf(b.row || {}) ?? 99)) || String(a.row?._name || a.id).localeCompare(String(b.row?._name || b.id)));
    const n = deckSize(d), rules = app.project.settings.deck, issues = deckIssues(d);
    const curve = new Array(8).fill(0), types = new Map();
    for (const e of entries) { if (!e.row) continue; const c = costOf(e.row); if (c != null) curve[Math.min(7, Math.max(0, Math.floor(c)))] += e.c; if (R.type) types.set(e.row[R.type], (types.get(e.row[R.type]) || 0) + e.c); }
    const maxBar = Math.max(1, ...curve);
    const name = h('input.deck-name', { value: d.name, title: 'Rename this deck', onchange: (e) => { d.name = e.target.value.trim() || 'Untitled deck'; d.updated = Date.now(); persist(); } });
    fill(side,
      h('div.db-side-head',
        h('div.row', h('button.small', { onclick: () => { st.cur = null; persist(); drawSide(); refreshBadges(); } }, '‹ All decks'), h('span.spacer'),
          h('button.small', { onclick: () => duplicateDeck(d) }, 'Duplicate'),
          h('button.small', { onclick: (e) => deckMenu(e, d) }, 'More ▾')),
        name,
        h('div.row', h('b', { style: { fontSize: '15px', whiteSpace: 'nowrap', color: issues.length ? 'var(--warn)' : 'var(--ok)' } }, `${n}${rules.max ? ' / ' + (rules.min === rules.max ? rules.max : rules.min + '–' + rules.max) : ''} cards`),
          h('span.spacer'), h('small.muted', { style: { textAlign: 'right' } }, 'Click adds · right-click removes'))),
      h('div.deck-list', entries.length ? entries.map(e => h('div.deck-row', {
        title: 'Click to remove one · right-click to add one',
        onclick: () => addCard(e.id, -1), oncontextmenu: (ev) => { ev.preventDefault(); if (e.row) addCard(e.id, 1); },
        onmouseenter: (ev) => { if (e.row) { const r = ev.currentTarget.getBoundingClientRect(); showZoom(e.id, r.left - 380, r.top + 10); } }, onmouseleave: hideZoom,
      },
        h('span.strip', { style: { background: e.row?.factionColor || e.row?.color || '' } }),
        h('span.cost', e.row ? (val(e.row, 'cost') === '' ? '–' : val(e.row, 'cost')) : '?'),
        h('span.nm' + (e.row ? '' : '.missing'), e.row ? e.row._name : `${e.id} (missing)`),
        h('span.q', '×' + e.c)))
        : h('div.empty', { style: { padding: '30px 16px' } }, h('p', 'This deck is empty. Click cards on the left to add them.'))),
      h('div.deck-foot',
        h('div.curve', curve.map((v, i) => h('div.bar', h('span', v || ''), h('i', { style: { height: (v / maxBar * 70) + '%' } }), h('span', i === 7 ? '7+' : i)))),
        types.size ? h('small.muted', [...types].map(([t, c]) => `${c} ${t || 'other'}`).join('  ·  ')) : null,
        issues.length ? h('div.deck-issues', issues.slice(0, 4).map(i => h('div', i)), issues.length > 4 ? h('div', `…and ${issues.length - 4} more`) : null) : h('div.deck-ok', 'This deck follows the deck rules.'),
      ));
  }
  function deckMenu(e, d) {
    const r = e.target.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, [
      { label: 'Copy deck code', onClick: async () => { await copyText(encodeDeck(d)); toast('Deck code copied. Anyone can import it in their Deck Builder.', 'ok'); } },
      { label: 'Copy as a text list', onClick: async () => { await copyText(deckText(d)); toast('Deck list copied', 'ok'); } },
      { label: 'Remove all cards', onClick: async () => { if (await confirmDlg(`Remove every card from "${d.name}"?`, 'Remove all', true)) { d.cards = {}; persist(); drawSide(); refreshBadges(); } } },
      { sep: true },
      { label: 'Delete this deck', onClick: () => deleteDeck(d) },
    ]);
  }
  function duplicateDeck(d) {
    const c = newDeck(d.name + ' copy'); c.cards = { ...d.cards };
    st.decks.splice(st.decks.indexOf(d) + 1, 0, c); st.cur = c.id; persist(); drawSide(); refreshBadges(); toast(`Duplicated as "${c.name}"`, 'ok');
  }
  async function deleteDeck(d) {
    if (!await confirmDlg(`Delete the deck "${d.name}"? This cannot be undone.`, 'Delete deck', true)) return;
    st.decks = st.decks.filter(x => x !== d); if (st.cur === d.id) st.cur = null; persist(); drawSide(); refreshBadges();
  }
  function drawDeckList() {
    fill(side,
      h('div.db-side-head',
        h('h2', 'Decks'),
        h('div.row', h('button.primary', { onclick: async () => { const n = await promptDlg('New deck', 'Deck name', 'New deck', { okLabel: 'Create deck' }); if (n == null) return; const d = newDeck(n.trim() || 'New deck'); st.decks.unshift(d); openDeck(d.id); } }, 'New deck'),
          h('button', { onclick: async () => { const code = await promptDlg('Import a deck', 'Paste a deck code', '', { okLabel: 'Import' }); if (!code) return; try { const d = decodeDeck(code); st.decks.unshift(d); openDeck(d.id); toast(`Imported "${d.name}"`, 'ok'); } catch (e) { toast(e.message || 'That deck code could not be read', 'err'); } } }, 'Import a deck code…'))),
      h('div.deck-list', st.decks.length ? st.decks.map(d => {
        const issues = deckIssues(d);
        return h('div.deck-pick', { onclick: () => openDeck(d.id) },
          h('span.nm', d.name), h('small', { style: { color: issues.length ? 'var(--warn)' : 'var(--ok)' } }, `${deckSize(d)} cards`),
          h('button.icon-btn', { title: 'Duplicate', onclick: (e) => { e.stopPropagation(); duplicateDeck(d); } }, '⧉'),
          h('button.icon-btn', { title: 'Delete', onclick: (e) => { e.stopPropagation(); deleteDeck(d); } }, '✕'));
      }) : h('div.empty', { style: { padding: '30px 16px' } }, h('p', 'No decks yet. Create one, then click cards to add them.'))),
      h('div.deck-foot', h('small.muted', 'Decks are saved in this browser. Use a deck code to move one to another computer or share it.')));
  }

  const ro = new ResizeObserver(() => layoutGrid(true)); ro.observe(grid);
  const off = [
    app.ev.on('cards', () => { st.facets.clear(); drawFilters(); applyFilters(); drawSide(); }),
    app.ev.on('thumbs-reset', () => layoutGrid(true)),
  ];
  drawFilters(); applyFilters(); drawSide();
  return { unmount() { ro.disconnect(); off.forEach(f => f()); clearTimeout(zoomT); } };
}
