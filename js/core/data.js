// Card data: pulled from a Google Sheet / file URL, or from a spreadsheet uploaded by hand.

import { app } from './state.js';
import { idb, ls } from './util.js';
import { setFieldNames } from './expr.js';
import { buildDefs } from '../game/cards.js';

export const BOT_FIELD = 'Vs Bot';

const ROLE_HINTS = {
  id: ['id', 'card id', 'cardid', 'card_id', 'code', 'number', 'no', '#'],
  name: ['name', 'card name', 'cardname', 'title'],
  cost: ['cost', 'mana', 'energy', 'mana cost', 'cmc', 'price'],
  type: ['type', 'card type', 'cardtype', 'kind'],
  faction: ['faction', 'color', 'colour', 'class', 'element', 'clan', 'house'],
  rarity: ['rarity'],
};
export const ROLE_LABELS = { id: 'Card ID', name: 'Name', cost: 'Cost', type: 'Type', faction: 'Faction / color', rarity: 'Rarity' };

/** URLs to try, in order, for a data source. */
export function sourceCandidates(url) {
  url = (url || '').trim();
  const m = url.match(/docs\.google\.com\/spreadsheets\/d\/(e\/)?([\w-]+)/);
  if (m && m[1]) { const base = `https://docs.google.com/spreadsheets/d/e/${m[2]}/pub`; return [base + '?output=xlsx', base + '?output=csv']; }
  if (m) {
    const gid = (url.match(/[#?&]gid=(\d+)/) || [])[1];
    const base = `https://docs.google.com/spreadsheets/d/${m[2]}`, g = gid ? '&gid=' + gid : '';
    return [`${base}/export?format=xlsx`, `${base}/export?format=csv${g}`, `${base}/gviz/tq?tqx=out:csv${g}`];
  }
  return url ? [url] : [];
}
export const isGoogleSheet = (url) => /docs\.google\.com\/spreadsheets/.test(url || '');

function parseBytes(bytes, wanted) {
  const u8 = new Uint8Array(bytes);
  let wb;
  if ((u8[0] === 0x50 && u8[1] === 0x4B) || (u8[0] === 0xD0 && u8[1] === 0xCF)) wb = XLSX.read(u8, { type: 'array' });
  else {
    const text = new TextDecoder('utf-8').decode(u8).replace(/^﻿/, '');
    if (/^\s*<(!doctype|html)/i.test(text)) throw new Error('The link returned a web page, not a spreadsheet. Check that the sheet is shared as "Anyone with the link".');
    wb = XLSX.read(text, { type: 'string', raw: true });
  }
  const names = wb.SheetNames;
  let use = (wanted || []).filter(n => names.includes(n));
  if (!use.length) use = names.slice(0, 1);
  const fields = [], rows = [];
  for (const sn of use) {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: '', blankrows: false });
    let hi = aoa.findIndex(r => r.some(c => String(c).trim() !== ''));
    if (hi < 0) continue;
    const seen = new Map();
    const heads = aoa[hi].map(c => {
      let n = String(c).trim(); if (!n) return null;
      if (seen.has(n.toLowerCase())) { const k = seen.get(n.toLowerCase()) + 1; seen.set(n.toLowerCase(), k); n = `${n} ${k}`; } else seen.set(n.toLowerCase(), 1);
      return n;
    });
    for (const hname of heads) if (hname && !fields.includes(hname)) fields.push(hname);
    for (let r = hi + 1; r < aoa.length; r++) {
      const src = aoa[r]; const o = {}; let any = false;
      for (let c = 0; c < heads.length; c++) {
        if (!heads[c]) continue;
        let v = src[c]; if (v == null) v = '';
        if (typeof v === 'number') v = Number.isInteger(v) ? String(v) : String(+v.toFixed(6));
        else if (typeof v === 'boolean') v = v ? 'TRUE' : 'FALSE';
        else if (v instanceof Date) v = v.toISOString().slice(0, 10);
        else v = String(v).replace(/\r\n?/g, '\n').trim();
        if (v !== '') any = true;
        o[heads[c]] = v;
      }
      if (any) { o._tab = sn; rows.push(o); }
    }
  }
  return { rows, fields, sheetNames: names };
}

async function fetchBytes(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText || 'error'}`);
  const buf = await r.arrayBuffer();
  const head = new TextDecoder().decode(new Uint8Array(buf.slice(0, 200)));
  if (/^\s*<(!doctype|html)/i.test(head)) throw new Error('got a sign-in page (the sheet is not shared by link)');
  return buf;
}

/** Load card data from the uploaded file if one is active, otherwise from the project's source. */
export async function loadCards() {
  const src = app.project.settings.source;
  app.dataInfo = { status: 'loading' };
  app.ev.emit('data-status');
  let bytes = null, info = {};
  try {
    const manual = ls.get('ccg.data.useManual') ? await idb.get('data.manual') : null;
    if (manual) {
      bytes = manual.bytes; info = { origin: 'upload', label: manual.name, at: manual.at };
    } else {
      const cands = sourceCandidates(src.url);
      if (!cands.length) throw new Error('No card data source is set.');
      let lastErr = null;
      for (const u of cands) {
        try { bytes = await fetchBytes(u); info = { origin: isGoogleSheet(src.url) ? 'gsheet' : 'url', label: src.url, at: Date.now() }; break; }
        catch (e) { lastErr = e; }
      }
      if (bytes) idb.set('data.cache', { key: src.url, bytes, at: Date.now() });
      else {
        const cache = await idb.get('data.cache');
        if (cache && cache.key === src.url) { bytes = cache.bytes; info = { origin: 'cache', label: src.url, at: cache.at, warn: `Could not reach the data source (${lastErr?.message || 'network error'}); showing the copy from the last successful pull.` }; }
        else throw new Error(`Could not load card data from the source (${lastErr?.message || 'network error'}).` + (isGoogleSheet(src.url) ? ' For a Google Sheet, check that sharing is set to "Anyone with the link" (Viewer), or use File > Share > Publish to web and paste that link instead.' : ''));
      }
    }
    const parsed = parseBytes(bytes, src.sheets);
    app.rawRows = parsed.rows; app.rawFields = parsed.fields; app.sheetNames = parsed.sheetNames;
    app.dataInfo = { status: 'ok', ...info };
  } catch (e) {
    console.error(e);
    app.rawRows = app.rawRows || []; app.rawFields = app.rawFields || []; app.sheetNames = app.sheetNames || [];
    app.dataInfo = { status: 'error', error: e.message };
  }
  finalize();
}

export async function useUploadedFile(file) {
  const bytes = await file.arrayBuffer();
  parseBytes(bytes, []); // throws if unreadable
  await idb.set('data.manual', { name: file.name, bytes, at: Date.now() });
  ls.set('ccg.data.useManual', true);
  await loadCards();
}
export async function useLiveSource() { ls.set('ccg.data.useManual', false); await loadCards(); }
export const usingUpload = () => !!ls.get('ccg.data.useManual');

/** Resolve roles, IDs and derived fields. Call again after roles or lookup tables change. */
export function finalize() {
  const p = app.project, raw = app.rawRows || [], rawFields = app.rawFields || [];
  const lc = new Map(rawFields.map(f => [f.toLowerCase(), f]));
  const roles = {};
  for (const role of Object.keys(ROLE_HINTS)) {
    const set = p.settings.roles[role];
    if (set && rawFields.includes(set)) { roles[role] = set; continue; }
    roles[role] = ROLE_HINTS[role].map(hn => lc.get(hn)).find(Boolean) || null;
  }
  if (!roles.name) roles.name = rawFields[0] || null;
  app.roles = roles;

  const derived = (p.derived || []).filter(d => d.name && d.source);
  const dmaps = derived.map(d => new Map(Object.entries(d.map || {}).map(([k, v]) => [k.trim().toLowerCase(), v])));
  const byId = new Map(), rows = [], dupes = [];
  for (let i = 0; i < raw.length; i++) {
    const r = { ...raw[i] };
    for (let k = 0; k < derived.length; k++) {
      const d = derived[k], key = String(r[d.source] ?? r[lc.get(d.source.toLowerCase())] ?? '').trim().toLowerCase();
      r[d.name] = dmaps[k].has(key) ? dmaps[k].get(key) : (d.fallback ?? '');
    }
    const name = roles.name ? r[roles.name] : '';
    let id = roles.id ? String(r[roles.id]).trim() : '';
    if (!id) id = String(name || 'card-' + (i + 1)).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (byId.has(id)) { dupes.push(id); let k = 2; while (byId.has(id + '~' + k)) k++; id = id + '~' + k; }
    r._id = id; r._i = rows.length; r._name = name || id;
    byId.set(id, r); rows.push(r);
  }
  app.rows = rows; app.byId = byId;
  app.fields = [...rawFields, ...derived.map(d => d.name).filter(n => !rawFields.includes(n))];
  // Mark which cards the rules engine can play, so the Deck Builder can filter on it.
  try {
    const defs = buildDefs(rows);
    if (defs.list.some(d => d.supported)) { for (const r of rows) r[BOT_FIELD] = defs.byId.get(r._id)?.supported ? 'Playable' : 'Not yet'; app.fields.push(BOT_FIELD); }
  } catch (e) { console.warn('Could not check cards against the rules engine', e); }
  app.dataWarnings = [];
  if (!roles.id && rows.length) app.dataWarnings.push('No ID column was found, so cards are identified by name. Renaming a card will drop it from saved decks; add an "id" column to avoid that.');
  if (dupes.length) app.dataWarnings.push(`${dupes.length} duplicate card ID${dupes.length > 1 ? 's' : ''} (${[...new Set(dupes)].slice(0, 5).join(', ')}${dupes.length > 5 ? '…' : ''}). Later duplicates were given a "~2" suffix.`);
  app.dataRev = (app.dataRev || 0) + 1;
  setFieldNames(app.fields);
  app.ev.emit('cards');
  app.ev.emit('data-status');
}

/** Per-column facts used for filters and sorting. */
export function fieldStats(field) {
  const cache = (app._stats && app._statsRev === app.dataRev) ? app._stats : (app._stats = new Map(), app._statsRev = app.dataRev, app._stats);
  if (cache.has(field)) return cache.get(field);
  const counts = new Map(); let numeric = 0, filled = 0, multi = false;
  for (const r of app.rows) {
    const v = r[field]; if (v == null || v === '') continue;
    filled++; if (!isNaN(v)) numeric++;
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  const st = { distinct: counts.size, filled, numeric: filled > 0 && numeric / filled > 0.9, counts };
  // comma-separated tag columns (e.g. keywords)
  if (!st.numeric && counts.size > 12) {
    const tags = new Map(); let longest = 0;
    for (const [v, c] of counts) for (const t of String(v).split(',')) { const s = t.trim(); if (!s) continue; longest = Math.max(longest, s.length); tags.set(s, (tags.get(s) || 0) + c); }
    if (tags.size <= 40 && longest <= 24) { st.tags = tags; multi = true; }
  }
  st.multi = multi;
  cache.set(field, st);
  return st;
}
export const val = (row, role) => (app.roles[role] ? row[app.roles[role]] : '') ?? '';
