// The built-in starter project (DefaultCCG): icons, lookup tables and card templates.
// Everything here is ordinary project data: it can be edited in the app and replaced by project.json.

const svg = (body) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 64 64" stroke="#1b1b1f" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`);

const ICONS = {
  attack: svg('<g transform="rotate(45 32 32)"><path d="M32 1 L39 12 V40 H25 V12Z" fill="#e9e9ef"/><rect x="15" y="40" width="34" height="7" rx="2" fill="#c9952c"/><rect x="28" y="47" width="8" height="11" fill="#6b4a2a"/><circle cx="32" cy="60" r="3.5" fill="#c9952c"/></g>'),
  health: svg('<path d="M32 57 C10 41 4 29 4 19 C4 10 11 4 19 4 C25 4 29 7 32 12 C35 7 39 4 45 4 C53 4 60 10 60 19 C60 29 54 41 32 57Z" fill="#d8434e"/><path d="M14 18 C14 13 18 10 22 10" fill="none" stroke="#ffb3b8" stroke-width="3"/>'),
  cost: svg('<path d="M32 3 L58 24 L32 61 L6 24Z" fill="#2f86dc"/><path d="M32 3 L44 24 L32 61 L20 24Z" fill="#7cc4f6" stroke-width="2"/>'),
  ember: svg('<path d="M32 2 C36 16 52 24 52 40 C52 52 43 62 32 62 C21 62 12 52 12 40 C12 30 20 26 22 16 C28 20 30 26 30 30 C34 24 34 12 32 2Z" fill="#ee6a2c"/><path d="M32 36 C36 42 41 45 41 51 C41 56 37 60 32 60 C27 60 23 56 23 51 C23 45 28 42 32 36Z" fill="#ffd24a" stroke-width="2"/>'),
  tide: svg('<path d="M32 3 C32 3 52 28 52 42 C52 53 43 61 32 61 C21 61 12 53 12 42 C12 28 32 3 32 3Z" fill="#3a8fe0"/><path d="M21 42 C21 48 25 52 30 53" fill="none" stroke="#bfe0ff" stroke-width="3"/>'),
  grove: svg('<path d="M56 6 C28 6 8 22 8 44 C8 50 10 54 12 57 C30 60 58 44 56 6Z" fill="#4caf50"/><path d="M10 60 C16 40 30 26 46 16" fill="none" stroke-width="3"/>'),
  storm: svg('<path d="M38 2 L12 36 H28 L22 62 L52 24 H34Z" fill="#f5c518"/>'),
  dusk: svg('<path d="M44 4 A28 28 0 1 0 60 44 A22 22 0 0 1 44 4Z" fill="#9b7fd4"/>'),
  neutral: svg('<path d="M32 3 L56 12 V30 C56 46 44 57 32 61 C20 57 8 46 8 30 V12Z" fill="#aab2bc"/><path d="M32 12 V52" fill="none" stroke-width="2"/>'),
  star: svg('<path d="M32 3 L40.5 22.5 L61.5 24.5 L45.5 38.5 L50.5 59.5 L32 48.5 L13.5 59.5 L18.5 38.5 L2.5 24.5 L23.5 22.5Z" fill="#f2c94c"/>'),
};

const INK = '#1a1a1e', PARCH = '#f3ead7';
let n = 0; const id = () => 'L' + (++n).toString(36);
const L = (type, name, x, y, w, h, extra = {}) => ({ id: id(), type, name, x, y, w, h, rot: 0, opacity: 1, visible: true, locked: false, cond: '', ...extra });
const statText = (name, field, x, y, s) => L('text', name, x, y, s, s, {
  text: `{${field}}`, font: 'Barlow Condensed', weight: 700, size: Math.round(s * 0.64), color: '#ffffff', align: 'center', valign: 'middle',
  stroke: '#101014', strokeWidth: 7, shrink: true, wrap: false, lineHeight: 1,
});

function front(name, match, withStats) {
  const layers = [
    L('rect', 'Background (bleeds)', -38, -38, 826, 1126, { fill: '{factionDark}', locked: true }),
    L('rect', 'Frame', 22, 22, 706, 1006, { fill: '{factionColor}', fill2: '{factionDark}', gradient: 'v', radius: 30, stroke: '#00000066', strokeWidth: 3 }),
    L('rect', 'Legendary trim', 22, 22, 706, 1006, { fill: '', radius: 30, stroke: '#f2c94c', strokeWidth: 8, cond: '{rarity} == "Legendary"' }),
    L('image', 'Art', 48, 120, 654, 468, { src: 'art/{art}', fit: 'cover', radius: 10, placeholder: 'art', phColor: '{factionColor}' }),
    L('rect', 'Art border', 48, 120, 654, 468, { fill: '', radius: 10, stroke: INK, strokeWidth: 4 }),
    L('rect', 'Name bar', 40, 40, 670, 72, { fill: PARCH, radius: 14, stroke: INK, strokeWidth: 3 }),
    L('ellipse', 'Cost gem', 28, 26, 100, 100, { fill: '#3d95e6', fill2: '#143f7c', gradient: 'v', stroke: '#0c1a2c', strokeWidth: 4 }),
    statText('Cost', 'cost', 28, 26, 100),
    L('text', 'Name', 140, 44, 494, 64, { text: '{name}', font: 'Cinzel', weight: 700, size: 40, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: false, lineHeight: 1.1 }),
    L('image', 'Faction icon', 644, 49, 54, 54, { src: 'asset:ico_{factionIcon}', fit: 'contain', placeholder: 'none' }),
    L('rect', 'Type bar', 40, 598, 670, 50, { fill: PARCH, radius: 10, stroke: INK, strokeWidth: 3 }),
    L('text', 'Type line', 62, 598, 540, 50, { text: '{faction} {type}', font: 'Cinzel', weight: 700, size: 25, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: false, lineHeight: 1.1 }),
    L('polygon', 'Rarity gem', 656, 605, 36, 36, { sides: 4, fill: '{rarityColor}', stroke: INK, strokeWidth: 3 }),
    L('rect', 'Text box', 48, 660, 654, 292, { fill: PARCH, radius: 10, stroke: INK, strokeWidth: 3 }),
    L('text', 'Rules text', 72, 674, 606, 186, { text: '{ability}', font: 'Crimson Pro', weight: 400, size: 35, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: true, lineHeight: 1.14, paraGap: 0.3 }),
    L('text', 'Flavor text', withStats ? 140 : 72, 866, withStats ? 470 : 606, 74, { text: '*{flavor}*', font: 'Crimson Pro', weight: 400, size: 25, color: '#5b5246', align: 'center', valign: 'bottom', shrink: true, wrap: true, lineHeight: 1.1, cond: '{flavor}' }),
    L('text', 'Footer', 150, 992, 450, 26, { text: '{id}   {set}', font: 'Inter', weight: 500, size: 17, color: '#ffffffb0', align: 'center', valign: 'middle', wrap: false, lineHeight: 1 }),
  ];
  if (withStats) layers.push(
    L('ellipse', 'Attack badge', 26, 926, 108, 108, { fill: '#e6b63a', fill2: '#94640c', gradient: 'v', stroke: INK, strokeWidth: 4 }),
    statText('Attack', 'attack', 26, 926, 108),
    L('image', 'Attack icon', 98, 912, 46, 46, { src: 'asset:ico_attack', fit: 'contain', placeholder: 'none' }),
    L('ellipse', 'Health badge', 616, 926, 108, 108, { fill: '#e0505a', fill2: '#861c26', gradient: 'v', stroke: INK, strokeWidth: 4 }),
    statText('Health', 'health', 616, 926, 108),
    L('image', 'Health icon', 606, 912, 46, 46, { src: 'asset:ico_health', fit: 'contain', placeholder: 'none' }),
  );
  return { id: 'T' + name.replace(/\W/g, ''), name, kind: 'front', match, w: 750, h: 1050, bleed: 37.5, radius: 37.5, layers };
}

function back() {
  const layers = [
    L('rect', 'Background (bleeds)', -38, -38, 826, 1126, { fill: '#1b2030', locked: true }),
    L('rect', 'Border', 40, 40, 670, 970, { fill: '#232a40', fill2: '#141826', gradient: 'v', radius: 26, stroke: '#d9a93f', strokeWidth: 6 }),
    L('rect', 'Inner line', 62, 62, 626, 926, { fill: '', radius: 16, stroke: '#d9a93f88', strokeWidth: 2 }),
    L('ellipse', 'Ring', 175, 265, 400, 400, { fill: '', stroke: '#d9a93f', strokeWidth: 6 }),
    L('polygon', 'Star', 205, 295, 340, 340, { sides: 8, star: true, inner: 0.52, fill: '#d9a93f', fill2: '#8a5f14', gradient: 'v', stroke: '#141826', strokeWidth: 4 }),
    L('polygon', 'Diamond', 315, 405, 120, 120, { sides: 4, fill: '#1b2030', stroke: '#d9a93f', strokeWidth: 4 }),
    L('text', 'Title', 80, 740, 590, 90, { text: 'DefaultCCG', font: 'Cinzel', weight: 900, size: 68, color: '#d9a93f', align: 'center', valign: 'middle', shrink: true, wrap: false, lineHeight: 1 }),
  ];
  return { id: 'Tback', name: 'Card back', kind: 'back', match: '', w: 750, h: 1050, bleed: 37.5, radius: 37.5, layers };
}

export function defaultProject() {
  n = 0;
  const assets = {}, icons = {};
  for (const [k, url] of Object.entries(ICONS)) { assets['ico_' + k] = { name: k, url }; icons[k] = 'ico_' + k; }
  return {
    format: 1,
    name: 'DefaultCCG',
    settings: {
      source: { type: 'url', url: 'data/DefaultCCG.xlsx', sheets: [] },
      roles: {},          // filled by auto-detection unless set: id, name, cost, type, faction, rarity
      facets: [],         // columns offered as Deck Builder filters; empty = auto
      artPath: 'art/',
      deck: { min: 40, max: 40, maxCopies: 3, limitField: 'rarity', limits: { Legendary: 1 } },
      table: { startingLife: 20, startingHand: 5 },
      net: { host: '', port: 443, path: '/', secure: true, iceServers: '', publicUrl: 'https://keithburgun.github.io/tabletopsuite/' },
    },
    derived: [
      { name: 'factionColor', source: 'faction', fallback: '#8a8f98', map: { Ember: '#c5482f', Tide: '#2f7dc4', Grove: '#3f9648', Storm: '#c99a1e', Dusk: '#7a52ad', Neutral: '#8a8f98' } },
      { name: 'factionDark', source: 'faction', fallback: '#2e3136', map: { Ember: '#4a160d', Tide: '#0f2c4a', Grove: '#143619', Storm: '#4d3a08', Dusk: '#2a1a40', Neutral: '#2e3136' } },
      { name: 'factionIcon', source: 'faction', fallback: 'neutral', map: { Ember: 'ember', Tide: 'tide', Grove: 'grove', Storm: 'storm', Dusk: 'dusk', Neutral: 'neutral' } },
      { name: 'rarityColor', source: 'rarity', fallback: '#c9ccd1', map: { Common: '#c9ccd1', Uncommon: '#4fb6c9', Rare: '#e3b23c', Legendary: '#ee6a3a' } },
    ],
    assets, icons, fonts: [],
    templates: [front('Unit', '{type} == "Unit"', true), front('Spell and Relic', '', false), back()],
  };
}

export const BUNDLED_FONTS = [
  { family: 'Cinzel', weights: [400, 700, 900] },
  { family: 'Crimson Pro', weights: [400, 700], italics: true },
  { family: 'Barlow Condensed', weights: [500, 700] },
  { family: 'Inter', weights: [400, 500, 600, 700] },
];
