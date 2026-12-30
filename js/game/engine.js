// Four Corners rules engine. No DOM in here: the screen and the bot both talk to it through "agents"
// that answer questions (which action, which target, flick or pass), so it also runs headless in tests.

export const RULES = {
  fameToWin: 12,
  maxXP: 7,
  handSize: 4,
  pcPower: 1,          // starting power of a player character
  tieGoesTo: 'defender',
  maxTurns: 400,       // safety net; a real game ends long before this
};

export const LOCS = [
  { key: 'diagon', name: 'Diagon Alley', color: '#2f55d4', white: { name: 'Shop', text: 'Gain a fame and draw a card.' }, black: { name: 'Vandalize', text: 'Choose an opponent, they discard a card.' } },
  { key: 'forest', name: 'The Forbidden Forest', color: '#2f8a3a', white: { name: 'Explore', text: 'Gain two fame.' }, black: { name: 'Defile', text: 'Earn a Mastery. You may discard a card to earn a second Mastery.' } },
  { key: 'ministry', name: 'The Ministry of Magic', color: '#c9a21e', white: { name: 'Train', text: 'Gain a fame and earn a Mastery.' }, black: { name: 'Infiltrate', text: 'Gain a fame. You may revert a Mastery to gain another fame and draw a card.' } },
  { key: 'hogwarts', name: 'Hogwarts Castle', color: '#cf3030', white: { name: 'Study', text: 'Gain a fame and your player character gains +2 power.' }, black: { name: 'Bully', text: 'Choose an enemy character at a location, repel them.' } },
];
export const FOREST = 1, MINISTRY = 2;

const PC_DEF = { id: null, key: 'player character', name: 'Player Character', type: 'pc', cost: 0, mastery: 0, power: RULES.pcPower, text: '', faction: '', subtypes: ['wizard'], kw: new Set(), learned: [], script: {}, supported: true };

class GameOver extends Error { constructor() { super('game over'); } }

export class Game {
  /** players: [{name, deck:[cardId,…]}], agents: [{choose(req, game, player)}], defs: from buildDefs() */
  constructor({ defs, players, agents, onUpdate, sleep, rand, first }) {
    this.defs = defs; this.agents = agents; this.onUpdate = onUpdate || (() => { }); this.sleep = sleep || null; this.rand = rand || Math.random;
    this.fxq = []; this.fxSrc = null; this.n = 0; this.log = []; this.turn = 0; this.winner = null; this.duel = null; this.phase = 'setup'; this.pending = null; this.aborted = false;
    this.chars = [];
    this.locs = LOCS.map((l, i) => ({ ...l, i, event: null }));
    this.players = players.map((p, i) => ({ i, name: p.name, deck: [], hand: [], bin: [], items: [], fame: 0, xp: 0, xpReady: 0, mastery: 0, pc: null }));
    players.forEach((p, i) => { this.players[i].deck = this.shuffle(p.deck.map(id => this.mkCard(id, i)).filter(Boolean)); });
    this.active = first ?? (this.rand() < 0.5 ? 0 : 1);
  }

  // ---- small helpers -----------------------------------------------------------------
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return a; }
  mkCard(id, owner) { const def = this.defs.byId.get(id); return def ? { uid: 'k' + (++this.n), id, def, owner } : null; }
  mkChar(card, def, ctrl, extra = {}) {
    const c = { uid: 'c' + (++this.n), card, def, owner: card ? card.owner : ctrl, ctrl, loc: -1, tapped: true, stun: false, infamous: def.kw.has('infamous'), mod: 0, temp: 0, spells: [], wild: false, isPC: false, token: false, used: false, ...extra };
    this.chars.push(c); return c;
  }
  say(p, text) { this.log.push({ turn: this.turn, p: p ? p.i : -1, text: p ? `${p.name} ${text}` : text.charAt(0).toUpperCase() + text.slice(1) }); }
  /** Tell the screen about something worth showing (a quest starting, "+1 Fame"). Purely cosmetic. */
  fx(kind, d) { this.fxq.push({ kind, ...d }); if (this.fxq.length > 300) this.fxq.splice(0, 100); }
  float(text, cls, c, p) { this.fx('float', { text, cls, c: c || null, p: p ? p.i : c ? c.ctrl : null }); }
  async beat(ms = 0) { this.onUpdate(this); if (this.sleep && ms) await this.sleep(ms); if (this.aborted) throw new GameOver(); }
  opponents(p) { return this.players.filter(o => o !== p); }
  charsOf(p) { return this.chars.filter(c => c.ctrl === p.i); }
  enemyChars(p) { return this.chars.filter(c => c.ctrl !== p.i); }
  at(loc, p) { return this.chars.find(c => c.loc === loc && c.ctrl === p.i) || null; }
  inPlay(c) { return this.chars.includes(c); }
  cname(c) { if (!c.isPC) return c.def.name; const n = this.players[c.owner].name; return n === 'You' ? 'your player character' : `${n}'s player character`; }
  power(c) { return Math.max(0, (c.def.power || 0) + c.mod); }
  isWizard(c) { return !c.def.kw.has('non-wizard'); }
  isWild(c) { return c.wild || c.def.kw.has('wild animal'); }
  isSpider(c) { return c.def.subtypes.includes('spider') || c.def.key === 'spider'; }
  isMajor(c) { return c.def.type === 'major' || this.chars.some(o => o !== c && o.ctrl === c.ctrl && o.def.script.makesMajor?.(this, o, c)); }
  isMinor(c) { return !c.isPC && !this.isMajor(c); }
  spellDefs(c) { return [...c.def.learned, ...c.spells.map(k => k.def)].filter(d => d.script && d.script.wb); }
  costOf(card, p) { const s = card.def.script; return Math.max(0, s.costFor ? s.costFor(this, p, card.def) : card.def.cost); }
  cardValue(p, card) { return card.def.cost <= p.xp + 1 ? 3 + card.def.cost : 1; }

  optChar(c, score = 0, label) { return { label: label || `${this.cname(c)}${c.loc >= 0 ? ' at ' + this.locs[c.loc].name : ' in base'}`, char: c, score }; }
  optCard(card, score = 0, label) { return { label: label || card.def.name, card, score }; }
  optLoc(i, score = 0, label) { return { label: label || this.locs[i].name, loc: i, score }; }

  // ---- asking the players ----------------------------------------------------------------
  async ask(p, req) {
    this.pending = { p: p.i, req }; this.onUpdate(this);
    const ans = await this.agents[p.i].choose(req, this, p);
    this.pending = null;
    if (this.aborted) throw new GameOver();
    return ans;
  }
  /** Ask a player to choose one option. Returns the option, or null when skipped / nothing to choose. */
  async pick(p, prompt, options, o = {}) {
    options = options.filter(Boolean);
    if (!options.length) return null;
    if (!o.optional && !o.noAuto && options.length === 1) return options[0];
    const i = await this.ask(p, { kind: 'pick', prompt, options, optional: !!o.optional, skipLabel: o.skipLabel || 'Skip', skipScore: o.skipScore ?? 0 });
    if (Number.isInteger(i) && i >= 0 && i < options.length) return options[i];
    return o.optional ? null : options[0];
  }

  // ---- state changes ---------------------------------------------------------------------------
  gainFame(p, n) {
    if (!n) return;
    p.fame = Math.max(0, p.fame + n);
    this.say(p, `${n > 0 ? 'gained' : 'lost'} ${Math.abs(n)} fame (now ${p.fame})`);
    this.float(`${n > 0 ? '+' : '−'}${Math.abs(n)} Fame`, n > 0 ? 'fame' : 'bad', this.fxSrc && this.fxSrc.ctrl === p.i ? this.fxSrc : null, p);
    if (p.fame >= RULES.fameToWin) { this.winner = p.i; this.say(p, `reached ${RULES.fameToWin} fame and won the game`); throw new GameOver(); }
  }
  draw(p, n = 1) { let got = 0; for (let i = 0; i < n; i++) { const k = p.deck.pop(); if (!k) break; p.hand.push(k); got++; } return got; }
  earnMastery(p) { if (p.mastery >= p.xp) return false; p.mastery++; this.say(p, `earned a Mastery (now ${p.mastery})`); this.float('+1 Mastery', 'mast', this.fxSrc && this.fxSrc.ctrl === p.i ? this.fxSrc : null, p); return true; }
  revertMastery(p) { if (p.mastery <= 0) return false; p.mastery--; return true; }
  readyXP(p, n) { p.xpReady = Math.min(p.xp, p.xpReady + n); }
  toBin(card) {
    const p = this.players[card.owner]; p.bin.push(card);
    if (card.def.type === 'spell') for (const it of p.items) it.def.script.onSpellBinned?.(this, it, p);
  }
  async discardFromHand(p, prompt, o = {}) {
    if (!p.hand.length) return null;
    const ch = await this.pick(p, prompt, p.hand.map(k => this.optCard(k, -this.cardValue(p, k))), o);
    if (!ch) return null;
    p.hand.splice(p.hand.indexOf(ch.card), 1); this.toBin(ch.card);
    this.say(p, `discarded ${ch.card.def.name}`);
    return ch.card;
  }
  removeChar(c) {
    const i = this.chars.indexOf(c); if (i < 0) return;
    this.chars.splice(i, 1);
    for (const sp of c.spells) this.toBin(sp); c.spells = [];
    if (c.card && !c.token) this.toBin(c.card);
  }
  async defeat(c) {
    if (!this.inPlay(c)) return;
    this.float(c.isPC ? 'Defeated: stunned' : 'Defeated', 'bad', c); this.fx('hit', { c });
    await this.beat(450);
    if (!this.inPlay(c)) return;
    if (c.isPC) { c.loc = -1; c.tapped = true; c.stun = true; this.say(null, `${this.cname(c)} was defeated and returns to base stunned`); }
    else { this.say(null, `${this.cname(c)} was defeated`); this.removeChar(c); }
    await this.beat(450);
  }
  repel(c) { if (!this.inPlay(c)) return; this.float('Repelled', 'bad', c); c.loc = -1; c.tapped = true; this.say(null, `${this.cname(c)} was repelled to base`); }
  createToken(p, key) {
    const def = this.defs.byKey.get(key); if (!def) return null;
    const c = this.mkChar(null, def, p.i, { token: true, tapped: false });
    this.say(p, `created a ${def.name} token`); return c;
  }
  canEnter(c, loc) {
    const p = this.players[c.ctrl];
    if (this.at(loc, p)) return false;
    return c.def.script.canEnter ? c.def.script.canEnter(this, c, loc) : true;
  }

  // ---- duels -----------------------------------------------------------------------------------
  /** Power a character brings to a duel before any flicks. */
  duelStatic(c, attacking, loc) {
    let v = this.power(c) + c.temp;
    if (c.def.script.duelBonus) v += c.def.script.duelBonus(this, c, { attacking, loc });
    const ev = this.locs[loc] && this.locs[loc].event;
    if (ev && ev.def.script.duelBonus) v += ev.def.script.duelBonus(this, { attacking, loc, c });
    for (const sp of this.spellDefs(c)) v += sp.script.wb({ g: this, me: c, attacking, loc, flick: false }).bonus || 0;
    return v;
  }
  flickable(p) { return p.hand.filter(k => k.def.type === 'spell' && k.def.script.wb && p.mastery >= k.def.mastery); }
  flickPotential(p, c, attacking, loc) {
    const el = this.flickable(p); if (!el.length) return 0;
    const res = el.map(k => k.def.script.wb({ g: this, me: c, attacking, loc, flick: true }));
    const dbl = res.some(r => r.double) || this.spellDefs(c).some(d => d.script.wb({ g: this, me: c, attacking, loc, flick: false }).double);
    return res.reduce((t, r) => t + (r.bonus || 0), 0) * (dbl ? 2 : 1);
  }
  /** Bot's estimate: would `a` beat `d` if it attacked now? */
  wouldWin(a, d, loc = d.loc) {
    let pa = this.duelStatic(a, true, loc); const pd = this.duelStatic(d, false, loc);
    if (this.isWizard(a) && this.isWizard(d)) pa += this.flickPotential(this.players[a.ctrl], a, true, loc);
    return pa > pd;
  }
  duelTotal(s) { return this.duelStatic(s.c, s.att, this.duel.loc) + s.bonus; }

  async fight(a, d) {
    const loc = a.loc, L = this.locs[loc], A = this.players[a.ctrl];
    a.tapped = true;
    this.say(A, `attacked ${this.cname(d)} with ${this.cname(a)} at ${L.name}`);
    const ev = L.event;
    const noInfamy = this.isWild(a) || this.isWild(d) || d.def.kw.has('construct') || (ev && ev.def.script.noInfamy);
    if (!a.infamous && !d.infamous && !noInfamy) { a.infamous = true; this.say(null, `${this.cname(a)} attacked an innocent and is now Infamous`); this.float('Infamous', 'dark', a); }
    const side = (c, att) => ({ c, att, bonus: 0, mult: 1, onOpp: 0, flicks: 0 });
    const D = this.duel = { loc, a: side(a, true), d: side(d, false), wand: this.isWizard(a) && this.isWizard(d), lines: [], result: null };
    for (const s of [D.a, D.d]) for (const sp of this.spellDefs(s.c)) {
      const r = sp.script.wb({ g: this, me: s.c, attacking: s.att, loc, flick: false });
      if (r.double) s.mult = 2; if (r.onOpp) s.onOpp += r.onOpp;
    }
    await this.beat(900);
    if (D.wand) for (let guard = 0; guard < 60; guard++) {
      const pa = this.duelTotal(D.a), pd = this.duelTotal(D.d);
      const s = pa > pd ? D.d : D.a, o = s === D.a ? D.d : D.a, p = this.players[s.c.ctrl];
      const el = this.flickable(p); if (!el.length) break;
      const need = s.att ? pd - pa + 1 : pa - pd;
      const res = el.map(k => k.def.script.wb({ g: this, me: s.c, attacking: s.att, loc, flick: true }));
      const sum = res.reduce((t, r) => t + (r.bonus || 0), 0), canDouble = s.mult === 1 && res.some(r => r.double);
      const worth = sum * (canDouble ? 2 : s.mult) >= need;
      const opts = el.map((k, i) => {
        const r = res[i], gain = (r.bonus || 0) * s.mult;
        const score = !worth ? -1 : (r.double && s.mult === 1 && sum * s.mult < need) ? 100 : gain;
        return this.optCard(k, score, `Flick ${k.def.name}${gain ? ` (+${gain})` : ''}`);
      });
      const ch = await this.pick(p, `Wand battle at ${L.name}: ${this.cname(s.c)} is behind ${s.att ? pa : pd} to ${s.att ? pd : pa}. Flick a spell from your hand?`, opts, { optional: true, skipLabel: 'Pass', noAuto: true });
      if (!ch) { D.lines.push(`${p.name} passed.`); break; }
      const r = ch.card.def.script.wb({ g: this, me: s.c, attacking: s.att, loc, flick: true }), gain = (r.bonus || 0) * s.mult;
      p.hand.splice(p.hand.indexOf(ch.card), 1);
      s.bonus += gain; if (r.onOpp) s.onOpp += r.onOpp * s.mult; if (r.double) s.mult = 2;
      s.flicks++;
      D.lines.push(`${p.name} flicked ${ch.card.def.name}${gain ? ` for +${gain}` : ''}.`);
      this.say(p, `flicked ${ch.card.def.name}${gain ? ` (+${gain} duelling power)` : ''}`);
      if (o.onOpp) { o.bonus += o.onOpp; D.lines.push(`${this.cname(o.c)} gained +${o.onOpp} in response.`); o.onOpp = 0; }
      this.toBin(ch.card);
      await this.beat(800);
    }
    const pa = this.duelTotal(D.a), pd = this.duelTotal(D.d);
    const win = pa > pd ? D.a : D.d, lose = win === D.a ? D.d : D.a;
    D.result = win === D.a ? 'a' : 'd';
    this.say(null, `${this.cname(win.c)} won the ${D.wand ? 'wand battle' : 'fight'} ${Math.max(pa, pd)} to ${Math.min(pa, pd)}${pa === pd ? ' (ties go to the defender)' : ''}`);
    await this.beat(1300);
    this.duel = null;
    await this.defeat(lose.c);
    if (this.inPlay(win.c) && win.c.def.script.afterWin) await win.c.def.script.afterWin(this, win.c, { attacking: win.att, loser: lose.c, loc });
  }

  /** Put a character at a location, run "enters" triggers, then offer the attack. */
  async enter(c, loc, { attack = true } = {}) {
    c.loc = loc;
    await this.beat(450);
    for (const e of this.chars.filter(x => x.loc === loc && x.ctrl !== c.ctrl)) {
      if (!this.inPlay(c) || c.loc !== loc) break;
      if (this.inPlay(e) && e.def.script.onEnemyEnter) await e.def.script.onEnemyEnter(this, e, c);
    }
    if (!attack || !this.inPlay(c) || c.loc !== loc) return;
    const foes = this.chars.filter(x => x.loc === loc && x.ctrl !== c.ctrl);
    if (!foes.length) return;
    const P = this.players[c.ctrl];
    const opts = foes.map(e => this.optChar(e, this.wouldWin(c, e, loc) ? 10 : -10,
      `Attack ${this.cname(e)} (${this.duelStatic(c, true, loc)} vs ${this.duelStatic(e, false, loc)})`));
    const t = await this.pick(P, `${this.cname(c)} arrived at ${this.locs[loc].name}. Attack? This is the only chance.`, opts, { optional: true, skipLabel: "Don't attack", noAuto: true });
    if (t) await this.fight(c, t.char);
  }

  // ---- questing -----------------------------------------------------------------------------------
  async reward(L, c, p) {
    const black = c.infamous, r = black ? L.black : L.white;
    switch (L.key + (black ? ':black' : ':white')) {
      case 'diagon:white': if (this.draw(p, 1)) this.float('+1 Card', 'card', c); this.gainFame(p, 1); break;
      case 'diagon:black': {
        const t = await this.pick(p, 'Vandalize: choose an opponent to discard a card', this.opponents(p).filter(o => o.hand.length).map(o => ({ label: o.name, player: o, score: o.hand.length })));
        if (t) await this.discardFromHand(t.player, 'Vandalize: choose a card to discard');
        break;
      }
      case 'forest:white': this.gainFame(p, 2); break;
      case 'forest:black': {
        this.earnMastery(p);
        if (p.mastery < p.xp && p.hand.length) {
          const wants = p.deck.concat(p.hand).some(k => k.def.mastery > p.mastery);
          const k = await this.discardFromHand(p, 'Defile: discard a card to earn a second Mastery?', { optional: true, noAuto: true, skipLabel: 'No', skipScore: wants ? -3.5 : 100 });
          if (k) this.earnMastery(p);
        }
        break;
      }
      case 'ministry:white': this.earnMastery(p); this.gainFame(p, 1); break;
      case 'ministry:black': {
        let extra = false;
        if (p.mastery > 0) extra = !!(await this.pick(p, 'Infiltrate: revert a Mastery to gain another fame and draw a card?', [{ label: 'Revert a Mastery', score: 5 }], { optional: true, noAuto: true, skipLabel: 'No' }));
        if (extra) { this.revertMastery(p); this.float('−1 Mastery', 'mast', c); if (this.draw(p, 1)) this.float('+1 Card', 'card', c); this.say(p, 'reverted a Mastery'); }
        this.gainFame(p, extra ? 2 : 1);
        break;
      }
      case 'hogwarts:white': p.pc.mod += 2; this.float('+2 Power', 'power', p.pc); this.say(p, `gave their player character +2 power (now ${this.power(p.pc)})`); this.gainFame(p, 1); break;
      case 'hogwarts:black': {
        const t = await this.pick(p, 'Bully: choose an enemy character at a location to repel', this.enemyChars(p).filter(x => x.loc >= 0).map(x => this.optChar(x, this.power(x))));
        if (t) this.repel(t.char);
        break;
      }
    }
  }
  async questAll(p) {
    for (const c of this.charsOf(p).filter(x => x.loc >= 0).sort((a, b) => a.loc - b.loc)) {
      if (!this.inPlay(c) || c.loc < 0) continue;
      const L = this.locs[c.loc], times = 1 + (c.def.script.extraQuests || 0);
      for (let i = 0; i < times; i++) {
        const r = c.infamous ? L.black : L.white;
        this.say(p, `quested at ${L.name} with ${this.cname(c)}: ${r.name}`);
        this.fx('quest', { c, text: r.name }); await this.beat(550);
        this.fxSrc = c; try { await this.reward(L, c, p); } finally { this.fxSrc = null; }
        await this.beat(900);
      }
      if (!this.inPlay(c) || c.loc < 0) continue;
      if (c.isPC || this.isMajor(c)) { c.loc = -1; c.tapped = true; }
      else { this.say(null, `${this.cname(c)} finished its quest and was discarded`); this.removeChar(c); }
      await this.beat(550);
    }
  }

  // ---- a turn ------------------------------------------------------------------------------------------
  legalActions(p) {
    const acts = [];
    for (const card of p.hand) {
      const d = card.def, s = d.script;
      if (!d.supported || this.costOf(card, p) > p.xpReady || p.mastery < d.mastery) continue;
      if (d.type === 'minor' || d.type === 'major') { if (d.kw.has('unique') && this.charsOf(p).some(c => c.def.key === d.key)) continue; }
      else if (d.type === 'action') { if (s.canPlay && !s.canPlay(this, p)) continue; }
      else if (d.type === 'spell') { if (!this.charsOf(p).some(c => this.isWizard(c))) continue; }
      else if (d.type !== 'item' && d.type !== 'event') continue;
      acts.push({ t: 'play', card });
    }
    for (const c of this.charsOf(p)) if (c.loc < 0 && !c.tapped && !c.stun) for (let l = 0; l < this.locs.length; l++) if (this.canEnter(c, l)) acts.push({ t: 'move', c, loc: l });
    if (p.mastery > 0) for (const L of this.locs) if (L.event && L.event.def.script.revertToDiscard) acts.push({ t: 'revertEvent', loc: L.i });
    acts.push({ t: 'end' });
    return acts;
  }
  async perform(p, a) {
    if (a.t === 'move') { this.say(p, `sent ${this.cname(a.c)} to ${this.locs[a.loc].name}`); await this.enter(a.c, a.loc); return; }
    if (a.t === 'revertEvent') {
      const L = this.locs[a.loc]; this.revertMastery(p);
      this.say(p, `reverted a Mastery to discard ${L.event.def.name}`); this.toBin(L.event.card); L.event = null; return;
    }
    const card = a.card, d = card.def, cost = this.costOf(card, p);
    p.xpReady -= cost; p.hand.splice(p.hand.indexOf(card), 1);
    if (d.type === 'minor' || d.type === 'major') {
      const c = this.mkChar(card, d, p.i);
      this.say(p, `played ${d.name} (${cost} XP)`); await this.beat(500);
      if (d.script.onPlay) await d.script.onPlay(this, c);
    } else if (d.type === 'action') {
      this.say(p, `played ${d.name} (${cost} XP)`); this.showing = card; await this.beat(700);
      await d.script.play(this, p, card); this.showing = null; this.toBin(card);
    } else if (d.type === 'item') {
      p.items.push({ uid: card.uid, card, def: d, owner: p.i }); this.say(p, `played ${d.name} (${cost} XP)`);
    } else if (d.type === 'event') {
      this.showing = card;
      const t = await this.pick(p, `${d.name}: choose a location`, this.locs.map(L => this.optLoc(L.i, d.script.aiLoc ? d.script.aiLoc(this, p, L.i) : 0)));
      const L = this.locs[t.loc]; if (L.event) { this.say(null, `${L.event.def.name} was replaced`); this.toBin(L.event.card); }
      L.event = { card, def: d, owner: p.i }; this.say(p, `played ${d.name} at ${L.name} (${cost} XP)`);
    } else if (d.type === 'spell') {
      this.showing = card;
      const t = await this.pick(p, `${d.name}: choose one of your wizards to learn it`, this.charsOf(p).filter(c => this.isWizard(c)).map(c => this.optChar(c, (c.isPC ? 10 : this.isMajor(c) ? 6 : 1) + this.power(c) / 10)));
      t.char.spells.push(card); this.say(p, `attached ${d.name} to ${this.cname(t.char)} (${cost} XP)`);
    }
    this.showing = null;
    await this.beat(350);
  }
  async takeTurn(p) {
    this.turn++; this.active = p.i; this.phase = 'start';
    for (const c of this.chars) { c.used = false; }
    this.say(null, `— Turn ${this.turn}: ${p.name} —`);
    if (this.turn > 1 && this.draw(p, 1)) { this.say(p, 'drew a card'); await this.beat(450); }
    if (p.xp < RULES.maxXP) p.xp++;
    p.xpReady = p.xp;
    for (const c of this.charsOf(p)) { if (c.stun) c.stun = false; else c.tapped = false; }
    await this.beat(500);
    for (const c of this.charsOf(p)) if (this.inPlay(c) && c.def.script.startOfTurn) { await c.def.script.startOfTurn(this, c); await this.beat(400); }
    this.phase = 'quest';
    await this.questAll(p);
    this.phase = 'main';
    for (let guard = 0; guard < 200; guard++) {
      const actions = this.legalActions(p);
      const i = await this.ask(p, { kind: 'main', actions });
      const a = actions[i] || actions[actions.length - 1];
      if (a.t === 'end') break;
      await this.perform(p, a);
    }
    for (const c of this.chars) c.temp = 0;
    this.phase = 'end';
  }

  async run() {
    try {
      for (const p of this.players) { p.pc = this.mkChar(null, PC_DEF, p.i, { isPC: true, tapped: false }); this.draw(p, RULES.handSize); }
      for (const p of this.players) {
        const cheap = p.hand.some(k => k.def.cost <= 2);
        const ch = await this.pick(p, 'Keep this opening hand, or shuffle it back and draw a new one? (One mulligan allowed.)', [{ label: 'Keep', score: cheap ? 1 : 0 }, { label: 'Mulligan', mull: true, score: cheap ? 0 : 1 }], { noAuto: true });
        if (ch.mull) { p.deck.push(...p.hand); p.hand = []; this.shuffle(p.deck); this.draw(p, RULES.handSize); this.say(p, 'took a mulligan'); }
      }
      for (; ;) {
        await this.takeTurn(this.players[this.active]);
        if (this.turn >= RULES.maxTurns) { this.winner = -1; break; }
        this.active = (this.active + 1) % this.players.length;
      }
    } catch (e) { if (!(e instanceof GameOver)) throw e; }
    this.phase = 'over'; this.duel = null; this.pending = null; this.onUpdate(this);
    return this.winner;
  }
  abort() { this.aborted = true; }
}
