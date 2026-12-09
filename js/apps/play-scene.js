// The 3D table: draws whatever the match view says is on the table, and answers "what is under the cursor".

import * as THREE from '../../vendor/three.min.js';
import { app } from '../core/state.js';
import { drawCardCanvasReady, drawBackCanvasReady } from '../core/render.js';
import { TABLE, CARD } from './play-state.js';

const BACK = '\u0000back';
const SEAT_THETA = [0, Math.PI, -Math.PI / 2, Math.PI / 2];
const HAND_ALPHA = [Math.PI, 0, Math.PI / 2, -Math.PI / 2];
const LIFT = 5;

function roundedRect(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
function flatGeo(w, h, r) {
  const g = new THREE.ShapeGeometry(roundedRect(w, h, r), 6), pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) + h / 2) / h);
  g.rotateX(-Math.PI / 2);
  return g;
}
const faceGeo = flatGeo(CARD.w, CARD.h, 0.32);
const outlineGeo = flatGeo(CARD.w + 0.7, CARD.h + 0.7, 0.6);
const bodyGeo = new THREE.ExtrudeGeometry(roundedRect(CARD.w, CARD.h, 0.32), { depth: 1, bevelEnabled: false, curveSegments: 6 }); bodyGeo.rotateX(-Math.PI / 2);

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

export class TableScene {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    this.maxAniso = r.capabilities.getMaxAnisotropy();
    const scene = this.scene = new THREE.Scene(); scene.background = new THREE.Color('#0e1013');
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 900);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f9a, 1.55));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.5); sun.position.set(-45, 150, 55); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); const sc = sun.shadow.camera; sc.left = -95; sc.right = 95; sc.top = 95; sc.bottom = -95; sc.near = 20; sc.far = 320; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 3;
    scene.add(sun);
    this.buildTable();
    this.entries = new Map(); this.tex = new Map(); this.texQueue = Promise.resolve();
    this.overrides = new Map(); this.hover = null; this.mergeTarget = null; this.ghost = null;
    this.raycaster = new THREE.Raycaster(); this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.cam = { target: new THREE.Vector3(), dist: 150, theta: 0, phi: 0.6 }; this.seat = 0;
    this.labels = new THREE.Group(); scene.add(this.labels); this.hands = new THREE.Group(); scene.add(this.hands);
    this.sideMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d0, roughness: 0.9 });
    this.dieTex = new Map(); this.counterTex = new Map();
    this.players = {}; this.needs = true; this.last = performance.now(); this.disposed = false;
    this.resize(); this.setSeat(0);
    const loop = (t) => { if (this.disposed) return; this.raf = requestAnimationFrame(loop); this.frame(t); };
    this.raf = requestAnimationFrame(loop);
  }

  buildTable() {
    const felt = canvasTex(1024, 700, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 60, w / 2, h / 2, w * 0.62); g.addColorStop(0, '#2f6a5c'); g.addColorStop(1, '#1d4439');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 26000; i++) { c.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)'; c.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
      c.strokeStyle = 'rgba(255,255,255,0.10)'; c.lineWidth = 3; c.strokeRect(26, 26, w - 52, h - 52);
    });
    const top = new THREE.Mesh(new THREE.PlaneGeometry(TABLE.w, TABLE.d), new THREE.MeshStandardMaterial({ map: felt, roughness: 1 }));
    top.rotation.x = -Math.PI / 2; top.receiveShadow = true; this.scene.add(top); this.tableMesh = top;
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a3222, roughness: 0.7 }), rim = 5, hgt = 2.4;
    for (const [w, d, x, z] of [[TABLE.w + 2 * rim, rim, 0, -(TABLE.d + rim) / 2], [TABLE.w + 2 * rim, rim, 0, (TABLE.d + rim) / 2], [rim, TABLE.d, -(TABLE.w + rim) / 2, 0], [rim, TABLE.d, (TABLE.w + rim) / 2, 0]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, d), wood); m.position.set(x, hgt / 2 - 1.2, z); m.receiveShadow = true; m.castShadow = true; this.scene.add(m);
    }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -1.3; floor.receiveShadow = true; this.scene.add(floor);
  }

  // ---- textures ----------------------------------------------------------------------
  texFor(key) {
    let t = this.tex.get(key); if (t) return t;
    t = canvasTex(8, 8, (c) => { c.fillStyle = key === BACK ? '#232a40' : '#8f8a7c'; c.fillRect(0, 0, 8, 8); });
    this.tex.set(key, t);
    this.texQueue = this.texQueue.then(async () => {
      if (this.disposed) return;
      const row = app.byId.get(key);
      let cv;
      if (key === BACK) cv = await drawBackCanvasReady({ width: 384, round: false });
      else if (row) cv = await drawCardCanvasReady(row, { width: 512, round: false });
      else { cv = document.createElement('canvas'); cv.width = 384; cv.height = 538; const c = cv.getContext('2d'); c.fillStyle = '#d9d2c0'; c.fillRect(0, 0, 384, 538); c.fillStyle = '#333'; c.font = '600 26px Inter'; c.textAlign = 'center'; c.fillText('Unknown card', 192, 250); c.font = '20px Inter'; c.fillText(String(key).slice(0, 26), 192, 286); }
      t.dispose(); t.image = cv; t.anisotropy = this.maxAniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; this.needs = true;
      await new Promise(r => setTimeout(r, 0));
    }).catch(e => console.warn('card texture failed', e));
    return t;
  }
  resetTextures() { for (const t of this.tex.values()) t.dispose(); this.tex.clear(); for (const e of this.entries.values()) if (e.k === 'pile') e.sig = null; this.needs = true; }

  // ---- camera ---------------------------------------------------------------------------
  setSeat(seat) { this.seat = seat; this.resetView(); }
  resetView() {
    const th = SEAT_THETA[this.seat] ?? 0, spectator = this.seat < 0;
    this.cam.theta = th; this.cam.phi = spectator ? 0.25 : 0.55; this.cam.dist = spectator ? 150 : this.seat >= 2 ? 146 : 118;
    this.cam.target.set(Math.sin(th) * 7, 0, Math.cos(th) * 7); this.applyCam();
  }
  applyCam() {
    const c = this.cam, sp = Math.sin(c.phi);
    this.camera.position.set(c.target.x + c.dist * sp * Math.sin(c.theta), c.dist * Math.cos(c.phi), c.target.z + c.dist * sp * Math.cos(c.theta));
    this.camera.lookAt(c.target); this.needs = true;
  }
  orbit(dx, dy) { this.cam.theta -= dx * 0.006; this.cam.phi = Math.max(0.03, Math.min(1.38, this.cam.phi - dy * 0.006)); this.applyCam(); }
  pan(dx, dy) {
    const c = this.cam, k = c.dist * 0.0014, cs = Math.cos(c.theta), sn = Math.sin(c.theta);
    c.target.x = THREE.MathUtils.clamp(c.target.x + (-dx * cs - dy * sn) * k, -TABLE.w / 2, TABLE.w / 2);
    c.target.z = THREE.MathUtils.clamp(c.target.z + (dx * sn - dy * cs) * k, -TABLE.d / 2, TABLE.d / 2); this.applyCam();
  }
  zoom(delta) { this.cam.dist = Math.max(22, Math.min(300, this.cam.dist * Math.exp(delta * 0.0012))); this.applyCam(); }
  resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.needs = true;
  }

  // ---- picking ----------------------------------------------------------------------------
  ray(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    return this.raycaster.ray;
  }
  pick(cx, cy, exclude) {
    this.ray(cx, cy);
    const meshes = []; for (const e of this.entries.values()) if (e.id !== exclude && !e.ghost) meshes.push(...e.pickables);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.id : null;
  }
  tablePoint(cx, cy) {
    const p = new THREE.Vector3();
    if (!this.ray(cx, cy).intersectPlane(this.plane, p)) return null;
    return { x: THREE.MathUtils.clamp(p.x, -TABLE.w / 2 + 2, TABLE.w / 2 - 2), z: THREE.MathUtils.clamp(p.z, -TABLE.d / 2 + 2, TABLE.d / 2 - 2) };
  }
  /** Pile whose centre is close enough to (x,z) to stack onto. */
  stackTarget(x, z, exclude) {
    let best = null, bd = 2.6;
    for (const e of this.entries.values()) { if (e.k !== 'pile' || e.id === exclude || e.ghost || e.view.held) continue; const d = Math.hypot(e.view.x - x, e.view.z - z); if (d < bd) { bd = d; best = e.id; } }
    return best;
  }

  // ---- objects ---------------------------------------------------------------------------------
  makePile(id) {
    const group = new THREE.Group(), inner = new THREE.Group(); group.add(inner);
    const body = new THREE.Mesh(bodyGeo, this.sideMat); body.castShadow = true; body.receiveShadow = true;
    const top = new THREE.Mesh(faceGeo, new THREE.MeshStandardMaterial({ roughness: 0.75 })); top.receiveShadow = true;
    const bottom = new THREE.Mesh(faceGeo, new THREE.MeshStandardMaterial({ roughness: 0.75 })); bottom.rotation.z = Math.PI; bottom.position.y = -0.004;
    const outline = new THREE.Mesh(outlineGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })); outline.position.y = 0.002; outline.visible = false;
    inner.add(body, top, bottom); group.add(outline);
    body.userData.id = top.userData.id = id;
    this.scene.add(group);
    return { id, k: 'pile', group, inner, body, top, bottom, outline, pickables: [body, top], flip: 0, shuf: 0, cur: null, ry: 0, height: 0.05 };
  }
  dieTexture(n) {
    if (!this.dieTex.has(n)) this.dieTex.set(n, canvasTex(128, 128, (c) => { c.fillStyle = '#efe9da'; c.fillRect(0, 0, 128, 128); c.fillStyle = '#1c1c20'; c.font = '700 84px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(n, 64, 70); if (n === 6 || n === 9) c.fillRect(42, 106, 44, 6); }));
    return this.dieTex.get(n);
  }
  makeDie(id, sides) {
    let mesh, normals = [];
    if (sides === 6) {
      const vals = [2, 5, 1, 6, 3, 4];
      mesh = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.8, 2.8), vals.map(v => new THREE.MeshStandardMaterial({ map: this.dieTexture(v), roughness: 0.5 })));
      const ns = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      vals.forEach((v, i) => { normals[v] = new THREE.Vector3(...ns[i]); });
      mesh.userData.half = 1.4;
    } else {
      const g = new THREE.IcosahedronGeometry(2.3, 0), pos = g.attributes.position, uv = g.attributes.uv, cw = 1 / 5, chh = 1 / 4;
      for (let f = 0; f < 20; f++) {
        const cx = (f % 5 + 0.5) * cw, cy = 1 - (Math.floor(f / 5) + 0.5) * chh, R = 0.47;
        uv.setXY(f * 3, cx, cy + R * chh); uv.setXY(f * 3 + 1, cx - R * 0.866 * cw, cy - R * 0.5 * chh); uv.setXY(f * 3 + 2, cx + R * 0.866 * cw, cy - R * 0.5 * chh);
        const n = new THREE.Vector3(); for (let k = 0; k < 3; k++) n.add(new THREE.Vector3().fromBufferAttribute(pos, f * 3 + k)); normals[f + 1] = n.normalize();
      }
      if (!this.d20Tex) this.d20Tex = canvasTex(1280, 1024, (c) => { c.fillStyle = '#efe9da'; c.fillRect(0, 0, 1280, 1024); c.fillStyle = '#1c1c20'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 96px "Barlow Condensed", sans-serif'; for (let f = 0; f < 20; f++) { const x = (f % 5 + 0.5) * 256, y = (Math.floor(f / 5) + 0.5) * 256 + 14; c.fillText(f + 1, x, y); if (f + 1 === 6 || f + 1 === 9) c.fillRect(x - 22, y + 44, 44, 6); } });
      mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: this.d20Tex, roughness: 0.45, flatShading: true }));
      mesh.userData.half = 1.83;
    }
    mesh.castShadow = true; mesh.userData.id = id;
    const group = new THREE.Group(); group.add(mesh); this.scene.add(group);
    return { id, k: 'die', group, mesh, normals, pickables: [mesh], rollT: 0, cur: null, height: mesh.userData.half * 2, q: new THREE.Quaternion() };
  }
  counterTexture(v, color) {
    const key = color + '|' + v;
    if (!this.counterTex.has(key)) {
      if (this.counterTex.size > 400) { for (const t of this.counterTex.values()) t.dispose(); this.counterTex.clear(); }
      this.counterTex.set(key, canvasTex(128, 128, (c) => { c.fillStyle = color; c.fillRect(0, 0, 128, 128); c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 8; c.beginPath(); c.arc(64, 64, 54, 0, 7); c.stroke(); c.font = `700 ${String(v).length > 2 ? 52 : 70}px "Barlow Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 9; c.strokeStyle = '#101014'; c.lineJoin = 'round'; c.strokeText(v, 64, 68); c.fillStyle = '#fff'; c.fillText(v, 64, 68); }));
    }
    return this.counterTex.get(key);
  }
  makeCounter(id) {
    const side = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.6 }), top = new THREE.MeshStandardMaterial({ roughness: 0.6 });
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.6, 40), [side, top, side]); mesh.position.y = 0.3; mesh.castShadow = true; mesh.userData.id = id;
    const group = new THREE.Group(); group.add(mesh); this.scene.add(group);
    return { id, k: 'counter', group, mesh, side, top, pickables: [mesh], cur: null, height: 0.55 };
  }
  dispose(e) {
    this.scene.remove(e.group);
    if (e.k === 'pile') { e.top.material.dispose(); e.bottom.material.dispose(); e.outline.material.dispose(); }
    else if (e.k === 'counter') { e.side.dispose(); e.top.dispose(); }
  }

  /** Bring the scene in line with the match view. */
  sync(objs, players) {
    this.players = players || this.players;
    const seen = new Set();
    for (const v of Object.values(objs)) {
      seen.add(v.id);
      let e = this.entries.get(v.id);
      if (!e) {
        e = v.k === 'pile' ? this.makePile(v.id) : v.k === 'die' ? this.makeDie(v.id, v.sides) : this.makeCounter(v.id);
        this.entries.set(v.id, e); e.fresh = true;
      }
      this.updateEntry(e, v);
    }
    for (const [id, e] of this.entries) if (!seen.has(id) && !e.ghost) { this.dispose(e); this.entries.delete(id); this.overrides.delete(id); }
    this.layer(); this.needs = true;
  }
  updateEntry(e, v) {
    const prev = e.view; e.view = v;
    if (e.k === 'pile') {
      const sig = `${v.up}|${v.top}|${v.n}`;
      if (sig !== e.sig) {
        e.sig = sig; e.height = Math.max(0.05, v.n * CARD.t);
        e.body.scale.y = e.height; e.top.position.y = e.height + 0.003;
        e.top.material.map = this.texFor(v.up ? v.top : BACK);
        e.bottom.material.map = this.texFor(v.up ? BACK : (prev && prev.up && prev.top && v.n === 1 ? prev.top : BACK));
        e.top.material.needsUpdate = e.bottom.material.needsUpdate = true;
      }
      if (prev && prev.up !== v.up) e.flip = 1;
      if (prev && (prev.sh || 0) !== (v.sh || 0)) e.shuf = 1;
      e.ryTarget = -v.r * Math.PI / 2; if (e.fresh) e.ry = e.ryTarget;
    } else if (e.k === 'die') {
      const q = new THREE.Quaternion().setFromUnitVectors(e.normals[v.v] || e.normals[1], new THREE.Vector3(0, 1, 0));
      if (prev && prev.roll !== v.roll) { e.rollT = 1; e.rollAxis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6.28)); e.q.copy(q); }
      else if (!prev || prev.v !== v.v) e.q.copy(q);
      if (!e.rollT) e.mesh.quaternion.copy(e.q);
      e.mesh.position.y = e.mesh.userData.half;
    } else {
      e.top.map = this.counterTexture(v.v, v.color || '#e2b34d'); e.top.needsUpdate = true; e.mesh.rotation.y = (SEAT_THETA[this.seat] ?? 0) + Math.PI / 2; e.side.color.set(v.color || '#e2b34d').multiplyScalar(0.55);
    }
  }
  footprint(e) {
    if (e.k === 'pile') return e.view.r % 2 ? [CARD.h / 2, CARD.w / 2] : [CARD.w / 2, CARD.h / 2];
    return e.k === 'die' ? [1.5, 1.5] : [2.1, 2.1];
  }
  posOf(e) { const o = this.overrides.get(e.id); return o || e.view; }
  /** Resting height of everything: things dropped later sit on top of what they overlap. */
  layer() {
    const list = [...this.entries.values()].filter(e => !e.ghost).sort((a, b) => a.view.zi - b.view.zi), placed = [];
    for (const e of list) {
      const p = this.posOf(e), [hx, hz] = this.footprint(e), lifted = !!e.view.held || this.overrides.has(e.id);
      let base = 0;
      if (!lifted) for (const q of placed) if (Math.abs(p.x - q.x) < hx + q.hx && Math.abs(p.z - q.z) < hz + q.hz) base = Math.max(base, q.top);
      e.target = { x: p.x, y: lifted ? Math.max(LIFT, base + 1) : base + 0.01, z: p.z };
      if (!lifted) placed.push({ x: p.x, z: p.z, hx, hz, top: base + e.height });
      if (e.fresh) { e.cur = { ...e.target }; e.fresh = false; }
    }
  }
  setOverride(id, x, z) { this.overrides.set(id, { x, z }); const e = this.entries.get(id); if (e) { e.target = { x, y: Math.max(LIFT, e.target?.y || 0), z }; e.cur.x = x; e.cur.z = z; } this.needs = true; }
  clearOverride(id) { if (this.overrides.delete(id)) { this.layer(); this.needs = true; } }
  remoteDrag(id, x, z) { const e = this.entries.get(id); if (e && !this.overrides.has(id)) { e.view.x = x; e.view.z = z; if (e.target) { e.target.x = x; e.target.z = z; } this.needs = true; } }
  setHover(id) { if (this.hover !== id) { this.hover = id; this.needs = true; } }
  setMergeTarget(id) { if (this.mergeTarget !== id) { this.mergeTarget = id; this.needs = true; } }
  /** A card that exists only on this screen while it is being carried (from the hand, or off a deck). */
  setGhost(g) {
    if (!g) { if (this.ghost) { this.dispose(this.ghost); this.entries.delete('\u0000ghost'); this.ghost = null; this.needs = true; } return; }
    if (!this.ghost) { this.ghost = this.makePile('\u0000ghost'); this.ghost.ghost = true; this.ghost.pickables = []; this.entries.set('\u0000ghost', this.ghost); this.ghost.sigG = null; }
    const e = this.ghost, sig = g.cid + '|' + g.up;
    if (sig !== e.sigG) { e.sigG = sig; e.top.material.map = this.texFor(g.up && g.cid ? g.cid : BACK); e.top.material.needsUpdate = true; e.bottom.material.map = this.texFor(BACK); e.body.scale.y = 0.05; e.top.position.y = 0.053; }
    e.view = { held: null, r: g.r, x: g.x, z: g.z, zi: Infinity }; e.ry = e.ryTarget = -g.r * Math.PI / 2;
    e.cur = e.target = { x: g.x, y: LIFT, z: g.z }; this.needs = true;
  }

  setPlayers(players, hands, me) {
    this.players = players;
    while (this.labels.children.length) { const s = this.labels.children.pop(); s.material.map.dispose(); s.material.dispose(); }
    while (this.hands.children.length) this.hands.remove(this.hands.children[0]);
    const backMat = this.backMat || (this.backMat = new THREE.MeshStandardMaterial({ map: this.texFor(BACK), roughness: 0.8, side: THREE.DoubleSide }));
    for (const p of Object.values(players)) {
      if (p.seat < 0) continue;
      const th = SEAT_THETA[p.seat], ex = Math.sin(th) * (TABLE.w / 2 + 2.5) * Math.abs(Math.sin(th)), ez = Math.cos(th) * (TABLE.d / 2 + 2.5) * Math.abs(Math.cos(th));
      const tex = canvasTex(512, 96, (c) => { c.font = '700 54px "Barlow Condensed", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 10; c.strokeStyle = '#0b0c0f'; c.lineJoin = 'round'; const label = p.name + (p.online ? '' : ' (away)'); c.strokeText(label, 256, 50); c.fillStyle = p.color; c.fillText(label, 256, 50); });
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true })); sp.scale.set(26, 4.9, 1); sp.position.set(ex * 1.06, 3, ez * 1.06); sp.renderOrder = 5; this.labels.add(sp);
      const n = Math.min(14, hands[p.id] || 0);
      if (p.id !== me && n) {
        const g = new THREE.Group(); g.rotation.y = HAND_ALPHA[p.seat]; g.position.set(ex, 0, ez);
        for (let i = 0; i < n; i++) { const m = new THREE.Mesh(faceGeo, backMat); m.rotation.x = 1.25; m.position.set((i - (n - 1) / 2) * 2.3, CARD.h / 2 + 0.6, i * 0.02 - 1.5); m.castShadow = true; g.add(m); }
        this.hands.add(g);
      }
    }
    this.needs = true;
  }

  // ---- frame ---------------------------------------------------------------------------------
  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    let active = false; const k = 1 - Math.exp(-dt * 20);
    for (const e of this.entries.values()) {
      if (!e.target || !e.cur) continue;
      const c = e.cur, t = e.target;
      if (Math.abs(c.x - t.x) + Math.abs(c.y - t.y) + Math.abs(c.z - t.z) > 0.004) { c.x += (t.x - c.x) * k; c.y += (t.y - c.y) * k; c.z += (t.z - c.z) * k; active = true; } else { c.x = t.x; c.y = t.y; c.z = t.z; }
      let y = c.y;
      if (e.k === 'pile') {
        let d = e.ryTarget - e.ry; d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) > 0.002) { e.ry += d * k; active = true; } else e.ry = e.ryTarget;
        e.group.rotation.y = e.ry;
        if (e.flip > 0) { e.flip = Math.max(0, e.flip - dt * 3.6); const s = e.flip * e.flip * (3 - 2 * e.flip); e.inner.rotation.z = s * Math.PI; e.inner.position.y = e.height / 2 * (1 - Math.cos(s * Math.PI)) + Math.sin(s * Math.PI) * 3.4; active = true; } else { e.inner.rotation.z = 0; e.inner.position.y = 0; }
        if (e.shuf > 0) { e.shuf = Math.max(0, e.shuf - dt * 2.2); e.inner.rotation.y = Math.sin(e.shuf * 24) * 0.09 * e.shuf; y += Math.sin(e.shuf * Math.PI) * 1.2; active = true; } else e.inner.rotation.y = 0;
        const held = e.view.held, show = e.ghost ? false : (held || this.hover === e.id || this.mergeTarget === e.id);
        e.outline.visible = !!show;
        if (show) e.outline.material.color.set(this.mergeTarget === e.id ? '#7ef0a0' : held ? (this.players[held]?.color || '#fff') : '#ffffff');
      } else if (e.k === 'die') {
        if (e.rollT > 0) { e.rollT = Math.max(0, e.rollT - dt * 1.7); const a = e.rollT * e.rollT * 22; e.mesh.quaternion.copy(e.q).premultiply(new THREE.Quaternion().setFromAxisAngle(e.rollAxis, a)); y += Math.abs(Math.sin(e.rollT * 9.4)) * 3 * e.rollT; active = true; }
        e.mesh.scale.setScalar(this.hover === e.id ? 1.08 : 1);
      } else e.mesh.scale.setScalar(this.hover === e.id ? 1.08 : 1);
      e.group.position.set(c.x, y, c.z);
    }
    if (active || this.needs) { this.needs = false; this.renderer.render(this.scene, this.camera); }
  }

  destroy() {
    this.disposed = true; cancelAnimationFrame(this.raf);
    for (const e of this.entries.values()) this.dispose(e);
    for (const t of this.tex.values()) t.dispose();
    this.renderer.dispose();
  }
}
