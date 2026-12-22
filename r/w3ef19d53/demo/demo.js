// Demo mechaniki: jedna miejscówka, uproszczona grafika. Prawdziwa fizyka, triki i kombo z src/.
import * as THREE from 'three';
import { createLoop } from '../src/core/loop.js';
import { mulberry32, fnv1a } from '../src/core/rng.js';
import { VEHICLES, DT } from '../src/vehicles/params.js';
import { createRaw, resetRaw, createInput, stepInput } from '../src/input/input.js';
import { createRider, step, setMarker, restoreMarker } from '../src/physics/ride.js';
import { createTricks, stepTricks } from '../src/tricks/tricks.js';
import { SKATEBOARD_TRICKS } from '../src/tricks/table.js';
import { createCombo, stepCombo } from '../src/tricks/combo.js';
import { collisionShapesFor, grindEdgesFor } from '../src/map/furniture.js';
import { createDemoWorld, SPOT_OBJECTS, PLAZA, KERB_RAMP, PLAZA_KERB, SPAWN } from './demo-world.js';

// Demo: wyższy próg twardego lądowania (decyzja użytkownika 22.12: duże gapy mają być do ustania).
const P = structuredClone(VEHICLES.skateboard);
P.landing.maxVy = 10;
const world = createDemoWorld();
const rider = createRider(P, { ...SPAWN });
const raw = createRaw(), input = createInput();
const T = createTricks(SKATEBOARD_TRICKS), C = createCombo();
setMarker(rider);                                   // R bez znacznika wraca na start
window.__demo = { rider, input, raw, T, C, world };

const coarse = matchMedia('(pointer: coarse)').matches;
const $ = id => document.getElementById(id);

// ---------------------------------------------------------------- renderer i scena

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !coarse, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.shadowMap.enabled = !coarse;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const FOG = 0xe8c9a8;
const scene = new THREE.Scene();
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.Fog(FOG, 45, 190);

const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 400);

scene.add(new THREE.HemisphereLight(0xfff0dc, 0x6e5d4e, 1.7));
const sun = new THREE.DirectionalLight(0xffc58a, 3.4);
const SUN_EL = 12 * Math.PI / 180, SUN_AZ = -135 * Math.PI / 180;
const sunDir = new THREE.Vector3(Math.cos(SUN_EL) * Math.sin(SUN_AZ), Math.sin(SUN_EL), Math.cos(SUN_EL) * Math.cos(SUN_AZ));
sun.castShadow = !coarse;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 220 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// Proceduralna faktura: siatka linii, żeby prędkość była czytelna.
function gridTexture({ base, line, sub = null, cells = 1, size = 256, noise = 0, seed = 1 }) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  if (noise) {
    const rnd = mulberry32(seed);
    for (let i = 0; i < size * size / 6; i++) {
      const v = rnd();
      g.fillStyle = v < 0.5 ? `rgba(0,0,0,${noise * rnd()})` : `rgba(255,255,255,${noise * 0.6 * rnd()})`;
      g.fillRect(rnd() * size | 0, rnd() * size | 0, 1, 1);
    }
  }
  const step = size / cells;
  if (sub) {
    g.strokeStyle = sub; g.lineWidth = 1;
    for (let i = 0; i < cells; i++) {
      g.beginPath(); g.moveTo(0, i * step + step / 2 + 0.5); g.lineTo(size, i * step + step / 2 + 0.5); g.stroke();
    }
  }
  g.strokeStyle = line; g.lineWidth = 2;
  for (let i = 0; i <= cells; i++) {
    g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, size); g.stroke();
    g.beginPath(); g.moveTo(0, i * step); g.lineTo(size, i * step); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...opts });

// ziemia (asfalt) z siatką co 2 m
{
  const tex = gridTexture({ base: '#6a645d', line: 'rgba(255,240,220,0.10)', cells: 1, noise: 0.18, seed: 7 });
  const S = 420;
  tex.repeat.set(S / 2, S / 2);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(S, S), mat(0xffffff, { map: tex, roughness: 0.95 }));
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true;
  scene.add(m);
}

// plac z kostki: bok 1 m z rzadszą fugą, krawężnik granitowy
{
  const W = PLAZA.maxX - PLAZA.minX, D = PLAZA.maxZ - PLAZA.minZ;
  const tex = gridTexture({ base: '#cdbba5', line: 'rgba(80,60,45,0.35)', sub: 'rgba(80,60,45,0.16)', cells: 2, noise: 0.12, seed: 3 });
  tex.repeat.set(W, D);
  const top = mat(0xffffff, { map: tex });
  const side = mat(0x9a9590);
  const m = new THREE.Mesh(new THREE.BoxGeometry(W, PLAZA.h, D), [side, side, top, side, side, side]);
  m.position.set((PLAZA.minX + PLAZA.maxX) / 2, PLAZA.h / 2, (PLAZA.minZ + PLAZA.maxZ) / 2);
  m.receiveShadow = true;
  scene.add(m);
  // pas krawężnika (tylko obraz)
  const kerbMat = mat(0xa9a6a1, { roughness: 0.7 });
  const p = PLAZA_KERB.pts;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
    const len = Math.hypot(bx - ax, bz - az);
    const k = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.004, len + 0.16), kerbMat);
    k.position.set((ax + bx) / 2, PLAZA.h + 0.002, (az + bz) / 2);
    k.rotation.y = Math.atan2(bx - ax, bz - az);
    // przesunięcie do wewnątrz placu o pół szerokości pasa
    const nx = (bz - az) / len, nz = -(bx - ax) / len;
    const cx = (PLAZA.minX + PLAZA.maxX) / 2, cz = (PLAZA.minZ + PLAZA.maxZ) / 2;
    const sgn = (k.position.x + nx - cx) ** 2 + (k.position.z + nz - cz) ** 2 < (k.position.x - cx) ** 2 + (k.position.z - cz) ** 2 ? 1 : -1;
    k.position.x += sgn * nx * 0.08; k.position.z += sgn * nz * 0.08;
    k.receiveShadow = true;
    scene.add(k);
  }
}

// Bryła rampy: czworokąt wierzchu i pionowe boki do podstawy.
function rampMesh(corners, base, material) {
  const v = [];
  const top = corners.map(c => new THREE.Vector3(c[0], c[1], c[2]));
  const bot = corners.map(c => new THREE.Vector3(c[0], base, c[2]));
  const tri = (a, b, c) => v.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  tri(top[0], top[1], top[2]); tri(top[0], top[2], top[3]);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    if (top[i].y - base < 1e-4 && top[j].y - base < 1e-4) continue;
    tri(bot[i], bot[j], top[j]); tri(bot[i], top[j], top[i]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.material.side = THREE.DoubleSide;
  return m;
}

// obniżony krawężnik
{
  const k = KERB_RAMP;
  const m = rampMesh([[k.x0, 0, k.zLow], [k.x1, 0, k.zLow], [k.x1, PLAZA.h, k.zHigh], [k.x0, PLAZA.h, k.zHigh]], 0,
    mat(0xa29c94));
  m.receiveShadow = true;
  scene.add(m);
}

// mała architektura z tych samych brył co kolizja
const COLORS = {
  ledge: 0x8e8d8a, rail: 0x2c3034, bench: 0x8a5a36, planter: 0x9d978d, stairs: 0xaaa49a, bank: 0x77716a,
};
const steel = mat(0x2c3034, { metalness: 0.6, roughness: 0.45 });
const coping = new THREE.LineBasicMaterial({ color: 0xf1e6d6, transparent: true, opacity: 0.55 });
const cylUnit = new THREE.CylinderGeometry(1, 1, 1, 10);
const UP = new THREE.Vector3(0, 1, 0);

function tube(a, b, r, material) {
  const m = new THREE.Mesh(cylUnit, material);
  placeLimb(m, a, b, r);
  m.castShadow = true;
  return m;
}

for (const obj of SPOT_OBJECTS) {
  const material = obj.id === 'manual-pad' ? mat(0xa8a39a) : mat(COLORS[obj.cls] ?? 0x999999, { roughness: obj.cls === 'ledge' ? 0.55 : 0.85 });
  for (const sh of collisionShapesFor(obj)) {
    if (obj.cls === 'rail' && sh.kind === 'box') continue;             // poręcz rysowana jako rura
    let m;
    if (sh.kind === 'box') {
      const thin = sh.sx <= 0.06 && sh.sz <= 0.06;                      // słupki poręczy
      m = new THREE.Mesh(new THREE.BoxGeometry(sh.sx, sh.sy, sh.sz), thin ? steel : material);
      m.position.set(sh.cx, sh.cy, sh.cz);
      m.rotation.y = sh.rot || 0;
    } else {
      m = rampMesh(sh.corners, obj.y, material.clone());
    }
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
  }
  for (const e of grindEdgesFor(obj)) {
    const pts = [];
    for (let i = 0; i < e.pts.length; i += 3) pts.push(new THREE.Vector3(e.pts[i], e.pts[i + 1], e.pts[i + 2]));
    if (e.type === 'rail') {
      for (let i = 0; i + 1 < pts.length; i++) scene.add(tube(pts[i], pts[i + 1], 0.024, steel));
      if (obj.cls === 'rail') {
        const n = Math.max(2, Math.ceil(e.len / 2.2) + 1);
        for (let i = 0; i < n; i++) {
          const p = pts[0].clone().lerp(pts[pts.length - 1], i / (n - 1));
          scene.add(tube(new THREE.Vector3(p.x, obj.y, p.z), p, 0.02, steel));
        }
      }
    } else {
      if (e.closed) pts.push(pts[0]);
      const g = new THREE.BufferGeometry().setFromPoints(pts.map(p => p.clone().setY(p.y + 0.004)));
      scene.add(new THREE.Line(g, coping));
    }
  }
  if (obj.cls === 'planter') {                                          // ziemia i krzak
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 0.02, 24), mat(0x4a3a2a));
    soil.position.set(obj.p[0], obj.y + obj.h + 0.005, obj.p[1]);
    const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), mat(0x5f7a3c, { flatShading: true }));
    bush.position.set(obj.p[0], obj.y + obj.h + 0.55, obj.p[1]);
    bush.scale.set(1, 0.8, 1);
    bush.castShadow = true;
    scene.add(soil, bush);
  }
}

// budynki dookoła placu (tylko obraz; brzeg świata to ściana)
{
  const rnd = mulberry32(fnv1a('demo:budynki'));
  const palette = [0xd9c3a5, 0xcfae8c, 0xe3d3bb, 0xb99a7d, 0xc9b7a3, 0xd6b896];
  const half = world.bounds[2];
  for (const side of [0, 1, 2, 3]) {
    let s = -half - 10;
    while (s < half + 10) {
      const w = 10 + rnd() * 12, d = 12 + rnd() * 6, h = 8 + rnd() * 16;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(palette[(rnd() * palette.length) | 0], { roughness: 0.95 }));
      const along = s + w / 2, out = half + d / 2 + 0.2;
      if (side === 0) { m.position.set(along, h / 2, -out); }
      else if (side === 1) { m.position.set(along, h / 2, out); }
      else if (side === 2) { m.position.set(-out, h / 2, along); m.rotation.y = Math.PI / 2; }
      else { m.position.set(out, h / 2, along); m.rotation.y = Math.PI / 2; }
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
      s += w + 0.4 + rnd() * 3;
    }
  }
}

// ---------------------------------------------------------------- rider

function placeLimb(mesh, a, b, r) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  mesh.position.copy(a).addScaledVector(d, 0.5);
  if (len > 1e-6) mesh.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
  mesh.scale.set(r, Math.max(len, 1e-4), r);
}

const SKIN = 0xe9d3b5, SHIRT = 0xf4f2ee, PANTS = 0x2b2e35, SHOE = 0x151515, CAP = 0x23334a;

function makeRider() {
  const root = new THREE.Group();          // pozycja i kierunek jazdy
  const lean = new THREE.Group();          // przechył w skręcie
  const spin = new THREE.Group();          // obrót boardslide
  root.add(lean); lean.add(spin);

  // deska: nos w +z
  const board = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.016, 0.80), mat(0x1e1e1e, { roughness: 0.9 }));
  deck.position.y = 0.072;
  const deckSide = new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.01, 0.79), mat(0xc58a4a));
  deckSide.position.y = 0.06;
  board.add(deck, deckSide);
  const wheelM = mat(0xf0e7cf, { roughness: 0.6 }), truckM = mat(0x9a9ea3, { metalness: 0.5, roughness: 0.4 });
  for (const z of [-0.27, 0.27]) {
    const truck = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.05), truckM);
    truck.position.set(0, 0.045, z);
    board.add(truck);
    for (const x of [-0.085, 0.085]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.034, 12), wheelM);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.027, z);
      board.add(w);
    }
  }
  board.traverse(o => { if (o.isMesh) o.castShadow = true; });
  spin.add(board);

  // postać: bokiem, klatka piersiowa w stronę −x (regular: lewa noga z przodu)
  const fig = new THREE.Group();
  spin.add(fig);
  const skin = mat(SKIN, { roughness: 0.7 }), shirt = mat(SHIRT, { roughness: 0.8 }), pants = mat(PANTS), shoe = mat(SHOE);
  const limb = m => { const x = new THREE.Mesh(cylUnit, m); x.castShadow = true; fig.add(x); return x; };
  const parts = {
    thighF: limb(pants), shinF: limb(pants), thighB: limb(pants), shinB: limb(pants),
    armF: limb(skin), armB: limb(skin), sleeveF: limb(shirt), sleeveB: limb(shirt),
  };
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.5, 0.34), shirt);
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.16, 0.3), pants);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 14), skin);
  const capTop = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(CAP));
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.012, 0.15), mat(CAP));
  capTop.position.y = 0.02; brim.position.set(-0.13, 0.025, 0);
  head.add(capTop, brim);
  const shoeF = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.27), shoe);
  const shoeB = shoeF.clone();
  shoeF.rotation.y = shoeB.rotation.y = Math.PI / 2 - 0.35;
  const handF = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), skin), handB = handF.clone();
  for (const m of [torso, hips, head, shoeF, shoeB, handF, handB]) { m.castShadow = true; fig.add(m); }
  Object.assign(parts, { torso, hips, head, shoeF, shoeB, handF, handB });

  return { root, lean, spin, board, fig, parts };
}

const R = makeRider();
scene.add(R.root);

const v3 = () => new THREE.Vector3();
const J = { hip: v3(), hipF: v3(), hipB: v3(), kneeF: v3(), kneeB: v3(), footF: v3(), footB: v3(), sh: v3(),
            shF: v3(), shB: v3(), elF: v3(), elB: v3(), handF: v3(), handB: v3(), tmp: v3() };
const L1 = 0.46, L2 = 0.46;                    // udo, goleń

// Kolano zgięte w stronę klatki (−x).
function knee(hip, foot, out) {
  const d = hip.distanceTo(foot);
  out.addVectors(hip, foot).multiplyScalar(0.5);
  if (d < L1 + L2) out.x -= Math.sqrt(Math.max(0, L1 * L1 - (d / 2) ** 2));
  return out;
}

// Poza postaci: crouch 0..1, tułów pochylony, ramiona z balansem i chwytem.
function poseFigure({ crouch, armsOut, sway, grab, deckY, footLift }) {
  const p = R.parts;
  const hipY = deckY + 0.04 + 0.93 - crouch * 0.4;
  J.footF.set(0.0, deckY + 0.035 + footLift, 0.2);
  J.footB.set(0.0, deckY + 0.035, -0.2);
  J.hip.set(0.03 + crouch * 0.06, hipY, 0.0);
  J.hipF.copy(J.hip).setZ(0.09); J.hipB.copy(J.hip).setZ(-0.09);
  knee(J.hipF, J.footF, J.kneeF); knee(J.hipB, J.footB, J.kneeB);
  placeLimb(p.thighF, J.hipF, J.kneeF, 0.065); placeLimb(p.shinF, J.kneeF, J.footF, 0.055);
  placeLimb(p.thighB, J.hipB, J.kneeB, 0.065); placeLimb(p.shinB, J.kneeB, J.footB, 0.055);
  p.shoeF.position.copy(J.footF).setY(J.footF.y + 0.0);
  p.shoeB.position.copy(J.footB);
  p.hips.position.copy(J.hip);

  // tułów pochylony w stronę klatki
  const tilt = 0.12 + crouch * 0.5;
  const TL = 0.5;
  J.sh.set(J.hip.x - Math.sin(tilt) * TL, J.hip.y + Math.cos(tilt) * TL, 0);
  p.torso.position.set((J.hip.x + J.sh.x) / 2, (J.hip.y + J.sh.y) / 2 + 0.02, 0);
  p.torso.rotation.set(0, 0, tilt);
  p.head.position.set(J.sh.x - Math.sin(tilt) * 0.15 - 0.02, J.sh.y + Math.cos(tilt) * 0.15, 0);

  // ramiona
  J.shF.set(J.sh.x, J.sh.y - 0.04, 0.19); J.shB.set(J.sh.x, J.sh.y - 0.04, -0.19);
  const out = 0.25 + armsOut * 0.45;
  J.handF.set(J.shF.x - 0.12, J.shF.y - 0.55 + armsOut * 0.42 + sway * 0.2, J.shF.z + out);
  J.handB.set(J.shB.x - 0.12, J.shB.y - 0.55 + armsOut * 0.42 - sway * 0.2, J.shB.z - out);
  if (grab > 0) {
    J.tmp.set(-0.11, deckY + 0.08, 0.02);
    J.handF.lerp(J.tmp, grab);
  }
  for (const [sh, hand, arm, sleeve, h] of [[J.shF, J.handF, p.armF, p.sleeveF, p.handF], [J.shB, J.handB, p.armB, p.sleeveB, p.handB]]) {
    placeLimb(arm, sh, hand, 0.04);
    J.tmp.copy(sh).lerp(hand, 0.32);
    placeLimb(sleeve, sh, J.tmp, 0.058);
    h.position.copy(hand);
  }
}

// ---------------------------------------------------------------- wejście: klawiatura

const keys = new Set();
const KEY_BTN = {
  Space: 'jump', KeyD: 'jump', KeyF: 'flip', KeyG: 'grab', KeyS: 'grind',
  KeyJ: 'flip', KeyK: 'grab', KeyL: 'grind',
  Numpad2: 'jump', Numpad4: 'flip', Numpad6: 'grab', Numpad8: 'grind',
  Numpad0: 'jump', Numpad5: 'jump',
};
const KEY_ONCE = { KeyT: 'marker', KeyR: 'recall' };
let touchActive = false;

function keyAxes() {
  const l = keys.has('ArrowLeft'), r = keys.has('ArrowRight');
  const u = keys.has('ArrowUp'), d = keys.has('ArrowDown');
  raw.axisX = (r ? 1 : 0) - (l ? 1 : 0);
  raw.axisY = (u ? 1 : 0) - (d ? 1 : 0);
  raw.push = u ? 1 : 0;
  raw.brake = d ? 1 : 0;
}

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const code = e.code;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) e.preventDefault();
  if (touchActive) setTouch(false);
  if (e.repeat) return;
  keys.add(code);
  if (KEY_BTN[code]) { raw.down[KEY_BTN[code]] = true; raw.held[KEY_BTN[code]] = true; }
  if (KEY_ONCE[code]) raw.down[KEY_ONCE[code]] = true;
  keyAxes();
});
addEventListener('keyup', e => {
  const code = e.code;
  if (!keys.has(code)) return;
  keys.delete(code);
  const act = KEY_BTN[code];
  if (act && !actionHeldElsewhere(act)) { raw.held[act] = false; raw.up[act] = true; }
  keyAxes();
});
// Akcja trzymana jeszcze innym klawiszem albo przyciskiem dotykowym nie jest puszczana.
function actionHeldElsewhere(act) {
  for (const k of keys) if (KEY_BTN[k] === act) return true;
  for (const a of btnPointers.values()) if (a === act) return true;
  return false;
}
// Utrata fokusu anuluje przyciski bez zbocza „puszczony” (przykucnięcie nie wybija ollie).
function releaseAll() {
  keys.clear();
  resetRaw(raw);
  touchCancelAll();
  for (const n of HOLD_BTNS) { input._prevHeld[n] = false; input._deferredUp[n] = false; input.held[n] = false; }
}
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

// ---------------------------------------------------------------- wejście: dotyk

const touchEl = $('touch'), zone = $('stick-zone'), base = $('stick-base'), knob = $('stick-knob');
const STICK_R = 60;
let stick = null;                          // { id, cx, cy }
const btnPointers = new Map();             // pointerId → akcja

function setTouch(on) {
  touchActive = on;
  touchEl.hidden = !on;
  $('help').open = false;
}
if (coarse) setTouch(true);

addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && !touchActive) setTouch(true); }, true);

zone.addEventListener('pointerdown', e => {
  if (stick) return;
  e.preventDefault();
  zone.setPointerCapture(e.pointerId);
  stick = { id: e.pointerId, cx: e.clientX, cy: e.clientY };
  base.style.display = 'block';
  base.style.left = `${e.clientX}px`; base.style.top = `${e.clientY}px`;
  stickMove(e);
});
function stickMove(e) {
  if (!stick || e.pointerId !== stick.id) return;
  let dx = e.clientX - stick.cx, dy = e.clientY - stick.cy;
  const d = Math.hypot(dx, dy);
  if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  raw.axisX = dx / STICK_R;
  raw.axisY = -dy / STICK_R;
  raw.push = raw.axisY > 0.5 ? 1 : 0;
  raw.brake = raw.axisY < -0.5 ? 1 : 0;
}
function stickEnd(e) {
  if (!stick || e.pointerId !== stick.id) return;
  stick = null;
  base.style.display = 'none';
  knob.style.transform = '';
  raw.axisX = 0; raw.axisY = 0; raw.push = 0; raw.brake = 0;
}
zone.addEventListener('pointermove', stickMove);
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(t, stickEnd);

const HOLD_BTNS = ['jump', 'flip', 'grab', 'grind'];
for (const el of document.querySelectorAll('#touch [data-act]')) {
  const act = el.dataset.act;
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    btnPointers.set(e.pointerId, act);
    el.classList.add('on');
    raw.down[act] = true;
    if (HOLD_BTNS.includes(act)) raw.held[act] = true;
  });
  const end = e => {
    if (btnPointers.get(e.pointerId) !== act) return;
    btnPointers.delete(e.pointerId);
    el.classList.remove('on');
    if (HOLD_BTNS.includes(act) && !actionHeldElsewhere(act)) { raw.held[act] = false; raw.up[act] = true; }
  };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end);
}
function touchCancelAll() {
  stick = null;
  base.style.display = 'none';
  knob.style.transform = '';
  btnPointers.clear();
  for (const el of document.querySelectorAll('#touch .on')) el.classList.remove('on');
}
for (const t of ['contextmenu', 'dblclick', 'gesturestart']) document.addEventListener(t, e => e.preventDefault(), { passive: false });

// ---------------------------------------------------------------- HUD

const lineEl = $('line'), toastEl = $('toast'), speedEl = $('speed-val');
let lineFadeT = null, toastT = null;
function showLine(text, cls = '') {
  lineEl.textContent = text;
  lineEl.className = cls;
  clearTimeout(lineFadeT);
}
function fadeLine(ms) {
  clearTimeout(lineFadeT);
  lineFadeT = setTimeout(() => lineEl.classList.add('fade'), ms);
}
function toast(text, ms = 1300) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove('show'), ms);
}

// ---------------------------------------------------------------- pętla

const prev = { x: rider.x, y: rider.y, z: rider.z, yaw: rider.yaw };
const snapPrev = () => { prev.x = rider.x; prev.y = rider.y; prev.z = rider.z; prev.yaw = rider.yaw; };
let bailT = 0;

function simStep() {
  snapPrev();
  stepInput(input, raw, DT);
  step(rider, input, world, P);
  stepTricks(T, input, rider, DT);
  stepCombo(C, rider, T, DT);

  for (const e of rider.events) {
    if (e.type === 'bail') {
      if (e.cause === 'outOfBounds' || e.cause === 'water') { snapPrev(); toast('Powrót na bezpieczne miejsce'); }
    }
  }
  for (const e of C.events) {
    if (e.type === 'lineUpdate') showLine(e.text);
    else if (e.type === 'lineEnd') {
      if (e.reason === 'bail') { showLine(e.text, 'bail'); fadeLine(900); }
      else { showLine(e.text); fadeLine(1600); if (e.isBest && e.count > 1) toast('Najlepsza linia sesji'); }
    }
  }
  if (rider.events.some(e => e.type === 'bail') && !C.events.some(e => e.type === 'lineEnd')) toast('Gleba', 900);

  if (input.pressed.marker) toast(setMarker(rider) ? 'Znacznik ustawiony' : 'Znacznik tylko na ziemi');
  if (input.pressed.recall && restoreMarker(rider)) { snapPrev(); bailT = 0; }
}

// interpolacja
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const damp = (k, dt) => 1 - Math.exp(-k * dt);

const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const camTarget = new THREE.Vector3(), camLookTarget = new THREE.Vector3();
const camDir = new THREE.Vector2(Math.sin(SPAWN.yaw), Math.cos(SPAWN.yaw));
let lastFrame = performance.now(), crouchS = 0, armsS = 0, grabS = 0, tiltS = 0, lyingS = 0;
{
  camPos.set(SPAWN.x - camDir.x * 4.2, SPAWN.y + 1.9, SPAWN.z - camDir.y * 4.2);
  camLook.set(SPAWN.x, SPAWN.y + 0.9, SPAWN.z);
}

function render(alpha) {
  const now = performance.now();
  const fdt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  const x = lerp(prev.x, rider.x, alpha), y = lerp(prev.y, rider.y, alpha), z = lerp(prev.z, rider.z, alpha);
  const yaw = lerpAngle(prev.yaw, rider.yaw, alpha);
  const mode = rider.mode;

  // poza
  const tm = T.pose;
  let crouchT = 0, armsT = 0.15, tiltT = 0;
  if (mode === 'ground') crouchT = input.held.jump ? Math.min(1, rider.crouchT / P.pop.crouchFull) * 0.85 + 0.1 : 0.05;
  else if (mode === 'air') crouchT = 0.5 + tm.grab * 0.4;
  else if (mode === 'grind') { crouchT = input.held.jump ? 0.7 : 0.35; armsT = 0.85; }
  else if (mode === 'manual') { crouchT = 0.25; armsT = 0.7; tiltT = rider.manualNose ? 0.2 : -0.2; }
  if (mode === 'grind') tiltT = tm.contact === 'back' ? -0.2 : tm.contact === 'front' ? 0.2 : 0;
  const k = damp(14, fdt);
  crouchS += (crouchT - crouchS) * k; armsS += (armsT - armsS) * k; tiltS += (tiltT - tiltS) * k;
  grabS = tm.grab;
  lyingS += ((mode === 'bail' ? 1 : 0) - lyingS) * damp(mode === 'bail' ? 10 : 6, fdt);

  R.root.position.set(x, y, z);
  R.root.rotation.y = yaw;
  const leanAmt = mode === 'ground' || mode === 'manual' ? rider.lean * 0.3 * Math.min(1, rider.speed / 3) : 0;
  R.lean.rotation.z = leanAmt;
  R.spin.rotation.y = (tm.lockYaw || 0) * Math.PI / 180;

  const flipping = tm.boardRoll !== 0 || tm.boardYaw !== 0;
  const lift = mode === 'air' ? (flipping ? 0.18 : 0.06) + tm.grab * 0.08 : 0;
  R.board.rotation.set(tiltS, (tm.boardYaw || 0) * Math.PI / 180, (tm.boardRoll || 0) * Math.PI / 180, 'YXZ');
  R.board.position.set(0, lift + Math.abs(Math.sin(tiltS)) * 0.36, 0);

  poseFigure({ crouch: crouchS, armsOut: armsS, sway: mode === 'grind' || mode === 'manual' ? rider.bal : 0,
    grab: grabS, deckY: lift * 0.6, footLift: 0 });

  // gleba: postać leży, deska odjeżdża
  R.fig.rotation.z = lyingS * 1.45;
  R.fig.position.set(-lyingS * 0.25, -lyingS * 0.05, 0);
  if (lyingS > 0.01) R.board.position.x += lyingS * 0.7;

  // kamera: 4,2 m za kierunkiem ruchu, 1,9 m wyżej, wygładzona
  const hs = Math.hypot(rider.vx, rider.vz);
  if (hs > 0.6 && mode !== 'bail') {
    const tx = rider.vx / hs, tz = rider.vz / hs;
    const kd = damp(mode === 'air' ? 2.5 : 4, fdt);
    camDir.x += (tx - camDir.x) * kd; camDir.y += (tz - camDir.y) * kd;
    camDir.normalize();
  } else if (hs <= 0.6 && mode === 'ground') {
    const tx = Math.sin(yaw) * rider.travelSign, tz = Math.cos(yaw) * rider.travelSign;
    const kd = damp(1.5, fdt);
    camDir.x += (tx - camDir.x) * kd; camDir.y += (tz - camDir.y) * kd;
    camDir.normalize();
  }
  const groundY = mode === 'air' ? Math.min(y, Math.max(rider.groundY, y - 1.2)) : y;
  const target = camTarget.set(x - camDir.x * 4.2, groundY + 1.9, z - camDir.y * 4.2);
  camPos.lerp(target, damp(9, fdt));
  camLook.lerp(camLookTarget.set(x + camDir.x * 1.5, y + 0.8, z + camDir.y * 1.5), damp(12, fdt));
  camera.position.copy(camPos);
  camera.lookAt(camLook);

  if (sun.castShadow) {
    sun.target.position.set(x, 0, z);
    sun.position.set(x + sunDir.x * 90, sunDir.y * 90, z + sunDir.z * 90);
  } else {
    sun.position.copy(sunDir).multiplyScalar(90);
  }

  speedEl.textContent = Math.round(Math.hypot(rider.vx, rider.vz) * 3.6);
  {
    const el = $('bal'), mk = $('bal-mark');
    const on = rider.mode === 'grind' || rider.mode === 'manual';
    if (!on) el.className = 'off';
    else {
      const b = Math.max(-1, Math.min(1, rider.bal || 0));
      const pct = (50 + b * 50) + '%';
      const vert = rider.mode === 'manual';
      el.className = (vert ? 'v' : 'h') + (Math.abs(b) > 0.65 ? ' warn' : '');
      if (vert) { mk.style.top = pct; mk.style.left = ''; } else { mk.style.left = pct; mk.style.top = ''; }
    }
  }
  renderer.render(scene, camera);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w < h ? 75 : 65;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const loop = createLoop({ step: simStep, render });
function frame(t) { loop.tick(t); requestAnimationFrame(frame); }
requestAnimationFrame(frame);
