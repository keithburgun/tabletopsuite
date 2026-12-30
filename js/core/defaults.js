// The built-in starter project (Four Corners): icons, lookup tables and card templates.
// Everything here is ordinary project data: it can be edited in the app and replaced by project.json.

const svg = (body) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 64 64" stroke="#1b1b1f" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`);

// Inline icons used by the sheet's markup: <TB/> tap, <WB/> wand battle, <BS/> quest bonus, <SM/> Mastery XP.
const ICONS = {
  TB: svg('<circle cx="32" cy="32" r="29" fill="#e9e9ef"/><path d="M46 30 A15 15 0 1 0 41 44" fill="none" stroke-width="6"/><path d="M36 22 L48 31 L52 17Z" fill="#1b1b1f"/>'),
  WB: svg('<circle cx="32" cy="32" r="29" fill="#cfe3ff"/><path d="M16 50 L40 26" fill="none" stroke-width="7"/><path d="M46 8 L49 17 L58 20 L49 23 L46 32 L43 23 L34 20 L43 17Z" fill="#f2c94c" stroke-width="2"/>'),
  BS: svg('<circle cx="32" cy="32" r="29" fill="#fff1c9"/><path d="M32 12 L37.5 24.5 L51 26 L41 35 L44 48.5 L32 41.5 L20 48.5 L23 35 L13 26 L26.5 24.5Z" fill="#e2a52b" stroke-width="2.5"/>'),
  SM: svg('<path d="M32 3 L57 17.5 V46.5 L32 61 L7 46.5 V17.5Z" fill="#7a52ad"/><path d="M32 16 L36.5 27 L48 28 L39 35.5 L42 47 L32 40.5 L22 47 L25 35.5 L16 28 L27.5 27Z" fill="#f2c94c" stroke-width="2"/>'),
  XP: svg('<path d="M32 3 L57 17.5 V46.5 L32 61 L7 46.5 V17.5Z" fill="#2f86dc"/><path d="M32 14 L46 23 V41 L32 50 L18 41 V23Z" fill="#7cc4f6" stroke-width="2"/>'),
};

const INK = '#1a1a1e', PARCH = '#f3ead7';
let n = 0; const id = () => 'L' + (++n).toString(36);
const L = (type, name, x, y, w, h, extra = {}) => ({ id: id(), type, name, x, y, w, h, rot: 0, opacity: 1, visible: true, locked: false, cond: '', ...extra });
const statText = (name, field, x, y, s, extra = {}) => L('text', name, x, y, s, s, {
  text: `{${field}}`, font: 'Barlow Condensed', weight: 700, size: Math.round(s * 0.64), color: '#ffffff', align: 'center', valign: 'middle',
  stroke: '#101014', strokeWidth: 7, shrink: true, wrap: false, lineHeight: 1, ...extra,
});

function front(name, match, isCharacter) {
  const layers = [
    L('rect', 'Background (bleeds)', -38, -38, 826, 1126, { fill: '{factionDark}', locked: true }),
    L('rect', 'Frame', 22, 22, 706, 1006, { fill: '{factionColor}', fill2: '{factionDark}', gradient: 'v', radius: 30, stroke: '#00000066', strokeWidth: 3 }),
    L('rect', 'Major character trim', 22, 22, 706, 1006, { fill: '', radius: 30, stroke: '#f2c94c', strokeWidth: 8, cond: '{Type} == "Major Character"' }),
    L('image', 'Art', 48, 120, 654, 340, { src: 'art/{Card_ID}', fit: 'cover', radius: 10, placeholder: 'art', phColor: '{factionColor}' }),
    L('rect', 'Art border', 48, 120, 654, 340, { fill: '', radius: 10, stroke: INK, strokeWidth: 4 }),
    L('rect', 'Name bar', 40, 40, 670, 72, { fill: PARCH, radius: 14, stroke: INK, strokeWidth: 3 }),
    L('ellipse', 'Cost gem', 28, 26, 100, 100, { fill: '#3d95e6', fill2: '#143f7c', gradient: 'v', stroke: '#0c1a2c', strokeWidth: 4, cond: '{Cost} != ""' }),
    statText('Cost', 'Cost', 28, 26, 100),
    L('ellipse', 'Mastery gem', 40, 134, 76, 76, { fill: '#9a6fd0', fill2: '#4a2a78', gradient: 'v', stroke: '#1c0f30', strokeWidth: 4, cond: '{Mastery}' }),
    statText('Mastery', 'Mastery', 40, 134, 76, { color: '#f7dc7a', cond: '{Mastery}' }),
    L('text', 'Name', 140, 44, 550, 64, { text: '{Card_Name}', font: 'Cinzel', weight: 700, size: 46, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: false, lineHeight: 1.1 }),
    L('rect', 'Type bar', 40, 468, 670, 54, { fill: PARCH, radius: 10, stroke: INK, strokeWidth: 3 }),
    L('text', 'Type line', 62, 468, 380, 54, { text: '{Type}', font: 'Cinzel', weight: 700, size: 30, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: false, lineHeight: 1.1 }),
    L('text', 'Subtype line', 440, 468, 250, 54, { text: '{Subtype} {Subtype_B}', font: 'Cinzel', weight: 400, size: 27, color: '#4a4338', align: 'right', valign: 'middle', shrink: true, wrap: false, lineHeight: 1.1 }),
    L('rect', 'Text box', 48, 532, 654, 420, { fill: PARCH, radius: 10, stroke: INK, strokeWidth: 3 }),
    // Two versions of the rules text, so cards without a learned spell can use the whole box.
    L('text', 'Rules text', 70, 544, 610, isCharacter ? 372 : 396, { text: '{Text}', font: 'Crimson Pro', weight: 400, size: 52, minSize: 30, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: true, lineHeight: 1.1, paraGap: 0.28, iconScale: 0.95, cond: isCharacter ? '!{Learned_Spells}' : '' }),
    L('text', 'Footer', 150, 992, 450, 26, { text: '{Card_ID}', font: 'Inter', weight: 500, size: 17, color: '#ffffffb0', align: 'center', valign: 'middle', wrap: false, lineHeight: 1 }),
  ];
  if (isCharacter) layers.push(
    L('text', 'Rules text (with learned spell)', 70, 544, 610, 218, { text: '{Text}', font: 'Crimson Pro', weight: 400, size: 48, minSize: 28, color: INK, align: 'left', valign: 'middle', shrink: true, wrap: true, lineHeight: 1.1, paraGap: 0.28, iconScale: 0.95, cond: '{Learned_Spells}' }),
    L('line', 'Learned spell rule', 72, 772, 470, 6, { stroke: '#1a1a1e55', strokeWidth: 2, cond: '{Learned_Spells}' }),
    L('text', 'Learned spell', 70, 780, 530, 164, { text: '{Learned_Spells}', font: 'Crimson Pro', weight: 400, size: 40, minSize: 26, color: '#3a2a55', align: 'left', valign: 'middle', shrink: true, wrap: true, lineHeight: 1.1, iconScale: 0.95, cond: '{Learned_Spells}' }),
    L('ellipse', 'Power badge', 616, 926, 108, 108, { fill: '#e0505a', fill2: '#861c26', gradient: 'v', stroke: INK, strokeWidth: 4, cond: '{Power} != ""' }),
    statText('Power', 'Power', 616, 926, 108),
  );
  return { id: 'T' + name.replace(/\W/g, ''), name, kind: 'front', match, w: 750, h: 1050, bleed: 37.5, radius: 37.5, layers };
}

function back() {
  const layers = [
    L('rect', 'Background (bleeds)', -38, -38, 826, 1126, { fill: '#1b2030', locked: true }),
    L('rect', 'Border', 40, 40, 670, 970, { fill: '#232a40', fill2: '#141826', gradient: 'v', radius: 26, stroke: '#d9a93f', strokeWidth: 6 }),
    L('rect', 'Inner line', 62, 62, 626, 926, { fill: '', radius: 16, stroke: '#d9a93f88', strokeWidth: 2 }),
    L('rect', 'Corner 1', 215, 305, 150, 150, { fill: '#c5482f', radius: 12, stroke: '#141826', strokeWidth: 4 }),
    L('rect', 'Corner 2', 385, 305, 150, 150, { fill: '#2f7dc4', radius: 12, stroke: '#141826', strokeWidth: 4 }),
    L('rect', 'Corner 3', 215, 475, 150, 150, { fill: '#3f9648', radius: 12, stroke: '#141826', strokeWidth: 4 }),
    L('rect', 'Corner 4', 385, 475, 150, 150, { fill: '#c99a1e', radius: 12, stroke: '#141826', strokeWidth: 4 }),
    L('polygon', 'Diamond', 315, 405, 120, 120, { sides: 4, fill: '#1b2030', stroke: '#d9a93f', strokeWidth: 4 }),
    L('text', 'Title', 80, 740, 590, 90, { text: 'Four Corners', font: 'Cinzel', weight: 900, size: 68, color: '#d9a93f', align: 'center', valign: 'middle', shrink: true, wrap: false, lineHeight: 1 }),
  ];
  return { id: 'Tback', name: 'Card back', kind: 'back', match: '', w: 750, h: 1050, bleed: 37.5, radius: 37.5, layers };
}

export const DEFAULT_SOURCE = 'data/FourCorners.xlsx';

export function defaultProject() {
  n = 0;
  const assets = {}, icons = {};
  for (const [k, url] of Object.entries(ICONS)) { assets['ico_' + k] = { name: k, url }; icons[k] = 'ico_' + k; }
  return {
    format: 1,
    name: 'Four Corners',
    settings: {
      source: { type: 'url', url: DEFAULT_SOURCE, sheets: [] },
      roles: { id: 'Card_ID', name: 'Card_Name', cost: 'Cost', type: 'Type', faction: 'Faction' },
      facets: ['Faction', 'Type', 'Subtype', 'Mastery', 'Vs Bot'],
      artPath: 'art/',
      deck: { min: 40, max: 40, maxCopies: 3, limitField: '', limits: {} },
      table: { startingLife: 0, startingHand: 4 },
      net: { host: '', port: 443, path: '/', secure: true, iceServers: '', publicUrl: 'https://keithburgun.github.io/tabletopsuite/' },
    },
    derived: [
      { name: 'factionColor', source: 'Faction', fallback: '#8a8f98', map: { Red: '#c5482f', Blue: '#2f7dc4', Green: '#3f9648', Yellow: '#c99a1e', Black: '#4a4458', Grey: '#8a8f98' } },
      { name: 'factionDark', source: 'Faction', fallback: '#2e3136', map: { Red: '#4a160d', Blue: '#0f2c4a', Green: '#143619', Yellow: '#4d3a08', Black: '#17141f', Grey: '#2e3136' } },
    ],
    assets, icons, fonts: [],
    templates: [front('Character', '{Type} contains "Character"', true), front('Spell, Action, Item, Event', '', false), back()],
  };
}

export const BUNDLED_FONTS = [
  { family: 'Cinzel', weights: [400, 700, 900] },
  { family: 'Crimson Pro', weights: [400, 700], italics: true },
  { family: 'Barlow Condensed', weights: [500, 700] },
  { family: 'Inter', weights: [400, 500, 600, 700] },
];
