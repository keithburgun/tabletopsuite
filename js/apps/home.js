import { app } from '../core/state.js';
import { h } from '../core/util.js';
import { setThumb } from '../core/thumbs.js';
import { usingUpload } from '../core/data.js';

export function mount(view) {
  const root = h('div.home');
  const fan = h('div.fan', { 'aria-hidden': 'true' });
  const draw = () => {
    fan.replaceChildren();
    // one card from each of up to five factions (or the first five cards)
    const picks = []; const seen = new Set();
    for (const r of app.rows) { const f = app.roles.faction ? r[app.roles.faction] : r._id; if (!seen.has(f)) { seen.add(f); picks.push(r); } if (picks.length >= 5) break; }
    while (picks.length < Math.min(5, app.rows.length)) picks.push(app.rows[picks.length]);
    const n = picks.length;
    picks.forEach((r, i) => {
      const img = h('img', { alt: '' });
      img.style.transform = `rotate(${(i - (n - 1) / 2) * 13}deg)`;
      setThumb(img, r._id, 240);
      fan.append(img);
    });
  };
  const status = h('div.home-status');
  const drawStatus = () => {
    const i = app.dataInfo;
    status.replaceChildren(
      i.status === 'error'
        ? h('span.err', 'Card data failed to load: ' + i.error)
        : h('span', h('b', `${app.rows.length} cards`), ` loaded from ${usingUpload() ? 'the uploaded file ' + (i.label || '') : i.origin === 'gsheet' ? 'the Google Sheet' : i.label || 'the data source'}`, i.at ? h('span.muted', ` · pulled ${new Date(i.at).toLocaleString()}`) : null),
      h('span.spacer'),
      h('a.btn', { href: '#/data' }, 'Change the data source'),
    );
  };
  root.append(
    h('div.home-hero',
      h('div',
        h('h1', app.project.name),
        h('p', 'Design the cards, build decks with them, and play them on a shared table. Every card on every screen is drawn from your spreadsheet and your templates, so a change to either shows up everywhere.'),
      ),
      fan),
    h('div.programs',
      h('a.program', { href: '#/designer' }, h('h2', 'Card Designer'), h('p', 'Lay out card templates with shapes, text and graphics, bind them to spreadsheet columns, and export print-ready files.')),
      h('a.program', { href: '#/decks' }, h('h2', 'Deck Builder'), h('p', 'Browse and filter every card in the game. Create, name, duplicate and delete decks.')),
      h('a.program', { href: '#/bot' }, h('h2', 'Play vs Bot'), h('p', 'The real game with the rules enforced, against a simple computer opponent. Good for testing decks alone.')),
      h('a.program', { href: '#/play' }, h('h2', 'Match Player'), h('p', 'A free-form 3D table for two to four players. Create a match, send the link, and play in real time.')),
    ),
    status,
  );
  view.append(root);
  draw(); drawStatus();
  const off = [app.ev.on('cards', () => { draw(); drawStatus(); }), app.ev.on('thumbs-reset', draw), app.ev.on('data-status', drawStatus)];
  return { unmount: () => off.forEach(f => f()) };
}
