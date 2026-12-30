// Small shared helpers: DOM building, storage, dialogs, misc.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** Hyperscript: h('div.cls#id', {onclick, style:{}, ...attrs}, ...children) */
export function h(tag, attrs, ...children) {
  let id = null; const classes = [];
  const name = tag.replace(/([.#])([\w-]+)/g, (_, k, v) => { if (k === '.') classes.push(v); else id = v; return ''; }) || 'div';
  const el = document.createElement(name);
  if (id) el.id = id;
  if (classes.length) el.className = classes.join(' ');
  // the second argument is a child unless it is a plain attributes object (this keeps a child of 0 from being dropped)
  if (attrs != null && attrs !== false && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') { for (const [dk, dv] of Object.entries(v)) if (dv != null) el.dataset[dk] = dv; }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && k !== 'list' && k !== 'form') { try { el[k] = v; } catch { el.setAttribute(k, v); } }
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
/** Replace an element's children (arrays and falsy values are handled like in h()). */
export function fill(el, ...kids) { clear(el); append(el, kids); return el; }

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const deep = (o) => JSON.parse(JSON.stringify(o));
export const isNum = (v) => v !== '' && v != null && !isNaN(v);

export function debounce(fn, ms) {
  let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  return d;
}
export function throttle(fn, ms) {
  let last = 0, t = null, la;
  return (...a) => {
    la = a; const now = performance.now();
    if (now - last >= ms) { last = now; fn(...a); }
    else if (!t) t = setTimeout(() => { t = null; last = performance.now(); fn(...la); }, ms - (now - last));
  };
}

export function hashStr(s) {
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 ^ c, 0x85ebca6b) + 0x7f4a7c15;
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
export function hashInt(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return x >>> 0; }
export function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export function shuffleInPlace(arr) {
  // crypto-backed Fisher-Yates so shuffles in a match are not predictable
  const r = new Uint32Array(arr.length); crypto.getRandomValues(r);
  for (let i = arr.length - 1; i > 0; i--) { const j = r[i] % (i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

export class Emitter {
  constructor() { this._l = new Map(); }
  on(ev, fn) { if (!this._l.has(ev)) this._l.set(ev, new Set()); this._l.get(ev).add(fn); return () => this.off(ev, fn); }
  off(ev, fn) { this._l.get(ev)?.delete(fn); }
  emit(ev, ...a) { const s = this._l.get(ev); if (s) for (const fn of [...s]) { try { fn(...a); } catch (e) { console.error(e); } } }
}

// ---- storage ---------------------------------------------------------------
export const ls = {
  get(k, def = null) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('localStorage write failed', e); } },
  del(k) { try { localStorage.removeItem(k); } catch { } },
};
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('ccg-suite', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction('kv', mode); const rq = fn(t.objectStore('kv'));
    t.oncomplete = () => res(rq.result); t.onerror = () => rej(t.error);
  })).catch(e => { console.warn('IndexedDB unavailable', e); return undefined; });
}
export const idb = {
  get: (k) => tx('readonly', s => s.get(k)),
  set: (k, v) => tx('readwrite', s => s.put(v, k)),
  del: (k) => tx('readwrite', s => s.delete(k)),
};

// ---- files -----------------------------------------------------------------
export function download(data, filename, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export function readFile(file, as = 'dataURL') {
  return new Promise((res, rej) => {
    const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error);
    if (as === 'dataURL') r.readAsDataURL(file); else if (as === 'text') r.readAsText(file); else r.readAsArrayBuffer(file);
  });
}
export function pickFile(accept, multiple = false) {
  return new Promise(res => {
    const i = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    i.addEventListener('change', () => { res(multiple ? [...i.files] : i.files[0] || null); i.remove(); });
    i.addEventListener('cancel', () => { res(multiple ? [] : null); i.remove(); });
    document.body.append(i); i.click();
  });
}
export function bytesToB64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b) { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
export const b64urlEncode = (str) => bytesToB64(new TextEncoder().encode(str)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const b64urlDecode = (s) => new TextDecoder().decode(b64ToBytes(s.replace(/-/g, '+').replace(/_/g, '/')));

// ---- UI: toast, modal, context menu ----------------------------------------
export function toast(msg, kind = '') {
  let host = $('#toasts'); if (!host) { host = h('div#toasts'); document.body.append(host); }
  const t = h('div.toast' + (kind ? '.' + kind : ''), msg);
  host.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, kind === 'err' ? 6000 : 3200);
}

export function modal({ title, body, buttons = [], wide = false, onClose } = {}) {
  const back = h('div.modal-back');
  const box = h('div.modal' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true' });
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  box.append(h('div.modal-head', h('h2', title || ''), h('button.icon-btn', { title: 'Close', onclick: close }, '✕')));
  const bodyEl = h('div.modal-body', body);
  box.append(bodyEl);
  if (buttons.length) {
    box.append(h('div.modal-foot', buttons.map(b => h('button' + (b.primary ? '.primary' : '') + (b.danger ? '.danger' : ''), {
      onclick: async (e) => { const r = await b.onClick?.(e); if (r !== false) close(); },
    }, b.label))));
  }
  back.append(box);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  setTimeout(() => (box.querySelector('[autofocus]') || box.querySelector('input,textarea,select,button.primary'))?.focus(), 0);
  return { close, el: box, body: bodyEl };
}
export function confirmDlg(message, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    let done = false;
    modal({
      title: 'Please confirm', body: h('p', message), onClose: () => { if (!done) res(false); },
      buttons: [{ label: 'Cancel' }, { label: okLabel, primary: !danger, danger, onClick: () => { done = true; res(true); } }],
    });
  });
}
export function promptDlg(title, label, value = '', { okLabel = 'OK', type = 'text', multiline = false, hint = '' } = {}) {
  return new Promise(res => {
    let done = false;
    const input = multiline ? h('textarea', { rows: 6, value, autofocus: true }) : h('input', { type, value, autofocus: true });
    const ok = () => { done = true; res(input.value); };
    const m = modal({
      title, body: h('label.field', h('span', label), input, hint && h('small.muted', hint)), onClose: () => { if (!done) res(null); },
      buttons: [{ label: 'Cancel' }, { label: okLabel, primary: true, onClick: ok }],
    });
    if (!multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { ok(); m.close(); } });
    setTimeout(() => input.select?.(), 0);
  });
}

let openMenu = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }
export function contextMenu(x, y, items) {
  closeMenu();
  const m = h('div.ctx-menu', { oncontextmenu: (e) => e.preventDefault() });
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { m.append(h('div.ctx-sep')); continue; }
    if (it.title) { m.append(h('div.ctx-title', it.title)); continue; }
    m.append(h('button.ctx-item', { disabled: !!it.disabled, onclick: () => { closeMenu(); it.onClick?.(); } },
      h('span', it.label), it.hint ? h('kbd', it.hint) : null));
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
  openMenu = m;
  setTimeout(() => {
    const off = (e) => { if (openMenu === m && !m.contains(e.target)) closeMenu(); if (openMenu !== m) { document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', esc, true); } };
    const esc = (e) => { if (e.key === 'Escape') { closeMenu(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', esc, true); } };
    document.addEventListener('mousedown', off, true); document.addEventListener('keydown', esc, true);
  }, 0);
  return m;
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
  return Promise.resolve(fallbackCopy(text));
}
function fallbackCopy(text) {
  const t = h('textarea', { value: text, style: { position: 'fixed', opacity: 0 } }); document.body.append(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { } t.remove(); return ok;
}
export const isTyping = (e) => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
