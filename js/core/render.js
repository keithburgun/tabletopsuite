// The one card renderer. Designer, Deck Builder, Match Player and print export all draw through here,
// so a card looks identical everywhere. Coordinates are in 300-DPI pixels with (0,0) at the trim corner.

import { app } from './state.js';
import { interpolate, evalCond } from './expr.js';
import { templateFor, backTemplate } from './project.js';
import { Emitter, hashInt, mulberry32 } from './util.js';

export const assetEv = new Emitter(); // 'load' when an image finishes loading

// ---- images ------------------------------------------------------------------
const images = new Map();   // url -> {img, ok, p}
const localArt = new Map(); // lowercased file name -> blob URL (art folder chosen on this computer)
let notifyT = null;
const notify = () => { if (!notifyT) notifyT = setTimeout(() => { notifyT = null; assetEv.emit('load'); }, 60); };

export function setLocalArt(files) {
  for (const u of localArt.values()) URL.revokeObjectURL(u);
  localArt.clear();
  for (const f of files) if (/^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)) localArt.set(f.name.toLowerCase(), URL.createObjectURL(f));
  for (const [k, e] of images) if (e.ok === false) images.delete(k);
  notify();
  return localArt.size;
}
export const localArtCount = () => localArt.size;

export function resolveSrc(src, row) {
  const s = interpolate(src, row).trim();
  if (!s || s.endsWith('/')) return null;
  if (s.startsWith('asset:')) { const a = app.project.assets[s.slice(6)]; return a ? a.url : null; }
  if (/^(data:|blob:|https?:\/\/)/i.test(s)) return s;
  const file = s.split('/').pop().toLowerCase();
  if (localArt.has(file)) return localArt.get(file);
  for (const ext of ['.png', '.jpg', '.jpeg', '.webp']) if (localArt.has(file + ext)) return localArt.get(file + ext);
  return s;
}
function startLoad(url) {
  const e = { img: null, ok: null, p: null };
  images.set(url, e);
  const hasExt = /^(data|blob):/i.test(url) || /\.[a-z0-9]{2,5}$/i.test(url.split('?')[0].split('/').pop());
  const tries = hasExt ? [url] : [url + '.png', url + '.jpg', url + '.webp'];
  e.p = new Promise(res => {
    let i = 0;
    const next = () => {
      if (i >= tries.length) { e.ok = false; res(null); return; }
      const img = new Image();
      if (/^https?:/i.test(tries[i])) img.crossOrigin = 'anonymous';
      img.onload = () => { e.img = img; e.ok = true; res(img); notify(); };
      img.onerror = () => { i++; next(); };
      img.src = tries[i];
    };
    next();
  });
  return e;
}
export function getImage(url) { if (!url) return null; const e = images.get(url) || startLoad(url); return e.ok ? e.img : null; }
export function loadImage(url) { if (!url) return Promise.resolve(null); return (images.get(url) || startLoad(url)).p; }

/** Wait for every image a card needs (art, frames, icons). */
export function ensureAssets(tpl, row) {
  const urls = new Set();
  for (const id of Object.values(app.project.icons)) { const a = app.project.assets[id]; if (a) urls.add(a.url); }
  if (tpl) for (const L of tpl.layers) if (L.type === 'image') { const u = resolveSrc(L.src, row); if (u) urls.add(u); }
  const pending = [...urls].filter(u => images.get(u)?.ok == null);
  return pending.length ? Promise.all(pending.map(loadImage)) : Promise.resolve();
}

// ---- colors --------------------------------------------------------------------
let probe = null; const colorOK = new Map();
export function validColor(s) {
  if (!s) return false;
  let ok = colorOK.get(s);
  if (ok === undefined) {
    probe = probe || document.createElement('canvas').getContext('2d');
    probe.fillStyle = '#010203'; probe.fillStyle = s;
    ok = probe.fillStyle !== '#010203' || s.replace(/\s/g, '').toLowerCase() === '#010203';
    if (colorOK.size > 5000) colorOK.clear();
    colorOK.set(s, ok);
  }
  return ok;
}
function rgbOf(s) {
  probe = probe || document.createElement('canvas').getContext('2d');
  probe.fillStyle = '#808080'; probe.fillStyle = s;
  const v = probe.fillStyle;
  if (v[0] === '#') return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
  const m = v.match(/[\d.]+/g) || [128, 128, 128]; return [+m[0], +m[1], +m[2]];
}
const mix = (c, t, k) => `rgb(${c.map((v, i) => Math.round(v + (t[i] - v) * k)).join(',')})`;

function paintFor(ctx, L, row, w, h) {
  const c1 = interpolate(L.fill, row).trim();
  if (!validColor(c1)) return null;
  if (L.gradient && L.gradient !== 'none') {
    const c2 = interpolate(L.fill2, row).trim();
    if (validColor(c2)) {
      const g = L.gradient === 'h' ? ctx.createLinearGradient(0, 0, w, 0)
        : L.gradient === 'radial' ? ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) / 2)
          : ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, c1); g.addColorStop(1, c2); return g;
    }
  }
  return c1;
}

// ---- shapes ----------------------------------------------------------------------
function shapePath(ctx, L, w, h) {
  ctx.beginPath();
  if (L.type === 'ellipse') ctx.ellipse(w / 2, h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
  else if (L.type === 'polygon') {
    const n = Math.max(3, Math.round(L.sides || 5)), star = !!L.star, inner = L.inner ?? 0.5;
    const count = star ? n * 2 : n;
    for (let i = 0; i < count; i++) {
      const a = -Math.PI / 2 + i * 2 * Math.PI / count, r = star && i % 2 ? inner : 1;
      const x = w / 2 + Math.cos(a) * r * w / 2, y = h / 2 + Math.sin(a) * r * h / 2;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
  } else if (L.type === 'line') { ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); }
  else { const r = Math.min(L.radius || 0, w / 2, h / 2); if (r > 0) ctx.roundRect(0, 0, w, h, r); else ctx.rect(0, 0, w, h); }
}
function applyShadow(ctx, L) {
  if (L.shadowColor && (L.shadowBlur || L.shadowX || L.shadowY) && validColor(L.shadowColor)) {
    ctx.shadowColor = L.shadowColor; ctx.shadowBlur = L.shadowBlur || 0; ctx.shadowOffsetX = L.shadowX || 0; ctx.shadowOffsetY = L.shadowY || 0;
    return true;
  }
  return false;
}
const clearShadow = (ctx) => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; };

function drawShape(ctx, L, row) {
  const w = L.w, h = L.h;
  shapePath(ctx, L, w, h);
  const sh = applyShadow(ctx, L);
  if (L.type !== 'line') { const p = paintFor(ctx, L, row, w, h); if (p) { ctx.fillStyle = p; ctx.fill(); } }
  const sc = interpolate(L.stroke, row).trim(), sw = L.type === 'line' ? (L.strokeWidth || 4) : (L.strokeWidth || 0);
  if (sw > 0 && validColor(sc)) {
    if (sh && L.type !== 'line') clearShadow(ctx);
    ctx.strokeStyle = sc; ctx.lineWidth = sw; ctx.lineJoin = 'round'; ctx.lineCap = L.cap || 'round';
    if (L.dash) ctx.setLineDash([sw * 3, sw * 2]);
    ctx.stroke();
  }
}

function drawPlaceholderArt(ctx, w, h, seed, color) {
  const rnd = mulberry32(hashInt(seed || 'x'));
  const c = rgbOf(validColor(color) ? color : '#6c7686'), W = [255, 255, 255], K = [0, 0, 0];
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, mix(c, W, 0.55)); sky.addColorStop(1, mix(c, W, 0.12));
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.arc(w * (0.18 + 0.64 * rnd()), h * (0.2 + 0.2 * rnd()), h * (0.08 + 0.07 * rnd()), 0, 7); ctx.fill();
  for (let k = 0; k < 4; k++) {
    const base = h * (0.5 + k * 0.13), amp = h * (0.1 - k * 0.012), f1 = 1 + rnd() * 2.5, f2 = 3 + rnd() * 4, p1 = rnd() * 7, p2 = rnd() * 7;
    ctx.fillStyle = mix(c, K, 0.18 + k * 0.17);
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += w / 48) ctx.lineTo(x, base + Math.sin(x / w * f1 * 6.283 + p1) * amp + Math.sin(x / w * f2 * 6.283 + p2) * amp * 0.35);
    ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
  }
}

function drawImageLayer(ctx, L, row) {
  const w = L.w, h = L.h, url = resolveSrc(L.src, row), img = getImage(url);
  const r = Math.min(L.radius || 0, w / 2, h / 2);
  ctx.save();
  if (r > 0 || (L.fit || 'cover') === 'cover') { ctx.beginPath(); if (r > 0) ctx.roundRect(0, 0, w, h, r); else ctx.rect(0, 0, w, h); ctx.clip(); }
  if (img) {
    const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1, fit = L.fit || 'cover';
    if (fit === 'stretch') ctx.drawImage(img, 0, 0, w, h);
    else {
      const s = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih), dw = iw * s, dh = ih * s;
      const ax = L.alignX ?? 0.5, ay = L.alignY ?? 0.5;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (w - dw) * ax, (h - dh) * ay, dw, dh);
    }
  } else if ((L.placeholder || 'art') === 'art') {
    drawPlaceholderArt(ctx, w, h, (row?._id || '') + (row?._name || '') + L.id, interpolate(L.phColor || '#6c7686', row).trim());
  }
  ctx.restore();
}

// ---- text ------------------------------------------------------------------------
function iconKey(name) {
  const icons = app.project.icons;
  if (icons[name]) return name;
  const l = name.toLowerCase();
  for (const k in icons) if (k.toLowerCase() === l) return k;
  return null;
}
/** Markup: **bold**, *italic*, :icon:, line breaks. Also accepts <b>, <i>, <br>. */
export function parseMarkup(text) {
  text = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(b|strong|bold)>/gi, '**').replace(/<\/?(i|em|italic)>/gi, '*')
    .replace(/<([A-Za-z][A-Za-z0-9_]*)\s*\/>/g, ':$1:').replace(/\r\n?/g, '\n'); // <TB/> style tags are inline icons
  const out = []; let b = false, i = false, buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', s: buf, b, i }); buf = ''; } };
  for (let p = 0; p < text.length; p++) {
    const c = text[p];
    if (c === '\\' && (text[p + 1] === '*' || text[p + 1] === ':')) { buf += text[++p]; continue; }
    if (c === '*') { flush(); if (text[p + 1] === '*') { b = !b; p++; } else i = !i; continue; }
    if (c === '\n') { flush(); out.push({ t: 'br' }); continue; }
    if (c === ':') {
      const m = /^:([A-Za-z0-9_-]+):/.exec(text.slice(p, p + 42));
      if (m) { const k = iconKey(m[1]); if (k) { flush(); out.push({ t: 'icon', name: k }); p += m[0].length - 1; continue; } }
    }
    buf += c;
  }
  flush();
  return out;
}
function fontStr(L, size, bold, italic) {
  const base = L.weight || 400, w = bold ? (base >= 600 ? 900 : 700) : base;
  return `${(italic !== !!L.italic) ? 'italic ' : ''}${w} ${size}px "${L.font || 'Inter'}", "Inter", sans-serif`;
}
function layoutText(ctx, runs, L, size) {
  const maxW = L.w, lh = size * (L.lineHeight || 1.2), iconS = size * (L.iconScale || 1), wrap = L.wrap !== false;
  const lines = []; let line = { items: [], w: 0 }, chunk = [], chunkW = 0, space = 0;
  const pushChunk = () => {
    if (!chunk.length) return;
    if (wrap && line.items.length && line.w + space + chunkW > maxW + 0.5) { lines.push(line); line = { items: [], w: 0 }; space = 0; }
    if (space && line.items.length) { line.items.push({ sp: space }); line.w += space; }
    for (const a of chunk) line.items.push(a);
    line.w += chunkW; chunk = []; chunkW = 0; space = 0;
  };
  for (const r of runs) {
    if (r.t === 'br') { pushChunk(); line.br = true; lines.push(line); line = { items: [], w: 0 }; space = 0; continue; }
    if (r.t === 'icon') { chunk.push({ icon: r.name, w: iconS }); chunkW += iconS; continue; }
    const font = fontStr(L, size, r.b, r.i); ctx.font = font;
    for (const part of r.s.split(/([ \t]+)/)) {
      if (!part) continue;
      if (part[0] === ' ' || part[0] === '\t') { pushChunk(); space += ctx.measureText(' ').width * part.length; continue; }
      const w = ctx.measureText(part).width; chunk.push({ s: part, font, w }); chunkW += w;
    }
  }
  pushChunk(); lines.push(line);
  let height = 0, width = 0;
  const gap = (L.paraGap ?? 0.25) * size;
  lines.forEach((ln, i) => { height += lh; if (ln.br && i < lines.length - 1) height += gap; width = Math.max(width, ln.w); });
  return { lines, height, width, lh, iconS, gap };
}
function drawTextLayer(ctx, L, row) {
  let text = interpolate(L.text ?? '', row).replace(/\s+$/, '');
  if (L.upper) text = text.toUpperCase();
  if (!text.replace(/[*\s]/g, '')) return;
  const runs = parseMarkup(text);
  if ('letterSpacing' in ctx) ctx.letterSpacing = (L.letterSpacing || 0) + 'px';
  let size = L.size || 24, lay;
  const min = Math.max(6, L.minSize || size * 0.35);
  for (let guard = 0; guard < 60; guard++) {
    lay = layoutText(ctx, runs, L, size);
    if (!L.shrink || size <= min || (lay.height <= L.h + 1 && lay.width <= L.w + 1)) break;
    size = Math.max(min, size * 0.95);
  }
  ctx.font = fontStr(L, size, false, false);
  const m = ctx.measureText('Hg');
  const asc = m.fontBoundingBoxAscent ?? size * 0.8, desc = m.fontBoundingBoxDescent ?? size * 0.2;
  let y = L.valign === 'middle' ? (L.h - lay.height) / 2 : L.valign === 'bottom' ? L.h - lay.height : 0;
  const color = interpolate(L.color || '#000', row).trim(), sc = interpolate(L.stroke, row).trim();
  const doStroke = (L.strokeWidth || 0) > 0 && validColor(sc);
  ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
  const sh = applyShadow(ctx, L);
  for (let pass = doStroke ? 0 : 1; pass < 2; pass++) {
    let yy = y;
    if (pass === 1 && doStroke && sh) clearShadow(ctx);
    for (const ln of lay.lines) {
      let x = L.align === 'center' ? (L.w - ln.w) / 2 : L.align === 'right' ? L.w - ln.w : 0;
      const base = yy + (lay.lh - (asc + desc)) / 2 + asc;
      for (const it of ln.items) {
        if (it.sp) { x += it.sp; continue; }
        if (it.icon) {
          if (pass === 1) {
            const a = app.project.assets[app.project.icons[it.icon]], img = a && getImage(a.url);
            if (img) ctx.drawImage(img, x, base - lay.iconS * 0.84, lay.iconS, lay.iconS);
            else { ctx.font = fontStr(L, size * 0.7, false, false); ctx.fillStyle = color; ctx.fillText('?', x + lay.iconS * 0.3, base); }
          }
          x += it.w; continue;
        }
        ctx.font = it.font;
        if (pass === 0) { ctx.strokeStyle = sc; ctx.lineWidth = L.strokeWidth; ctx.strokeText(it.s, x, base); }
        else { ctx.fillStyle = validColor(color) ? color : '#000'; ctx.fillText(it.s, x, base); }
        x += it.w;
      }
      yy += lay.lh + (ln.br ? lay.gap : 0);
    }
  }
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

// ---- cards -------------------------------------------------------------------------
export function layerVisible(L, row) { return L.visible !== false && (!L.cond || evalCond(L.cond, row)); }

function drawLayer(ctx, L, row) {
  if (!layerVisible(L, row)) return;
  ctx.save();
  ctx.globalAlpha *= L.opacity ?? 1;
  ctx.translate(L.x + L.w / 2, L.y + L.h / 2);
  if (L.rot) ctx.rotate(L.rot * Math.PI / 180);
  ctx.translate(-L.w / 2, -L.h / 2);
  try {
    if (L.type === 'text') drawTextLayer(ctx, L, row);
    else if (L.type === 'image') drawImageLayer(ctx, L, row);
    else drawShape(ctx, L, row);
  } catch (e) { console.warn('Layer failed to draw:', L.name, e); }
  ctx.restore();
}

/** Draw a card with the current transform; (0,0) is the trim corner. clip: 'trim' | 'bleed' | 'none'. */
export function renderCard(ctx, tpl, row, { clip = 'trim', round = true } = {}) {
  ctx.save();
  if (clip !== 'none') {
    const b = clip === 'bleed' ? (tpl.bleed || 0) : 0;
    ctx.beginPath();
    if (clip === 'trim' && round && tpl.radius) ctx.roundRect(0, 0, tpl.w, tpl.h, tpl.radius);
    else ctx.rect(-b, -b, tpl.w + 2 * b, tpl.h + 2 * b);
    ctx.clip();
  }
  for (const L of tpl.layers) drawLayer(ctx, L, row);
  ctx.restore();
}

/** Render a card into a canvas `width` pixels wide. */
export function drawCardCanvas(row, { width = 375, tpl, clip = 'trim', round = true, canvas } = {}) {
  tpl = tpl || templateFor(row);
  canvas = canvas || document.createElement('canvas');
  if (!tpl) { canvas.width = width; canvas.height = Math.round(width * 1.4); return canvas; }
  const b = clip === 'bleed' ? (tpl.bleed || 0) : 0, scale = width / (tpl.w + 2 * b);
  canvas.width = Math.round(width); canvas.height = Math.round((tpl.h + 2 * b) * scale);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale); ctx.translate(b, b);
  renderCard(ctx, tpl, row, { clip, round });
  return canvas;
}
export async function drawCardCanvasReady(row, opts = {}) {
  const tpl = opts.tpl || templateFor(row);
  await ensureAssets(tpl, row);
  return drawCardCanvas(row, { ...opts, tpl });
}
export async function drawBackCanvasReady(opts = {}) {
  const tpl = backTemplate();
  if (!tpl) {
    const c = document.createElement('canvas'); c.width = opts.width || 375; c.height = Math.round(c.width * 1.4);
    const x = c.getContext('2d'); x.fillStyle = '#243'; x.fillRect(0, 0, c.width, c.height); return c;
  }
  return drawCardCanvasReady(app.rows[0] || {}, { ...opts, tpl });
}
