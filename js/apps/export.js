// Print export: PNG files with bleed, one-card-per-page PDF, and cut sheets for home printing.

import { app } from '../core/state.js';
import { h, clear, modal, toast, download, fill } from '../core/util.js';
import { templateFor, backTemplate } from '../core/project.js';
import { drawCardCanvasReady } from '../core/render.js';
import { evalCond, condError } from '../core/expr.js';

const loaded = new Map();
export function loadScript(src) {
  if (!loaded.has(src)) loaded.set(src, new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.append(s); }));
  return loaded.get(src);
}
const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').slice(0, 80) || 'card';
const tick = () => new Promise(r => setTimeout(r, 0));
const toBlob = (canvas, type, q) => new Promise(r => canvas.toBlob(r, type, q));

const PAPER = { letter: [8.5, 11, 'US Letter'], a4: [8.268, 11.693, 'A4'], a3: [11.693, 16.535, 'A3'], tabloid: [11, 17, 'Tabloid 11×17'] };

export function openExport({ tpl, row }) {
  const o = { scope: 'template', filter: '', format: 'png', dpi: 300, edge: 'bleed', backs: true, paper: 'letter', gap: false, marks: true, img: 'jpeg', copies: 1, copyField: '' };
  const body = h('div');
  let busy = false, cancel = false;

  function cardsFor() {
    let list = o.scope === 'card' ? (row && row._id ? [row] : []) : o.scope === 'template' ? app.rows.filter(r => templateFor(r) === tpl) : app.rows.slice();
    if (o.scope !== 'card' && o.filter.trim() && !condError(o.filter)) list = list.filter(r => evalCond(o.filter, r));
    const out = [];
    for (const r of list) { const n = o.copyField ? Math.max(0, parseInt(r[o.copyField]) || 0) : Math.max(1, o.copies | 0); for (let i = 0; i < n; i++) out.push(r); }
    return out;
  }

  function draw() {
    const cards = cardsFor(), unique = new Set(cards.map(c => c._id)).size;
    const radio = (key, val, label, hint) => h('label.check', { style: { display: 'flex', margin: '4px 0', alignItems: 'flex-start' } },
      h('input', { type: 'radio', name: key, checked: o[key] === val, style: { marginTop: '2px' }, onchange: () => { o[key] = val; draw(); } }), h('span', label, hint ? h('small.muted', { style: { display: 'block' } }, hint) : null));
    const sel = (key, opts, cast = (v) => v) => h('select', { onchange: (e) => { o[key] = cast(e.target.value); draw(); } }, opts.map(([v, t]) => h('option', { value: v, selected: String(o[key]) === String(v) }, t)));
    const tmplCount = app.rows.filter(r => templateFor(r) === tpl).length;
    const filterErr = condError(o.filter);
    fill(body, 
      h('div.exp-grid',
        h('div',
          h('h3', 'Which cards'),
          radio('scope', 'card', `Only "${row?._name || 'this card'}"`),
          radio('scope', 'template', `Cards that use "${tpl.name}" (${tmplCount})`),
          radio('scope', 'all', `Every card (${app.rows.length})`),
          o.scope !== 'card' && h('label.field', { style: { marginTop: '8px' } }, h('span', 'Only cards where (optional)'),
            h('input', { value: o.filter, placeholder: '{set} == "Core"', spellcheck: false, onchange: (e) => { o.filter = e.target.value; draw(); } }), filterErr && h('small.err', filterErr)),
          h('label.field', h('span', 'Copies of each card'), h('div.row',
            o.copyField ? null : h('input', { type: 'number', min: 1, value: o.copies, style: { width: '70px' }, onchange: (e) => { o.copies = Math.max(1, +e.target.value || 1); draw(); } }),
            sel('copyField', [['', 'Same for every card'], ...app.rawFields.map(f => [f, `From column "${f}"`])]))),
        ),
        h('div',
          h('h3', 'Format'),
          radio('format', 'png', 'PNG image per card, zipped', 'What print-on-demand services ask for.'),
          radio('format', 'pdf1', 'PDF, one card per page', 'Page size is the card plus bleed.'),
          radio('format', 'sheet', 'PDF cut sheets', 'Cards laid out on paper with crop marks, for printing at home.'),
        ),
      ),
      h('h3', { style: { marginTop: '14px' } }, 'Options'),
      h('div.exp-grid',
        h('label.field', h('span', 'Resolution'), sel('dpi', [[300, '300 DPI (print standard)'], [600, '600 DPI'], [150, '150 DPI (proofs)']], Number)),
        o.format === 'png' ? h('label.field', h('span', 'Edges'), sel('edge', [['bleed', 'With bleed, square corners (for printers)'], ['trim', 'Cut size, square corners'], ['round', 'Cut size, rounded transparent corners (digital use)']]))
          : h('label.field', h('span', 'Images inside the PDF'), sel('img', [['jpeg', 'JPEG, high quality (smaller file)'], ['png', 'PNG, lossless (large file)']])),
        o.format === 'sheet' && h('label.field', h('span', 'Paper'), sel('paper', Object.entries(PAPER).map(([k, v]) => [k, v[2]]))),
        o.format === 'sheet' && h('label.field', h('span', 'Spacing'), sel('gap', [['false', 'Cards touch and share cut lines'], ['true', 'Gap between cards, with bleed']], (v) => v === 'true')),
        h('label.check', h('input', { type: 'checkbox', checked: o.backs, disabled: !backTemplate(), onchange: (e) => { o.backs = e.target.checked; } }),
          o.format === 'png' ? 'Include the card back' : o.format === 'pdf1' ? 'Add the card back after each front' : 'Add a page of backs after each sheet (for double-sided printing)'),
        o.format === 'sheet' && h('label.check', h('input', { type: 'checkbox', checked: o.marks, onchange: (e) => { o.marks = e.target.checked; } }), 'Crop marks'),
      ),
      h('p.muted', { style: { marginTop: '12px' } }, `${cards.length} card image${cards.length === 1 ? '' : 's'}${unique !== cards.length ? ` (${unique} different cards)` : ''}. Colors are exported as RGB; printers that need CMYK convert on their side.`,
        cards.length > 240 ? ' Large exports are split into several files.' : ''),
      h('div#exp-progress'),
    );
  }
  draw();

  const m = modal({
    title: 'Export for print', body, wide: true, onClose: () => { cancel = true; },
    buttons: [{ label: 'Close' }, { label: 'Export', primary: true, onClick: () => { run(); return false; } }],
  });

  async function run() {
    if (busy) return;
    const cards = cardsFor();
    if (!cards.length) { toast('No cards match'); return; }
    busy = true; cancel = false;
    const bar = h('i'), label = h('small.muted', 'Starting…');
    const prog = body.querySelector('#exp-progress');
    fill(prog, h('div.progress', { style: { margin: '8px 0 4px' } }, bar), label);
    const step = (i, n, what) => { bar.style.width = (100 * i / n) + '%'; label.textContent = `${what} ${i} of ${n}`; };
    try {
      if (o.format === 'png') await exportPng(cards, step);
      else if (o.format === 'pdf1') await exportPdfSingle(cards, step);
      else await exportSheets(cards, step);
      if (!cancel) { bar.style.width = '100%'; label.textContent = 'Done. Check your downloads.'; toast('Export finished', 'ok'); }
    } catch (e) { console.error(e); label.textContent = 'Export failed: ' + e.message; toast('Export failed: ' + e.message, 'err'); }
    busy = false;
  }

  async function cardCanvas(r, forPdf) {
    const t = templateFor(r) || tpl;
    const edge = forPdf ? 'bleed' : o.edge, b = edge === 'bleed' ? (t.bleed || 0) : 0;
    return { t, canvas: await drawCardCanvasReady(r, { tpl: t, width: Math.round((t.w + 2 * b) * o.dpi / 300), clip: edge === 'bleed' ? 'bleed' : 'trim', round: edge === 'round' }) };
  }
  async function backCanvas(forPdf, clipTrim = false) {
    const t = backTemplate(); if (!t) return null;
    const edge = forPdf ? (clipTrim ? 'trim' : 'bleed') : o.edge, b = edge === 'bleed' ? (t.bleed || 0) : 0;
    return { t, canvas: await drawCardCanvasReady(app.rows[0] || {}, { tpl: t, width: Math.round((t.w + 2 * b) * o.dpi / 300), clip: edge === 'bleed' ? 'bleed' : 'trim', round: edge === 'round' }) };
  }
  const game = () => safeName(app.project.name);

  async function exportPng(cards, step) {
    await loadScript('vendor/jszip.min.js');
    const PART = 200, parts = Math.ceil(cards.length / PART);
    for (let p = 0; p < parts && !cancel; p++) {
      const zip = new JSZip(), slice = cards.slice(p * PART, (p + 1) * PART), seen = new Map();
      for (let i = 0; i < slice.length && !cancel; i++) {
        const r = slice[i]; step(p * PART + i + 1, cards.length, 'Rendering card');
        const { canvas } = await cardCanvas(r, false);
        let base = `${safeName(r._id)}_${safeName(r._name)}`; const k = (seen.get(base) || 0) + 1; seen.set(base, k); if (k > 1) base += `_copy${k}`;
        zip.file(base + '.png', await toBlob(canvas, 'image/png'));
        await tick();
      }
      if (cancel) return;
      if (o.backs && p === 0) { const bk = await backCanvas(false); if (bk) zip.file('_card_back.png', await toBlob(bk.canvas, 'image/png')); }
      download(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${game()}_cards_${o.dpi}dpi${parts > 1 ? `_part${p + 1}of${parts}` : ''}.zip`, 'application/zip');
    }
  }

  const imgData = (canvas) => o.img === 'png' ? [canvas.toDataURL('image/png'), 'PNG'] : [canvas.toDataURL('image/jpeg', 0.94), 'JPEG'];

  async function exportPdfSingle(cards, step) {
    await loadScript('vendor/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf, PART = 150, parts = Math.ceil(cards.length / PART);
    const bk = o.backs ? await backCanvas(true) : null, bkData = bk ? imgData(bk.canvas) : null;
    for (let p = 0; p < parts && !cancel; p++) {
      const slice = cards.slice(p * PART, (p + 1) * PART); let doc = null;
      for (let i = 0; i < slice.length && !cancel; i++) {
        step(p * PART + i + 1, cards.length, 'Rendering card');
        const { t, canvas } = await cardCanvas(slice[i], true);
        const w = (t.w + 2 * t.bleed) / 300, hh = (t.h + 2 * t.bleed) / 300, fmt = [w, hh], orient = w > hh ? 'l' : 'p';
        if (!doc) doc = new jsPDF({ unit: 'in', format: fmt, orientation: orient, compress: true }); else doc.addPage(fmt, orient);
        const [data, type] = imgData(canvas);
        doc.addImage(data, type, 0, 0, w, hh, undefined, 'FAST');
        if (bkData) { const bw = (bk.t.w + 2 * bk.t.bleed) / 300, bh = (bk.t.h + 2 * bk.t.bleed) / 300; doc.addPage([bw, bh], bw > bh ? 'l' : 'p'); doc.addImage(bkData[0], bkData[1], 0, 0, bw, bh, 'back', 'FAST'); }
        await tick();
      }
      if (cancel || !doc) return;
      doc.save(`${game()}_cards${parts > 1 ? `_part${p + 1}of${parts}` : ''}.pdf`);
    }
  }

  async function exportSheets(cards, step) {
    await loadScript('vendor/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf;
    const t0 = templateFor(cards[0]) || tpl, cw = t0.w / 300, ch = t0.h / 300, b = (t0.bleed || 0) / 300, gap = o.gap ? 2 * b : 0, margin = 0.25;
    let [pw, ph] = PAPER[o.paper];
    const fitN = (W, H) => [Math.floor((W - 2 * margin + gap) / (cw + gap)), Math.floor((H - 2 * margin + gap) / (ch + gap))];
    let [cols, rowsN] = fitN(pw, ph); const [c2, r2] = fitN(ph, pw);
    let orient = 'p'; if (c2 * r2 > cols * rowsN) { [pw, ph] = [ph, pw]; cols = c2; rowsN = r2; orient = 'l'; }
    if (cols < 1 || rowsN < 1) throw new Error('The card does not fit on that paper size.');
    const per = cols * rowsN, gridW = cols * cw + (cols - 1) * gap, gridH = rowsN * ch + (rowsN - 1) * gap, ox = (pw - gridW) / 2, oy = (ph - gridH) / 2;
    const pages = Math.ceil(cards.length / per), PART_PAGES = 30, parts = Math.ceil(pages / PART_PAGES);
    const bk = o.backs ? await backCanvas(true, !o.gap) : null, bkData = bk ? imgData(bk.canvas) : null;
    const marks = (doc) => {
      if (!o.marks) return;
      doc.setLineWidth(0.004); doc.setDrawColor(0);
      const len = 0.14, off = o.gap ? b : 0.03;
      for (let c = 0; c < cols; c++) for (const x of [ox + c * (cw + gap), ox + c * (cw + gap) + cw]) { doc.line(x, oy - off - len, x, oy - off); doc.line(x, oy + gridH + off, x, oy + gridH + off + len); }
      for (let r = 0; r < rowsN; r++) for (const y of [oy + r * (ch + gap), oy + r * (ch + gap) + ch]) { doc.line(ox - off - len, y, ox - off, y); doc.line(ox + gridW + off, y, ox + gridW + off + len, y); }
    };
    for (let p = 0; p < parts && !cancel; p++) {
      const doc = new jsPDF({ unit: 'in', format: [pw, ph], orientation: orient, compress: true });
      for (let pg = p * PART_PAGES; pg < Math.min(pages, (p + 1) * PART_PAGES) && !cancel; pg++) {
        if (pg > p * PART_PAGES) doc.addPage([pw, ph], orient);
        const slice = cards.slice(pg * per, (pg + 1) * per);
        for (let i = 0; i < slice.length && !cancel; i++) {
          step(pg * per + i + 1, cards.length, 'Rendering card');
          const t = templateFor(slice[i]) || tpl;
          const canvas = await drawCardCanvasReady(slice[i], { tpl: t, width: Math.round((t.w + (o.gap ? 2 * t.bleed : 0)) * o.dpi / 300), clip: o.gap ? 'bleed' : 'trim', round: false });
          const [data, type] = imgData(canvas), c = i % cols, r = Math.floor(i / cols);
          const x = ox + c * (cw + gap) - (o.gap ? b : 0), y = oy + r * (ch + gap) - (o.gap ? b : 0);
          doc.addImage(data, type, x, y, cw + (o.gap ? 2 * b : 0), ch + (o.gap ? 2 * b : 0), undefined, 'FAST');
          await tick();
        }
        marks(doc);
        if (bkData && !cancel) {
          doc.addPage([pw, ph], orient);
          for (let i = 0; i < slice.length; i++) {
            // mirrored columns so backs line up when the sheet is flipped on its long edge
            const c = cols - 1 - (i % cols), r = Math.floor(i / cols);
            doc.addImage(bkData[0], bkData[1], ox + c * (cw + gap) - (o.gap ? b : 0), oy + r * (ch + gap) - (o.gap ? b : 0), cw + (o.gap ? 2 * b : 0), ch + (o.gap ? 2 * b : 0), 'back', 'FAST');
          }
          marks(doc);
        }
      }
      if (cancel) return;
      doc.save(`${game()}_sheets_${o.paper}${parts > 1 ? `_part${p + 1}of${parts}` : ''}.pdf`);
    }
  }
}
