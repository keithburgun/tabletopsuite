// {field} interpolation and the small condition language used by templates.
//   {type} == "Unit" && {cost} >= 3      {flavor}      !{attack}      {keywords} contains "Flying"

let fieldIndex = new Map(); // lowercased name -> actual column name
export function setFieldNames(names) {
  fieldIndex = new Map();
  for (const n of names) if (!fieldIndex.has(n.toLowerCase())) fieldIndex.set(n.toLowerCase(), n);
}
export function fieldValue(row, name) {
  if (!row) return '';
  let v = row[name];
  if (v === undefined) { const k = fieldIndex.get(String(name).trim().toLowerCase()); v = k === undefined ? '' : row[k]; }
  return v == null ? '' : String(v);
}
export function interpolate(str, row) {
  if (str == null) return '';
  str = String(str);
  if (str.indexOf('{') < 0) return str;
  return str.replace(/\{([^{}\n]+)\}/g, (_, k) => fieldValue(row, k));
}
export function fieldsUsed(str) {
  const out = []; String(str || '').replace(/\{([^{}\n]+)\}/g, (_, k) => { out.push(k.trim()); return ''; }); return out;
}

const truthy = (v) => {
  if (typeof v === 'boolean') return v;
  const s = String(v ?? '').trim().toLowerCase();
  return s !== '' && s !== '0' && s !== 'false' && s !== 'no';
};
const numeric = (v) => typeof v !== 'boolean' && String(v).trim() !== '' && !isNaN(v);
function compare(a, b) {
  if (numeric(a) && numeric(b)) return Number(a) - Number(b);
  const x = String(a).trim().toLowerCase(), y = String(b).trim().toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function tokenize(src) {
  const toks = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') { const j = src.indexOf('}', i); if (j < 0) throw new Error('Missing }'); toks.push({ t: 'field', v: src.slice(i + 1, j).trim() }); i = j + 1; continue; }
    if (c === '"' || c === "'") { const j = src.indexOf(c, i + 1); if (j < 0) throw new Error('Missing closing quote'); toks.push({ t: 'lit', v: src.slice(i + 1, j) }); i = j + 1; continue; }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
    if ('<>!()='.includes(c)) { toks.push({ t: 'op', v: c === '=' ? '==' : c }); i++; continue; }
    const m = /^[^\s{}()"'=!<>&|]+/.exec(src.slice(i));
    if (!m) throw new Error('Unexpected "' + c + '"');
    const w = m[0], lw = w.toLowerCase();
    if (lw === 'and') toks.push({ t: 'op', v: '&&' });
    else if (lw === 'or') toks.push({ t: 'op', v: '||' });
    else if (lw === 'not') toks.push({ t: 'op', v: '!' });
    else if (lw === 'contains') toks.push({ t: 'op', v: 'contains' });
    else if (lw === 'true' || lw === 'false') toks.push({ t: 'lit', v: lw === 'true' });
    else toks.push({ t: 'lit', v: w });
    i += w.length;
  }
  return toks;
}
function parse(src) {
  const toks = tokenize(src); let p = 0;
  const peek = () => toks[p]; const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;
  function or() { let a = and(); while (isOp('||')) { p++; const l = a, r = and(); a = (row) => truthy(l(row)) || truthy(r(row)); } return a; }
  function and() { let a = not(); while (isOp('&&')) { p++; const l = a, r = not(); a = (row) => truthy(l(row)) && truthy(r(row)); } return a; }
  function not() { if (isOp('!')) { p++; const f = not(); return (row) => !truthy(f(row)); } return cmp(); }
  function cmp() {
    const l = prim(); const t = peek();
    if (t && t.t === 'op' && ['==', '!=', '>', '<', '>=', '<=', 'contains'].includes(t.v)) {
      p++; const r = prim();
      switch (t.v) {
        case '==': return (row) => compare(l(row), r(row)) === 0;
        case '!=': return (row) => compare(l(row), r(row)) !== 0;
        case '>': return (row) => compare(l(row), r(row)) > 0;
        case '<': return (row) => compare(l(row), r(row)) < 0;
        case '>=': return (row) => compare(l(row), r(row)) >= 0;
        case '<=': return (row) => compare(l(row), r(row)) <= 0;
        case 'contains': return (row) => String(l(row)).toLowerCase().includes(String(r(row)).toLowerCase());
      }
    }
    return l;
  }
  function prim() {
    const t = toks[p++];
    if (!t) throw new Error('Unexpected end');
    if (t.t === 'field') return (row) => fieldValue(row, t.v);
    if (t.t === 'lit') return () => t.v;
    if (t.t === 'op' && t.v === '(') { const e = or(); if (!isOp(')')) throw new Error('Missing )'); p++; return e; }
    throw new Error('Unexpected "' + t.v + '"');
  }
  const f = or();
  if (p < toks.length) throw new Error('Unexpected "' + toks[p].v + '"');
  return f;
}

const cache = new Map();
function compile(src) {
  let c = cache.get(src);
  if (!c) {
    try { c = { fn: parse(src), err: null }; } catch (e) { c = { fn: () => true, err: e.message }; }
    if (cache.size > 2000) cache.clear();
    cache.set(src, c);
  }
  return c;
}
/** Evaluate a condition; an empty condition is true; a broken one is true (so nothing silently vanishes). */
export function evalCond(src, row) {
  if (!src || !String(src).trim()) return true;
  const c = compile(String(src));
  try { return truthy(c.fn(row)); } catch { return true; }
}
export function condError(src) { if (!src || !String(src).trim()) return null; return compile(String(src)).err; }
