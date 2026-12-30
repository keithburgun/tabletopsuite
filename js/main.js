import { app } from './core/state.js';
import { h, $, clear, toast, fill } from './core/util.js';
import { initProject, loadBundledFonts, flushSave } from './core/project.js';
import { loadCards, usingUpload } from './core/data.js';
import './core/thumbs.js';

const ROUTES = {
  home: { label: 'Home', load: () => import('./apps/home.js') },
  designer: { label: 'Card Designer', load: () => import('./apps/designer.js') },
  decks: { label: 'Deck Builder', load: () => import('./apps/decks.js') },
  bot: { label: 'Play vs Bot', load: () => import('./apps/arena.js') },
  play: { label: 'Match Player', load: () => import('./apps/play.js') },
  data: { label: 'Game data', load: () => import('./apps/gamedata.js') },
};
let current = null, routeSeq = 0;
window.__app = app; // handy in the browser console

function parseHash() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = hash.split('?');
  return { name: ROUTES[path] ? path : 'home', params: Object.fromEntries(new URLSearchParams(query)) };
}
export function go(name, params) {
  const q = params && Object.keys(params).length ? '?' + new URLSearchParams(params) : '';
  location.hash = '#/' + name + q;
}

async function route() {
  const { name, params } = parseHash();
  const seq = ++routeSeq;
  if (current?.guard && !(await current.guard())) { history.replaceState(null, '', '#/' + current.name); return; }
  current?.unmount?.();
  current = null;
  const view = clear($('#view'));
  view.className = 'view-' + name;
  for (const a of document.querySelectorAll('#topbar nav a')) a.classList.toggle('on', a.dataset.r === name);
  document.title = `${ROUTES[name].label} · ${app.project.name}`;
  try {
    const mod = await ROUTES[name].load();
    if (seq !== routeSeq) return;
    const res = await mod.mount(view, params) || {};
    current = { name, unmount: res.unmount, guard: res.guard };
  } catch (e) {
    console.error(e);
    view.append(h('div.empty', h('h2', 'This page failed to load'), h('p.muted', String(e.message || e))));
  }
}

function dataChip() {
  const i = app.dataInfo, el = $('#data-chip');
  if (!el) return;
  clear(el); el.className = 'chip';
  if (i.status === 'loading') el.append(h('span.dot.busy'), 'Pulling card data…');
  else if (i.status === 'error') { el.classList.add('bad'); el.append(h('span.dot'), 'Card data failed to load'); el.title = i.error; }
  else {
    const where = usingUpload() ? 'uploaded file' : i.origin === 'gsheet' ? 'Google Sheet' : i.origin === 'cache' ? 'saved copy (offline)' : 'spreadsheet';
    if (i.origin === 'cache') el.classList.add('warn');
    el.append(h('span.dot'), `${app.rows.length} cards from ${where}`);
    el.title = i.warn || 'Open Game data';
  }
}
function projectChip() {
  const el = $('#proj-chip'); if (!el) return;
  el.hidden = !app.hasLocal;
}

function buildShell() {
  const bar = clear($('#topbar'));
  bar.append(
    h('a.brand', { href: '#/home' }, h('span.brand-mark', ''), h('span#brand-name', app.project.name)),
    h('nav', ['home', 'designer', 'decks', 'bot', 'play', 'data'].map(r => h('a', { href: '#/' + r, dataset: { r } }, ROUTES[r].label))),
    h('div.bar-right',
      h('a#proj-chip.chip.warn', { href: '#/data', title: 'This browser holds edits that are not in the published project file yet', hidden: true }, h('span.dot'), 'Unpublished changes'),
      h('a#data-chip.chip', { href: '#/data' }),
      h('button.icon-btn', { title: 'Pull the latest card data', onclick: async () => { await loadCards(); toast(app.dataInfo.status === 'ok' ? `Pulled ${app.rows.length} cards` : 'Card data failed to load', app.dataInfo.status === 'ok' ? 'ok' : 'err'); } }, '⟳'),
    ),
  );
  app.ev.on('data-status', dataChip);
  app.ev.on('project', () => { projectChip(); $('#brand-name').textContent = app.project.name; });
  dataChip(); projectChip();
}

function askPassword(wrong) {
  return new Promise(res => {
    const boot = $('#boot');
    const input = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
    const remember = h('input', { type: 'checkbox' });
    const form = h('form.gate', {
      onsubmit: (e) => { e.preventDefault(); if (!input.value) return; fill(boot, h('div.boot-box', h('div.spinner'), h('p', 'Unlocking…'))); res({ password: input.value, remember: remember.checked }); },
    },
      h('h1', 'This game is private'),
      h('p.muted', 'Enter the password you were given to open it.'),
      input,
      wrong && h('p.err', 'That password did not unlock the project. Try again.'),
      h('label.check', remember, 'Remember on this device'),
      h('button.primary', { type: 'submit' }, 'Unlock'));
    fill(boot, form);
    input.focus();
  });
}

async function boot() {
  try {
    await loadBundledFonts();
    await initProject(askPassword);
    buildShell();
    $('#boot-msg') && ($('#boot-msg').textContent = 'Pulling card data…');
    await loadCards();
    $('#boot').remove();
    $('#app').hidden = false;
    window.addEventListener('hashchange', route);
    window.addEventListener('beforeunload', flushSave);
    await route();
  } catch (e) {
    console.error(e);
    fill($('#boot'), h('div.boot-box', h('h2', 'The app could not start'), h('p.muted', String(e.message || e))));
  }
}
boot();
