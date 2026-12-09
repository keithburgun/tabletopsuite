// The host's authoritative table. No rules are enforced; it only keeps everyone's table identical
// and keeps hidden things hidden (hands, face-down cards, deck order) by never sending them out.

import { shuffleInPlace, uid } from '../core/util.js';

export const TABLE = { w: 126, d: 88 };             // centimetres
export const CARD = { w: 6.35, h: 8.89, t: 0.032 }; // poker card
export const SEAT_COLORS = ['#e2b34d', '#58c4f5', '#6ec78c', '#ee6a8a'];
export const SEAT_ROT = [0, 2, 1, 3];              // quarter turns clockwise so a card faces that seat
const DECK_SPOT = [[TABLE.w / 2 - 11, TABLE.d / 2 - 11], [-(TABLE.w / 2 - 11), -(TABLE.d / 2 - 11)], [-(TABLE.w / 2 - 11), TABLE.d / 2 - 28], [TABLE.w / 2 - 11, -(TABLE.d / 2 - 28)]];
const MAX_CARDS = 1200;

export const seatRot = (seat) => SEAT_ROT[seat] ?? 0;

export class GameHost {
  constructor({ startingLife = 20, saved = null, onChange = null } = {}) {
    this.conns = new Map(); // pid -> {send}
    this.startingLife = startingLife;
    this.onChange = onChange;
    this.s = saved || { players: {}, objs: {}, hands: {}, z: 1, log: [] };
    for (const p of Object.values(this.s.players)) p.online = false;
    for (const o of Object.values(this.s.objs)) o.held = null;
    this.dirty = { objs: new Set(), players: false, hands: new Set(), log: [] };
  }

  // ---- connections ---------------------------------------------------------------
  /** Attach a connection. Returns the player id, or null if refused. */
  join(conn, { clientId, name, spectator }) {
    const s = this.s, pid = String(clientId).slice(0, 40);
    name = String(name || 'Player').trim().slice(0, 24) || 'Player';
    let p = s.players[pid];
    if (!p) {
      const taken = new Set(Object.values(s.players).map(x => x.seat));
      let seat = -1;
      if (!spectator) for (let i = 0; i < 4; i++) if (!taken.has(i)) { seat = i; break; }
      p = s.players[pid] = { id: pid, name, seat, color: seat >= 0 ? SEAT_COLORS[seat] : '#9da3ae', life: this.startingLife, online: true };
      s.hands[pid] = [];
      this.log(pid, seat >= 0 ? 'joined the table' : 'is watching');
    } else { p.name = name; p.online = true; this.log(pid, 'reconnected'); }
    this.conns.get(pid)?.close?.();
    this.conns.set(pid, conn);
    this.dirty.players = true;
    conn.send({ t: 'welcome', you: pid, ...this.fullView(pid) });
    this.flush(pid);
    return pid;
  }
  leave(pid, conn) {
    if (conn && this.conns.get(pid) !== conn) return;
    this.conns.delete(pid);
    const p = this.s.players[pid]; if (!p) return;
    p.online = false; this.dirty.players = true;
    for (const o of Object.values(this.s.objs)) if (o.held === pid) { o.held = null; this.dirty.objs.add(o.id); }
    this.log(pid, 'disconnected');
    this.flush();
  }

  // ---- views -----------------------------------------------------------------------
  viewObj(o) {
    if (o.k !== 'pile') return o;
    const top = o.cards[o.cards.length - 1];
    return { id: o.id, k: 'pile', x: o.x, z: o.z, r: o.r, up: o.up, zi: o.zi, held: o.held || null, n: o.cards.length, top: o.up && top ? top.cid : null, own: top ? top.owner : null, sh: o.shuf || 0 };
  }
  handCounts() { const out = {}; for (const [pid, hnd] of Object.entries(this.s.hands)) out[pid] = hnd.length; return out; }
  fullView(pid) {
    const objs = {}; for (const o of Object.values(this.s.objs)) objs[o.id] = this.viewObj(o);
    return { players: this.s.players, objs, hands: this.handCounts(), hand: (this.s.hands[pid] || []).map(c => ({ iid: c.iid, cid: c.cid })), log: this.s.log.slice(-60) };
  }
  flush(skipWelcomeFor) {
    const d = this.dirty;
    if (!d.objs.size && !d.players && !d.hands.size && !d.log.length) return;
    const base = {};
    if (d.objs.size) { base.objs = {}; for (const id of d.objs) { const o = this.s.objs[id]; base.objs[id] = o ? this.viewObj(o) : null; } }
    if (d.players) base.players = this.s.players;
    if (d.hands.size) base.hands = this.handCounts();
    if (d.log.length) base.log = d.log;
    for (const [pid, conn] of this.conns) {
      if (pid === skipWelcomeFor) continue;
      const msg = { t: 'patch', ...base };
      if (d.hands.has(pid)) msg.hand = this.s.hands[pid].map(c => ({ iid: c.iid, cid: c.cid }));
      try { conn.send(msg); } catch (e) { console.warn('send failed', e); }
    }
    this.dirty = { objs: new Set(), players: false, hands: new Set(), log: [] };
    this.onChange?.();
  }
  log(pid, text, chat = false) {
    const e = { at: Date.now(), pid, text, chat };
    this.s.log.push(e); if (this.s.log.length > 300) this.s.log.splice(0, 100);
    this.dirty.log.push(e);
  }

  // ---- helpers -------------------------------------------------------------------------
  touch(o) { this.dirty.objs.add(o.id); }
  raise(o) { o.zi = ++this.s.z; }
  clampPos(o) { o.x = Math.max(-TABLE.w / 2 + 2, Math.min(TABLE.w / 2 - 2, +o.x || 0)); o.z = Math.max(-TABLE.d / 2 + 2, Math.min(TABLE.d / 2 - 2, +o.z || 0)); }
  newPile(cards, x, z, { up = false, r = 0, id = null } = {}) {
    id = (typeof id === 'string' && /^[\w-]{4,24}$/.test(id) && !this.s.objs[id]) ? id : uid('o');
    const o = { id, k: 'pile', x, z, r: ((r % 4) + 4) % 4, up, zi: ++this.s.z, held: null, cards };
    this.clampPos(o); this.s.objs[id] = o; this.touch(o); return o;
  }
  remove(o) { delete this.s.objs[o.id]; this.dirty.objs.add(o.id); }
  cardCount() { let n = 0; for (const o of Object.values(this.s.objs)) if (o.k === 'pile') n += o.cards.length; for (const hnd of Object.values(this.s.hands)) n += hnd.length; return n; }
  describe(o) { return o.cards.length > 1 ? `a pile of ${o.cards.length}` : 'a card'; }

  // ---- actions ---------------------------------------------------------------------------
  handle(pid, m) {
    const s = this.s, p = s.players[pid];
    if (!p || !m || typeof m.a !== 'string') return;
    if (m.a === 'ping') return;
    if (m.a === 'chat') { const text = String(m.text || '').slice(0, 300).trim(); if (text) { this.log(pid, text, true); this.flush(); } return; }
    if (p.seat < 0) return; // spectators only watch and chat
    const o = m.id != null ? s.objs[m.id] : null;
    const pile = o && o.k === 'pile' ? o : null;
    const hand = s.hands[pid];
    const free = (x) => x && (!x.held || x.held === pid);

    switch (m.a) {
      case 'drag': {
        if (!free(o)) return;
        if (o.held !== pid) { o.held = pid; this.raise(o); this.touch(o); }
        o.x = +m.x || 0; o.z = +m.z || 0; this.clampPos(o);
        for (const [id, c] of this.conns) if (id !== pid) c.send({ t: 'drag', id: o.id, x: o.x, z: o.z });
        break;
      }
      case 'take': { // lift the top card off a pile as a new object
        if (!pile || !free(pile) || pile.cards.length < 2) return;
        const card = pile.cards.pop(); this.touch(pile);
        const np = this.newPile([card], +m.x || pile.x, +m.z || pile.z, { up: pile.up, r: pile.r, id: m.newId });
        np.held = pid;
        break;
      }
      case 'drop': {
        if (!free(o)) return;
        o.held = null; o.x = +m.x || 0; o.z = +m.z || 0; this.clampPos(o); this.raise(o); this.touch(o);
        const target = m.onto != null ? s.objs[m.onto] : null;
        if (pile && target && target.k === 'pile' && target !== pile && !target.held) {
          target.cards.push(...pile.cards); this.raise(target); this.touch(target); this.remove(pile);
          if (target.cards.length > 2) this.log(pid, `put ${this.describe(pile)} on a pile (now ${target.cards.length})`);
        }
        break;
      }
      case 'toHand': {
        if (!pile || !free(pile)) return;
        hand.push(...pile.cards); this.dirty.hands.add(pid); this.remove(pile);
        this.log(pid, pile.cards.length > 1 ? `took ${pile.cards.length} cards into hand` : 'took a card into hand');
        break;
      }
      case 'play': { // from hand to the table
        const i = hand.findIndex(c => c.iid === m.iid); if (i < 0) return;
        const [card] = hand.splice(i, 1); this.dirty.hands.add(pid);
        const target = m.onto != null ? s.objs[m.onto] : null;
        if (target && target.k === 'pile' && !target.held) { target.cards.push(card); this.raise(target); this.touch(target); this.log(pid, 'put a card from hand onto a pile'); }
        else { this.newPile([card], +m.x || 0, +m.z || 0, { up: m.up !== false, r: seatRot(p.seat), id: m.newId }); this.log(pid, m.up !== false ? 'played a card' : 'played a card face down'); }
        break;
      }
      case 'handMove': {
        const i = hand.findIndex(c => c.iid === m.iid); if (i < 0) return;
        const [card] = hand.splice(i, 1); hand.splice(Math.max(0, Math.min(hand.length, m.to | 0)), 0, card); this.dirty.hands.add(pid);
        break;
      }
      case 'flip': {
        if (!pile || !free(pile)) return;
        pile.up = !pile.up; pile.cards.reverse(); this.raise(pile); this.touch(pile);
        this.log(pid, `flipped ${this.describe(pile)} face ${pile.up ? 'up' : 'down'}`);
        break;
      }
      case 'rot': { if (!o || !free(o) || o.k !== 'pile') return; o.r = (((o.r + (m.d > 0 ? 1 : -1)) % 4) + 4) % 4; this.touch(o); break; }
      case 'setRot': { if (!pile || !free(pile)) return; pile.r = ((m.r | 0) % 4 + 4) % 4; this.touch(pile); break; }
      case 'shuffle': {
        if (!pile || !free(pile) || pile.cards.length < 2) return;
        shuffleInPlace(pile.cards); pile.shuf = (pile.shuf || 0) + 1; this.touch(pile);
        this.log(pid, `shuffled a pile of ${pile.cards.length}`);
        break;
      }
      case 'draw': {
        if (!pile || !free(pile)) return;
        const n = Math.max(1, Math.min(pile.cards.length, m.n | 0 || 1));
        for (let i = 0; i < n; i++) hand.push(pile.cards.pop());
        this.dirty.hands.add(pid);
        if (pile.cards.length) this.touch(pile); else this.remove(pile);
        this.log(pid, `drew ${n === 1 ? 'a card' : n + ' cards'}`);
        break;
      }
      case 'deal': {
        if (!pile || !free(pile)) return;
        const n = Math.max(1, Math.min(20, m.n | 0 || 1)), seated = Object.values(s.players).filter(x => x.seat >= 0).sort((a, b) => a.seat - b.seat);
        for (let i = 0; i < n; i++) for (const pl of seated) { if (!pile.cards.length) break; s.hands[pl.id].push(pile.cards.pop()); this.dirty.hands.add(pl.id); }
        if (pile.cards.length) this.touch(pile); else this.remove(pile);
        this.log(pid, `dealt ${n} to each player`);
        break;
      }
      case 'search': {
        if (!pile || !free(pile)) return;
        this.conns.get(pid)?.send({ t: 'priv', kind: 'search', id: pile.id, cards: pile.cards.slice().reverse().map(c => ({ iid: c.iid, cid: c.cid })) });
        this.log(pid, `is looking through a pile of ${pile.cards.length}`);
        break;
      }
      case 'peek': {
        if (!pile || !free(pile) || !pile.cards.length) return;
        const top = pile.cards[pile.cards.length - 1];
        this.conns.get(pid)?.send({ t: 'priv', kind: 'peek', id: pile.id, cid: top.cid });
        if (!pile.up) this.log(pid, `peeked at ${pile.cards.length > 1 ? 'the top card of a pile' : 'a face-down card'}`);
        break;
      }
      case 'pull': { // take one specific card out of a pile (after searching it)
        if (!pile || !free(pile)) return;
        const i = pile.cards.findIndex(c => c.iid === m.iid); if (i < 0) return;
        const [card] = pile.cards.splice(i, 1);
        if (m.to === 'table') this.newPile([card], pile.x + (pile.r % 2 ? 0 : -8), pile.z + (pile.r % 2 ? -8 : 0), { up: true, r: pile.r });
        else { hand.push(card); this.dirty.hands.add(pid); }
        if (pile.cards.length) this.touch(pile); else this.remove(pile);
        this.log(pid, `took a card out of a pile ${m.to === 'table' ? 'onto the table' : 'into hand'}`);
        break;
      }
      case 'del': { if (!free(o)) return; this.remove(o); this.log(pid, `removed ${o.k === 'pile' ? this.describe(o) : o.k === 'die' ? 'a die' : 'a counter'} from the table`); break; }
      case 'clone': {
        if (!pile || pile.cards.length !== 1 || this.cardCount() >= MAX_CARDS) return;
        const c = pile.cards[0]; this.newPile([{ iid: uid('c'), cid: c.cid, owner: null }], pile.x + 2.5, pile.z + 2.5, { up: pile.up, r: pile.r });
        this.log(pid, 'copied a card'); break;
      }
      case 'spawn': {
        if (Object.keys(s.objs).length > 600) return;
        const x = +m.x || 0, z = +m.z || 0;
        if (m.kind === 'die') { const sides = [4, 6, 8, 10, 12, 20].includes(m.sides) ? m.sides : 6; const d = { id: uid('o'), k: 'die', x, z, zi: ++s.z, held: null, sides, v: sides, roll: 0 }; this.clampPos(d); s.objs[d.id] = d; this.touch(d); this.log(pid, `added a d${sides}`); }
        else if (m.kind === 'counter') { const c = { id: uid('o'), k: 'counter', x, z, zi: ++s.z, held: null, v: m.v | 0, color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : p.color }; this.clampPos(c); s.objs[c.id] = c; this.touch(c); this.log(pid, 'added a counter'); }
        else if (m.kind === 'card' && typeof m.cid === 'string' && this.cardCount() < MAX_CARDS) { this.newPile([{ iid: uid('c'), cid: m.cid.slice(0, 80), owner: null }], x, z, { up: true, r: seatRot(p.seat) }); this.log(pid, 'put a card from the collection on the table'); }
        break;
      }
      case 'roll': {
        if (!o || o.k !== 'die' || !free(o)) return;
        const r = new Uint32Array(1); crypto.getRandomValues(r);
        o.v = 1 + r[0] % o.sides; o.roll = (o.roll || 0) + 1; this.touch(o);
        this.log(pid, `rolled a d${o.sides}: ${o.v}`);
        break;
      }
      case 'setv': { if (!o || o.k !== 'counter' || !free(o)) return; o.v = Math.max(-999, Math.min(9999, m.v | 0)); this.touch(o); break; }
      case 'setColor': { if (!o || o.k !== 'counter' || !/^#[0-9a-f]{6}$/i.test(m.color)) return; o.color = m.color; this.touch(o); break; }
      case 'life': {
        const t = s.players[m.pid]; if (!t || t.seat < 0) return;
        t.life = Math.max(-999, Math.min(9999, m.v | 0)); this.dirty.players = true;
        clearTimeout(this._lifeT?.[m.pid]); (this._lifeT = this._lifeT || {})[m.pid] = setTimeout(() => { this.log(pid, `set ${t.id === pid ? 'their' : t.name + "'s"} life to ${t.life}`); this.flush(); }, 1200);
        break;
      }
      case 'loadDeck': {
        const ids = Array.isArray(m.cards) ? m.cards.filter(c => typeof c === 'string').slice(0, 300) : [];
        if (!ids.length || this.cardCount() + ids.length > MAX_CARDS) return;
        const cards = shuffleInPlace(ids.map(cid => ({ iid: uid('c'), cid: cid.slice(0, 80), owner: pid })));
        const mine = Object.values(s.objs).filter(x => x.k === 'pile' && x.cards.some(c => c.owner === pid)).length;
        const [dx, dz] = DECK_SPOT[p.seat], side = p.seat < 2 ? [(p.seat === 0 ? -1 : 1) * 9 * mine, 0] : [0, (p.seat === 2 ? -1 : 1) * 9 * mine];
        this.newPile(cards, dx + side[0], dz + side[1], { up: false, r: seatRot(p.seat) });
        this.log(pid, `brought the deck "${String(m.name || 'Deck').slice(0, 60)}" (${cards.length} cards), shuffled`);
        break;
      }
      case 'straighten': {
        for (const x of Object.values(s.objs)) if (x.k === 'pile' && !x.held && x.cards.at(-1)?.owner === pid && x.r !== seatRot(p.seat)) { x.r = seatRot(p.seat); this.touch(x); }
        this.log(pid, 'straightened their cards'); break;
      }
      case 'reset': {
        const byOwner = new Map();
        const collect = (c) => { if (c.owner && s.players[c.owner]) { if (!byOwner.has(c.owner)) byOwner.set(c.owner, []); byOwner.get(c.owner).push(c); } };
        for (const x of Object.values(s.objs)) if (x.k === 'pile') { x.cards.forEach(collect); this.remove(x); }
        for (const [id, hnd] of Object.entries(s.hands)) { hnd.forEach(collect); s.hands[id] = []; this.dirty.hands.add(id); }
        for (const [owner, cards] of byOwner) { const pl = s.players[owner]; if (pl.seat < 0) continue; const [dx, dz] = DECK_SPOT[pl.seat]; this.newPile(shuffleInPlace(cards), dx, dz, { up: false, r: seatRot(pl.seat) }); }
        for (const pl of Object.values(s.players)) pl.life = this.startingLife;
        this.dirty.players = true;
        this.log(pid, 'reset the game: every card went back to its owner\'s deck, decks were shuffled, life totals were restored');
        break;
      }
      default: return;
    }
    this.flush();
  }
}
