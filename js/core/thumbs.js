// Cached card images as blob URLs (cheap to keep thousands of), rendered on demand in a queue.

import { app } from './state.js';
import { drawCardCanvasReady, drawBackCanvasReady } from './render.js';

const cache = new Map();   // key -> url
const jobs = new Map();    // key -> {key, id, w, waiters:[], cancelled}
const stack = [];          // LIFO so what is on screen now renders first
let running = false, epoch = 0;

export const BACK = '__back__';

export function invalidateThumbs() {
  epoch++;
  for (const u of cache.values()) URL.revokeObjectURL(u);
  cache.clear();
  for (const j of jobs.values()) j.cancelled = true;
  jobs.clear(); stack.length = 0;
  app.ev.emit('thumbs-reset');
}
app.ev.on('project', invalidateThumbs);
app.ev.on('cards', invalidateThumbs);

/** Promise for a blob URL of the card image at `w` CSS px wide (rendered at 2x). */
export function thumbURL(id, w = 240) {
  const key = id + '@' + w;
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  let j = jobs.get(key);
  if (!j) { j = { key, id, w, waiters: [], cancelled: false, epoch }; jobs.set(key, j); stack.push(j); pump(); }
  else if (j.cancelled) { j.cancelled = false; stack.push(j); pump(); }
  return new Promise(res => j.waiters.push(res));
}
export function cachedThumb(id, w = 240) { return cache.get(id + '@' + w) || null; }
export function cancelThumb(id, w = 240) { const j = jobs.get(id + '@' + w); if (j) { j.cancelled = true; j.waiters.length = 0; } }

async function pump() {
  if (running) return;
  running = true;
  while (stack.length) {
    const j = stack.pop();
    if (j.cancelled || j.epoch !== epoch) { if (jobs.get(j.key) === j) jobs.delete(j.key); continue; }
    try {
      const px = Math.round(j.w * Math.min(2, window.devicePixelRatio || 1));
      const row = app.byId.get(j.id);
      const canvas = j.id === BACK ? await drawBackCanvasReady({ width: px }) : row ? await drawCardCanvasReady(row, { width: px }) : null;
      let url = null;
      if (canvas) {
        const blob = await new Promise(r => canvas.toBlob(r, 'image/webp', 0.9));
        if (blob) url = URL.createObjectURL(blob);
      }
      if (j.epoch !== epoch) { if (url) URL.revokeObjectURL(url); continue; }
      if (url) cache.set(j.key, url);
      jobs.delete(j.key);
      for (const w of j.waiters) w(url);
    } catch (e) { console.warn('thumb failed', j.id, e); jobs.delete(j.key); for (const w of j.waiters) w(null); }
    await new Promise(r => setTimeout(r, 0));
  }
  running = false;
}

/** Set an <img> to a card thumbnail (cancels cleanly if the element is reused). */
export function setThumb(img, id, w = 240) {
  img.dataset.cid = id;
  const c = cachedThumb(id, w);
  if (c) { img.src = c; img.classList.remove('loading'); return; }
  img.removeAttribute('src'); img.classList.add('loading');
  thumbURL(id, w).then(url => { if (url && img.dataset.cid === id) { img.src = url; img.classList.remove('loading'); } });
}
