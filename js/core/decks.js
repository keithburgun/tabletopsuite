// Saved decks (kept in this browser) and the generic deck rules.

import { app } from './state.js';
import { ls, uid, b64urlEncode, b64urlDecode } from './util.js';

const KEY = 'ccg.decks';
export const loadDecks = () => ls.get(KEY, []);
export const saveDecks = (decks) => ls.set(KEY, decks);
export const deckSize = (d) => Object.values(d.cards).reduce((a, b) => a + b, 0);
export const newDeck = (name = 'New deck') => ({ id: uid('d'), name, cards: {}, updated: Date.now() });

export function limitFor(row) {
  const r = app.project.settings.deck;
  if (r.limitField && row) {
    const v = String(row[r.limitField] ?? '').trim().toLowerCase();
    for (const [k, n] of Object.entries(r.limits || {})) if (k.trim().toLowerCase() === v) return n;
  }
  return r.maxCopies || Infinity;
}
/** Human-readable rule problems; empty when the deck is legal. */
export function deckIssues(d) {
  const r = app.project.settings.deck, n = deckSize(d), out = [];
  if (r.min && n < r.min) out.push(`Needs ${r.min - n} more card${r.min - n === 1 ? '' : 's'} (${n} of ${r.min}).`);
  if (r.max && n > r.max) out.push(`${n - r.max} card${n - r.max === 1 ? '' : 's'} over the limit of ${r.max}.`);
  let missing = 0;
  for (const [id, c] of Object.entries(d.cards)) {
    const row = app.byId.get(id);
    if (!row) { missing += c; continue; }
    const lim = limitFor(row);
    if (c > lim) out.push(`${c} copies of ${row._name}; the limit is ${lim}.`);
  }
  if (missing) out.push(`${missing} card${missing === 1 ? ' is' : 's are'} no longer in the card data.`);
  return out;
}
/** Flat list of card IDs, one entry per copy, skipping cards that no longer exist. */
export function deckCardList(d) {
  const out = [];
  for (const [id, c] of Object.entries(d.cards)) if (app.byId.has(id)) for (let i = 0; i < c; i++) out.push(id);
  return out;
}
export const encodeDeck = (d) => 'D1.' + b64urlEncode(JSON.stringify({ n: d.name, c: Object.entries(d.cards) }));
export function decodeDeck(code) {
  code = code.trim();
  if (!code.startsWith('D1.')) throw new Error('That is not a deck code.');
  const o = JSON.parse(b64urlDecode(code.slice(3)));
  const d = newDeck(String(o.n || 'Imported deck').slice(0, 80));
  for (const [id, c] of o.c || []) if (typeof id === 'string' && c > 0) d.cards[id] = Math.min(99, c | 0);
  return d;
}
export function deckText(d) {
  return Object.entries(d.cards).map(([id, c]) => `${c}x ${app.byId.get(id)?._name || id}`).join('\n');
}
