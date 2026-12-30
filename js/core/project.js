// Project = everything that is not card data: templates, lookup tables, icons, settings.
// The site ships one (project.json, or project.enc.json when password-protected); edits made in a
// browser are kept as a local working copy until exported and committed to the repository.

import { app } from './state.js';
import { defaultProject, BUNDLED_FONTS } from './defaults.js';
import { idb, ls, debounce, deep, hashStr, download, bytesToB64, b64ToBytes, readFile } from './util.js';
import { evalCond } from './expr.js';

const LOCAL_KEY = 'project.local';
const PW_KEY = 'ccg.sitepw';

export function normalizeProject(p) {
  const d = defaultProject();
  p.format = 1;
  p.name = p.name || 'Untitled CCG';
  p.settings = { ...d.settings, ...(p.settings || {}) };
  for (const k of ['source', 'deck', 'table', 'net']) p.settings[k] = { ...d.settings[k], ...(p.settings[k] || {}) };
  p.settings.roles = p.settings.roles || {};
  p.settings.facets = p.settings.facets || [];
  p.derived = p.derived || [];
  p.assets = p.assets || {};
  p.icons = p.icons || {};
  p.fonts = p.fonts || [];
  p.templates = (p.templates && p.templates.length) ? p.templates : d.templates;
  for (const t of p.templates) { t.layers = t.layers || []; t.kind = t.kind || 'front'; t.bleed = t.bleed ?? 37.5; t.radius = t.radius ?? 37.5; }
  return p;
}

// ---- encryption (AES-GCM, key from PBKDF2) ----------------------------------
async function keyFrom(password, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptJSON(obj, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 310000;
  const key = await keyFrom(password, salt, iter);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { enc: 1, kdf: 'PBKDF2-SHA256', iter, salt: bytesToB64(salt), iv: bytesToB64(iv), ct: bytesToB64(ct) };
}
export async function decryptJSON(payload, password) {
  const key = await keyFrom(password, b64ToBytes(payload.salt), payload.iter);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(payload.iv) }, key, b64ToBytes(payload.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

async function fetchJSON(url) {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return null;
    return JSON.parse(await r.text());
  } catch { return null; }
}

/**
 * Load the published project, then the local working copy if there is one.
 * askPassword(wrong:boolean) -> Promise<{password, remember}>; called until the password decrypts.
 */
export async function initProject(askPassword) {
  let published = null;
  const enc = await fetchJSON('project.enc.json');
  if (enc && enc.enc) {
    app.locked = true;
    let pw = sessionStorage.getItem(PW_KEY) || ls.get(PW_KEY), wrong = false, remember = !!ls.get(PW_KEY);
    for (;;) {
      if (pw) {
        try { published = await decryptJSON(enc, pw); break; } catch { wrong = true; pw = null; }
      }
      const ans = await askPassword(wrong);
      pw = ans.password; remember = ans.remember;
    }
    sessionStorage.setItem(PW_KEY, pw);
    if (remember) ls.set(PW_KEY, pw); else ls.del(PW_KEY);
  } else {
    published = await fetchJSON('project.json');
  }
  app.published = normalizeProject(published || defaultProject());
  app.publishedHash = hashStr(JSON.stringify(app.published));
  const local = await idb.get(LOCAL_KEY);
  // A working copy left over from the old starter game would point at a spreadsheet that no longer ships.
  const stale = local?.project?.settings?.source?.url === 'data/DefaultCCG.xlsx';
  if (stale) await idb.del(LOCAL_KEY);
  if (local && local.project && !stale) { app.project = normalizeProject(local.project); app.hasLocal = true; app.localBase = local.base; }
  else { app.project = deep(app.published); app.hasLocal = false; }
  await loadProjectFonts();
}
export function forgetPassword() { sessionStorage.removeItem(PW_KEY); ls.del(PW_KEY); }

const saveLocal = debounce(() => {
  idb.set(LOCAL_KEY, { project: app.project, base: app.localBase || app.publishedHash, savedAt: Date.now() });
}, 400);

/** Call after any edit to app.project. */
export function touch(what = 'templates') {
  if (!app.hasLocal) { app.hasLocal = true; app.localBase = app.publishedHash; }
  app.projectRev = (app.projectRev || 0) + 1;
  saveLocal();
  app.ev.emit('project', what);
}
export function flushSave() { if (app.hasLocal) saveLocal.flush(); }

export async function discardLocal() {
  await idb.del(LOCAL_KEY);
  app.project = deep(app.published); app.hasLocal = false; app.projectRev = (app.projectRev || 0) + 1;
  await loadProjectFonts();
  app.ev.emit('project', 'replace');
}
export async function replaceProject(p) {
  app.project = normalizeProject(p); app.hasLocal = true; app.localBase = app.publishedHash; app.projectRev = (app.projectRev || 0) + 1;
  saveLocal.flush();
  await loadProjectFonts();
  app.ev.emit('project', 'replace');
}
export function exportProjectFile() {
  download(JSON.stringify(app.project), 'project.json', 'application/json');
}
export async function exportEncryptedFile(password) {
  download(JSON.stringify(await encryptJSON(app.project, password)), 'project.enc.json', 'application/json');
}
export async function importProjectFile(file, askPassword) {
  let obj = JSON.parse(await readFile(file, 'text'));
  if (obj.enc) {
    const { password } = await askPassword(false);
    obj = await decryptJSON(obj, password);
  }
  if (!obj.templates) throw new Error('That file is not a project file.');
  await replaceProject(obj);
}

// ---- templates ---------------------------------------------------------------
export const getTemplate = (id) => app.project.templates.find(t => t.id === id);
export const frontTemplates = () => app.project.templates.filter(t => t.kind !== 'back');
export const backTemplate = () => app.project.templates.find(t => t.kind === 'back') || null;
/** The first front template whose match rule accepts the row; a rule left empty accepts everything. */
export function templateFor(row) {
  const fronts = frontTemplates();
  for (const t of fronts) if (t.match && String(t.match).trim() && evalCond(t.match, row)) return t;
  return fronts.find(t => !t.match || !String(t.match).trim()) || fronts[0] || null;
}

// ---- fonts ---------------------------------------------------------------------
const loadedCustom = new Map();
export async function loadBundledFonts() {
  const jobs = [];
  for (const f of BUNDLED_FONTS) for (const w of f.weights) {
    jobs.push(document.fonts.load(`${w} 20px "${f.family}"`));
    if (f.italics) jobs.push(document.fonts.load(`italic ${w} 20px "${f.family}"`));
  }
  await Promise.allSettled(jobs);
}
export async function loadProjectFonts() {
  for (const f of app.project.fonts || []) {
    const key = f.family + '|' + (f.weight || 400) + '|' + (f.style || 'normal') + '|' + f.url.length;
    if (loadedCustom.has(key)) continue;
    try {
      const face = new FontFace(f.family, `url(${f.url})`, { weight: String(f.weight || 400), style: f.style || 'normal' });
      await face.load(); document.fonts.add(face); loadedCustom.set(key, face);
    } catch (e) { console.warn('Could not load font', f.family, e); }
  }
}
export function fontFamilies() {
  const set = new Set(BUNDLED_FONTS.map(f => f.family));
  for (const f of app.project.fonts || []) set.add(f.family);
  return [...set];
}
