// Connections between the host's browser and the other players.
//  - 'peer':  WebRTC data channels through PeerJS (real online play)
//  - 'local': BroadcastChannel between tabs of one browser (for trying things out)
// Both give the same tiny interface: conn.send(msg), conn.onMsg, conn.onClose, conn.close().

import { app } from '../core/state.js';
import { uid } from '../core/util.js';
import { loadScript } from './export.js';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode() { const r = new Uint32Array(6); crypto.getRandomValues(r); return [...r].map(v => ALPHABET[v % ALPHABET.length]).join(''); }
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const peerId = (code) => 'ccgsuite-' + app.project.name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) + '-' + code;

function peerOptions() {
  const n = app.project.settings.net || {}, o = { debug: 1 };
  if (n.host) { o.host = n.host; o.port = +n.port || 443; o.path = n.path || '/'; o.secure = n.secure !== false; }
  const ice = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (n.iceServers) { try { ice.push(...JSON.parse(n.iceServers)); } catch { /* ignored: validated in settings */ } }
  o.config = { iceServers: ice };
  return o;
}
function wrapPeerConn(c) {
  const conn = { onMsg: null, onClose: null, closed: false, send: (m) => { if (c.open) c.send(m); }, close: () => { try { c.close(); } catch { } } };
  const closed = () => { if (!conn.closed) { conn.closed = true; conn.onClose?.(); } };
  c.on('data', (d) => conn.onMsg?.(d)); c.on('close', closed); c.on('error', closed);
  c.peerConnection?.addEventListener?.('iceconnectionstatechange', () => { const st = c.peerConnection.iceConnectionState; if (st === 'failed' || st === 'closed') closed(); });
  return conn;
}

/** Start hosting. Resolves to {onConn, close} once the match code is registered. */
export async function hostTransport(code, kind) {
  if (kind === 'local') {
    const bc = new BroadcastChannel('ccg-match-' + code), conns = new Map(), t = { onConn: null, close: () => { bc.postMessage({ to: '*', type: 'close' }); bc.close(); } };
    bc.onmessage = (e) => {
      const m = e.data; if (m.to !== 'host') return;
      if (m.type === 'open') {
        const conn = { onMsg: null, onClose: null, send: (d) => bc.postMessage({ to: m.from, type: 'msg', data: d }), close: () => { bc.postMessage({ to: m.from, type: 'close' }); conns.delete(m.from); } };
        conns.set(m.from, conn); bc.postMessage({ to: m.from, type: 'opened' }); t.onConn?.(conn);
      } else if (m.type === 'msg') conns.get(m.from)?.onMsg?.(m.data);
      else if (m.type === 'close') { const c = conns.get(m.from); conns.delete(m.from); c?.onClose?.(); }
    };
    return t;
  }
  await loadScript('vendor/peerjs.min.js');
  return new Promise((res, rej) => {
    const peer = new Peer(peerId(code), peerOptions());
    const t = { onConn: null, onStatus: null, close: () => peer.destroy() };
    let opened = false;
    peer.on('open', () => { opened = true; res(t); t.onStatus?.('online'); });
    peer.on('connection', (c) => c.on('open', () => t.onConn?.(wrapPeerConn(c))));
    peer.on('disconnected', () => { t.onStatus?.('reconnecting'); setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 2500); });
    peer.on('error', (e) => {
      if (!opened) { rej(new Error(e.type === 'unavailable-id' ? 'code-taken' : 'Could not reach the connection server (' + (e.type || e.message) + '). Check your internet connection and try again.')); peer.destroy(); }
      else console.warn('peer error', e.type, e.message);
    });
  });
}

/** Connect to a host. Resolves to a conn, or rejects with a readable message. */
export async function joinTransport(code, kind) {
  if (kind === 'local') {
    const bc = new BroadcastChannel('ccg-match-' + code), me = uid('c');
    return new Promise((res, rej) => {
      const conn = { onMsg: null, onClose: null, send: (d) => bc.postMessage({ to: 'host', from: me, type: 'msg', data: d }), close: () => { bc.postMessage({ to: 'host', from: me, type: 'close' }); bc.close(); } };
      const timer = setTimeout(() => { bc.close(); rej(new Error('No match with that code is open in this browser.')); }, 2500);
      bc.onmessage = (e) => {
        const m = e.data; if (m.to !== me && m.to !== '*') return;
        if (m.type === 'opened') { clearTimeout(timer); res(conn); }
        else if (m.type === 'msg') conn.onMsg?.(m.data);
        else if (m.type === 'close') conn.onClose?.();
      };
      bc.postMessage({ to: 'host', from: me, type: 'open' });
    });
  }
  await loadScript('vendor/peerjs.min.js');
  return new Promise((res, rej) => {
    const peer = new Peer(peerOptions());
    let done = false;
    const fail = (msg) => { if (done) return; done = true; clearTimeout(timer); peer.destroy(); rej(new Error(msg)); };
    const timer = setTimeout(() => fail('Could not connect to the host. They may have closed the match, or a firewall on one side is blocking direct connections.'), 20000);
    peer.on('open', () => {
      const c = peer.connect(peerId(code), { reliable: true });
      c.on('open', () => { if (done) return; done = true; clearTimeout(timer); const conn = wrapPeerConn(c); const close = conn.close; conn.close = () => { close(); peer.destroy(); }; res(conn); });
      c.on('error', () => fail('The connection to the host failed.'));
    });
    peer.on('error', (e) => fail(e.type === 'peer-unavailable' ? 'There is no open match with that code. Check the code, or ask the host to send a new link.' : 'Could not reach the connection server (' + (e.type || e.message) + ').'));
  });
}

/** In-page connection for the host's own seat. Messages are copied so neither side shares objects. */
export function loopback() {
  const copy = (m) => JSON.parse(JSON.stringify(m));
  const a = { onMsg: null, onClose: null, send: (m) => b.onMsg?.(copy(m)), close() { } };
  const b = { onMsg: null, onClose: null, send: (m) => a.onMsg?.(copy(m)), close() { } };
  return [a, b];
}
