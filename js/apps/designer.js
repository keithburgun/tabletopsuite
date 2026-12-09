// Card Designer: lay out templates with shapes, text and images, bound to spreadsheet columns.

import { app } from '../core/state.js';
import { h, $, clear, uid, clamp, deep, ls, toast, modal, confirmDlg, promptDlg, contextMenu, pickFile, readFile, isTyping, fill } from '../core/util.js';
import { touch, getTemplate, templateFor, fontFamilies, loadProjectFonts } from '../core/project.js';
import { renderCard, layerVisible, assetEv, loadImage, validColor } from '../core/render.js';
import { condError } from '../core/expr.js';
import { openExport } from './export.js';

const TYPE_GLYPH = { rect: '▭', ellipse: '◯', polygon: '⬡', line: '╱', text: 'T', image: '▣' };
const DEFAULTS = {
  rect: { fill: '#7b8799', fill2: '', gradient: 'none', stroke: '', strokeWidth: 0, radius: 0 },
  ellipse: { fill: '#7b8799', fill2: '', gradient: 'none', stroke: '', strokeWidth: 0 },
  polygon: { fill: '#7b8799', fill2: '', gradient: 'none', stroke: '', strokeWidth: 0, sides: 6, star: false, inner: 0.5 },
  line: { stroke: '#ffffff', strokeWidth: 6 },
  text: { text: 'Text', font: 'Inter', weight: 600, italic: false, size: 40, color: '#ffffff', align: 'left', valign: 'top', lineHeight: 1.2, wrap: true, shrink: false, stroke: '', strokeWidth: 0 },
  image: { src: '', fit: 'contain', radius: 0, placeholder: 'none' },
};
let clipboard = null;

export function mount(view) {
  const P = () => app.project;
  const st = {
    tplId: ls.get('ccg.ds.tpl'), sel: new Set(), tool: 'select', zoom: 0.5, panX: 40, panY: 40, rowIdx: 0,
    guides: true, trimPreview: false, undo: [], redo: [], drag: null, snap: [], space: false, lastEditEl: null, fitted: false,
  };
  if (!getTemplate(st.tplId)) st.tplId = P().templates[0]?.id;

  const canvas = h('canvas', { tabindex: 0 });
  const stage = h('div.ds-stage', canvas, h('div.ds-hint', 'Scroll to zoom · hold Space or use the middle button to pan · Shift keeps proportions and adds to the selection'));
  const toolbar = h('div.ds-toolbar'), left = h('div.ds-left'), right = h('div.ds-right');
  const root = h('div.designer', toolbar, left, stage, right);
  view.append(root);
  const ctx = canvas.getContext('2d');

  // ---- model helpers -------------------------------------------------------------
  const tpl = () => getTemplate(st.tplId) || P().templates[0];
  const layer = (id) => tpl().layers.find(l => l.id === id);
  const selLayers = () => tpl().layers.filter(l => st.sel.has(l.id));
  function rowsForTpl() {
    const t = tpl();
    if (t.kind === 'back') return app.rows.slice(0, 1);
    const mine = app.rows.filter(r => templateFor(r) === t);
    return mine.length ? mine : app.rows;
  }
  let rowsCache = null;
  const rows = () => rowsCache || (rowsCache = rowsForTpl());
  const row = () => rows()[clamp(st.rowIdx, 0, Math.max(0, rows().length - 1))] || {};

  function checkpoint() { st.undo.push(JSON.stringify(tpl())); if (st.undo.length > 120) st.undo.shift(); st.redo = []; }
  function restore(json, from, to) {
    to.push(JSON.stringify(tpl()));
    const t = JSON.parse(json), i = P().templates.findIndex(x => x.id === t.id);
    if (i < 0) return;
    P().templates[i] = t;
    st.sel = new Set([...st.sel].filter(id => t.layers.some(l => l.id === id)));
    changed(true);
  }
  const undo = () => { if (st.undo.length) restore(st.undo.pop(), st.undo, st.redo); };
  const redo = () => { if (st.redo.length) restore(st.redo.pop(), st.redo, st.undo); };
  /** Apply an edit coming from a properties input; one undo step per focused control. */
  function edit(fn) {
    const el = document.activeElement;
    if (st.lastEditEl !== el) { checkpoint(); st.lastEditEl = el; }
    fn(); touchQuiet(); invalidate(); drawLayers();
  }
  let quiet = false;
  function touchQuiet() { quiet = true; touch('templates'); quiet = false; }
  function changed(all) { touchQuiet(); rowsCache = null; invalidate(); drawLayers(); drawProps(); if (all) { drawTemplates(); drawToolbar(); } }
  function select(ids, add) {
    if (!add) st.sel.clear();
    for (const id of ids) { if (add && st.sel.has(id)) st.sel.delete(id); else st.sel.add(id); }
    st.lastEditEl = null;
    drawLayers(); drawProps(); invalidate();
  }

  // ---- geometry --------------------------------------------------------------------
  const rad = (d) => d * Math.PI / 180;
  const rotv = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const center = (L) => [L.x + L.w / 2, L.y + L.h / 2];
  function toWorld(L, u, v) { const [cx, cy] = center(L), [dx, dy] = rotv((u - 0.5) * L.w, (v - 0.5) * L.h, rad(L.rot || 0)); return [cx + dx, cy + dy]; }
  function hit(L, px, py, pad = 0) {
    const [cx, cy] = center(L), [lx, ly] = rotv(px - cx, py - cy, -rad(L.rot || 0));
    const hw = Math.max(Math.abs(L.w) / 2, 5 / st.zoom) + pad, hh = Math.max(Math.abs(L.h) / 2, 5 / st.zoom) + pad;
    return Math.abs(lx) <= hw && Math.abs(ly) <= hh;
  }
  function aabb(L) {
    const pts = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => toWorld(L, u, v));
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  function boundsOf(Ls) {
    const bs = Ls.map(aabb);
    return { x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1)) };
  }
  const toCard = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left - st.panX) / st.zoom, (e.clientY - r.top - st.panY) / st.zoom]; };
  const toScreen = (x, y) => [st.panX + x * st.zoom, st.panY + y * st.zoom];
  const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
  const handlesFor = (L) => L.type === 'line' ? [[0, 0.5], [1, 0.5]] : HANDLES;
  function rotHandle(L) { const [x, y] = toWorld(L, 0.5, 0), [dx, dy] = rotv(0, -26 / st.zoom, rad(L.rot || 0)); return [x + dx, y + dy]; }

  function fitView() {
    const t = tpl(), r = stage.getBoundingClientRect(), b = t.bleed || 0;
    if (!r.width) return;
    st.zoom = Math.min((r.width - 80) / (t.w + 2 * b), (r.height - 80) / (t.h + 2 * b));
    st.panX = (r.width - t.w * st.zoom) / 2; st.panY = (r.height - t.h * st.zoom) / 2;
    st.fitted = true; drawZoom(); invalidate();
  }

  // ---- painting ----------------------------------------------------------------------
  let raf = 0;
  function invalidate() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); }
  function paint() {
    const r = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (!r.width) return;
    if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(r.height * dpr)) { canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); }
    if (!st.fitted) { fitView(); }
    const t = tpl(), b = t.bleed || 0, z = st.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * st.panX, dpr * st.panY);
    if (st.trimPreview) {
      ctx.save(); ctx.shadowColor = '#000a'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 8; ctx.fillStyle = '#000'; ctx.beginPath(); ctx.roundRect(0, 0, t.w, t.h, t.radius || 0); ctx.fill(); ctx.restore();
      renderCard(ctx, t, row(), { clip: 'trim', round: true });
    } else {
      ctx.fillStyle = '#2a2d33'; ctx.fillRect(-b, -b, t.w + 2 * b, t.h + 2 * b);
      renderCard(ctx, t, row(), { clip: 'bleed' });
    }
    // screen-space overlays
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const S = (x, y) => toScreen(x, y);
    if (st.guides && !st.trimPreview) {
      const [x0, y0] = S(0, 0), [x1, y1] = S(t.w, t.h), [bx0, by0] = S(-b, -b), [bx1, by1] = S(t.w + b, t.h + b), [sx0, sy0] = S(b, b), [sx1, sy1] = S(t.w - b, t.h - b);
      ctx.save();
      ctx.fillStyle = 'rgba(10,12,16,0.38)'; ctx.beginPath(); ctx.rect(bx0, by0, bx1 - bx0, by1 - by0); ctx.roundRect(x0, y0, x1 - x0, y1 - y0, (t.radius || 0) * z); ctx.fill('evenodd');
      ctx.lineWidth = 1; ctx.setLineDash([5, 4]); ctx.strokeStyle = '#ff6b6b'; ctx.strokeRect(bx0 + .5, by0 + .5, bx1 - bx0, by1 - by0);
      ctx.strokeStyle = '#69d38a'; ctx.strokeRect(sx0 + .5, sy0 + .5, sx1 - sx0, sy1 - sy0);
      ctx.setLineDash([]); ctx.strokeStyle = '#ffffffcc'; ctx.beginPath(); ctx.roundRect(x0 + .5, y0 + .5, x1 - x0, y1 - y0, (t.radius || 0) * z); ctx.stroke();
      ctx.font = '11px Inter'; ctx.fillStyle = '#ff8f8f'; ctx.fillText('bleed', bx0 + 4, by0 - 5); ctx.fillStyle = '#ffffffcc'; ctx.fillText('cut line', x0 + 44, by0 - 5); ctx.fillStyle = '#7fdc9c'; ctx.fillText('safe area', x0 + 100, by0 - 5);
      ctx.restore();
    }
    // selection
    const Ls = selLayers();
    ctx.save(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#58c4f5';
    for (const L of Ls) {
      ctx.beginPath(); [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => { const [x, y] = S(...toWorld(L, u, v)); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke();
    }
    if (Ls.length === 1 && !Ls[0].locked && st.tool === 'select') {
      const L = Ls[0];
      const [tx, ty] = S(...toWorld(L, 0.5, 0)), [rx, ry] = S(...rotHandle(L));
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(rx, ry); ctx.stroke();
      ctx.fillStyle = '#58c4f5'; ctx.beginPath(); ctx.arc(rx, ry, 5, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff';
      for (const [u, v] of handlesFor(L)) { const [x, y] = S(...toWorld(L, u, v)); ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4, y - 4, 8, 8); }
    }
    ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = 1;
    for (const s of st.snap) { ctx.beginPath(); if (s.x != null) { const [x] = S(s.x, 0); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, r.height); } else { const [, y] = S(0, s.y); ctx.moveTo(0, y + .5); ctx.lineTo(r.width, y + .5); } ctx.stroke(); }
    const d = st.drag;
    if (d && (d.type === 'marquee' || d.type === 'create') && d.cur) {
      const [ax, ay] = S(d.x0, d.y0), [bx, by] = S(d.cur[0], d.cur[1]);
      ctx.setLineDash(d.type === 'marquee' ? [4, 3] : []); ctx.strokeStyle = '#58c4f5'; ctx.fillStyle = '#58c4f522';
      ctx.fillRect(ax, ay, bx - ax, by - ay); ctx.strokeRect(ax + .5, ay + .5, bx - ax, by - ay);
    }
    ctx.restore();
  }

  // ---- pointer interaction -----------------------------------------------------------
  function topHit(px, py) {
    const Ls = tpl().layers, r = row();
    for (let i = Ls.length - 1; i >= 0; i--) { const L = Ls[i]; if (!L.locked && layerVisible(L, r) && hit(L, px, py)) return L; }
    return null;
  }
  function snapMove(d, dx, dy, noSnap) {
    st.snap = [];
    if (noSnap) return [dx, dy];
    const t = tpl(), b = t.bleed || 0, thr = 6 / st.zoom;
    const xs = [0, t.w / 2, t.w, b, t.w - b], ys = [0, t.h / 2, t.h, b, t.h - b];
    const r = row();
    for (const L of t.layers) { if (st.sel.has(L.id) || !layerVisible(L, r) || L.locked) continue; const a = aabb(L); xs.push(a.x0, (a.x0 + a.x1) / 2, a.x1); ys.push(a.y0, (a.y0 + a.y1) / 2, a.y1); }
    const B = d.bounds;
    const best = (cands, edges) => { let bd = thr, off = 0, line = null; for (const e of edges) for (const c of cands) { const dist = Math.abs(c - e); if (dist < bd) { bd = dist; off = c - e; line = c; } } return [off, line]; };
    const [ox, lx] = best(xs, [B.x0 + dx, (B.x0 + B.x1) / 2 + dx, B.x1 + dx]);
    const [oy, ly] = best(ys, [B.y0 + dy, (B.y0 + B.y1) / 2 + dy, B.y1 + dy]);
    if (lx != null) st.snap.push({ x: lx }); if (ly != null) st.snap.push({ y: ly });
    return [dx + ox, dy + oy];
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    const [px, py] = toCard(e);
    if (e.button === 1 || (e.button === 0 && st.space)) { st.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, px: st.panX, py: st.panY }; canvas.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    if (st.tool !== 'select') {
      if (st.tool === 'text') { addLayer('text', px, py - 40, 420, 80); return; }
      st.drag = { type: 'create', kind: st.tool, x0: px, y0: py, cur: [px, py] }; return;
    }
    const Ls = selLayers();
    if (Ls.length === 1 && !Ls[0].locked) {
      const L = Ls[0], hr = 8 / st.zoom, [rx, ry] = rotHandle(L);
      if (Math.hypot(px - rx, py - ry) <= hr) { st.drag = { type: 'rotate', id: L.id, moved: false }; return; }
      for (const [u, v] of handlesFor(L)) {
        const [hx, hy] = toWorld(L, u, v);
        if (Math.hypot(px - hx, py - hy) <= hr) { st.drag = { type: 'resize', id: L.id, u, v, orig: deep(L), anchor: toWorld(L, 1 - u, 1 - v), moved: false }; return; }
      }
    }
    const L = topHit(px, py);
    if (L) {
      if (e.shiftKey) select([L.id], true); else if (!st.sel.has(L.id)) select([L.id]);
      const moving = selLayers().filter(l => !l.locked);
      if (moving.length) st.drag = { type: 'move', x0: px, y0: py, orig: new Map(moving.map(l => [l.id, [l.x, l.y]])), bounds: boundsOf(moving), moved: false };
    } else {
      if (!e.shiftKey) select([]);
      st.drag = { type: 'marquee', x0: px, y0: py, cur: [px, py], add: e.shiftKey };
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const d = st.drag; if (!d) { hoverCursor(e); return; }
    const [px, py] = toCard(e);
    if (d.type === 'pan') { st.panX = d.px + e.clientX - d.sx; st.panY = d.py + e.clientY - d.sy; invalidate(); return; }
    if (d.type === 'marquee' || d.type === 'create') {
      d.cur = [px, py];
      if (d.type === 'create' && e.shiftKey && d.kind !== 'line') { const s = Math.max(Math.abs(px - d.x0), Math.abs(py - d.y0)); d.cur = [d.x0 + Math.sign(px - d.x0 || 1) * s, d.y0 + Math.sign(py - d.y0 || 1) * s]; }
      invalidate(); return;
    }
    if (!d.moved) { if (d.type === 'move' && Math.hypot(px - d.x0, py - d.y0) < 3 / st.zoom) return; checkpoint(); d.moved = true; }
    if (d.type === 'move') {
      let dx = px - d.x0, dy = py - d.y0;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      [dx, dy] = snapMove(d, dx, dy, e.altKey);
      for (const [id, [ox, oy]] of d.orig) { const L = layer(id); if (L) { L.x = Math.round(ox + dx); L.y = Math.round(oy + dy); } }
    } else if (d.type === 'resize') {
      const L = layer(d.id), o = d.orig, a = rad(o.rot || 0);
      const [lx, ly] = rotv(px - d.anchor[0], py - d.anchor[1], -a);
      let w = d.u === 0.5 ? o.w : Math.max(2, d.u === 1 ? lx : -lx), hh = d.v === 0.5 ? o.h : Math.max(2, d.v === 1 ? ly : -ly);
      if (e.shiftKey && d.u !== 0.5 && d.v !== 0.5) { const s = Math.max(w / o.w, hh / o.h); w = o.w * s; hh = o.h * s; }
      w = Math.round(w); hh = Math.round(hh);
      const [ox, oy] = rotv(((1 - d.u) - 0.5) * w, ((1 - d.v) - 0.5) * hh, a);
      const cx = d.anchor[0] - ox, cy = d.anchor[1] - oy;
      L.w = w; L.h = hh; L.x = Math.round(cx - w / 2); L.y = Math.round(cy - hh / 2);
    } else if (d.type === 'rotate') {
      const L = layer(d.id), [cx, cy] = center(L);
      let ang = Math.atan2(py - cy, px - cx) * 180 / Math.PI + 90;
      if (e.shiftKey) ang = Math.round(ang / 15) * 15;
      L.rot = Math.round(((ang % 360) + 360) % 360 * 10) / 10;
    }
    syncGeom(); invalidate();
  });
  const endDrag = (e) => {
    const d = st.drag; if (!d) return; st.drag = null; st.snap = [];
    if (d.type === 'marquee') {
      const x0 = Math.min(d.x0, d.cur[0]), x1 = Math.max(d.x0, d.cur[0]), y0 = Math.min(d.y0, d.cur[1]), y1 = Math.max(d.y0, d.cur[1]);
      if (x1 - x0 > 3 / st.zoom || y1 - y0 > 3 / st.zoom) {
        const r = row();
        const ids = tpl().layers.filter(L => { if (L.locked || !layerVisible(L, r)) return false; const a = aabb(L); return a.x0 >= x0 && a.x1 <= x1 && a.y0 >= y0 && a.y1 <= y1; }).map(L => L.id);
        select(d.add ? [...new Set([...st.sel, ...ids])] : ids);
      }
    } else if (d.type === 'create') {
      let x = Math.min(d.x0, d.cur[0]), y = Math.min(d.y0, d.cur[1]), w = Math.abs(d.cur[0] - d.x0), hh = Math.abs(d.cur[1] - d.y0);
      if (d.kind === 'line') {
        const len = Math.hypot(d.cur[0] - d.x0, d.cur[1] - d.y0);
        if (len < 6) addLayer('line', d.x0, d.y0 - 10, 300, 20);
        else { const cx = (d.x0 + d.cur[0]) / 2, cy = (d.y0 + d.cur[1]) / 2; addLayer('line', cx - len / 2, cy - 10, len, 20, { rot: Math.round(Math.atan2(d.cur[1] - d.y0, d.cur[0] - d.x0) * 180 / Math.PI) }); }
      } else { if (w < 6 || hh < 6) { w = 200; hh = 200; x = d.x0 - 100; y = d.y0 - 100; } addLayer(d.kind, x, y, w, hh); }
    } else if (d.moved) { changed(); }
    invalidate();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', (e) => { const L = topHit(...toCard(e)); if (L && L.type === 'text') { select([L.id]); setTimeout(() => { const ta = right.querySelector('textarea'); ta?.focus(); ta?.select(); }, 0); } });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const nz = clamp(st.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), 0.08, 8);
    st.panX = mx - (mx - st.panX) * nz / st.zoom; st.panY = my - (my - st.panY) * nz / st.zoom; st.zoom = nz;
    drawZoom(); invalidate();
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const L = topHit(...toCard(e));
    if (L && !st.sel.has(L.id)) select([L.id]);
    if (!st.sel.size) return;
    contextMenu(e.clientX, e.clientY, [
      { label: 'Duplicate', hint: 'Ctrl D', onClick: duplicateSel }, { label: 'Copy', hint: 'Ctrl C', onClick: copySel },
      { sep: true },
      { label: 'Bring to front', hint: ']', onClick: () => reorderSel('front') }, { label: 'Send to back', hint: '[', onClick: () => reorderSel('back') },
      { sep: true },
      { label: 'Lock', onClick: () => { checkpoint(); selLayers().forEach(l => l.locked = true); changed(); } },
      { label: 'Delete', hint: 'Del', onClick: deleteSel },
    ]);
  });
  function hoverCursor(e) {
    if (st.space) { canvas.style.cursor = 'grab'; return; }
    if (st.tool !== 'select') { canvas.style.cursor = 'crosshair'; return; }
    const [px, py] = toCard(e), Ls = selLayers();
    if (Ls.length === 1 && !Ls[0].locked) {
      const L = Ls[0], hr = 8 / st.zoom, [rx, ry] = rotHandle(L);
      if (Math.hypot(px - rx, py - ry) <= hr) { canvas.style.cursor = 'alias'; return; }
      for (const [u, v] of handlesFor(L)) { const [hx, hy] = toWorld(L, u, v); if (Math.hypot(px - hx, py - hy) <= hr) { canvas.style.cursor = 'nwse-resize'; return; } }
    }
    canvas.style.cursor = topHit(px, py) ? 'move' : 'default';
  }

  // ---- layer operations ----------------------------------------------------------------
  function addLayer(type, x, y, w, hh, extra = {}) {
    checkpoint();
    const count = tpl().layers.filter(l => l.type === type).length + 1;
    const L = { id: uid('L'), type, name: `${type[0].toUpperCase() + type.slice(1)} ${count}`, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh), rot: 0, opacity: 1, visible: true, locked: false, cond: '', ...deep(DEFAULTS[type]), ...extra };
    tpl().layers.push(L);
    st.tool = 'select'; st.sel = new Set([L.id]); st.lastEditEl = null;
    changed(); drawToolbar();
    return L;
  }
  async function addImage(file) {
    file = file || await pickFile('image/*'); if (!file) return;
    const url = await readFile(file, 'dataURL');
    if (url.length > 6e6) toast('That image is large. Big images make the project file slow to load; consider putting it in the repository and typing its path as the source instead.');
    const id = uid('img_');
    P().assets[id] = { name: file.name.replace(/\.[^.]+$/, ''), url };
    const img = await loadImage(url), t = tpl();
    const iw = img?.naturalWidth || 300, ih = img?.naturalHeight || 300, s = Math.min(1, (t.w * 0.7) / iw, (t.h * 0.7) / ih);
    addLayer('image', (t.w - iw * s) / 2, (t.h - ih * s) / 2, iw * s, ih * s, { src: 'asset:' + id, name: P().assets[id].name });
  }
  function deleteSel() { if (!st.sel.size) return; checkpoint(); const t = tpl(); t.layers = t.layers.filter(l => !st.sel.has(l.id)); st.sel.clear(); changed(); }
  function copySel() { if (st.sel.size) clipboard = deep(selLayers()); }
  function paste(offset = 24) {
    if (!clipboard) return; checkpoint();
    const added = clipboard.map(l => ({ ...deep(l), id: uid('L'), x: l.x + offset, y: l.y + offset, name: l.name }));
    tpl().layers.push(...added); st.sel = new Set(added.map(l => l.id)); changed();
  }
  function duplicateSel() { copySel(); paste(); }
  function reorderSel(where) {
    if (!st.sel.size) return; checkpoint();
    const t = tpl(), s = t.layers.filter(l => st.sel.has(l.id)), o = t.layers.filter(l => !st.sel.has(l.id));
    if (where === 'front') t.layers = [...o, ...s];
    else if (where === 'back') t.layers = [...s, ...o];
    else {
      const arr = t.layers.slice(), dir = where === 'up' ? 1 : -1;
      const idxs = arr.map((l, i) => st.sel.has(l.id) ? i : -1).filter(i => i >= 0); if (dir > 0) idxs.reverse();
      for (const i of idxs) { const j = i + dir; if (j < 0 || j >= arr.length || st.sel.has(arr[j].id)) continue;[arr[i], arr[j]] = [arr[j], arr[i]]; }
      t.layers = arr;
    }
    changed();
  }
  function nudge(dx, dy) { const Ls = selLayers().filter(l => !l.locked); if (!Ls.length) return; if (st.lastEditEl !== 'nudge') { checkpoint(); st.lastEditEl = 'nudge'; } Ls.forEach(l => { l.x += dx; l.y += dy; }); touchQuiet(); invalidate(); syncGeom(); }
  function align(mode) {
    const Ls = selLayers().filter(l => !l.locked); if (!Ls.length) return; checkpoint();
    const t = tpl(), B = Ls.length > 1 ? boundsOf(Ls) : { x0: 0, y0: 0, x1: t.w, y1: t.h };
    if (mode === 'dh' || mode === 'dv') {
      if (Ls.length < 3) return;
      const k = mode === 'dh' ? 'x' : 'y', arr = Ls.map(L => ({ L, a: aabb(L) })).sort((p, q) => (p.a[k + '0'] + p.a[k + '1']) - (q.a[k + '0'] + q.a[k + '1']));
      const c0 = (arr[0].a[k + '0'] + arr[0].a[k + '1']) / 2, c1 = (arr.at(-1).a[k + '0'] + arr.at(-1).a[k + '1']) / 2;
      arr.forEach((p, i) => { const c = (p.a[k + '0'] + p.a[k + '1']) / 2, want = c0 + (c1 - c0) * i / (arr.length - 1); p.L[k] = Math.round(p.L[k] + want - c); });
    } else for (const L of Ls) {
      const a = aabb(L);
      if (mode === 'l') L.x += B.x0 - a.x0; else if (mode === 'r') L.x += B.x1 - a.x1; else if (mode === 'ch') L.x += (B.x0 + B.x1) / 2 - (a.x0 + a.x1) / 2;
      else if (mode === 't') L.y += B.y0 - a.y0; else if (mode === 'b') L.y += B.y1 - a.y1; else if (mode === 'cv') L.y += (B.y0 + B.y1) / 2 - (a.y0 + a.y1) / 2;
      L.x = Math.round(L.x); L.y = Math.round(L.y);
    }
    changed();
  }

  // ---- toolbar ---------------------------------------------------------------------------
  let zoomLabel = null;
  function drawZoom() { if (zoomLabel) zoomLabel.textContent = Math.round(st.zoom * 100) + '%'; }
  function drawToolbar() {
    const tool = (id, label, key) => h('button.icon-btn.tool' + (st.tool === id ? '.on' : ''), { title: `${label} (${key})`, onclick: () => { st.tool = id; drawToolbar(); invalidate(); } }, label);
    const act = (label, title, fn) => h('button.icon-btn.tool', { title, onclick: fn }, label);
    const rs = rows();
    const picker = h('select', { title: 'Card shown in the preview', onchange: (e) => { st.rowIdx = +e.target.value; invalidate(); drawLayers(); } },
      rs.length ? rs.map((r, i) => h('option', { value: i, selected: i === clamp(st.rowIdx, 0, rs.length - 1) }, r._name)) : h('option', 'No cards'));
    const step = (d) => { st.rowIdx = (clamp(st.rowIdx, 0, rs.length - 1) + d + rs.length) % Math.max(1, rs.length); picker.value = st.rowIdx; invalidate(); drawLayers(); };
    zoomLabel = h('span.muted', { style: { minWidth: '40px', textAlign: 'center' } });
    fill(toolbar, 
      tool('select', 'Select', 'V'), tool('rect', 'Rectangle', 'R'), tool('ellipse', 'Ellipse', 'O'), tool('polygon', 'Polygon', 'P'), tool('line', 'Line', 'L'), tool('text', 'Text', 'T'),
      act('Image…', 'Import a graphic (I)', () => addImage()),
      h('span.sep'),
      act('↶', 'Undo (Ctrl Z)', undo), act('↷', 'Redo (Ctrl Shift Z)', redo),
      h('span.sep'),
      act('−', 'Zoom out', () => zoomBy(1 / 1.25)), zoomLabel, act('+', 'Zoom in', () => zoomBy(1.25)), act('Fit', 'Fit the card in view (0)', fitView),
      h('span.sep'),
      h('button.icon-btn.tool' + (st.guides ? '.on' : ''), { title: 'Show bleed, cut line and safe area', onclick: () => { st.guides = !st.guides; drawToolbar(); invalidate(); } }, 'Guides'),
      h('button.icon-btn.tool' + (st.trimPreview ? '.on' : ''), { title: 'Preview the card as it looks after cutting', onclick: () => { st.trimPreview = !st.trimPreview; drawToolbar(); invalidate(); } }, 'Cut preview'),
      h('span.sep'),
      act('◀', 'Previous card', () => step(-1)), picker, act('▶', 'Next card', () => step(1)),
      h('span.spacer'),
      act('Icons and fonts', 'Manage inline icons, imported graphics and fonts', openAssets),
      h('button.primary', { onclick: () => openExport({ tpl: tpl(), row: row() }) }, 'Export for print'),
    );
    drawZoom();
  }
  function zoomBy(f) { const r = stage.getBoundingClientRect(), mx = r.width / 2, my = r.height / 2, nz = clamp(st.zoom * f, 0.08, 8); st.panX = mx - (mx - st.panX) * nz / st.zoom; st.panY = my - (my - st.panY) * nz / st.zoom; st.zoom = nz; drawZoom(); invalidate(); }

  // ---- left: templates + layers ----------------------------------------------------------
  const tplList = h('div'), layerList = h('div.layers-list');
  left.append(
    h('div.ds-sec-head', 'Templates', h('button.icon-btn', { title: 'New template', onclick: newTemplate }, '+')), tplList,
    h('div.ds-sec-head', { style: { borderTop: '1px solid var(--line)', marginTop: '8px' } }, 'Layers',
      h('span', h('button.icon-btn', { title: 'Move up (])', onclick: () => reorderSel('up') }, '↑'), h('button.icon-btn', { title: 'Move down ([)', onclick: () => reorderSel('down') }, '↓'))),
    layerList);
  function switchTemplate(id) { st.tplId = id; ls.set('ccg.ds.tpl', id); st.sel.clear(); st.undo = []; st.redo = []; st.rowIdx = 0; rowsCache = null; st.fitted = false; drawTemplates(); drawLayers(); drawProps(); drawToolbar(); invalidate(); }
  function drawTemplates() {
    const counts = new Map(); for (const r of app.rows) { const t = templateFor(r); if (t) counts.set(t.id, (counts.get(t.id) || 0) + 1); }
    fill(tplList, P().templates.map(t => h('div.tpl-item' + (t.id === tpl().id ? '.on' : ''), { onclick: () => switchTemplate(t.id) },
      h('span.grow', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.name),
      h('span.tpl-meta', t.kind === 'back' ? 'back' : `${counts.get(t.id) || 0} cards`))));
  }
  function newTemplate() {
    const base = tpl();
    const t = { id: uid('T'), name: 'New template', kind: 'front', match: '', w: base.w, h: base.h, bleed: base.bleed, radius: base.radius, layers: [{ id: uid('L'), type: 'rect', name: 'Background (bleeds)', x: -Math.ceil(base.bleed), y: -Math.ceil(base.bleed), w: base.w + 2 * Math.ceil(base.bleed), h: base.h + 2 * Math.ceil(base.bleed), rot: 0, opacity: 1, visible: true, locked: true, cond: '', ...deep(DEFAULTS.rect), fill: '#39404d' }] };
    P().templates.push(t); touchQuiet(); switchTemplate(t.id);
  }
  let dragId = null;
  function drawLayers() {
    const r = row(), Ls = tpl().layers;
    fill(layerList, Ls.slice().reverse().map(L => {
      const item = h('div.layer-item' + (st.sel.has(L.id) ? '.on' : '') + (layerVisible(L, r) ? '' : '.dim'), {
        draggable: true,
        onclick: (e) => select([L.id], e.shiftKey || e.ctrlKey || e.metaKey),
        ondblclick: async () => { const n = await promptDlg('Rename layer', 'Name', L.name); if (n) { checkpoint(); L.name = n; changed(); } },
        ondragstart: (e) => { dragId = L.id; e.dataTransfer.effectAllowed = 'move'; },
        ondragover: (e) => { if (!dragId || dragId === L.id) return; e.preventDefault(); const rc = item.getBoundingClientRect(), above = e.clientY < rc.top + rc.height / 2; item.classList.toggle('drop-above', above); item.classList.toggle('drop-below', !above); },
        ondragleave: () => item.classList.remove('drop-above', 'drop-below'),
        ondrop: (e) => {
          e.preventDefault(); const above = item.classList.contains('drop-above'); item.classList.remove('drop-above', 'drop-below');
          if (!dragId || dragId === L.id) return; checkpoint();
          const arr = tpl().layers, moving = arr.find(l => l.id === dragId), rest = arr.filter(l => l.id !== dragId);
          const idx = rest.findIndex(l => l.id === L.id); rest.splice(above ? idx + 1 : idx, 0, moving); // list is shown top-first
          tpl().layers = rest; dragId = null; changed();
        },
      },
        h('span.ltype', TYPE_GLYPH[L.type] || '?'),
        h('span.lname', { title: L.cond ? `Shown when: ${L.cond}` : '' }, L.name, L.cond ? h('span.muted', '  if…') : null),
        h('button.icon-btn' + (L.locked ? '.on' : ''), { title: L.locked ? 'Unlock' : 'Lock', onclick: (e) => { e.stopPropagation(); checkpoint(); L.locked = !L.locked; changed(); } }, L.locked ? '🔒' : '🔓'),
        h('button.icon-btn' + (L.visible === false ? '.on' : ''), { title: L.visible === false ? 'Show' : 'Hide', onclick: (e) => { e.stopPropagation(); checkpoint(); L.visible = L.visible === false; changed(); } }, L.visible === false ? '◌' : '●'),
      );
      return item;
    }));
  }

  // ---- right: properties --------------------------------------------------------------------
  let geomInputs = {};
  function syncGeom() { const Ls = selLayers(); if (Ls.length !== 1) return; for (const k of ['x', 'y', 'w', 'h', 'rot']) if (geomInputs[k] && document.activeElement !== geomInputs[k]) geomInputs[k].value = Ls[0][k]; }
  function bindMenu(input, { icons = false } = {}) {
    return h('button.icon-btn', {
      title: 'Insert a spreadsheet column', onclick: (e) => {
        const r = e.target.getBoundingClientRect();
        const ins = (s) => { const a = input.selectionStart ?? input.value.length, b = input.selectionEnd ?? a; input.value = input.value.slice(0, a) + s + input.value.slice(b); input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); input.selectionStart = input.selectionEnd = a + s.length; };
        contextMenu(r.left, r.bottom + 4, [
          { title: 'Columns' }, ...app.fields.map(f => ({ label: `{${f}}`, onClick: () => ins(`{${f}}`) })),
          ...(icons ? [{ sep: true }, { title: 'Inline icons' }, ...Object.keys(P().icons).map(k => ({ label: `:${k}:`, onClick: () => ins(`:${k}:`) }))] : []),
        ]);
      },
    }, '{ }');
  }
  function drawProps() {
    geomInputs = {};
    const Ls = selLayers(), box = h('div.props');
    const pf = (label, input, full) => h('label.pf' + (full ? '.full' : ''), h('span', label), input);
    if (Ls.length === 0) {
      const t = tpl();
      const set = (k, v) => edit(() => { t[k] = v; });
      const matchInput = h('input', { value: t.match || '', placeholder: 'e.g. {type} == "Unit"', spellcheck: false, oninput: (e) => { set('match', e.target.value); rowsCache = null; matchMsg.textContent = condError(e.target.value) || ''; drawTemplates(); } });
      const matchMsg = h('span.msg', condError(t.match) || '');
      const inches = h('small.muted');
      const showIn = () => { inches.textContent = `${(t.w / 300).toFixed(2)} × ${(t.h / 300).toFixed(2)} in at 300 DPI · bleed ${(t.bleed / 300).toFixed(3)} in`; };
      showIn();
      const num = (k, label, min = 0) => pf(label, h('input', { type: 'number', min, value: t[k], oninput: (e) => { set(k, Math.max(min, +e.target.value || 0)); showIn(); } }));
      box.append(
        h('h3', 'Template'),
        h('div.pgrid',
          pf('Name', h('input', { value: t.name, oninput: (e) => { set('name', e.target.value); drawTemplates(); } }), true),
          pf('Side', h('select', { onchange: (e) => { set('kind', e.target.value); changed(true); } }, h('option', { value: 'front', selected: t.kind !== 'back' }, 'Front'), h('option', { value: 'back', selected: t.kind === 'back' }, 'Card back')), true),
          t.kind !== 'back' && h('label.pf.full', h('span', 'Used for cards where'), h('div.row', matchInput, bindMenu(matchInput)), matchMsg,
            h('small.muted', 'Leave empty to use this template for every card that no other template claims. Templates are checked from the top of the list.')),
          num('w', 'Width (px)', 50), num('h', 'Height (px)', 50), num('bleed', 'Bleed (px)'), num('radius', 'Corner radius'),
          h('div.pf.full', inches),
        ),
        h('h3', 'Manage'),
        h('div.row.wrap',
          h('button.small', { onclick: () => { const c = deep(t); c.id = uid('T'); c.name = t.name + ' copy'; c.layers.forEach(l => l.id = uid('L')); P().templates.splice(P().templates.indexOf(t) + 1, 0, c); touchQuiet(); switchTemplate(c.id); } }, 'Duplicate'),
          h('button.small', { onclick: () => { const a = P().templates, i = a.indexOf(t); if (i > 0) { [a[i - 1], a[i]] = [a[i], a[i - 1]]; changed(true); } } }, 'Move up'),
          h('button.small', { onclick: () => { const a = P().templates, i = a.indexOf(t); if (i < a.length - 1) { [a[i + 1], a[i]] = [a[i], a[i + 1]]; changed(true); } } }, 'Move down'),
          h('button.small.danger', { onclick: async () => { if (P().templates.length < 2) { toast('A project needs at least one template'); return; } if (await confirmDlg(`Delete the template "${t.name}"?`, 'Delete template', true)) { P().templates.splice(P().templates.indexOf(t), 1); touchQuiet(); switchTemplate(P().templates[0].id); } } }, 'Delete'),
        ),
        h('h3', 'Tips'),
        h('p.muted', 'Pick a tool and drag on the card to draw. Anything that should print to the edge must extend to the red bleed line. Keep text inside the green safe area.'),
        h('p.muted', 'In text, write {column} to pull from the spreadsheet, **bold**, *italic*, and :icon: for an inline icon.'),
      );
    } else if (Ls.length > 1) {
      box.append(h('h3', `${Ls.length} layers selected`), alignBar(true),
        h('div.row.wrap', { style: { marginTop: '10px' } }, h('button.small', { onclick: duplicateSel }, 'Duplicate'), h('button.small.danger', { onclick: deleteSel }, 'Delete')));
    } else {
      const L = Ls[0];
      const num = (k, label, o = {}) => { const inp = h('input', { type: 'number', step: o.step ?? 1, min: o.min, max: o.max, value: L[k] ?? o.def ?? 0, oninput: (e) => edit(() => { const v = parseFloat(e.target.value); L[k] = isNaN(v) ? (o.def ?? 0) : v; }) }); if (o.geom) geomInputs[k] = inp; return pf(label, inp, o.full); };
      const sel = (k, label, opts, full) => pf(label, h('select', { onchange: (e) => edit(() => { let v = e.target.value; if (typeof opts[0][0] === 'number') v = +v; if (typeof opts[0][0] === 'boolean') v = v === 'true'; L[k] = v; drawPropsSoon(); }) }, opts.map(([v, t]) => h('option', { value: v, selected: (L[k] ?? opts[0][0]) === v }, t))), full);
      const chk = (k, label, def = false) => h('label.pf.pcheck', h('input', { type: 'checkbox', checked: L[k] ?? def, onchange: (e) => edit(() => { L[k] = e.target.checked; drawPropsSoon(); }) }), label);
      const color = (k, label) => {
        const txt = h('input', { value: L[k] ?? '', placeholder: 'none', spellcheck: false, oninput: (e) => edit(() => { L[k] = e.target.value.trim(); sync(); }) });
        const pick = h('input', { type: 'color', oninput: (e) => { txt.value = e.target.value; edit(() => { L[k] = e.target.value; }); } });
        const sync = () => { const v = L[k] || ''; if (/^#[0-9a-f]{6}/i.test(v)) pick.value = v.slice(0, 7); };
        sync();
        return h('label.pf.full', h('span', label), h('div.row', pick, txt, bindMenu(txt)));
      };
      const condInput = h('input', { value: L.cond || '', placeholder: 'always', spellcheck: false, oninput: (e) => { edit(() => { L.cond = e.target.value; }); condMsg.textContent = condError(e.target.value) || ''; } });
      const condMsg = h('span.msg', condError(L.cond) || '');
      box.append(
        h('h3', TYPE_GLYPH[L.type] + '  ' + L.name),
        alignBar(false),
        h('div.pgrid',
          num('x', 'X', { geom: true }), num('y', 'Y', { geom: true }), num('w', 'Width', { geom: true, min: 1 }), num('h', 'Height', { geom: true, min: 1 }),
          num('rot', 'Rotation °', { geom: true }), num('opacity', 'Opacity', { step: 0.05, min: 0, max: 1, def: 1 }),
          h('label.pf.full', h('span', 'Show only when'), h('div.row', condInput, bindMenu(condInput)), condMsg),
        ));
      const g = h('div.pgrid');
      if (L.type === 'text') {
        const ta = h('textarea', { rows: 4, value: L.text ?? '', spellcheck: false, oninput: (e) => edit(() => { L.text = e.target.value; }) });
        g.append(
          h('label.pf.full', h('span', 'Text'), ta, h('div.row', bindMenu(ta, { icons: true }), h('small.muted', '**bold**  *italic*  :icon:'))),
          pf('Font', h('select', { onchange: (e) => edit(() => { L.font = e.target.value; }) }, fontFamilies().map(f => h('option', { value: f, selected: L.font === f }, f))), true),
          num('size', 'Size', { min: 4 }), sel('weight', 'Weight', [[400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [900, 'Black']]),
          sel('align', 'Align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]), sel('valign', 'Vertical', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]),
          num('lineHeight', 'Line height', { step: 0.05, min: 0.6, def: 1.2 }), num('letterSpacing', 'Letter spacing', { step: 0.5, def: 0 }),
          chk('italic', 'Italic'), chk('upper', 'ALL CAPS'), chk('wrap', 'Wrap lines', true), chk('shrink', 'Shrink to fit'),
          color('color', 'Color'), color('stroke', 'Outline color'), num('strokeWidth', 'Outline width', { min: 0, def: 0 }), num('iconScale', 'Icon size ×', { step: 0.05, min: 0.3, def: 1 }),
        );
      } else if (L.type === 'image') {
        const src = h('input', { value: L.src ?? '', spellcheck: false, placeholder: 'art/{art}', oninput: (e) => edit(() => { L.src = e.target.value; }) });
        g.append(
          h('label.pf.full', h('span', 'Source'), h('div.row', src, bindMenu(src)), h('small.muted', 'A path in the site such as art/{art}, a web address, or an imported graphic.')),
          h('div.pf.full', h('div.row.wrap',
            h('button.small', { onclick: async () => { const f = await pickFile('image/*'); if (!f) return; const url = await readFile(f, 'dataURL'), id = uid('img_'); P().assets[id] = { name: f.name.replace(/\.[^.]+$/, ''), url }; await loadImage(url); edit(() => { L.src = 'asset:' + id; }); drawProps(); } }, 'Import a graphic…'),
            h('button.small', { onclick: (e) => { const ids = Object.keys(P().assets); const r = e.target.getBoundingClientRect(); contextMenu(r.left, r.bottom + 4, ids.length ? ids.map(id => ({ label: P().assets[id].name, onClick: () => { edit(() => { L.src = 'asset:' + id; }); drawProps(); } })) : [{ label: 'Nothing imported yet', disabled: true }]); } }, 'Choose imported…'))),
          sel('fit', 'Fit', [['cover', 'Fill the box (crop)'], ['contain', 'Fit inside'], ['stretch', 'Stretch']]), num('radius', 'Corner radius', { min: 0, def: 0 }),
          sel('placeholder', 'If the file is missing', [['art', 'Draw placeholder art'], ['none', 'Leave empty']], true),
          (L.placeholder || 'art') === 'art' && color('phColor', 'Placeholder color'),
        );
      } else {
        if (L.type !== 'line') g.append(color('fill', 'Fill'), sel('gradient', 'Gradient', [['none', 'None'], ['v', 'Top to bottom'], ['h', 'Left to right'], ['radial', 'Radial']], true),
          (L.gradient && L.gradient !== 'none') && color('fill2', 'Gradient end color'));
        g.append(color('stroke', L.type === 'line' ? 'Color' : 'Outline color'), num('strokeWidth', L.type === 'line' ? 'Thickness' : 'Outline width', { min: 0, def: 0 }));
        if (L.type === 'rect') g.append(num('radius', 'Corner radius', { min: 0, def: 0 }));
        if (L.type === 'polygon') g.append(num('sides', 'Points / sides', { min: 3, max: 60, def: 6 }), chk('star', 'Star'), L.star && num('inner', 'Star depth', { step: 0.05, min: 0.05, max: 1, def: 0.5 }));
        if (L.type === 'line') g.append(chk('dash', 'Dashed'));
      }
      box.append(h('h3', 'Appearance'), g,
        h('h3', 'Shadow'), h('div.pgrid', color('shadowColor', 'Color'), num('shadowBlur', 'Blur', { min: 0, def: 0 }), num('shadowY', 'Offset down', { def: 0 })),
        h('div.row.wrap', { style: { marginTop: '14px' } }, h('button.small', { onclick: duplicateSel }, 'Duplicate'), h('button.small.danger', { onclick: deleteSel }, 'Delete')));
    }
    fill(right, box);
  }
  let propsT = 0; const drawPropsSoon = () => { clearTimeout(propsT); propsT = setTimeout(drawProps, 0); };
  function alignBar(multi) {
    const b = (label, title, mode) => h('button.small', { title, onclick: () => align(mode) }, label);
    return h('div.align-bar', { title: multi ? 'Align the selected layers to each other' : 'Align to the card' },
      b('⇤', 'Align left', 'l'), b('↔', 'Center horizontally', 'ch'), b('⇥', 'Align right', 'r'), b('⤒', 'Align top', 't'), b('↕', 'Center vertically', 'cv'), b('⤓', 'Align bottom', 'b'),
      multi && b('|||', 'Distribute horizontally', 'dh'), multi && b('☰', 'Distribute vertically', 'dv'));
  }

  // ---- icons, graphics and fonts ------------------------------------------------------------
  function openAssets() {
    const body = h('div');
    const draw = () => {
      const icons = P().icons, assets = P().assets, iconIds = new Set(Object.values(icons));
      fill(body, 
        h('h3', 'Inline icons'), h('p.muted', 'Type :name: in any text to place an icon inline, for example in rules text in the spreadsheet.'),
        h('div.lookup-rows', Object.entries(icons).map(([name, id]) => h('div.row',
          h('img', { src: assets[id]?.url, style: { width: '26px', height: '26px', objectFit: 'contain' } }),
          h('input.grow', { value: name, onchange: (e) => { const n = e.target.value.trim().replace(/[^A-Za-z0-9_-]/g, ''); if (n && n !== name && !icons[n]) { P().icons = Object.fromEntries(Object.entries(icons).map(([k, v]) => [k === name ? n : k, v])); changed(); } draw(); } }),
          h('button.icon-btn', { title: 'Remove', onclick: () => { delete icons[name]; delete assets[id]; changed(); draw(); } }, '✕')))),
        h('button.small', { onclick: async () => { const fs = await pickFile('image/*', true); for (const f of fs) { const id = uid('ico_'), n = f.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]/g, '') || id; assets[id] = { name: n, url: await readFile(f, 'dataURL') }; icons[icons[n] ? n + '_' + id.slice(-3) : n] = id; await loadImage(assets[id].url); } changed(); draw(); } }, 'Add icons…'),
        h('h3', { style: { marginTop: '18px' } }, 'Imported graphics'),
        Object.keys(assets).filter(id => !iconIds.has(id)).length === 0 ? h('p.muted', 'Frames and other graphics you import with the Image tool are listed here.') :
          h('div.lookup-rows', Object.entries(assets).filter(([id]) => !iconIds.has(id)).map(([id, a]) => h('div.row',
            h('img', { src: a.url, style: { width: '34px', height: '34px', objectFit: 'contain', background: '#0006', borderRadius: '4px' } }),
            h('input.grow', { value: a.name, onchange: (e) => { a.name = e.target.value; touchQuiet(); } }),
            h('button.icon-btn', { title: 'Remove', onclick: () => { delete assets[id]; changed(); draw(); } }, '✕')))),
        h('h3', { style: { marginTop: '18px' } }, 'Fonts'), h('p.muted', 'Built in: ' + fontFamilies().filter(f => !P().fonts.some(x => x.family === f)).join(', ') + '.'),
        P().fonts.map((f, i) => h('div.row', { style: { marginBottom: '6px' } }, h('span.grow', { style: { fontFamily: `"${f.family}"`, fontSize: '16px' } }, `${f.family} (${f.weight}${f.style === 'italic' ? ' italic' : ''})`), h('button.icon-btn', { onclick: () => { P().fonts.splice(i, 1); changed(); draw(); } }, '✕'))),
        h('button.small', {
          onclick: async () => {
            const f = await pickFile('.ttf,.otf,.woff,.woff2'); if (!f) return;
            const family = await promptDlg('Import a font', 'Family name', f.name.replace(/\.[^.]+$/, '').replace(/[-_](regular|bold|italic|medium|semibold|black).*$/i, '')); if (!family) return;
            const bold = /bold|black|heavy/i.test(f.name), italic = /italic|oblique/i.test(f.name);
            P().fonts.push({ family, weight: bold ? 700 : 400, style: italic ? 'italic' : 'normal', url: await readFile(f, 'dataURL') });
            await loadProjectFonts(); changed(); draw();
          },
        }, 'Import a font file…'),
      );
    };
    draw();
    modal({ title: 'Icons, graphics and fonts', body, wide: true, buttons: [{ label: 'Done', primary: true }], onClose: () => { drawProps(); invalidate(); } });
  }

  // ---- keyboard --------------------------------------------------------------------------------
  function onKey(e) {
    if (document.querySelector('.modal-back')) return;
    if (e.code === 'Space' && !isTyping(e)) { st.space = e.type === 'keydown'; if (e.type === 'keydown') e.preventDefault(); canvas.style.cursor = st.space ? 'grab' : 'default'; return; }
    if (e.type !== 'keydown' || isTyping(e)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === 'y') { e.preventDefault(); redo(); }
    else if (mod && k === 'c') copySel();
    else if (mod && k === 'x') { copySel(); deleteSel(); }
    else if (mod && k === 'v') { e.preventDefault(); paste(); }
    else if (mod && k === 'd') { e.preventDefault(); duplicateSel(); }
    else if (mod && k === 'a') { e.preventDefault(); select(tpl().layers.filter(l => !l.locked).map(l => l.id)); }
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSel(); }
    else if (k === 'escape') { st.tool = 'select'; select([]); drawToolbar(); }
    else if (k.startsWith('arrow')) { e.preventDefault(); const s = e.shiftKey ? 10 : 1; nudge(k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0, k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0); }
    else if (k === ']') reorderSel(e.shiftKey ? 'front' : 'up');
    else if (k === '[') reorderSel(e.shiftKey ? 'back' : 'down');
    else if (k === '0') fitView();
    else if (!mod) { const t = { v: 'select', r: 'rect', o: 'ellipse', p: 'polygon', l: 'line', t: 'text' }[k]; if (t) { st.tool = t; drawToolbar(); } else if (k === 'i') addImage(); }
  }
  document.addEventListener('keydown', onKey); document.addEventListener('keyup', onKey);
  stage.addEventListener('dragover', (e) => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) e.preventDefault(); });
  stage.addEventListener('drop', (e) => { const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); addImage(f); } });

  const ro = new ResizeObserver(() => invalidate()); ro.observe(stage);
  const off = [
    assetEv.on('load', invalidate),
    app.ev.on('cards', () => { rowsCache = null; drawTemplates(); drawToolbar(); drawLayers(); invalidate(); }),
    app.ev.on('project', (what) => { if (quiet) return; if (!getTemplate(st.tplId)) st.tplId = P().templates[0].id; rowsCache = null; st.sel.clear(); drawTemplates(); drawToolbar(); drawLayers(); drawProps(); invalidate(); }),
  ];
  drawToolbar(); drawTemplates(); drawLayers(); drawProps(); invalidate();
  return { unmount() { document.removeEventListener('keydown', onKey); document.removeEventListener('keyup', onKey); ro.disconnect(); off.forEach(f => f()); cancelAnimationFrame(raf); } };
}
