// Match Player: lobby, the heads-up display around the 3D table, the private hand, and all input.

import { app } from '../core/state.js';
import { h, fill, clear, uid, ls, toast, modal, confirmDlg, promptDlg, contextMenu, closeMenu, copyText, Emitter, throttle, debounce, hashStr, isTyping, clamp } from '../core/util.js';
import { setThumb, BACK as BACK_THUMB } from '../core/thumbs.js';
import { loadDecks, deckSize, deckCardList, limitFor } from '../core/decks.js';
import { GameHost, TABLE, seatRot } from './play-state.js';
import { hostTransport, joinTransport, loopback, makeCode, cleanCode } from './play-net.js';
import { TableScene } from './play-scene.js';

const SAVE_KEY = 'ccg.match.host';
const SEAT_THETA = [0, Math.PI, -Math.PI / 2, Math.PI / 2];
const COUNTER_COLORS = [['Gold', '#e2b34d'], ['Red', '#d8434e'], ['Blue', '#2f86dc'], ['Green', '#3f9a4a'], ['Purple', '#7a52ad'], ['Gray', '#6b7280']];
const dataRev = () => hashStr(app.rows.map(r => r._id).join('|') + JSON.stringify(app.project.templates));

// A player keeps the same identity (seat, hand) when they reload or rejoin. Two tabs of one browser must
// not share an identity, so each tab holds a lock on the one it uses.
const heldIds = new Set();
async function claimId(candidate) {
  const tryLock = (id) => new Promise(res => {
    if (heldIds.has(id)) return res(true);
    if (!navigator.locks) { heldIds.add(id); return res(true); }
    navigator.locks.request('ccg-player-' + id, { ifAvailable: true }, (lock) => { if (!lock) { res(false); return; } heldIds.add(id); res(true); return new Promise(() => { }); });
  });
  if (candidate && await tryLock(candidate)) return candidate;
  const id = uid('p') + uid(''); await tryLock(id); return id;
}

function makeClient() {
  const c = { conn: null, pid: null, players: {}, objs: {}, hands: {}, hand: [], log: [], ev: new Emitter(), send(m) { try { this.conn?.send(m); } catch (e) { console.warn(e); } } };
  c.attach = (conn) => {
    c.conn = conn;
    conn.onMsg = (m) => {
      if (!m || !m.t) return;
      if (m.t === 'welcome') { c.pid = m.you; c.players = m.players; c.objs = m.objs; c.hands = m.hands; c.hand = m.hand; c.log = m.log; c.ev.emit('welcome'); }
      else if (m.t === 'patch') {
        if (m.objs) for (const [id, v] of Object.entries(m.objs)) { if (v) c.objs[id] = v; else delete c.objs[id]; }
        if (m.players) c.players = m.players; if (m.hands) c.hands = m.hands; if (m.hand) c.hand = m.hand; if (m.log) c.log.push(...m.log);
        c.ev.emit('patch', m);
      } else c.ev.emit(m.t, m);
    };
    conn.onClose = () => c.ev.emit('closed');
  };
  return c;
}

export function mount(view, params) {
  const root = h('div.play'); view.append(root);
  let clientId = null;
  let S = null; // the live session
  const cleanup = [];

  // =================================================================================================
  // Lobby
  // =================================================================================================
  function showLobby(message) {
    teardown();
    const name = h('input', { type: 'text', value: ls.get('ccg.player.name') || '', placeholder: 'Your name', maxlength: 24, oninput: (e) => ls.set('ccg.player.name', e.target.value) });
    const code = h('input.code-input', { type: 'text', value: cleanCode(params.join || ''), placeholder: 'Match code', maxlength: 12 });
    const localOnly = h('input', { type: 'checkbox', checked: params.net === 'local' });
    const kind = () => localOnly.checked ? 'local' : 'peer';
    const who = () => (name.value.trim() || 'Player');
    const saved = ls.get(SAVE_KEY);
    const busy = (btn, fn) => async () => { const t = btn.textContent; btn.disabled = true; btn.textContent = 'Connecting…'; try { await fn(); } catch (e) { console.error(e); toast(e.message || String(e), 'err'); btn.disabled = false; btn.textContent = t; } };
    const bCreate = h('button.primary', 'Create a match'), bJoin = h('button.primary', 'Join as a player'), bWatch = h('button', 'Watch'), bSolo = h('button', 'Open a practice table'), bResume = h('button', '');
    bCreate.onclick = busy(bCreate, () => startHost(kind(), who()));
    bJoin.onclick = busy(bJoin, () => startJoin(cleanCode(code.value), kind(), who(), false));
    bWatch.onclick = busy(bWatch, () => startJoin(cleanCode(code.value), kind(), who(), true));
    bSolo.onclick = busy(bSolo, () => startHost('solo', who()));
    if (saved && Date.now() - saved.at < 36e5 * 24) { bResume.textContent = `Resume match ${saved.code}`; bResume.onclick = busy(bResume, () => startHost(saved.kind, who(), saved)); }
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') bJoin.click(); });
    fill(root, h('div.lobby', h('div.lobby-box',
      h('h1', 'Match Player'),
      h('p.muted', { style: { fontSize: '15px', maxWidth: '62ch' } }, 'A shared table with no rules enforced: draw, play, flip, turn and stack cards the way you would in person. Two to four players, plus anyone who wants to watch.'),
      message && h('div.notice.bad', message),
      h('label.field', { style: { maxWidth: '300px' } }, h('span', 'Your name at the table'), name),
      h('div.lobby-cards',
        h('div.lobby-card', h('h2', 'Start a match'), h('p.muted', 'You get a link to send to the other players. The match runs in this browser tab, so keep it open while you play.'), bCreate,
          saved && bResume.textContent ? bResume : null),
        h('div.lobby-card', h('h2', 'Join a match'), h('p.muted', params.join ? 'You were invited to this match.' : 'Paste the code from the invitation.'), code, h('div.row', bJoin, bWatch))),
      h('div.row.wrap', bSolo, h('span.spacer'), h('label.check.muted', { title: 'Connects tabs of this one browser without the internet. Useful for trying things out.' }, localOnly, 'Connect between tabs of this browser only')),
    )));
    (params.join ? name : name.value ? bCreate : name).focus();
  }

  async function startHost(kind, name, resume) {
    clientId = await claimId(resume?.hostPid || ls.get('ccg.clientId'));
    if (!ls.get('ccg.clientId')) ls.set('ccg.clientId', clientId);
    let code = resume?.code || makeCode(), transport = null;
    if (kind !== 'solo') {
      for (let tries = 0; ; tries++) {
        try { transport = await hostTransport(code, kind); break; }
        catch (e) { if (e.message === 'code-taken' && !resume && tries < 3) { code = makeCode(); continue; } throw e.message === 'code-taken' ? new Error('That match code is still registered from a moment ago. Wait a few seconds and try again.') : e; }
      }
    }
    const save = debounce(() => { if (S?.host && kind !== 'solo') ls.set(SAVE_KEY, { code, kind, at: Date.now(), hostPid: clientId, state: S.host.s }); }, 800);
    const host = new GameHost({ startingLife: app.project.settings.table.startingLife, saved: resume?.state, onChange: save });
    const rev = dataRev();
    if (transport) transport.onConn = (conn) => {
      let pid = null;
      conn.onMsg = (m) => {
        if (!m) return;
        if (!pid) { if (m.a === 'hello') { pid = host.join(conn, m); if (m.rev !== rev) conn.send({ t: 'notice', kind: 'rev' }); } return; }
        host.handle(pid, m);
      };
      conn.onClose = () => { if (pid) host.leave(pid, conn); };
    };
    const [a, b] = loopback(), client = makeClient();
    client.attach(b);
    a.onMsg = (m) => host.handle(clientId, m);
    S = { kind, code, host, transport, client, isHost: true };
    host.join(a, { clientId, name });
    enterTable();
  }

  async function startJoin(code, kind, name, spectator) {
    if (!code) throw new Error('Enter the match code first.');
    const joined = ls.get('ccg.joined') || {};
    clientId = await claimId(joined.code === code ? joined.id : ls.get('ccg.clientId'));
    if (!ls.get('ccg.clientId')) ls.set('ccg.clientId', clientId);
    ls.set('ccg.joined', { code, id: clientId });
    const client = makeClient();
    const connect = async () => {
      const conn = await joinTransport(code, kind);
      client.attach(conn);
      await new Promise((res, rej) => {
        const t = setTimeout(() => { off(); rej(new Error('The host did not answer.')); }, 10000);
        const off = client.ev.on('welcome', () => { clearTimeout(t); off(); res(); });
        conn.send({ a: 'hello', clientId, name, spectator, rev: dataRev() });
      });
    };
    await connect();
    S = { kind, code, client, isHost: false, reconnect: connect };
    enterTable();
  }

  // =================================================================================================
  // Table
  // =================================================================================================
  function enterTable() {
    const { client } = S;
    const me = () => client.players[client.pid] || { seat: -1, name: '' };
    const canAct = () => me().seat >= 0;
    const send = (m) => client.send(m);

    const canvas = h('canvas.table3d', { tabindex: 0 });
    const handEl = h('div.hand'), handCount = h('div.hand-count');
    const preview = h('img.preview-card', { hidden: true, alt: '' });
    const plates = h('div.plates'), logLines = h('div.log-lines'), tip = h('div.chip', { style: { position: 'absolute', pointerEvents: 'none', zIndex: 6 }, hidden: true });
    const chat = h('input', { placeholder: 'Message the table…', maxlength: 300, onkeydown: (e) => { if (e.key === 'Enter' && chat.value.trim()) { send({ a: 'chat', text: chat.value }); chat.value = ''; } e.stopPropagation(); } });
    const logbox = h('div.logbox', h('div.row', { style: { padding: '4px 4px 0 9px' } }, h('small.muted.grow', 'Table log'), h('button.icon-btn', { title: 'Collapse', onclick: () => logbox.classList.toggle('min') }, '▾')), logLines, chat);
    const bar = h('div.hud-bar'), banner = h('div.banner', { hidden: true });
    fill(root, canvas, h('div.hud.hud-top', bar), plates, preview, logbox, handEl, handCount, tip, banner);
    const scene = new TableScene(canvas);
    S.scene = scene; window.__match = S; // handy in the browser console
    scene.setSeat(me().seat);

    const inviteLink = () => {
      // When this copy runs on the host's own computer (the desktop app), other players cannot open its address,
      // so the invitation points at the public site instead. The match code works from either place.
      const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname), pub = (app.project.settings.net.publicUrl || '').trim();
      const base = isLocal && pub && S.kind !== 'local' ? pub.replace(/[#?].*$/, '').replace(/\/?$/, '/') : `${location.origin}${location.pathname}`;
      return `${base}#/play?join=${S.code}${S.kind === 'local' ? '&net=local' : ''}`;
    };
    function drawBar() {
      fill(bar,
        S.kind !== 'solo' ? [h('span.muted', 'Match'), h('span.hud-code', S.code), h('button.small.primary', { onclick: async () => { await copyText(inviteLink()); toast('Invitation link copied. Send it to the other players.', 'ok'); } }, 'Copy invitation link')] : h('span.muted', 'Practice table'),
        canAct() && [h('button.small', { onclick: (e) => deckMenu(e.target) }, 'Bring a deck ▾'), h('button.small', { onclick: (e) => addMenu(e.target) }, 'Add ▾'),
        h('button.small', { title: 'Turn all of your cards upright (U)', onclick: () => send({ a: 'straighten' }) }, 'Straighten my cards'),
        h('button.small', { onclick: resetGame }, 'Reset game')],
        h('button.small', { onclick: showHelp }, 'Controls'),
        h('button.small', { onclick: leave }, S.isHost && S.kind !== 'solo' ? 'End match' : 'Leave'));
    }
    async function leave() {
      if (S.isHost && S.kind !== 'solo') { if (!await confirmDlg('End the match for everyone? The table is not kept.', 'End match', true)) return; ls.del(SAVE_KEY); }
      showLobby();
    }
    async function resetGame() { if (await confirmDlg('Put every card back into its owner\'s deck, shuffle the decks, and restore life totals?', 'Reset game')) send({ a: 'reset' }); }

    // ---- plates, log --------------------------------------------------------------------
    function drawPlates() {
      const ps = Object.values(client.players), seated = ps.filter(p => p.seat >= 0).sort((a, b) => a.seat - b.seat), watchers = ps.filter(p => p.seat < 0 && p.online);
      fill(plates, seated.map(p => {
        const setLife = (v) => send({ a: 'life', pid: p.id, v });
        return h('div.plate' + (p.online ? '' : '.off'), { style: { '--pc': p.color } },
          h('div.pn', p.name, p.id === client.pid ? h('small', ' (you)') : null, p.online ? null : h('small', ' · away')),
          h('div.pl-life',
            h('button', { disabled: !canAct(), title: 'Shift-click for 5', onclick: (e) => setLife(p.life - (e.shiftKey ? 5 : 1)) }, '−'),
            h('b', { title: 'Life. Click to set.', style: { cursor: canAct() ? 'pointer' : 'default' }, onclick: async () => { if (!canAct()) return; const v = await promptDlg(`${p.name}'s life`, 'Life total', p.life, { type: 'number' }); if (v != null && v !== '') setLife(+v); } }, p.life),
            h('button', { disabled: !canAct(), title: 'Shift-click for 5', onclick: (e) => setLife(p.life + (e.shiftKey ? 5 : 1)) }, '+'),
            h('span.spacer'), h('small', `${client.hands[p.id] || 0} in hand`)));
      }), watchers.length ? h('div.plate', { style: { '--pc': '#6f7684' } }, h('small', 'Watching: ' + watchers.map(p => p.name).join(', '))) : null);
      scene.setPlayers(client.players, client.hands, client.pid);
    }
    function drawLog() {
      const atEnd = logLines.scrollTop + logLines.clientHeight >= logLines.scrollHeight - 30;
      if (client.log.length > 400) client.log.splice(0, client.log.length - 300);
      fill(logLines, client.log.slice(-120).map(e => { const p = client.players[e.pid]; return h('div' + (e.chat ? '.chat' : ''), h('b', { style: { color: p?.color || '' } }, (p?.name || 'Someone') + (e.chat ? ': ' : ' ')), e.text); }));
      if (atEnd) logLines.scrollTop = logLines.scrollHeight;
    }

    // ---- the hand --------------------------------------------------------------------------
    function overHand(e) { const r = handEl.getBoundingClientRect(); return canAct() && e.clientY > r.top + 26 && e.clientX > r.left && e.clientX < r.right; }
    function drawHand() {
      const n = client.hand.length, overlap = n > 9 ? Math.max(-84, -18 - (n - 9) * 7) : -18;
      fill(handEl, client.hand.map((c) => {
        const img = h('img', { alt: app.byId.get(c.cid)?._name || 'card', draggable: false });
        setThumb(img, c.cid, 240);
        return h('div.hand-card', {
          dataset: { iid: c.iid }, style: { margin: `0 ${overlap}px` },
          onpointerdown: (e) => { if (e.button === 0) startHandDrag(e, c); },
          onmouseenter: () => showPreview(c.cid), onmouseleave: () => showPreview(null),
          oncontextmenu: (e) => {
            e.preventDefault(); const f = front();
            contextMenu(e.clientX, e.clientY, [
              { label: 'Play face up', onClick: () => send({ a: 'play', iid: c.iid, x: f.x, z: f.z, up: true }) },
              { label: 'Play face down', onClick: () => send({ a: 'play', iid: c.iid, x: f.x, z: f.z, up: false }) },
              { label: 'Show it to everyone', onClick: () => send({ a: 'chat', text: `shows a card from hand: ${app.byId.get(c.cid)?._name || c.cid}` }) },
            ]);
          },
        }, img);
      }));
      handCount.textContent = canAct() ? (n ? `${n} card${n === 1 ? '' : 's'} in your hand (only you can see them)` : 'Your hand is empty. Drag cards here, or double-click a deck to draw.') : 'You are watching this match';
    }
    let handDrag = null;
    function startHandDrag(e, c) {
      handDrag = { c, sx: e.clientX, sy: e.clientY, moved: false, el: e.currentTarget, pt: null, target: null };
      e.preventDefault();
    }
    function handDragMove(e) {
      const d = handDrag; if (!d) return;
      if (!d.moved) { if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return; d.moved = true; d.el.classList.add('dragging'); showPreview(null); }
      if (overHand(e)) { scene.setGhost(null); scene.setMergeTarget(null); d.pt = null; return; }
      const pt = scene.tablePoint(e.clientX, e.clientY); if (!pt) return;
      d.pt = pt; d.up = !e.altKey; d.target = scene.stackTarget(pt.x, pt.z, null);
      scene.setMergeTarget(d.target);
      scene.setGhost({ cid: d.c.cid, up: d.up, r: seatRot(me().seat), x: pt.x, z: pt.z });
    }
    function handDragEnd(e) {
      const d = handDrag; if (!d) return; handDrag = null;
      d.el.classList.remove('dragging'); scene.setMergeTarget(null);
      if (!d.moved) return;
      if (d.pt && !overHand(e)) {
        const newId = uid('o');
        if (d.target) scene.setGhost(null); else ghostUntil = newId;
        send({ a: 'play', iid: d.c.iid, x: d.pt.x, z: d.pt.z, up: d.up, newId, onto: d.target });
        setTimeout(() => { if (ghostUntil === newId) { ghostUntil = null; scene.setGhost(null); } }, 2000);
      } else {
        scene.setGhost(null);
        const cards = [...handEl.querySelectorAll('.hand-card')].filter(el => el !== d.el);
        let to = cards.length; for (let i = 0; i < cards.length; i++) { const r = cards[i].getBoundingClientRect(); if (e.clientX < r.left + r.width / 2) { to = i; break; } }
        send({ a: 'handMove', iid: d.c.iid, to });
      }
    }

    // ---- preview + tooltip ------------------------------------------------------------------
    function showPreview(cid) { if (cid && app.byId.has(cid)) { if (preview.dataset.cid !== cid || preview.hidden) setThumb(preview, cid, 330); preview.hidden = false; } else preview.hidden = true; }
    function showTip(text, e) { if (!text) { tip.hidden = true; return; } tip.textContent = text; tip.hidden = false; const r = root.getBoundingClientRect(); tip.style.left = (e.clientX - r.left + 16) + 'px'; tip.style.top = (e.clientY - r.top + 14) + 'px'; }
    const front = () => { const th = SEAT_THETA[Math.max(0, me().seat)], j = () => (Math.random() - 0.5) * 8; return { x: Math.sin(th) * (TABLE.w / 2 - 30) + j(), z: Math.cos(th) * (TABLE.d / 2 - 26) + j() }; };

    // ---- table pointer input --------------------------------------------------------------------
    let drag = null, ghostUntil = null, lastPt = { x: 0, y: 0 };
    const release = new Set();
    let lastDragAt = 0; // no trailing timer: the drop message carries the final position
    const sendDrag = (id, x, z) => { const now = performance.now(); if (now - lastDragAt >= 33) { lastDragAt = now; send({ a: 'drag', id, x, z }); } };

    canvas.addEventListener('pointerdown', (e) => {
      canvas.focus(); closeMenu();
      const id = scene.pick(e.clientX, e.clientY);
      if (e.button === 0 && id && canAct() && client.objs[id] && (!client.objs[id].held || client.objs[id].held === client.pid)) {
        const v = client.objs[id], pt = scene.tablePoint(e.clientX, e.clientY) || { x: v.x, z: v.z };
        drag = { type: 'obj', id, sx: e.clientX, sy: e.clientY, moved: false, whole: e.shiftKey, off: { x: v.x - pt.x, z: v.z - pt.z } };
      } else if (e.button === 2) drag = { type: 'orbit', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, id };
      else drag = { type: 'pan', lx: e.clientX, ly: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      lastPt = { x: e.clientX, y: e.clientY };
      const d = drag;
      if (!d) {
        const id = scene.pick(e.clientX, e.clientY), v = id && client.objs[id];
        scene.setHover(id); canvas.style.cursor = id && canAct() ? 'grab' : 'default';
        showPreview(v && v.k === 'pile' && v.up ? v.top : null);
        showTip(v ? (v.k === 'pile' ? (v.n > 1 ? `${v.n} cards` + (v.up ? '' : ', face down') : '') : v.k === 'die' ? `d${v.sides} showing ${v.v}` : '') : '', e);
        return;
      }
      if (d.type === 'pan') { scene.pan(e.clientX - d.lx, e.clientY - d.ly); d.lx = e.clientX; d.ly = e.clientY; return; }
      if (d.type === 'orbit') { if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5) return; d.moved = true; scene.orbit(e.clientX - d.lx, e.clientY - d.ly); d.lx = e.clientX; d.ly = e.clientY; return; }
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5) return;
        d.moved = true; showPreview(null); showTip(''); canvas.style.cursor = 'grabbing'; scene.setHover(null);
        const v = client.objs[d.id]; if (!v) { drag = null; return; }
        if (v.k === 'pile' && v.n > 1 && !d.whole) { // lift only the top card
          const newId = uid('o'), pt = scene.tablePoint(e.clientX, e.clientY) || v;
          d.ghost = { cid: v.up ? v.top : null, up: v.up, r: v.r }; ghostUntil = newId;
          send({ a: 'take', id: d.id, newId, x: pt.x + d.off.x, z: pt.z + d.off.z }); d.id = newId;
        }
        d.isPile = v.k === 'pile';
      }
      const pt = scene.tablePoint(e.clientX, e.clientY); if (!pt) return;
      d.x = clamp(pt.x + d.off.x, -TABLE.w / 2 + 2, TABLE.w / 2 - 2); d.z = clamp(pt.z + d.off.z, -TABLE.d / 2 + 2, TABLE.d / 2 - 2);
      if (client.objs[d.id]) { if (ghostUntil === d.id) { ghostUntil = null; scene.setGhost(null); } scene.setOverride(d.id, d.x, d.z); }
      else if (d.ghost) scene.setGhost({ ...d.ghost, x: d.x, z: d.z });
      sendDrag(d.id, d.x, d.z);
      const inHand = d.isPile && overHand(e);
      handEl.classList.toggle('dropping', inHand);
      d.inHand = inHand; d.target = d.isPile && !inHand ? scene.stackTarget(d.x, d.z, d.id) : null;
      scene.setMergeTarget(d.target);
    });
    const pointerUp = (e) => {
      const d = drag; drag = null; if (!d) return;
      canvas.style.cursor = 'default'; handEl.classList.remove('dropping'); scene.setMergeTarget(null);
      if (d.type === 'orbit') { if (!d.moved) objectMenu(e.clientX, e.clientY, d.id); return; }
      if (d.type !== 'obj' || !d.moved) return;
      if (d.x == null) { const v = client.objs[d.id]; if (v) send({ a: 'drop', id: d.id, x: v.x, z: v.z }); return; }
      release.add(d.id); setTimeout(() => { if (release.delete(d.id)) scene.clearOverride(d.id); }, 1500);
      if (ghostUntil === d.id) setTimeout(() => { if (ghostUntil === d.id) { ghostUntil = null; scene.setGhost(null); } }, 2000);
      if (d.inHand) send({ a: 'toHand', id: d.id }); else send({ a: 'drop', id: d.id, x: d.x, z: d.z, onto: d.target });
    };
    canvas.addEventListener('pointerup', pointerUp); canvas.addEventListener('pointercancel', pointerUp);
    canvas.addEventListener('pointerleave', () => { if (!drag) { scene.setHover(null); showTip(''); showPreview(null); } });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); scene.zoom(e.deltaY); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('dblclick', (e) => {
      if (!canAct()) return;
      const id = scene.pick(e.clientX, e.clientY), v = id && client.objs[id]; if (!v) return;
      if (v.k === 'pile') { if (v.n > 1) send({ a: 'draw', id, n: 1 }); else tap(v); }
      else if (v.k === 'die') send({ a: 'roll', id }); else send({ a: 'setv', id, v: v.v + 1 });
    });
    const tap = (v) => { const base = seatRot(me().seat); send({ a: 'setRot', id: v.id, r: v.r === base ? base + 1 : base }); };
    const winMove = (e) => handDragMove(e), winUp = (e) => handDragEnd(e);
    window.addEventListener('pointermove', winMove); window.addEventListener('pointerup', winUp);

    // ---- menus --------------------------------------------------------------------------------------
    function objectMenu(x, y, id) {
      const v = id && client.objs[id];
      if (!canAct()) { contextMenu(x, y, [{ label: 'Reset the camera', hint: 'Space', onClick: () => scene.resetView() }]); return; }
      const pt = scene.tablePoint(x, y) || { x: 0, z: 0 };
      if (!v) {
        contextMenu(x, y, [
          { label: 'Bring a deck…', onClick: () => deckMenu(null, x, y) },
          { label: 'Add a six-sided die here', onClick: () => send({ a: 'spawn', kind: 'die', sides: 6, ...pt }) },
          { label: 'Add a twenty-sided die here', onClick: () => send({ a: 'spawn', kind: 'die', sides: 20, ...pt }) },
          { label: 'Add a counter here', onClick: () => send({ a: 'spawn', kind: 'counter', v: 0, ...pt }) },
          { label: 'Add a card from the collection…', onClick: () => pickCard(pt) },
          { sep: true },
          { label: 'Straighten my cards', hint: 'U', onClick: () => send({ a: 'straighten' }) },
          { label: 'Reset the camera', hint: 'Space', onClick: () => scene.resetView() },
        ]); return;
      }
      const a = (label, hint, m) => ({ label, hint, onClick: () => send({ id, ...m }) });
      if (v.k === 'pile' && v.n > 1) contextMenu(x, y, [
        { title: `Pile of ${v.n}` },
        a('Draw a card', 'D', { a: 'draw', n: 1 }),
        { label: 'Draw several…', hint: '1-9', onClick: async () => { const n = await promptDlg('Draw cards', 'How many?', 5, { type: 'number' }); if (n > 0) send({ a: 'draw', id, n: +n }); } },
        a('Deal one to each player', '', { a: 'deal', n: 1 }),
        a('Shuffle', 'R', { a: 'shuffle' }), a('Flip the pile over', 'F', { a: 'flip' }), a('Turn a quarter', 'E', { a: 'rot', d: 1 }),
        { sep: true },
        a('Look through it…', 'S', { a: 'search' }), !v.up && a('Peek at the top card', 'P', { a: 'peek' }),
        { sep: true },
        a('Take the whole pile into my hand', '', { a: 'toHand' }),
        { label: 'Remove from the table', hint: 'Del', onClick: () => removeObj(v) },
      ]);
      else if (v.k === 'pile') contextMenu(x, y, [
        a('Flip', 'F', { a: 'flip' }), { label: 'Turn sideways / upright', hint: 'T', onClick: () => tap(v) }, a('Turn a quarter left', 'Q', { a: 'rot', d: -1 }), a('Turn a quarter right', 'E', { a: 'rot', d: 1 }),
        { sep: true },
        a('Take into my hand', 'H', { a: 'toHand' }), !v.up && a('Peek at it', 'P', { a: 'peek' }), a('Make a copy (token)', '', { a: 'clone' }),
        { sep: true }, { label: 'Remove from the table', hint: 'Del', onClick: () => removeObj(v) },
      ]);
      else if (v.k === 'die') contextMenu(x, y, [a('Roll', 'R', { a: 'roll' }), { sep: true }, a('Remove from the table', 'Del', { a: 'del' })]);
      else contextMenu(x, y, [
        a('Add 1', '+', { a: 'setv', v: v.v + 1 }), a('Subtract 1', '−', { a: 'setv', v: v.v - 1 }),
        { label: 'Set the value…', onClick: async () => { const n = await promptDlg('Counter', 'Value', v.v, { type: 'number' }); if (n != null && n !== '') send({ a: 'setv', id, v: +n }); } },
        { sep: true }, { title: 'Color' }, ...COUNTER_COLORS.map(([n, c]) => a(n, '', { a: 'setColor', color: c })),
        { sep: true }, a('Remove from the table', 'Del', { a: 'del' }),
      ]);
    }
    async function removeObj(v) {
      if (v.k === 'pile' && v.n > 1 && !await confirmDlg(`Remove this pile of ${v.n} cards from the table?`, 'Remove', true)) return;
      send({ a: 'del', id: v.id });
    }
    function deckMenu(anchor, x, y) {
      if (anchor) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
      const decks = loadDecks().filter(d => deckSize(d) > 0);
      contextMenu(x, y, [
        ...(decks.length ? decks.map(d => ({ label: d.name, hint: String(deckSize(d)), onClick: () => { const cards = deckCardList(d); if (cards.length < deckSize(d)) toast(`${deckSize(d) - cards.length} cards in that deck are no longer in the card data and were left out.`); if (cards.length) send({ a: 'loadDeck', name: d.name, cards }); } }))
          : [{ label: 'No saved decks yet. Build one in the Deck Builder.', disabled: true }]),
        { sep: true },
        { label: 'A random deck for testing', disabled: !app.rows.length, onClick: () => { const n = app.project.settings.deck.min || 40, cards = [], count = {}; let guard = 0; while (cards.length < n && guard++ < 5000) { const r = app.rows[Math.floor(Math.random() * app.rows.length)]; if ((count[r._id] || 0) < limitFor(r)) { count[r._id] = (count[r._id] || 0) + 1; cards.push(r._id); } } send({ a: 'loadDeck', name: 'Random test deck', cards }); } },
      ]);
    }
    function addMenu(anchor) {
      const r = anchor.getBoundingClientRect(), f = front;
      contextMenu(r.left, r.bottom + 4, [
        { label: 'Six-sided die', onClick: () => send({ a: 'spawn', kind: 'die', sides: 6, ...f() }) },
        { label: 'Twenty-sided die', onClick: () => send({ a: 'spawn', kind: 'die', sides: 20, ...f() }) },
        { label: 'Counter', onClick: () => send({ a: 'spawn', kind: 'counter', v: 0, ...f() }) },
        { label: 'A card from the collection…', onClick: () => pickCard(f()) },
      ]);
    }
    function pickCard(pt) {
      const q = h('input', { type: 'search', placeholder: 'Search cards…', autofocus: true }), grid = h('div.search-grid', { style: { marginTop: '12px' } });
      const draw = () => {
        const s = q.value.trim().toLowerCase();
        const list = (s ? app.rows.filter(r => app.rawFields.some(f => String(r[f]).toLowerCase().includes(s))) : app.rows).slice(0, 48);
        fill(grid, list.map(r => { const img = h('img', { alt: r._name }); setThumb(img, r._id, 160); return h('div.sc', { onclick: () => { send({ a: 'spawn', kind: 'card', cid: r._id, x: pt.x + (Math.random() - 0.5) * 4, z: pt.z + (Math.random() - 0.5) * 4 }); toast(`Added ${r._name}`); } }, img, h('small', r._name)); }));
      };
      q.addEventListener('input', debounce(draw, 120)); draw();
      modal({ title: 'Add a card from the collection', wide: true, body: h('div', h('p.muted', 'Click a card to put a copy on the table. Copies made this way are removed when the game is reset.'), q, grid), buttons: [{ label: 'Done', primary: true }] });
    }
    function showSearch(m) {
      let cards = m.cards.slice();
      const grid = h('div.search-grid'), dest = h('select', h('option', { value: 'hand' }, 'my hand'), h('option', { value: 'table' }, 'the table, face up'));
      const draw = () => fill(grid, cards.length ? cards.map((c, i) => { const img = h('img', { alt: '' }); setThumb(img, c.cid, 160); return h('div.sc', { onclick: () => { send({ a: 'pull', id: m.id, iid: c.iid, to: dest.value }); cards = cards.filter(x => x !== c); draw(); } }, img, h('small', (i === 0 ? 'Top · ' : '') + (app.byId.get(c.cid)?._name || c.cid))); }) : h('p.muted', 'The pile is empty.'));
      draw();
      modal({
        title: `Looking through ${m.cards.length} cards`, wide: true,
        body: h('div', h('div.row', { style: { marginBottom: '12px' } }, h('span.muted', 'Click a card to move it to'), dest, h('span.spacer'), h('small.muted', 'Shown top card first. Everyone can see that you are looking.')), grid),
        buttons: [{ label: 'Shuffle the pile and close', onClick: () => send({ a: 'shuffle', id: m.id }) }, { label: 'Close', primary: true }],
      });
    }
    function showPeek(m) {
      const img = h('img', { alt: '', style: { width: '300px', borderRadius: '13px', display: 'block', margin: '0 auto', aspectRatio: '5/7' } }); setThumb(img, m.cid, 330);
      modal({ title: 'Only you can see this', body: h('div', img, h('p.muted', { style: { textAlign: 'center', marginTop: '10px' } }, app.byId.get(m.cid)?._name || m.cid)), buttons: [{ label: 'Close', primary: true }] });
    }
    function showHelp() {
      const k = (keys, what) => [h('span', keys.split(' ').map(x => [h('kbd', x), ' '])), h('span', what)];
      modal({
        title: 'Controls', wide: true, buttons: [{ label: 'Close', primary: true }],
        body: h('div', h('div.help-keys',
          k('Drag', 'Move a card, die or counter. Dragging a pile lifts its top card.'), k('Shift + drag', 'Move a whole pile.'),
          k('Drop on a pile', 'Stack onto it (it lights up green). Drop on your hand area to take cards into hand.'),
          k('Double-click', 'A deck: draw a card. A card: turn it sideways or upright. A die: roll. A counter: add 1.'),
          k('Right-click', 'Menu for whatever is under the cursor, or for the table.'), k('Alt + drag from hand', 'Play a card face down.'),
          k('F', 'Flip'), k('Q E', 'Turn a quarter left or right'), k('T', 'Turn sideways / upright'), k('R', 'Shuffle a pile, or roll a die'), k('D', 'Draw a card from the pile under the cursor (1 to 9 draws that many)'),
          k('H', 'Take the card under the cursor into your hand'), k('S', 'Look through a pile'), k('P', 'Peek at a face-down card'), k('+ −', 'Change a counter (Shift for 5)'), k('U', 'Straighten all of your cards'), k('Del', 'Remove from the table'),
          k('Right-drag', 'Orbit the camera'), k('Drag the table', 'Slide the camera (also W A S D)'), k('Wheel', 'Zoom'), k('Space', 'Reset the camera')),
          h('p.muted', { style: { marginTop: '14px' } }, 'Nothing here enforces rules. Hands, face-down cards and the order of decks are hidden from the other players; everything you do to them is written to the table log.')),
      });
    }

    // ---- keyboard --------------------------------------------------------------------------------------
    function onKey(e) {
      if (isTyping(e) || document.querySelector('.modal-back') || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      const panStep = { w: [0, 40], s: [0, -40], a: [40, 0], d2: [-40, 0], arrowup: [0, 40], arrowdown: [0, -40], arrowleft: [40, 0], arrowright: [-40, 0] };
      if (k === ' ') { e.preventDefault(); scene.resetView(); return; }
      if (k.startsWith('arrow')) { e.preventDefault(); scene.pan(...panStep[k]); return; }
      if (!canAct()) { if ('ws'.includes(k)) scene.pan(...panStep[k]); return; }
      const id = scene.hover, v = id && client.objs[id];
      if (!v) { if (k === 'w' || k === 's' || k === 'a') scene.pan(...panStep[k]); else if (k === 'd') scene.pan(...panStep.d2); else if (k === 'u') send({ a: 'straighten' }); return; }
      if (v.held && v.held !== client.pid) return;
      const pile = v.k === 'pile';
      if (k === 'f' && pile) send({ a: 'flip', id });
      else if ((k === 'q' || k === 'e') && pile) send({ a: 'rot', id, d: k === 'e' ? 1 : -1 });
      else if (k === 't' && pile) tap(v);
      else if (k === 'r') { if (pile && v.n > 1) send({ a: 'shuffle', id }); else if (v.k === 'die') send({ a: 'roll', id }); }
      else if (k === 'd' && pile) send({ a: 'draw', id, n: 1 });
      else if (/^[1-9]$/.test(k) && pile) send({ a: 'draw', id, n: +k });
      else if (k === 'h' && pile && v.n === 1) send({ a: 'toHand', id });
      else if (k === 's' && pile && v.n > 1) send({ a: 'search', id });
      else if (k === 'p' && pile && !v.up) send({ a: 'peek', id });
      else if ((k === '+' || k === '=') && v.k === 'counter') send({ a: 'setv', id, v: v.v + (e.shiftKey && k === '=' ? 1 : e.shiftKey ? 5 : 1) });
      else if ((k === '-' || k === '_') && v.k === 'counter') send({ a: 'setv', id, v: v.v - (k === '_' ? 5 : 1) });
      else if (k === 'u') send({ a: 'straighten' });
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); removeObj(v); }
    }
    document.addEventListener('keydown', onKey);

    // ---- wiring ------------------------------------------------------------------------------------------
    const applyAll = () => { scene.setSeat(me().seat); scene.sync(client.objs, client.players); drawBar(); drawPlates(); drawHand(); drawLog(); };
    const offs = [
      client.ev.on('welcome', applyAll),
      client.ev.on('patch', (m) => {
        if (m.objs) {
          for (const id of Object.keys(m.objs)) { if (release.delete(id)) scene.clearOverride(id); if (ghostUntil === id && m.objs[id] && !(drag && drag.id === id)) { ghostUntil = null; scene.setGhost(null); } }
          scene.sync(client.objs, client.players);
          if (scene.hover && !client.objs[scene.hover]) { scene.setHover(null); showTip(''); showPreview(null); }
        }
        if (m.players || m.hands) drawPlates();
        if (m.players) drawBar();
        if (m.hand) drawHand();
        if (m.log) drawLog();
      }),
      client.ev.on('drag', (m) => scene.remoteDrag(m.id, m.x, m.z)),
      client.ev.on('priv', (m) => { if (m.kind === 'search') showSearch(m); else if (m.kind === 'peek') showPeek(m); }),
      client.ev.on('notice', (m) => { if (m.kind === 'rev') { banner.className = 'banner info'; banner.textContent = 'Your card data or templates differ from the host\'s. Reload to pull the latest; if this stays, the host has changes that are not published yet.'; banner.hidden = false; setTimeout(() => { banner.hidden = true; }, 15000); } }),
      client.ev.on('closed', async () => {
        if (S?.client !== client || S.isHost) return;
        banner.className = 'banner'; banner.textContent = 'The connection to the host was lost. Trying to reconnect…'; banner.hidden = false;
        for (let i = 0; i < 20 && S?.client === client; i++) {
          await new Promise(r => setTimeout(r, 2500));
          if (S?.client !== client) return;
          try { await S.reconnect(); banner.hidden = true; toast('Reconnected', 'ok'); return; } catch { /* keep trying */ }
        }
        if (S?.client === client) showLobby('The match could not be reached any more. The host may have ended it.');
      }),
      app.ev.on('thumbs-reset', () => { scene.resetTextures(); scene.sync(client.objs, client.players); scene.setPlayers(client.players, client.hands, client.pid); drawHand(); }),
    ];
    const ro = new ResizeObserver(() => scene.resize()); ro.observe(root);
    const ping = setInterval(() => { if (!S.isHost) send({ a: 'ping' }); }, 8000);
    const bye = () => { try { client.conn?.close(); S.transport?.close(); } catch { } };
    window.addEventListener('pagehide', bye);
    cleanup.push(() => { offs.forEach(f => f()); ro.disconnect(); clearInterval(ping); document.removeEventListener('keydown', onKey); window.removeEventListener('pointermove', winMove); window.removeEventListener('pointerup', winUp); window.removeEventListener('pagehide', bye); scene.destroy(); });
    applyAll();
    if (S.isHost && S.kind !== 'solo') toast(`Match ${S.code} is open. Copy the invitation link and send it to the other players.`, 'ok');
  }

  function teardown() {
    while (cleanup.length) { try { cleanup.pop()(); } catch (e) { console.warn(e); } }
    if (S) { try { S.client.conn?.close(); } catch { } try { S.transport?.close(); } catch { } S = null; }
    closeMenu();
  }

  showLobby();
  return {
    unmount: teardown,
    guard: async () => !S || S.kind === 'solo' || await confirmDlg(S.isHost ? 'Leaving this page ends the match for everyone.' : 'Leave the match?', 'Leave'),
  };
}
