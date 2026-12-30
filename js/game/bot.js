// A simple bot. It answers the engine's questions with a few rules of thumb:
// play the most expensive card it can, send characters to the best reward, attack when it expects to win.

const FAME = 2, CARD = 1.2;

function rewardValue(g, p, c, loc, infamous) {
  const key = g.locs[loc].key;
  if (!infamous) return { diagon: FAME + CARD, forest: 2 * FAME, ministry: FAME + 1, hogwarts: FAME + 0.8 }[key];
  const foes = g.opponents(p);
  return {
    diagon: foes.some(o => o.hand.length) ? 1 : 0.1,
    forest: p.mastery < p.xp ? 1.2 : 0.1,
    ministry: FAME + (p.mastery > 0 ? FAME + CARD - 1 : 0),
    hogwarts: g.enemyChars(p).some(x => x.loc >= 0) ? 1 : 0.2,
  }[key];
}

function moveScore(g, p, c, loc) {
  const foe = g.chars.find(x => x.loc === loc && x.ctrl !== p.i);
  let infamous = c.infamous, bonus = 0;
  if (foe) {
    const trap = foe.def.script.onEnemyEnter;
    if (trap && foe.def.key === 'black widow' && !foe.used) return -1;      // walking into it loses the character
    if (trap && foe.def.key === 'scaredy cat') bonus += 3;                   // it leaves when we arrive
    else if (g.wouldWin(c, foe, loc)) {
      const clean = foe.infamous || g.isWild(c) || g.isWild(foe) || foe.def.kw.has('construct');
      infamous = infamous || !clean;
      bonus += 3 + g.power(foe) / 2 + (g.players[foe.ctrl].fame >= 8 ? 3 : 0);
    }
  }
  const times = 1 + (c.def.script.extraQuests || 0);
  return 10 + rewardValue(g, p, c, loc, infamous) * times + bonus;
}

function mainScore(g, p, a) {
  if (a.t === 'end') return 0;
  if (a.t === 'move') return moveScore(g, p, a.c, a.loc);
  if (a.t === 'revertEvent') return g.locs[a.loc].event.owner !== p.i && p.mastery >= 2 ? 15 : -1;
  const d = a.card.def;
  if (d.type === 'minor' || d.type === 'major') return 50 + d.cost;
  if (d.type === 'item') return 45 + d.cost;
  if (d.type === 'spell') return 18 + d.cost;
  return d.script.ai ? d.script.ai(g, p, a.card) : 20;
}

export const bot = {
  async choose(req, g, p) {
    if (req.kind === 'main') {
      let best = req.actions.length - 1, bestScore = 0;
      req.actions.forEach((a, i) => { const s = mainScore(g, p, a); if (s > bestScore) { best = i; bestScore = s; } });
      return best;
    }
    let best = -1, bestScore = req.optional ? req.skipScore : -Infinity;
    req.options.forEach((o, i) => { const s = o.score ?? 0; if (s > bestScore) { best = i; bestScore = s; } });
    return best;
  },
};
