// Game data: where cards come from, how columns are used, lookup tables, deck rules, and the project file.

import { app } from '../core/state.js';
import { h, clear, toast, pickFile, confirmDlg, promptDlg, debounce, $, fill } from '../core/util.js';
import { touch, exportProjectFile, exportEncryptedFile, importProjectFile, discardLocal, forgetPassword } from '../core/project.js';
import { loadCards, finalize, useUploadedFile, useLiveSource, usingUpload, isGoogleSheet, ROLE_LABELS, fieldStats } from '../core/data.js';
import { setLocalArt, localArtCount, validColor } from '../core/render.js';
import { invalidateThumbs } from '../core/thumbs.js';

export function mount(view) {
  const root = h('div.gd');
  view.append(root);
  const refinalize = debounce(() => finalize(), 250);
  const S = () => app.project.settings;

  function sourceSection() {
    const i = app.dataInfo, src = S().source;
    const url = h('input.grow', { type: 'text', value: src.url, placeholder: 'https://docs.google.com/spreadsheets/d/…  or  data/cards.xlsx', spellcheck: false });
    const save = async () => {
      src.url = url.value.trim(); src.sheets = [];
      touch('settings');
      await useLiveSource();
      toast(app.dataInfo.status === 'ok' ? `Pulled ${app.rows.length} cards` : 'Could not load that source', app.dataInfo.status === 'ok' ? 'ok' : 'err');
    };
    const tabs = (app.sheetNames || []).length > 1 ? h('div', h('p.muted', { style: { margin: '10px 0 6px' } }, 'Tabs to read cards from'),
      h('div.tags', app.sheetNames.map(n => {
        const on = src.sheets.length ? src.sheets.includes(n) : n === app.sheetNames[0];
        return h('span.tag' + (on ? '.on' : ''), {
          onclick: async () => {
            const cur = new Set(src.sheets.length ? src.sheets : [app.sheetNames[0]]);
            if (cur.has(n)) cur.delete(n); else cur.add(n);
            src.sheets = app.sheetNames.filter(x => cur.has(x)); touch('settings'); await loadCards();
          },
        }, n);
      }))) : null;
    return h('section',
      h('h2', 'Card data'),
      h('p.lead', 'Cards are pulled fresh from this source every time the app opens. Paste the link to a Google Sheet shared as "Anyone with the link can view", or the path of a spreadsheet file in the site.'),
      i.status === 'error' && h('div.notice.bad', i.error),
      i.warn && h('div.notice', i.warn),
      (app.dataWarnings || []).map(w => h('div.notice', w)),
      usingUpload() && h('div.notice', h('div.row', h('span.grow', `This browser is using the uploaded file "${i.label || ''}" instead of the live source. Other people still get the live source.`), h('button.small', { onclick: async () => { await useLiveSource(); } }, 'Go back to the live source'))),
      h('div.row', url, h('button.primary', { onclick: save }, 'Save and pull')),
      h('p.muted', { style: { marginTop: '6px' } }, isGoogleSheet(src.url) ? 'Google Sheet link detected.' : 'Reads .xlsx, .xls and .csv.', ` ${app.rows.length} cards, ${app.rawFields.length} columns.`),
      tabs,
      h('div.row.wrap', { style: { marginTop: '12px' } },
        h('button', { onclick: async () => { await loadCards(); toast(app.dataInfo.status === 'ok' ? `Pulled ${app.rows.length} cards` : 'Pull failed', app.dataInfo.status === 'ok' ? 'ok' : 'err'); } }, 'Pull the latest now'),
        h('button', {
          onclick: async () => {
            const f = await pickFile('.xlsx,.xls,.csv,.tsv'); if (!f) return;
            try { await useUploadedFile(f); toast(`Loaded ${app.rows.length} cards from ${f.name}`, 'ok'); } catch (e) { toast('Could not read that file: ' + e.message, 'err'); }
          },
        }, 'Upload a spreadsheet instead…'),
        h('button', {
          title: 'Preview art from a folder on this computer before it is added to the site',
          onclick: () => {
            const inp = h('input', { type: 'file', multiple: true, webkitdirectory: true, style: { display: 'none' } });
            inp.addEventListener('change', () => { const n = setLocalArt([...inp.files]); invalidateThumbs(); toast(`Using ${n} art file${n === 1 ? '' : 's'} from this computer until the page reloads`, 'ok'); inp.remove(); render(); });
            document.body.append(inp); inp.click();
          },
        }, localArtCount() ? `Art folder: ${localArtCount()} files (change…)` : 'Preview an art folder from this computer…'),
      ),
    );
  }

  function columnsSection() {
    const roles = S().roles;
    const roleSel = (role) => h('label.field', h('span', ROLE_LABELS[role]),
      h('select', { onchange: (e) => { if (e.target.value) roles[role] = e.target.value; else delete roles[role]; touch('settings'); finalize(); } },
        h('option', { value: '' }, `Automatic${app.roles[role] && !roles[role] ? ` (${app.roles[role]})` : ''}`),
        app.rawFields.map(f => h('option', { value: f, selected: roles[role] === f }, f))));
    const facets = new Set(S().facets);
    return h('section',
      h('h2', 'Columns'),
      h('p.lead', 'The app needs to know which columns hold a few basics. Everything else in the sheet is available to templates as {column name}.'),
      h('div.grid2', Object.keys(ROLE_LABELS).map(roleSel)),
      h('p.muted', { style: { margin: '8px 0 6px' } }, 'Deck Builder filters. Leave all unselected to pick them automatically.'),
      h('div.tags', app.fields.filter(f => !f.startsWith('_')).map(f => h('span.tag' + (facets.has(f) ? '.on' : ''), {
        onclick: (e) => { if (facets.has(f)) facets.delete(f); else facets.add(f); S().facets = app.fields.filter(x => facets.has(x)); e.target.classList.toggle('on'); touch('settings'); },
      }, f))),
    );
  }

  function lookupSection() {
    const list = h('div');
    const draw = () => {
      clear(list);
      app.project.derived.forEach((d, idx) => {
        const keys = Object.keys(d.map || {});
        list.append(h('div.lookup',
          h('div.row.wrap',
            h('label.field', { style: { margin: 0 } }, h('span', 'New field name'), h('input', { value: d.name, oninput: (e) => { d.name = e.target.value.trim(); touch('settings'); refinalize(); } })),
            h('label.field', { style: { margin: 0 } }, h('span', 'Looks up column'), h('select', { onchange: (e) => { d.source = e.target.value; touch('settings'); finalize(); draw(); } },
              app.rawFields.map(f => h('option', { value: f, selected: String(d.source).toLowerCase() === f.toLowerCase() }, f)))),
            h('label.field', { style: { margin: 0 } }, h('span', 'Otherwise'), h('input', { value: d.fallback ?? '', oninput: (e) => { d.fallback = e.target.value; touch('settings'); refinalize(); } })),
            h('span.spacer'),
            h('button.small', {
              title: 'Add a row for every value found in the column', onclick: () => {
                for (const v of fieldStats(d.source).counts.keys()) if (!(v in d.map)) d.map[v] = d.fallback ?? '';
                touch('settings'); finalize(); draw();
              },
            }, 'Fill from data'),
            h('button.small.danger', { onclick: () => { app.project.derived.splice(idx, 1); touch('settings'); finalize(); draw(); } }, 'Remove'),
          ),
          h('div.lookup-rows', keys.map(k => {
            const sw = h('span.swatch', { style: { background: validColor(d.map[k]) && /^(#|rgb|hsl)/.test(d.map[k]) ? d.map[k] : 'transparent', visibility: /^(#|rgb|hsl)/.test(d.map[k]) ? 'visible' : 'hidden' } });
            return h('div.row',
              h('input', { value: k, title: 'When the column is…', onchange: (e) => { const nk = e.target.value.trim(); if (nk && nk !== k) { d.map = Object.fromEntries(Object.entries(d.map).map(([a, b]) => [a === k ? nk : a, b])); touch('settings'); finalize(); draw(); } } }),
              h('span.muted', '→'),
              h('input.grow', { value: d.map[k], title: '…the new field is', oninput: (e) => { d.map[k] = e.target.value; if (/^(#|rgb|hsl)/.test(d.map[k])) { sw.style.visibility = 'visible'; sw.style.background = d.map[k]; } touch('settings'); refinalize(); } }),
              sw,
              h('button.icon-btn', { title: 'Remove row', onclick: () => { delete d.map[k]; touch('settings'); finalize(); draw(); } }, '✕'));
          })),
          h('button.small', { onclick: async () => { const k = await promptDlg('Add a row', `When "${d.source}" is…`); if (k) { d.map[k.trim()] = d.fallback ?? ''; touch('settings'); finalize(); draw(); } } }, 'Add a row'),
        ));
      });
    };
    draw();
    return h('section',
      h('h2', 'Lookup tables'),
      h('p.lead', 'A lookup table turns a column value into something a template can use: a frame color for each faction, an icon name, an image file. Each table adds a new field you can use like any column, for example {factionColor}.'),
      list,
      h('button', { onclick: () => { app.project.derived.push({ name: 'newField', source: app.rawFields[0] || '', fallback: '', map: {} }); touch('settings'); finalize(); draw(); } }, 'Add a lookup table'),
    );
  }

  function rulesSection() {
    const d = S().deck, t = S().table;
    const num = (obj, key, label, min = 0) => h('label.field', h('span', label), h('input', { type: 'number', min, value: obj[key], onchange: (e) => { obj[key] = Math.max(min, +e.target.value || 0); touch('settings'); } }));
    const limits = Object.entries(d.limits || {}).map(([k, v]) => `${k}=${v}`).join(', ');
    return h('section',
      h('h2', 'Deck rules and table defaults'),
      h('p.lead', 'The Deck Builder shows warnings against these rules but never blocks a deck. The Match Player enforces nothing.'),
      h('div.grid2',
        num(d, 'min', 'Smallest deck'), num(d, 'max', 'Largest deck'), num(d, 'maxCopies', 'Copies of one card', 1),
        h('label.field', h('span', 'Special copy limits use column'), h('select', { onchange: (e) => { d.limitField = e.target.value; touch('settings'); } },
          h('option', { value: '' }, 'None'), app.rawFields.map(f => h('option', { value: f, selected: d.limitField === f }, f)))),
        h('label.field', h('span', 'Special copy limits'), h('input', {
          value: limits, placeholder: 'Legendary=1, Rare=2', onchange: (e) => {
            d.limits = {}; for (const part of e.target.value.split(',')) { const [k, v] = part.split('='); if (k && v && !isNaN(v)) d.limits[k.trim()] = +v; } touch('settings');
          },
        })),
        num(t, 'startingLife', 'Starting life in a match'),
      ),
    );
  }

  function projectSection() {
    const name = h('input', { value: app.project.name, oninput: (e) => { app.project.name = e.target.value || 'Untitled CCG'; touch('settings'); } });
    const ask = async () => { const pw = await promptDlg('Password', 'Password for this project file', '', { type: 'password' }); if (!pw) throw new Error('cancelled'); return { password: pw }; };
    return h('section',
      h('h2', 'Project file'),
      h('p.lead', 'Templates, icons, lookup tables and these settings live in one project file. Your edits are saved in this browser as you work. To publish them for everyone, download the project file and commit it to the root of the site\'s repository.'),
      app.hasLocal ? h('div.notice', 'This browser has changes that are not in the published project file.') : h('p.muted', app.locked ? 'You are on the published, password-protected project.' : 'You are on the published project.'),
      h('label.field', { style: { maxWidth: '320px' } }, h('span', 'Game name'), name),
      h('div.row.wrap',
        h('button.primary', { onclick: () => { exportProjectFile(); toast('Downloaded project.json. Commit it to the repository root to publish.', 'ok'); } }, 'Download project.json'),
        h('button', {
          onclick: async () => {
            const pw = await promptDlg('Password-protect the project', 'Password', '', { type: 'password', okLabel: 'Download', hint: 'Everyone who opens the site will need this password. Commit project.enc.json to the repository root and delete project.json there.' });
            if (!pw) return;
            await exportEncryptedFile(pw); toast('Downloaded project.enc.json', 'ok');
          },
        }, 'Download a password-protected copy…'),
        h('button', {
          onclick: async () => {
            const f = await pickFile('.json'); if (!f) return;
            try { await importProjectFile(f, ask); finalize(); toast('Project loaded', 'ok'); render(); } catch (e) { if (e.message !== 'cancelled') toast('Could not load that project: ' + (e.message || 'wrong password?'), 'err'); }
          },
        }, 'Load a project file…'),
        app.hasLocal && h('button.danger', {
          onclick: async () => { if (await confirmDlg('Throw away the changes saved in this browser and go back to the published project?', 'Discard changes', true)) { await discardLocal(); finalize(); await loadCards(); toast('Back on the published project'); render(); } },
        }, 'Discard my unpublished changes'),
        app.locked && h('button', { onclick: () => { forgetPassword(); toast('Password forgotten on this device'); } }, 'Forget the password on this device'),
      ),
    );
  }

  function netSection() {
    const n = S().net;
    const f = (key, label, ph, type = 'text') => h('label.field', h('span', label), h('input', { type, value: n[key] ?? '', placeholder: ph, onchange: (e) => { n[key] = type === 'number' ? +e.target.value : e.target.value.trim(); touch('settings'); } }));
    return h('section',
      h('h2', 'Online play connection'),
      h('p.lead', 'Matches connect players directly to the host\'s browser. Finding each other uses the free public PeerJS server unless you run your own. If players on strict networks cannot connect, add a TURN relay below.'),
      h('label.field', h('span', 'Public site address (used for invitation links when you host from the desktop app)'), h('input', { type: 'text', value: n.publicUrl ?? '', placeholder: 'https://your-name.github.io/your-repository/', spellcheck: false, onchange: (e) => { n.publicUrl = e.target.value.trim(); touch('settings'); } })),
      h('div.grid2', f('host', 'PeerJS server host', 'default public server'), f('port', 'Port', '443', 'number'), f('path', 'Path', '/')),
      h('label.field', h('span', 'Extra ICE servers (JSON array)'), h('textarea', {
        rows: 2, value: n.iceServers || '', placeholder: '[{"urls":"turn:turn.example.com:3478","username":"user","credential":"pass"}]', spellcheck: false,
        onchange: (e) => { const v = e.target.value.trim(); if (v) { try { JSON.parse(v); } catch { toast('That is not valid JSON', 'err'); return; } } n.iceServers = v; touch('settings'); },
      })),
    );
  }

  function tableSection() {
    const q = h('input', { type: 'search', placeholder: 'Search cards…', style: { width: '260px' } });
    const wrap = h('div.tablewrap');
    const draw = () => {
      const s = q.value.trim().toLowerCase();
      const rows = (s ? app.rows.filter(r => app.rawFields.some(f => String(r[f]).toLowerCase().includes(s))) : app.rows).slice(0, 200);
      fill(wrap, h('table.data',
        h('thead', h('tr', app.fields.map(f => h('th', f)))),
        h('tbody', rows.map(r => h('tr', app.fields.map(f => h('td', { title: r[f] }, r[f])))))));
    };
    q.addEventListener('input', debounce(draw, 150));
    draw();
    return h('section', h('div.row', h('h2.grow', 'Cards'), q), h('p.lead', `Showing up to 200 of ${app.rows.length}. Fields from lookup tables are on the right.`), wrap);
  }

  function render() {
    const y = view.scrollTop;
    fill(root, sourceSection(), columnsSection(), lookupSection(), rulesSection(), projectSection(), netSection(), tableSection());
    view.scrollTop = y;
  }
  render();
  const off = [app.ev.on('cards', () => { if (!root.contains(document.activeElement) || !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) render(); })];
  return { unmount: () => off.forEach(f => f()) };
}
