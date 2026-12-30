// Card definitions for the rules engine: reads rows from the card sheet, and holds the hand-written
// behaviour ("script") for each card that has rules text. Cards without a script are only playable
// in Play vs Bot if they have no text beyond the keywords the engine understands.

import { FOREST, MINISTRY } from './engine.js';

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const field = (row, name) => { if (name in row) return row[name]; const l = name.toLowerCase(); for (const k in row) if (k.toLowerCase() === l) return row[k]; return ''; };
const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };

const KEYWORDS = ['non-wizard', 'infamous', 'wild animal', 'construct', 'unique', 'beckon', 'guardian', 'bloodlust', 'ruthless'];
const ENGINE_KEYWORDS = new Set(['non-wizard', 'infamous', 'wild animal', 'construct', 'unique']);
const TYPES = { 'minor character': 'minor', 'major character': 'major', action: 'action', item: 'item', spell: 'spell', event: 'event' };

const harm = (g, c) => g.power(c) + (g.isMajor(c) ? 3 : 0) + (c.loc >= 0 ? 2 : 0) + (c.isPC ? -2 : 0);
const widowReady = (g, p) => { const w = g.at(FOREST, p); return !!w && w.def.key === 'black widow' && !w.used; };

/** key = card name in lower case */
export const SCRIPTS = {
  // ---- characters --------------------------------------------------------------------------
  'aragog': {
    async onPlay(g, c) {
      const p = g.players[c.ctrl];
      const t = await g.pick(p, 'Aragog: choose an enemy minor character to defeat', g.enemyChars(p).filter(x => g.isMinor(x)).map(x => g.optChar(x, harm(g, x))));
      if (t) await g.defeat(t.char);
    },
  },
  'aragog 2': {
    makesMajor: (g, me, other) => g.isSpider(other),
    async startOfTurn(g, c) {
      const p = g.players[c.ctrl], spiders = g.charsOf(p).filter(x => g.isSpider(x));
      if (spiders.some(s => s !== c)) { for (const s of spiders) { s.mod += 2; g.float('+2 Power', 'power', s); } g.say(p, 'gave each of their spiders +2 power (Aragog 2)'); }
      else g.createToken(p, 'spider');
    },
  },
  'mosag': { duelBonus: (g, c, { loc }) => (loc === FOREST ? 10 : 0) },
  'scaredy cat': {
    async onEnemyEnter(g, me) { g.say(null, 'Scaredy Cat was frightened off'); await g.defeat(me); },
  },
  'black widow': {
    async onEnemyEnter(g, me, entrant) {
      if (me.used) return;
      me.used = true; g.say(null, `Black Widow caught ${g.cname(entrant)}`); await g.defeat(entrant);
    },
  },
  'steelshaper': {
    async onPlay(g, c) {
      const p = g.players[c.ctrl];
      const t = await g.pick(p, 'Steelshaper: give another of your minor characters +2 power', g.charsOf(p).filter(x => x !== c && g.isMinor(x)).map(x => g.optChar(x, g.power(x))));
      if (t) { t.char.mod += 2; g.float('+2 Power', 'power', t.char); g.say(null, `${g.cname(t.char)} gained +2 power`); }
    },
  },
  'rat pack': {
    async onPlay(g) { for (const p of g.players) await g.discardFromHand(p, 'Rat Pack: choose a card to discard'); },
  },
  'the werewolf': { canEnter: (g, c, loc) => loc !== MINISTRY },
  'dunder cheap': { costFor: (g, p, def) => (g.charsOf(p).some(c => c.infamous) ? 0 : def.cost) },
  'sulking slytherin': {
    async afterWin(g, c, { attacking, loser }) { if (attacking) g.gainFame(g.players[loser.ctrl], -1); },
  },
  'crabbe and goyle': { extraQuests: 1 },
  // The main card tab has no Learned_Spells entry for this card; the Mono-Green Duelists deck tab gives it Confringo.
  'daunting duellist': { learned: ['confringo'] },
  'ridgeback dragon': {
    async afterWin(g, c) {
      const p = g.players[c.ctrl];
      c.tapped = false;
      const opts = g.locs.filter(L => L.i !== c.loc && g.chars.some(x => x.loc === L.i && x.ctrl !== p.i) && g.canEnter(c, L.i))
        .map(L => { const e = g.chars.find(x => x.loc === L.i && x.ctrl !== p.i); return g.optLoc(L.i, g.wouldWin(c, e, L.i) ? 5 : -5); });
      const t = await g.pick(p, 'Ridgeback Dragon won: move it to another location that an enemy occupies?', opts, { optional: true, noAuto: true, skipLabel: 'Stay' });
      if (t) { g.say(p, `moved Ridgeback Dragon to ${g.locs[t.loc].name}`); await g.enter(c, t.loc); }
    },
  },

  // ---- actions -------------------------------------------------------------------------------
  'follow the spiders': {
    targets: (g, p) => g.enemyChars(p).filter(x => x.loc < 0 && !x.isPC && g.canEnter(x, FOREST)),
    canPlay(g, p) { return this.targets(g, p).length > 0; },
    ai(g, p) { return widowReady(g, p) ? 60 : -1; },
    async play(g, p) {
      const t = await g.pick(p, 'Follow the Spiders: choose an enemy character in base to move to the Forbidden Forest', this.targets(g, p).map(x => g.optChar(x, harm(g, x))));
      if (t) { g.say(null, `${g.cname(t.char)} was moved to The Forbidden Forest`); await g.enter(t.char, FOREST, { attack: false }); }
    },
  },
  'lycanthropy': {
    targets: (g, p) => g.charsOf(p).filter(x => g.isMinor(x) && !g.isWild(x)),
    canPlay(g, p) { return this.targets(g, p).length > 0; },
    ai() { return 3; },
    async play(g, p) {
      const t = await g.pick(p, 'Lycanthropy: choose one of your minor characters to become a Wild Animal', this.targets(g, p).map(x => g.optChar(x, g.power(x))));
      if (t) { t.char.wild = true; g.float('Wild Animal', 'power', t.char); g.say(null, `${g.cname(t.char)} became a Wild Animal`); }
    },
  },
  'tangled web': {
    targets: (g, p) => g.enemyChars(p).filter(x => x.loc >= 0),
    canPlay(g, p) { return this.targets(g, p).length > 0; },
    ai(g, p) { return this.targets(g, p).some(x => x.loc === FOREST) ? 48 : 6; },
    async play(g, p) {
      const t = await g.pick(p, 'Tangled Web: choose an enemy at a location (−2 power, or defeated if it is at the Forbidden Forest)', this.targets(g, p).map(x => g.optChar(x, (x.loc === FOREST ? 20 : 0) + harm(g, x))));
      if (!t) return;
      if (t.char.loc === FOREST) await g.defeat(t.char); else { t.char.mod -= 2; g.float('−2 Power', 'bad', t.char); g.say(null, `${g.cname(t.char)} lost 2 power`); }
    },
  },
  'gigantify': {
    canPlay: (g, p) => g.charsOf(p).length > 0,
    ai() { return 30; },
    async play(g, p) {
      const t = await g.pick(p, 'Gigantify: choose one of your characters to gain +8 permanent power', g.charsOf(p).map(x => g.optChar(x, x.isPC ? 20 : g.isMajor(x) ? 10 + g.power(x) : g.power(x) / 2)));
      if (t) { t.char.mod += 8; g.float('+8 Power', 'power', t.char); g.say(null, `${g.cname(t.char)} gained +8 power`); }
    },
  },
  'call back': {
    binChars: (p) => p.bin.filter(k => k.def.type === 'minor' || k.def.type === 'major'),
    canPlay(g, p) { return this.binChars(p).length > 0 || g.charsOf(p).some(c => !c.isPC && !c.token); },
    ai(g, p) { return this.binChars(p).some(k => k.def.power >= 5) && g.charsOf(p).some(c => !c.isPC && g.power(c) <= 3) ? 34 : -1; },
    async play(g, p) {
      let n = 0;
      for (; ;) {
        const best = Math.max(0, ...this.binChars(p).map(k => k.def.power).sort((a, b) => b - a).slice(n, n + 1));
        const t = await g.pick(p, `Call Back: sacrifice a character? (${n} sacrificed so far)`, g.charsOf(p).filter(c => !c.isPC).map(c => g.optChar(c, best - g.power(c) - 2 - (c.loc >= 0 ? 3 : 0))), { optional: true, noAuto: true, skipLabel: 'Done' });
        if (!t) break;
        g.say(p, `sacrificed ${g.cname(t.char)}`); g.removeChar(t.char); n++; await g.beat(300);
      }
      for (let i = 0; i < n; i++) {
        const t = await g.pick(p, `Call Back: choose a character from your Bin to put into play (${n - i} left)`, this.binChars(p).map(k => g.optCard(k, k.def.power + k.def.cost / 10)));
        if (!t) break;
        p.bin.splice(p.bin.indexOf(t.card), 1); g.mkChar(t.card, t.card.def, p.i);
        g.say(p, `returned ${t.card.def.name} from the Bin to play`); await g.beat(300);
      }
    },
  },
  'nightshade': {
    // worth playing when +10 turns a losing attack into a winning one for a character that can still move
    helps(g, p, c) {
      if (c.loc >= 0 || c.tapped || c.stun) return false;
      return g.locs.some(L => { const e = g.chars.find(x => x.loc === L.i && x.ctrl !== p.i); if (!e || !g.canEnter(c, L.i)) return false; const a = g.duelStatic(c, true, L.i), d = g.duelStatic(e, false, L.i); return a <= d && a + 10 > d; });
    },
    canPlay: (g, p) => g.charsOf(p).length > 0,
    ai(g, p) { return g.charsOf(p).some(c => this.helps(g, p, c)) ? 46 : -1; },
    async play(g, p) {
      const t = await g.pick(p, 'Nightshade: choose one of your characters to gain +10 duelling power this turn', g.charsOf(p).map(x => g.optChar(x, (this.helps(g, p, x) ? 100 : 0) + g.power(x))));
      if (t) { t.char.temp += 10; g.float('+10 this turn', 'power', t.char); g.say(null, `${g.cname(t.char)} has +10 duelling power this turn`); }
    },
  },

  // ---- spells: wb() says what the spell does in a duel, whether flicked from hand or learned ----------
  'serpentsortia': { wb: () => ({ onOpp: 3 }) },
  'rictusempra': { wb: () => ({ double: true }) },
  'confringo': { wb: ({ attacking }) => ({ bonus: attacking ? 5 : 0 }) },

  // ---- items and events ----------------------------------------------------------------------------------
  "duel lover's curio": {
    onSpellBinned(g, item, p) { if (p.xpReady < p.xp) { g.readyXP(p, 2); g.say(p, "readied 2 XP with Duel Lover's Curio"); } },
  },
  'after school duel': {
    revertToDiscard: true,
    duelBonus: (g, { attacking }) => (attacking ? 10 : 0),
    aiLoc: (g, p, loc) => (g.chars.some(x => x.loc === loc && x.ctrl !== p.i) && !g.at(loc, p) ? 5 : 0),
    ai(g, p) { return g.locs.some(L => this.aiLoc(g, p, L.i) > 0) && g.charsOf(p).some(c => c.loc < 0 && !c.tapped && !c.stun) ? 44 : -1; },
  },
};

/** Build engine card definitions from sheet rows. Returns { byId, byKey, list, missingColumns }. */
export function buildDefs(rows) {
  const byId = new Map(), byKey = new Map(), list = [];
  for (const row of rows) {
    const name = String(field(row, 'Card_Name') || row._name || '').trim(); if (!name) continue;
    const text = String(field(row, 'Text') || ''), key = norm(name);
    const kw = new Set();
    let rest = text.replace(/<italic>[\s\S]*?<\/italic>/gi, ' ').replace(/<italic>[\s\S]*$/i, ' ');
    rest = rest.replace(/<bold>\s*([^<]*?)\s*<\/bold>/gi, (m, inner) => { const k = norm(inner.replace(/[.:]+$/, '')); if (KEYWORDS.includes(k)) { kw.add(k); return ' '; } return m; });
    const vanilla = rest.replace(/[\s.]/g, '') === '';
    const def = {
      id: row._id ?? String(field(row, 'Card_ID')), key, name, typeRaw: String(field(row, 'Type') || ''), type: TYPES[norm(field(row, 'Type'))] || 'other',
      cost: int(field(row, 'Cost')), mastery: int(field(row, 'Mastery')), power: int(field(row, 'Power')), text, faction: String(field(row, 'Faction') || ''),
      subtypes: [field(row, 'Subtype'), field(row, 'Subtype_B')].map(norm).filter(Boolean), kw, vanilla,
      variable: [field(row, 'Cost'), field(row, 'Mastery'), field(row, 'Power')].some(v => /x/i.test(String(v))),
      learnedRaw: String(field(row, 'Learned_Spells') || '').trim(), learned: [], script: SCRIPTS[key] || {}, scripted: key in SCRIPTS, supported: false,
    };
    byId.set(def.id, def); if (!byKey.has(key)) byKey.set(key, def); list.push(def);
  }
  for (const d of list) {
    let learnedOk = true;
    if (d.learnedRaw) {
      const m = /<bold>\s*([^<(]+?)\s*\(/i.exec(d.learnedRaw), sp = m && byKey.get(norm(m[1]));
      if (sp && sp.script.wb) d.learned.push(sp); else learnedOk = false;
    }
    if (!d.learned.length && d.script.learned) for (const k of d.script.learned) { const sp = byKey.get(k); if (sp && sp.script.wb) d.learned.push(sp); else learnedOk = false; }
    const isChar = d.type === 'minor' || d.type === 'major';
    const kwOk = [...d.kw].every(k => ENGINE_KEYWORDS.has(k));
    d.supported = learnedOk && kwOk && (isChar ? (d.scripted || d.vanilla) : d.scripted && d.type !== 'other');
    if (d.variable) d.supported = false; // cost, Mastery or power of "X" needs its own rule
  }
  return { byId, byKey, list };
}

/** Ready-made decks from the playtest sheet, by card name. */
export const STARTER_DECKS = [
  { name: 'Black-Green Spiders', cards: [[3, 'Giant Asp'], [3, 'Aragog 2'], [3, 'Aragog'], [3, 'Mosag'], [3, 'Follow the Spiders'], [3, 'Serpentsortia'], [3, 'Scaredy Cat'], [3, 'Steelshaper'], [2, 'Lycanthropy'], [1, 'Tangled Web'], [1, 'Gigantify'], [3, 'Rat Pack'], [3, 'Black Widow'], [3, 'The Werewolf'], [3, 'Call Back']] },
  { name: 'Mono-Green Duelists', cards: [[3, 'Giant Asp'], [3, 'Aragog 2'], [3, 'Aragog'], [4, 'Mosag'], [3, 'Dunder Cheap'], [2, 'Sulking Slytherin'], [3, 'Crabbe and Goyle'], [3, 'Daunting Duellist'], [2, 'Ridgeback Dragon'], [2, "Duel Lover's Curio"], [3, 'Serpentsortia'], [2, 'Rictusempra'], [3, 'Confringo'], [2, 'Nightshade'], [2, 'After School Duel']] },
];
/** Turn a starter deck into card IDs; `missing` lists names the sheet no longer has. */
export function resolveStarter(deck, defs) {
  const ids = [], missing = [];
  for (const [n, name] of deck.cards) { const d = defs.byKey.get(norm(name)); if (!d) { missing.push(name); continue; } for (let i = 0; i < n; i++) ids.push(d.id); }
  return { ids, missing };
}
