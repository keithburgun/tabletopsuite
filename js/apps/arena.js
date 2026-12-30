// Play vs Bot: the rules-enforced game on a flat board, against the simple bot.

import { app } from '../core/state.js';
import { h, fill, ls, toast, modal, confirmDlg } from '../core/util.js';
import { setThumb } from '../core/thumbs.js';
import { loadDecks, deckSize, deckCardList } from '../core/decks.js';
import { Game, RULES } from '../game/engine.js';
import { buildDefs, STARTER_DECKS, resolveStarter } from '../game/cards.js';
import { bot } from '../game/bot.js';

export function mount(view) {
  const root = h('div.arena'); view.append(root);
  let G = null, ui = null, defs = buildDefs(app.rows), speed = ls.get('ccg.bot.speed') ?? 1, raf = 0, lastSetup = null;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms * speed));
  let drag = null, suppressClick = false, auto = null, handEl = null; const dragMap = new Map();

  // =============================================================================================
  // Setup
  // =============================================================================================
  function deckChoices() {
    const out = [];
    for (const d of STARTER_DECKS) { const r = resolveStarter(d, defs); out.push({ key: 's:' + d.name, name: d.name, ids: r.ids, note: r.missing.length ? `${r.missing.length} cards missing from the sheet` : '', ok: !r.missing.length && r.ids.length > 0, group: 'Starter decks' }); }
    for (const d of loadDecks()) {
      const ids = deckCardList(d), bad = new Set(ids.filter(id => !defs.byId.get(id)?.supported).map(id => defs.byId.get(id)?.name || id));
      const lost = deckSize(d) - ids.length;
      out.push({ key: 'd:' + d.id, name: d.name, ids, ok: ids.length >= 10 && !bad.size && !lost, group: 'Your decks from the Deck Builder', note: bad.size ? `${bad.size} card${bad.size > 1 ? 's' : ''} not playable here yet` : lost ? `${lost} cards no longer in the sheet` : ids.length < 10 ? 'too few cards' : `${ids.length} cards` });
    }
    return out;
  }
  function showSetup() {
    stopGame();
    defs = buildDefs(app.rows);
    const choices = deckChoices(), usable = choices.filter(c => c.ok), supported = defs.list.filter(d => d.supported);
    const sel = (saved, extra) => h('select', extra, ['Starter decks', 'Your decks from the Deck Builder'].map(gr => {
      const list = choices.filter(c => c.group === gr); return list.length ? h('optgroup', { label: gr }, list.map(c => h('option', { value: c.key, disabled: !c.ok, selected: c.key === saved }, c.name + (c.note && (!c.ok || gr !== 'Starter decks') ? ` (${c.note})` : '')))) : null;
    }));
    const mine = sel(ls.get('ccg.bot.mine') || usable[0]?.key), theirs = sel(ls.get('ccg.bot.theirs') || usable[1]?.key || usable[0]?.key);
    const name = h('input', { type: 'text', maxlength: 20, value: ls.get('ccg.player.name') || '', placeholder: 'You' });
    const first = h('select', h('option', { value: 'random' }, 'Random'), h('option', { value: '0' }, 'You'), h('option', { value: '1' }, 'The bot'));
    const spd = h('select', h('option', { value: '1', selected: speed === 1 }, 'Normal'), h('option', { value: '0.45', selected: speed < 1 }, 'Fast'));
    const start = h('button.primary', { disabled: !usable.length, onclick: () => {
      const a = choices.find(c => c.key === mine.value), b = choices.find(c => c.key === theirs.value);
      if (!a?.ok || !b?.ok) { toast('Pick a playable deck for both sides', 'err'); return; }
      ls.set('ccg.bot.mine', a.key); ls.set('ccg.bot.theirs', b.key); ls.set('ccg.player.name', name.value.trim());
      speed = +spd.value; ls.set('ccg.bot.speed', speed);
      lastSetup = { a, b, name: name.value.trim() || 'You', first: first.value === 'random' ? undefined : +first.value };
      startGame();
    } }, 'Start game');
    fill(root, h('div.lobby', h('div.lobby-box',
      h('h1', 'Play vs Bot'),
      h('p.muted', { style: { fontSize: '15px', maxWidth: '64ch' } }, `The full game with the rules enforced, against a simple bot. First to ${RULES.fameToWin} fame wins.`),
      !usable.length && h('div.notice.bad', 'No playable deck was found. This mode needs the Four Corners card sheet (columns Card_Name, Type, Cost, Mastery, Power, Text).'),
      h('div.lobby-cards',
        h('div.lobby-card', h('h2', 'You'), h('label.field', h('span', 'Your name'), name), h('label.field', h('span', 'Your deck'), mine)),
        h('div.lobby-card', h('h2', 'The bot'), h('label.field', h('span', "Bot's deck"), theirs), h('div.row', h('label.field.grow', h('span', 'Goes first'), first), h('label.field.grow', h('span', 'Speed'), spd)))),
      h('div.row.wrap', start, h('button', { onclick: showRules }, 'Rules in this mode'), h('button', { onclick: () => showCards(supported) }, `Playable cards (${supported.length} of ${defs.list.length})`)),
      h('p.muted', 'Cards whose rules text has not been programmed yet cannot be used here. Decks that contain them are greyed out above.'),
    )));
  }
  function showCards(list) {
    const grid = h('div.search-grid', list.slice().sort((a, b) => a.type.localeCompare(b.type) || a.cost - b.cost || a.name.localeCompare(b.name)).map(d => { const img = h('img', { alt: d.name }); setThumb(img, d.id, 160); return h('div.sc', { style: { cursor: 'default' } }, img, h('small', d.name)); }));
    modal({ title: `Cards playable against the bot (${list.length})`, wide: true, body: h('div', h('p.muted', 'Every card in the two starter decks, plus characters that have no rules text beyond Non-Wizard, Infamous, Wild Animal, Construct or Unique.'), grid), buttons: [{ label: 'Close', primary: true }] });
  }
  function showRules() {
    const li = (...t) => h('li', ...t);
    modal({ title: 'Rules in this mode', wide: true, buttons: [{ label: 'Close', primary: true }], body: h('div.rules',
      h('h3', 'Turn'),
      h('ol', li('Draw a card (the first player skips their first draw).'), li('Gain 1 XP, up to 7. All of your XP readies.'), li('Ready your characters. A stunned character loses its stun token instead of readying.'),
        li('Your characters at locations Quest: the white reward, or the black reward if the character is Infamous. Minor characters are then discarded; major characters and your player character return to base tapped.'),
        li('Play cards and send ready characters from your base to locations, in any order. Then end your turn.')),
      h('h3', 'Cards'),
      h('ul', li('A card needs its XP cost paid, and at least as many Mastery XP as its Mastery number (Mastery is not spent).'), li('Characters enter your base tapped.'), li('Spells are flicked from your hand in a wand battle, or played onto one of your wizards, who then has that spell for good.'),
        li('Items stay in your base. Events go to a location, one per location.'), li('There is no hand limit, and no penalty for an empty deck.')),
      h('h3', 'Locations and fights'),
      h('ul', li('One character per player at each location. Moving does not tap.'), li('When your character arrives where an enemy already is, you may attack once, right then; attacking taps your character.'),
        li('Attacking an innocent character makes yours Infamous (Wild Animals and Constructs are exceptions).'), li('Higher power wins and the loser is discarded. A tie goes to the defender. A defeated player character goes back to base with a stun token.'),
        li('If neither character is a Non-Wizard it is a wand battle: whoever is behind may flick a spell from hand (no XP cost, Mastery number required), back and forth until someone passes.')),
      h('h3', 'Assumptions to confirm'),
      h('ul', li(`Player characters are wizards. (They start with ${RULES.pcPower} power.)`), li('Characters only move from base to a location, never between locations.'), li('A spell attached to a character works in every duel that character fights, without tapping.'),
        li('Repel sends a character to its owner’s base tapped. Call Back does not trigger On Play.')),
    ) });
  }

  // =============================================================================================
  // Game
  // =============================================================================================
  const board = h('div.ar-board'), preview = h('img.ar-preview', { alt: '', hidden: true }), previewInfo = h('div.ar-pinfo'), logEl = h('div.ar-log');
  const side = h('div.ar-side', h('div.ar-pbox', preview, previewInfo), h('div.ar-loghead', 'Game log'), logEl);

  function stopGame() { endDrag(); auto = null; if (G) { G.abort(); G = null; } if (ui) { const u = ui; ui = null; u.res(-1); } cancelAnimationFrame(raf); raf = 0; }
  function startGame() {
    stopGame();
    const s = lastSetup;
    const human = {
      choose: (req) => {
        // A card dropped onto a location or a character has already said what its target is.
        const a = auto; auto = null;
        if (a && req.kind === 'pick') { const i = req.options.findIndex(o => (o.loc != null && o.loc === a.loc) || (o.char && o.char.uid === a.uid)); if (i >= 0) return Promise.resolve(i); }
        return new Promise(res => { ui = { req, res, sel: null }; render(); });
      },
    };
    const botAgent = { choose: async (req, g, p) => { await sleep(req.kind === 'main' ? 600 : 500); return bot.choose(req, g, p); } };
    const g = G = new Game({ defs, players: [{ name: s.name, deck: s.a.ids }, { name: 'Bot', deck: s.b.ids }], agents: [human, botAgent], sleep, first: s.first, onUpdate: () => { if (G === g && !raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); } });
    window.__game = g; // handy in the browser console
    fill(root, board, side); preview.hidden = true; previewInfo.textContent = idleTip;
    g.run().then(w => { if (G === g) { render(); showOver(w); } }).catch(e => { if (G !== g) return; console.error(e); toast('The game hit an error: ' + e.message, 'err'); });
  }
  const answer = (i) => { if (!ui) return; const u = ui; ui = null; u.res(i); render(); };

  function showOver(w) {
    const me = G.players[0], opp = G.players[1];
    modal({
      title: w === 0 ? 'You won' : w === 1 ? 'The bot won' : 'No winner',
      body: h('p', `${me.name} ${me.fame} fame, ${opp.name} ${opp.fame} fame, after ${G.turn} turns.`),
      buttons: [{ label: 'Look at the board' }, { label: 'Change decks', onClick: showSetup }, { label: 'Play again', primary: true, onClick: startGame }],
    });
  }

  // ---- drawing -----------------------------------------------------------------------------------
  const pips = (n, total, cls) => h('span.pips', Array.from({ length: total }, (_, i) => h('i' + (i < n ? '.' + cls : ''))));
  function info(p, mine) {
    const xp = h('span.pips', Array.from({ length: RULES.maxXP }, (_, i) => h('i' + (i < p.xp ? (i < p.mastery ? '.mast' : '.xp') + (i >= p.xpReady ? '.spent' : '') : ''))));
    return h('div.ar-panel' + (mine ? '.mine' : '.theirs') + (G.active === p.i && G.phase !== 'over' ? '.active' : ''),
      h('div.ar-pn-top', h('b.ar-name', p.name), h('span.spacer'), h('span.ar-stat', `Hand ${p.hand.length}`), h('span.ar-stat', `Deck ${p.deck.length}`), h('button.small', { onclick: () => showBin(p) }, `Bin ${p.bin.length}`)),
      h('div.ar-fame', { title: `First to ${RULES.fameToWin} fame wins` }, h('b.fame-num', p.fame), h('div.fame-right', h('span.fame-lbl', `of ${RULES.fameToWin} fame`), h('span.pips.big', Array.from({ length: RULES.fameToWin }, (_, i) => h('i' + (i < p.fame ? '.fame' : '')))))),
      h('div.ar-stat', { title: 'XP: filled = ready, faded = spent, purple = Mastery side' }, 'XP ', xp, h('b', ` ${p.xpReady}/${p.xp}`), h('span.muted', `  Mastery ${p.mastery}`)));
  }
  function showBin(p) {
    modal({ title: `${p.name}: Bin (${p.bin.length})`, wide: true, buttons: [{ label: 'Close', primary: true }], body: p.bin.length ? h('div.search-grid', p.bin.slice().reverse().map(k => { const img = h('img', { alt: k.def.name }); setThumb(img, k.def.id, 160); return h('div.sc', { style: { cursor: 'default' } }, img, h('small', k.def.name)); })) : h('p.muted', 'Empty.') });
  }
  function charTip(c) {
    const bits = [`${G.cname(c)}: power ${G.power(c)}${c.temp ? ` (+${c.temp} duelling power this turn)` : ''}`];
    if (!c.isPC) bits.push(G.isMajor(c) ? 'Major character' : 'Minor character');
    bits.push(G.isWizard(c) ? 'Wizard' : 'Non-Wizard');
    if (c.infamous) bits.push('Infamous'); if (G.isWild(c)) bits.push('Wild Animal'); if (c.stun) bits.push('Stunned'); if (c.tapped) bits.push('Tapped');
    const sp = [...c.def.learned.map(d => d.name), ...c.spells.map(k => k.def.name)]; if (sp.length) bits.push('Spells: ' + sp.join(', '));
    return bits.join(' · ');
  }
  function charEl(c, click) {
    const pwr = G.power(c), base = c.def.power || 0;
    const key = 'char:' + c.uid, lifted = drag && drag.ghost && drag.key === key;
    const el = h('div.gc' + (c.tapped ? '.tapped' : '') + (c.ctrl === 0 ? '.mine' : '.theirs') + (click ? '.can' : '') + (ui && ui.sel === c.uid && !lifted ? '.sel' : '') + (lifted ? '.dragging' : ''),
      { dataset: { cid: c.def.id || '', tip: charTip(c), uid: c.uid, drag: dragMap.has(key) ? key : null }, onclick: click ? (e) => { e.stopPropagation(); click(); } : null });
    if (c.isPC) el.append(h('div.gc-face.pcface', h('b', c.owner === 0 ? 'YOU' : 'BOT'), h('span', 'Player'), h('span', 'character')));
    else { const img = h('img.gc-face', { alt: c.def.name, draggable: false }); setThumb(img, c.def.id, 160); el.append(img); }
    el.append(h('span.gc-pow' + (pwr > base ? '.up' : pwr < base ? '.down' : ''), pwr + (c.temp ? `+${c.temp}` : '')));
    const tags = h('span.gc-tags');
    if (c.infamous) tags.append(h('i.t-inf', { title: 'Infamous: quests for the black reward' }, 'INFAMOUS'));
    if (c.stun) tags.append(h('i.t-stun', 'STUN'));
    if (c.wild) tags.append(h('i.t-wild', 'WILD'));
    if (c.spells.length) tags.append(h('i.t-spell', { title: c.spells.map(k => k.def.name).join(', ') }, c.spells.map(k => k.def.name).join(', ')));
    if (tags.childNodes.length) el.append(tags);
    return el;
  }
  function cardEl(def, cls, click, tip, uid) {
    const img = h('img.gc-face', { alt: def.name, draggable: false }); setThumb(img, def.id, cls.includes('inhand') ? 330 : 160);
    const key = uid ? 'card:' + uid : null, lifted = key && drag && drag.ghost && drag.key === key;
    return h('div.gc' + cls + (click ? '.can' : '') + (lifted ? '.dragging' : ''), { dataset: { cid: def.id, tip: tip || def.name, drag: key && dragMap.has(key) ? key : null }, onclick: click ? (e) => { e.stopPropagation(); click(); } : null }, img);
  }

  function render() {
    if (!G) return;
    const me = G.players[0], opp = G.players[1], req = ui && ui.req, over = G.phase === 'over';
    const clickChar = new Map(), clickCard = new Map(), clickLoc = new Map(), buttons = [];
    let text = '';
    dragMap.clear();
    if (over) text = G.winner === 0 ? 'You won.' : G.winner === 1 ? 'The bot won.' : 'The game ended without a winner.';
    else if (!req) text = G.active === 0 ? (G.phase === 'quest' ? 'Your characters are questing…' : G.pending ? `${opp.name} is deciding…` : '…') : `${opp.name}'s turn (${G.turn})…`;
    else if (req.kind === 'main') {
      const movers = new Map();
      req.actions.forEach((a, i) => {
        if (a.t === 'play') clickCard.set(a.card.uid, () => answer(i));
        else if (a.t === 'move') { if (!movers.has(a.c.uid)) movers.set(a.c.uid, []); movers.get(a.c.uid).push([a.loc, i]); }
        else if (a.t === 'revertEvent') buttons.push(h('button.small', { onclick: () => answer(i) }, `Discard ${G.locs[a.loc].event.def.name} (revert a Mastery)`));
        else if (a.t === 'end') buttons.push(h('button.primary', { onclick: () => answer(i) }, 'End turn'));
      });
      req.actions.forEach((a, i) => { if (a.t === 'play') dragMap.set('card:' + a.card.uid, { kind: 'card', play: i }); });
      for (const [uid, list] of movers) { clickChar.set(uid, () => { ui.sel = ui.sel === uid ? null : uid; render(); }); dragMap.set('char:' + uid, { kind: 'char', moves: new Map(list) }); }
      const lifting = drag && drag.ghost;
      if (ui.sel && movers.has(ui.sel)) { for (const [loc, i] of movers.get(ui.sel)) clickLoc.set(loc, () => answer(i)); text = lifting ? 'Drop it on a glowing location.' : 'Choose a location to send this character to (click it again to cancel).'; }
      else if (lifting) text = 'Drop it on the table to play it. Dropping it on a character or a location chooses that as its target.';
      else text = `Your turn (${G.turn}). ` + (clickCard.size || movers.size ? 'Drag a glowing card from your hand onto the table to play it, or drag a glowing character to a location. Clicking works too.' : 'Nothing more to do.');
    } else {
      text = req.prompt;
      req.options.forEach((o, i) => {
        const go = () => answer(i);
        if (o.char) clickChar.set(o.char.uid, go); else if (o.card && me.hand.includes(o.card)) clickCard.set(o.card.uid, go); else if (o.loc != null) clickLoc.set(o.loc, go);
        buttons.push(h('button.small', { dataset: { cid: (o.card || o.char)?.def.id || '' }, onclick: go }, o.label));
      });
      if (req.optional) buttons.push(h('button.small.primary', { onclick: () => answer(-1) }, req.skipLabel));
    }

    const baseRow = (p) => h('div.ar-row', info(p, p.i === 0), h('div.ar-base' + (p.i === 0 ? '.mine' : '.theirs'),
      h('span.ar-rowlbl', p.i === 0 ? 'Your base' : `${p.name}'s base`),
      G.charsOf(p).filter(c => c.loc < 0).map(c => charEl(c, clickChar.get(c.uid))),
      p.items.map(it => cardEl(it.def, '.item', null, `${it.def.name} (item)`))));
    // shown right to left: Hogwarts Castle first, Diagon Alley last
    const locs = h('div.ar-locs', G.locs.slice().reverse().map(L => {
      const a = G.at(L.i, opp), b = G.at(L.i, me), go = clickLoc.get(L.i);
      return h('div.ar-loc' + (go ? '.target' : ''), { dataset: { loc: L.i }, onclick: go || null },
        h('div.ar-slot.theirs', a ? charEl(a, clickChar.get(a.uid)) : null),
        h('div.ar-loccard', { style: { borderColor: L.color } },
          h('div.ar-locname', { style: { background: L.color } }, L.name),
          h('div.ar-rw.white', h('b', L.white.name + ': '), L.white.text),
          h('div.ar-rw.black', h('b', L.black.name + ': '), L.black.text),
          L.event && h('div.ar-event', { dataset: { cid: L.event.def.id, tip: `${L.event.def.name} (event, played by ${G.players[L.event.owner].name})` } }, 'Event: ', h('b', L.event.def.name))),
        h('div.ar-slot.mine', b ? charEl(b, clickChar.get(b.uid)) : null));
    }));
    let duel = null;
    if (G.duel) {
      const D = G.duel, pa = G.duelTotal(D.a), pd = G.duelTotal(D.d);
      const sideEl = (s, total, lbl) => h('div.du-side' + (D.result && (D.result === 'a') === s.att ? '.won' : D.result ? '.lost' : ''), h('small', lbl), h('div.du-name', G.cname(s.c)), h('div.du-pow', total));
      duel = h('div.ar-duel', h('h3', `${D.wand ? 'Wand battle' : 'Fight'} at ${G.locs[D.loc].name}`),
        h('div.du-row', sideEl(D.a, pa, 'Attacker'), h('span.du-vs', 'vs'), sideEl(D.d, pd, 'Defender')),
        D.lines.map(l => h('div.du-line', l)),
        D.result ? h('div.du-result', `${G.cname(D[D.result].c)} wins${pa === pd ? ' the tie as defender' : ''}.`) : !D.wand ? h('div.du-line.muted', 'A Non-Wizard is involved, so no spells can be flicked.') : null);
    }
    const showing = G.showing ? h('div.ar-showing', cardEl(G.showing.def, '.inhand', null), h('small', `${G.players[G.showing.owner].name} plays ${G.showing.def.name}`)) : null;
    // The hand takes about a fifth of the screen height; cards overlap once they no longer fit side by side.
    const hh = Math.round(Math.max(170, Math.min(260, innerHeight * 0.21))), cw = hh * 5 / 7, n = me.hand.length;
    const step = n > 1 ? Math.min(cw + 10, (Math.max(300, board.clientWidth - 200) - cw) / (n - 1)) : cw;
    board.style.setProperty('--hh', hh + 'px');
    const hand = handEl = h('div.ar-hand', me.hand.map((k, i) => {
      const el = cardEl(k.def, '.inhand', clickCard.get(k.uid), k.def.name + (k.def.supported ? '' : ' (not playable in this mode yet)'), k.uid);
      if (i) el.style.marginLeft = (step - cw) + 'px';
      return el;
    }), !n && h('span.muted', 'Your hand is empty.'));
    board.classList.toggle('is-dragging', !!(drag && drag.ghost));
    board.classList.toggle('drop-play', !!(drag && drag.ghost && drag.info.kind === 'card'));
    fill(board,
      baseRow(opp),
      h('div.ar-mid', locs, duel, showing),
      baseRow(me),
      h('div.ar-prompt' + (req ? '.live' : ''), h('span.ar-ptext', text), h('span.ar-pbtns', buttons)),
      hand);

    fill(logEl, G.log.slice(-250).map(e => h('div' + (e.p === 0 ? '.me' : e.p === 1 ? '.opp' : e.text.startsWith('—') ? '.turn' : ''), e.text)));
    if (stickLog) { logEl.scrollTop = logEl.scrollHeight; stickLog = true; }
  }

  // hover preview
  root.addEventListener('mouseover', (e) => {
    const el = e.target.closest('[data-cid]'); if (!el || !root.contains(el)) return;
    const cid = el.dataset.cid;
    if (cid && app.byId.has(cid)) { if (preview.dataset.cid !== cid || preview.hidden) setThumb(preview, cid, 330); preview.hidden = false; } else preview.hidden = true;
    previewInfo.textContent = el.dataset.tip || '';
  });
  const idleTip = 'Point at a card to see it here.';
  // keep the log pinned to its newest line unless the player has scrolled up to read
  let stickLog = true;
  logEl.addEventListener('scroll', () => { stickLog = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 30; });

  // ---- dragging: hand cards onto the table, characters onto locations -----------------------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function placeGhost() { const d = drag; d.ghost.style.transform = `translate(${d.x - d.fx * d.w}px, ${d.y - d.fy * d.h}px) rotate(${d.tilt.toFixed(2)}deg) scale(1.05)`; }
  function tiltTick() {
    const d = drag; if (!d || !d.ghost) return;
    if (performance.now() - d.last > 45) d.want = 0;       // settle upright when the pointer rests
    d.tilt += (d.want - d.tilt) * 0.2; placeGhost();
    d.raf = requestAnimationFrame(tiltTick);
  }
  function onDragMove(e) {
    const d = drag; if (!d) return;
    d.x = e.clientX; d.y = e.clientY;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 7 || !ui) return;
      const g = d.el.cloneNode(true); g.classList.remove('can', 'sel', 'tapped'); g.classList.add('ar-ghost'); g.style.width = d.w + 'px'; g.style.height = d.h + 'px'; g.style.marginLeft = '0';
      document.body.append(g); d.ghost = g;
      if (d.info.kind === 'char') ui.sel = d.key.slice(5);
      render(); tiltTick();
    }
    d.want = clamp((e.clientX - d.lx) * 1.7, -16, 16); d.lx = e.clientX; d.last = performance.now();
    placeGhost();
  }
  function endDrag() { window.removeEventListener('pointermove', onDragMove); window.removeEventListener('pointerup', onDragEnd); window.removeEventListener('pointercancel', onDragEnd); const d = drag; drag = null; if (d && d.ghost) { cancelAnimationFrame(d.raf); d.ghost.remove(); } return d; }
  function onDragEnd(e) {
    const d = endDrag(); if (!d || !d.ghost) return;        // no ghost: it was a plain click
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 0);
    if (!ui) { render(); return; }
    const under = e.type === 'pointerup' ? document.elementFromPoint(e.clientX, e.clientY) : null;
    const locEl = under && under.closest('[data-loc]'), chEl = under && under.closest('.gc[data-uid]');
    if (d.info.kind === 'char') {
      ui.sel = null;
      const i = locEl ? d.info.moves.get(+locEl.dataset.loc) : undefined;
      if (i !== undefined) answer(i); else render();
    } else {
      const top = handEl ? handEl.getBoundingClientRect().top : innerHeight, b = board.getBoundingClientRect();
      if (under && e.clientY < top - 8 && e.clientX > b.left && e.clientX < b.right) { auto = { loc: locEl ? +locEl.dataset.loc : null, uid: chEl ? chEl.dataset.uid : null }; answer(d.info.play); }
      else render();
    }
  }
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !ui || drag) return;
    const el = e.target.closest('.gc[data-drag]'); if (!el || !dragMap.has(el.dataset.drag)) return;
    const r = el.getBoundingClientRect();
    drag = { key: el.dataset.drag, info: dragMap.get(el.dataset.drag), el, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, lx: e.clientX, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, w: el.offsetWidth, h: el.offsetHeight, ghost: null, tilt: 0, want: 0, last: 0, raf: 0 };
    window.addEventListener('pointermove', onDragMove); window.addEventListener('pointerup', onDragEnd); window.addEventListener('pointercancel', onDragEnd);
  });
  root.addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);

  const onResize = () => { if (G && !drag) render(); };
  window.addEventListener('resize', onResize);
  const off = [app.ev.on('cards', () => { if (!G) showSetup(); }), app.ev.on('thumbs-reset', () => { if (G) render(); }), () => window.removeEventListener('resize', onResize)];
  showSetup();
  return {
    unmount() { stopGame(); off.forEach(f => f()); delete window.__game; },
    guard: async () => !G || G.phase === 'over' || await confirmDlg('Leave this game? It is not saved.', 'Leave'),
  };
}
