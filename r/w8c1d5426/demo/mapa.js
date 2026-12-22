// Podgląd wypieczonej mapy: przelot nad miastem i jazda próbna prawdziwą fizyką na uproszczonym świecie.
// Wzorce (rider, wejście, HUD, kamera za riderem) skopiowane z demo/demo.js.
import * as THREE from 'three';
import { createLoop } from '../src/core/loop.js';
import { VEHICLES, DT } from '../src/vehicles/params.js';
import { createRaw, resetRaw, createInput, stepInput } from '../src/input/input.js';
import { createRider, step, setMarker, restoreMarker } from '../src/physics/ride.js';
import { createTricks, stepTricks } from '../src/tricks/tricks.js';
import { SKATEBOARD_TRICKS } from '../src/tricks/table.js';
import { createCombo, stepCombo } from '../src/tricks/combo.js';
import { decodeRle } from '../src/map/rle.js';
import { createMapWorld, mapStats } from './mapa-world.js';
import { buildTown, countScene } from './mapa-scene.js';

const MAP_URL = new URL('../maps/miedzyrzecz.map.json', import.meta.url);
const $ = id => document.getElementById(id);
const coarse = matchMedia('(pointer: coarse)').matches;
if (coarse) document.body.classList.add('touch');

function fail(msg) {
  const el = $('loading');
  el.hidden = false; el.classList.add('err');
  el.textContent = msg;
}

// ---------------------------------------------------------------- wczytanie mapy

let map, raster;
try {
  const res = await fetch(MAP_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`mapa: HTTP ${res.status}`);
  map = await res.json();
  const s = map.ground?.surface;
  if (s?.file) {
    const r = await fetch(new URL(s.file, MAP_URL), { cache: 'no-store' });
    if (!r.ok) throw new Error(`raster: HTTP ${r.status}`);
    raster = decodeRle(new Uint8Array(await r.arrayBuffer()), s.cols * s.rows);
  }
} catch (e) {
  fail(`Nie udało się wczytać mapy.\n${e.message}`);
  throw e;
}

// ---------------------------------------------------------------- świat i stan

const P = structuredClone(VEHICLES.skateboard);
P.landing.maxVy = 10;                                    // jak w demo: duże gapy do ustania
const world = createMapWorld(map, raster);
const stats = mapStats(map);
const SPAWN = { x: map.spawn?.p?.[0] ?? 0, y: 0, z: map.spawn?.p?.[1] ?? 0, yaw: map.spawn?.rot ?? 0 };
const rider = createRider(P, { ...SPAWN });
const raw = createRaw(), input = createInput();
const T = createTricks(SKATEBOARD_TRICKS), C = createCombo();
setMarker(rider);
let mode = 'fly';                                        // 'fly' | 'ride'

// ---------------------------------------------------------------- renderer i scena

const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !coarse, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.shadowMap.enabled = !coarse;
renderer.shadowMap.type = THREE.PCFShadowMap;

const FOG = 0xe8c9a8;
const scene = new THREE.Scene();
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.Fog(FOG, 400, 2200);
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3500);

scene.add(new THREE.HemisphereLight(0xfff0dc, 0x6e5d4e, 1.7));
const sun = new THREE.DirectionalLight(0xffc58a, 3.4);
const SUN_EL = 14 * Math.PI / 180, SUN_AZ = -135 * Math.PI / 180;
const sunDir = new THREE.Vector3(Math.cos(SUN_EL) * Math.sin(SUN_AZ), Math.sin(SUN_EL), Math.cos(SUN_EL) * Math.cos(SUN_AZ));
sun.castShadow = false;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 260 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

const town = buildTown(map, raster, {
  maxTextureSize: renderer.capabilities.maxTextureSize,
  anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  surfaceStep: coarse ? 2 : 1,                            // komputer: pełny raster 0,25 m, telefon: 0,5 m
  smoothSurface: !coarse,                                 // wygładzone granice nawierzchni (16 próbek) tylko na komputerze
});
scene.add(town.root);
const sceneCount = countScene(town.root);

// Poziomy wysokości: w przelocie bloki na kerbH, w jeździe płasko (świat fizyki jest płaski).
function applyLevels(flat) {
  town.meshes.blocks.scale.y = flat ? 1e-3 : 1;
  town.meshes.kerbs.visible = !flat;
  town.onBlocks.position.y = flat ? -town.kerbH : 0;
}

// ---------------------------------------------------------------- rider (z demo.js)

const UP = new THREE.Vector3(0, 1, 0);
const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...opts });
const cylUnit = new THREE.CylinderGeometry(1, 1, 1, 10);

function placeLimb(mesh, a, b, r) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  mesh.position.copy(a).addScaledVector(d, 0.5);
  if (len > 1e-6) mesh.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
  mesh.scale.set(r, Math.max(len, 1e-4), r);
}

const SKIN = 0xe9d3b5, SHIRT = 0xf4f2ee, PANTS = 0x2b2e35, SHOE = 0x151515, CAP = 0x23334a;

function makeRider() {
  const root = new THREE.Group(), lean = new THREE.Group(), spin = new THREE.Group();
  root.add(lean); lean.add(spin);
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
R.root.visible = false;
scene.add(R.root);

const v3 = () => new THREE.Vector3();
const J = { hip: v3(), hipF: v3(), hipB: v3(), kneeF: v3(), kneeB: v3(), footF: v3(), footB: v3(), sh: v3(),
            shF: v3(), shB: v3(), elF: v3(), elB: v3(), handF: v3(), handB: v3(), tmp: v3() };
const L1 = 0.46, L2 = 0.46;

function knee(hip, foot, out) {
  const d = hip.distanceTo(foot);
  out.addVectors(hip, foot).multiplyScalar(0.5);
  if (d < L1 + L2) out.x -= Math.sqrt(Math.max(0, L1 * L1 - (d / 2) ** 2));
  return out;
}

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
  p.shoeF.position.copy(J.footF);
  p.shoeB.position.copy(J.footB);
  p.hips.position.copy(J.hip);
  const tilt = 0.12 + crouch * 0.5, TL = 0.5;
  J.sh.set(J.hip.x - Math.sin(tilt) * TL, J.hip.y + Math.cos(tilt) * TL, 0);
  p.torso.position.set((J.hip.x + J.sh.x) / 2, (J.hip.y + J.sh.y) / 2 + 0.02, 0);
  p.torso.rotation.set(0, 0, tilt);
  p.head.position.set(J.sh.x - Math.sin(tilt) * 0.15 - 0.02, J.sh.y + Math.cos(tilt) * 0.15, 0);
  J.shF.set(J.sh.x, J.sh.y - 0.04, 0.19); J.shB.set(J.sh.x, J.sh.y - 0.04, -0.19);
  const out = 0.25 + armsOut * 0.45;
  J.handF.set(J.shF.x - 0.12, J.shF.y - 0.55 + armsOut * 0.42 + sway * 0.2, J.shF.z + out);
  J.handB.set(J.shB.x - 0.12, J.shB.y - 0.55 + armsOut * 0.42 - sway * 0.2, J.shB.z - out);
  if (grab > 0) { J.tmp.set(-0.11, deckY + 0.08, 0.02); J.handF.lerp(J.tmp, grab); }
  for (const [sh, hand, arm, sleeve, h] of [[J.shF, J.handF, p.armF, p.sleeveF, p.handF], [J.shB, J.handB, p.armB, p.sleeveB, p.handB]]) {
    placeLimb(arm, sh, hand, 0.04);
    J.tmp.copy(sh).lerp(hand, 0.32);
    placeLimb(sleeve, sh, J.tmp, 0.058);
    h.position.copy(hand);
  }
}

// ---------------------------------------------------------------- HUD

const lineEl = $('line'), toastEl = $('toast'), speedEl = $('speed-val');
let lineFadeT = null, toastT = null;
function showLine(text, cls = '') { lineEl.textContent = text; lineEl.className = cls; clearTimeout(lineFadeT); }
function fadeLine(ms) { clearTimeout(lineFadeT); lineFadeT = setTimeout(() => lineEl.classList.add('fade'), ms); }
function toast(text, ms = 1300) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove('show'), ms);
}

$('p-name').textContent = `${map.name || map.id || 'Mapa'}`;
$('p-counts').textContent = `budynki ${stats.budynki} · murki ${stats.murki} · raile ${stats.raile} · schody ${stats.schody}` +
  ` · ławki ${stats.lawki} · drzewa ${stats.drzewa}`;
$('attrib').textContent = map.attribution || '© autorzy OpenStreetMap';
if (!/OpenStreetMap/.test($('attrib').textContent)) $('attrib').textContent += ' · © autorzy OpenStreetMap';

// ---------------------------------------------------------------- etykiety

const labelsEl = $('labels');
const labelEls = town.labels.map(l => {
  const el = document.createElement('div');
  el.className = `lbl ${l.cls}`;
  el.textContent = l.text;
  labelsEl.appendChild(el);
  return { ...l, el, v: new THREE.Vector3(l.x, l.y, l.z) };
});
const proj = new THREE.Vector3();
function updateLabels() {
  const w = innerWidth, h = innerHeight;
  for (const l of labelEls) {
    if (mode === 'ride' && l.cls !== 'zone') { l.el.style.display = 'none'; continue; }
    proj.copy(l.v).project(camera);
    const dist = camera.position.distanceTo(l.v);
    const on = proj.z < 1 && proj.z > -1 && Math.abs(proj.x) < 1.1 && Math.abs(proj.y) < 1.1
      && (l.cls === 'zone' ? dist > 80 : dist < 600);
    l.el.style.display = on ? '' : 'none';
    if (on) l.el.style.transform = `translate(${((proj.x + 1) / 2 * w).toFixed(1)}px, ${((1 - proj.y) / 2 * h).toFixed(1)}px) translate(-50%, -100%)`;
  }
}

// ---------------------------------------------------------------- przelot

const fly = { x: 0, y: 60, z: 0, yaw: 0, pitch: -0.6 };
{
  // 60 m nad spawnem, cofnięte za kierunek startu, patrzy na Rynek (spawn)
  const fx = Math.sin(SPAWN.yaw), fz = Math.cos(SPAWN.yaw);
  fly.x = SPAWN.x - fx * 70; fly.z = SPAWN.z - fz * 70; fly.y = 60;
  const dx = SPAWN.x - fly.x, dy = 0 - fly.y, dz = SPAWN.z - fly.z;
  fly.yaw = Math.atan2(-dx, -dz);
  fly.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}
const flyKeys = new Set();
let flyWheel = 0;
const drag = { id: null, x: 0, y: 0 };
const touches = new Map();                 // pointerId → {x, y}
let pinch = null;                          // { cx, cy, d }

canvas.addEventListener('pointerdown', e => {
  if (mode !== 'fly') return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    pinch = null;
    return;
  }
  drag.id = e.pointerId; drag.x = e.clientX; drag.y = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (mode !== 'fly') return;
  if (e.pointerType === 'touch') {
    const t = touches.get(e.pointerId);
    if (!t) return;
    const ox = t.x, oy = t.y;
    t.x = e.clientX; t.y = e.clientY;
    if (touches.size === 1) look(t.x - ox, t.y - oy, 0.005);
    else if (touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) {
        const sp = Math.max(0.4, fly.y / 25);
        moveFly(-(cy - pinch.cy) * 0.12 * sp, -(cx - pinch.cx) * 0.12 * sp);
        fly.y = clampY(fly.y - (d - pinch.d) * 0.15 * sp);
      }
      pinch = { cx, cy, d };
    }
    return;
  }
  if (drag.id !== e.pointerId) return;
  look(e.clientX - drag.x, e.clientY - drag.y, 0.004);
  drag.x = e.clientX; drag.y = e.clientY;
});
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(t, e => {
    if (touches.delete(e.pointerId)) pinch = null;
    if (drag.id === e.pointerId) drag.id = null;
  });
}
canvas.addEventListener('wheel', e => {
  if (mode !== 'fly') return;
  e.preventDefault();
  flyWheel += e.deltaY;
}, { passive: false });

function look(dx, dy, k) {
  fly.yaw -= dx * k;
  fly.pitch = Math.max(-1.55, Math.min(1.2, fly.pitch - dy * k));
}
const clampY = y => Math.max(1.6, Math.min(700, y));
function moveFly(fwd, right) {
  const fx = -Math.sin(fly.yaw), fz = -Math.cos(fly.yaw);
  fly.x += fx * fwd - fz * right;
  fly.z += fz * fwd + fx * right;
  const [minX, minZ, maxX, maxZ] = map.bounds;
  fly.x = Math.max(minX - 400, Math.min(maxX + 400, fly.x));
  fly.z = Math.max(minZ - 400, Math.min(maxZ + 400, fly.z));
}

function stepFly(dt) {
  const k = flyKeys;
  const fast = k.has('ShiftLeft') || k.has('ShiftRight');
  const speed = (fast ? 4 : 1) * Math.max(12, fly.y * 0.6);
  const f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
  const r = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
  const u = (k.has('KeyE') || k.has('PageUp') ? 1 : 0) - (k.has('KeyQ') || k.has('PageDown') ? 1 : 0);
  if (f || r) moveFly(f * speed * dt, r * speed * dt);
  fly.y = clampY(fly.y + u * speed * 0.7 * dt - flyWheel * 0.02 * Math.max(1, fly.y / 30));
  flyWheel = 0;
  camera.position.set(fly.x, fly.y, fly.z);
  camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ');
  // bliska płaszczyzna rośnie z wysokością: precyzja głębi z 700 m bez migotania nawierzchni
  const near = Math.max(0.1, Math.min(3, fly.y * 0.004));
  if (Math.abs(near - camera.near) > 0.02) { camera.near = near; camera.updateProjectionMatrix(); }
  setCanopyFade(fly.y > 9);
}

// Dachy wiat w przelocie z góry półprzezroczyste, żeby było widać park pod spodem.
let canopyFaded = null;
function setCanopyFade(on) {
  if (on === canopyFaded || !town.meshes.canopyMat) return;
  canopyFaded = on;
  const m = town.meshes.canopyMat;
  m.transparent = on; m.opacity = on ? 0.3 : 1; m.depthWrite = !on; m.needsUpdate = true;
  for (const mesh of town.meshes.canopyRoofs) mesh.castShadow = !on;
}

// ---------------------------------------------------------------- wejście jazdy (z demo.js)

const keys = new Set();
const KEY_BTN = {
  Space: 'jump', KeyD: 'jump', KeyF: 'flip', KeyG: 'grab', KeyS: 'grind',
  KeyJ: 'flip', KeyK: 'grab', KeyL: 'grind',
  Numpad2: 'jump', Numpad4: 'flip', Numpad6: 'grab', Numpad8: 'grind', Numpad0: 'jump', Numpad5: 'jump',
};
const KEY_ONCE = { KeyT: 'marker', KeyR: 'recall' };
const HOLD_BTNS = ['jump', 'flip', 'grab', 'grind'];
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
  if (code === 'Tab') { e.preventDefault(); if (!e.repeat) setMode(mode === 'fly' ? 'ride' : 'fly'); return; }
  if (mode === 'fly') {
    if (code === 'Enter' && !e.repeat) { rideFromHere(); return; }
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(code)) e.preventDefault();
    flyKeys.add(code);
    return;
  }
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
  flyKeys.delete(code);
  if (!keys.has(code)) return;
  keys.delete(code);
  const act = KEY_BTN[code];
  if (act && !actionHeldElsewhere(act)) { raw.held[act] = false; raw.up[act] = true; }
  keyAxes();
});
function actionHeldElsewhere(act) {
  for (const k of keys) if (KEY_BTN[k] === act) return true;
  for (const a of btnPointers.values()) if (a === act) return true;
  return false;
}
function releaseAll() {
  keys.clear(); flyKeys.clear();
  resetRaw(raw);
  touchCancelAll();
  for (const n of HOLD_BTNS) { input._prevHeld[n] = false; input._deferredUp[n] = false; input.held[n] = false; }
}
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

const touchEl = $('touch'), zone = $('stick-zone'), base = $('stick-base'), knob = $('stick-knob');
const STICK_R = 60;
let stick = null;
const btnPointers = new Map();

function setTouch(on) {
  touchActive = on;
  touchEl.hidden = !(on && mode === 'ride');
  if (on) $('help').open = false;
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

// ---------------------------------------------------------------- tryby

const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const camTarget = new THREE.Vector3(), camLookTarget = new THREE.Vector3();
const camDir = new THREE.Vector2(Math.sin(SPAWN.yaw), Math.cos(SPAWN.yaw));
let loop = null;

function placeRider(x, z, yaw) {
  Object.assign(rider, createRider(P, { x, y: 0, z, yaw }));
  setMarker(rider);
  snapPrev();
  camDir.set(Math.sin(yaw), Math.cos(yaw));
  camPos.set(x - camDir.x * 4.2, 1.9, z - camDir.y * 4.2);
  camLook.set(x, 0.9, z);
}

function setMode(m) {
  if (m === mode) return;
  releaseAll();
  mode = m;
  const ride = m === 'ride';
  document.body.classList.toggle('ride', ride);
  applyLevels(ride);
  R.root.visible = ride;
  $('speed').hidden = !ride;
  $('p-mode').textContent = ride ? 'Jazda próbna' : 'Przelot';
  $('p-note').hidden = !ride;
  $('b-mode').textContent = ride ? 'Przelot (Tab)' : 'Jazda próbna (Tab)';
  $('b-here').hidden = ride;
  $('b-spawn').hidden = !ride;
  $('help-fly').hidden = ride; $('help-ride').hidden = !ride;
  touchEl.hidden = !(touchActive && ride);
  sun.castShadow = ride && renderer.shadowMap.enabled;
  scene.fog.near = ride ? 60 : 400; scene.fog.far = ride ? 420 : 2200;
  camera.far = ride ? 600 : 3500;
  if (ride) { camera.near = 0.1; setCanopyFade(false); }
  camera.updateProjectionMatrix();
  if (ride) {
    loop = createLoop({ step: simStep, render: renderRide });
    lineEl.textContent = '';
  } else {
    // przelot zaczyna nad riderem
    fly.x = rider.x - Math.sin(rider.yaw) * 30; fly.z = rider.z - Math.cos(rider.yaw) * 30; fly.y = 25;
    fly.yaw = Math.atan2(Math.sin(rider.yaw), Math.cos(rider.yaw)) + Math.PI;
    fly.pitch = -0.6;
  }
}

const ray = new THREE.Raycaster();
function rideFromHere() {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const d = ray.ray.direction, o = ray.ray.origin;
  if (d.y > -0.02) { toast('Skieruj kamerę na ziemię'); return; }
  const t = -o.y / d.y, x = o.x + d.x * t, z = o.z + d.z * t;
  if (!world.isRideable(x, z)) { toast('Tu nie da się jechać (budynek, trawa, woda albo poza mapą)', 1800); return; }
  placeRider(x, z, Math.atan2(d.x, d.z));
  setMode('ride');
}

$('b-mode').addEventListener('click', () => setMode(mode === 'fly' ? 'ride' : 'fly'));
$('b-here').addEventListener('click', rideFromHere);
$('b-spawn').addEventListener('click', () => { placeRider(SPAWN.x, SPAWN.z, SPAWN.yaw); toast('Start'); });

// ---------------------------------------------------------------- symulacja i obraz jazdy

const prev = { x: rider.x, y: rider.y, z: rider.z, yaw: rider.yaw };
function snapPrev() { prev.x = rider.x; prev.y = rider.y; prev.z = rider.z; prev.yaw = rider.yaw; }

function simStep() {
  snapPrev();
  stepInput(input, raw, DT);
  step(rider, input, world, P);
  stepTricks(T, input, rider, DT);
  stepCombo(C, rider, T, DT);
  for (const e of rider.events) {
    if (e.type === 'bail' && (e.cause === 'outOfBounds' || e.cause === 'water')) {
      snapPrev();
      toast(e.cause === 'water' ? 'Woda — powrót na bezpieczne miejsce' : 'Powrót na bezpieczne miejsce');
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
  if (input.pressed.recall && restoreMarker(rider)) snapPrev();
}

const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const damp = (k, dt) => 1 - Math.exp(-k * dt);
let lastFrame = performance.now(), crouchS = 0, armsS = 0, tiltS = 0, lyingS = 0;

function renderRide(alpha) {
  const now = performance.now();
  const fdt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const x = lerp(prev.x, rider.x, alpha), y = lerp(prev.y, rider.y, alpha), z = lerp(prev.z, rider.z, alpha);
  const yaw = lerpAngle(prev.yaw, rider.yaw, alpha);
  const md = rider.mode;
  const tm = T.pose;
  let crouchT = 0, armsT = 0.15, tiltT = 0;
  if (md === 'ground') crouchT = input.held.jump ? Math.min(1, rider.crouchT / P.pop.crouchFull) * 0.85 + 0.1 : 0.05;
  else if (md === 'air') crouchT = 0.5 + tm.grab * 0.4;
  else if (md === 'grind') { crouchT = input.held.jump ? 0.7 : 0.35; armsT = 0.85; }
  else if (md === 'manual') { crouchT = 0.25; armsT = 0.7; tiltT = rider.manualNose ? 0.2 : -0.2; }
  if (md === 'grind') tiltT = tm.contact === 'back' ? -0.2 : tm.contact === 'front' ? 0.2 : 0;
  const k = damp(14, fdt);
  crouchS += (crouchT - crouchS) * k; armsS += (armsT - armsS) * k; tiltS += (tiltT - tiltS) * k;
  lyingS += ((md === 'bail' ? 1 : 0) - lyingS) * damp(md === 'bail' ? 10 : 6, fdt);

  R.root.position.set(x, y, z);
  R.root.rotation.y = yaw;
  R.lean.rotation.z = md === 'ground' || md === 'manual' ? rider.lean * 0.3 * Math.min(1, rider.speed / 3) : 0;
  R.spin.rotation.y = (tm.lockYaw || 0) * Math.PI / 180;
  const flipping = tm.boardRoll !== 0 || tm.boardYaw !== 0;
  const lift = md === 'air' ? (flipping ? 0.18 : 0.06) + tm.grab * 0.08 : 0;
  R.board.rotation.set(tiltS, (tm.boardYaw || 0) * Math.PI / 180, (tm.boardRoll || 0) * Math.PI / 180, 'YXZ');
  R.board.position.set(0, lift + Math.abs(Math.sin(tiltS)) * 0.36, 0);
  poseFigure({ crouch: crouchS, armsOut: armsS, sway: md === 'grind' || md === 'manual' ? rider.bal : 0,
    grab: tm.grab, deckY: lift * 0.6, footLift: 0 });
  R.fig.rotation.z = lyingS * 1.45;
  R.fig.position.set(-lyingS * 0.25, -lyingS * 0.05, 0);
  if (lyingS > 0.01) R.board.position.x += lyingS * 0.7;

  const hs = Math.hypot(rider.vx, rider.vz);
  if (hs > 0.6 && md !== 'bail') {
    const kd = damp(md === 'air' ? 2.5 : 4, fdt);
    camDir.x += (rider.vx / hs - camDir.x) * kd; camDir.y += (rider.vz / hs - camDir.y) * kd;
    camDir.normalize();
  } else if (hs <= 0.6 && md === 'ground') {
    const kd = damp(1.5, fdt);
    camDir.x += (Math.sin(yaw) * rider.travelSign - camDir.x) * kd; camDir.y += (Math.cos(yaw) * rider.travelSign - camDir.y) * kd;
    camDir.normalize();
  }
  const groundY = md === 'air' ? Math.min(y, Math.max(rider.groundY, y - 1.2)) : y;
  camPos.lerp(camTarget.set(x - camDir.x * 4.2, groundY + 1.9, z - camDir.y * 4.2), damp(9, fdt));
  camLook.lerp(camLookTarget.set(x + camDir.x * 1.5, y + 0.8, z + camDir.y * 1.5), damp(12, fdt));
  camera.position.copy(camPos);
  camera.lookAt(camLook);

  if (sun.castShadow) {
    sun.target.position.set(x, 0, z);
    sun.position.set(x + sunDir.x * 120, sunDir.y * 120, z + sunDir.z * 120);
  }
  speedEl.textContent = Math.round(hs * 3.6);
  {
    const el = $('bal'), mk = $('bal-mark');
    const on = md === 'grind' || md === 'manual';
    if (!on) el.className = 'off';
    else {
      const b = Math.max(-1, Math.min(1, rider.bal || 0));
      const pct = (50 + b * 50) + '%';
      const vert = md === 'manual';
      el.className = (vert ? 'v' : 'h') + (Math.abs(b) > 0.65 ? ' warn' : '');
      if (vert) { mk.style.top = pct; mk.style.left = ''; } else { mk.style.left = pct; mk.style.top = ''; }
    }
  }
  draw();
}

// ---------------------------------------------------------------- pętla obrazu

const posEl = $('p-pos'), fpsEl = $('p-fps'), drawEl = $('p-draw');
let fpsN = 0, fpsT = performance.now(), lastFly = performance.now();
window.__mapa = { map, world, town, rider, fly, sceneCount, renderer, setMode, rideFromHere, get mode() { return mode; } };

function draw() {
  sun.position.copy(sunDir).multiplyScalar(200).add(sun.target.position);
  renderer.render(scene, camera);
  updateLabels();
  fpsN++;
  const now = performance.now();
  if (now - fpsT >= 500) {
    fpsEl.textContent = Math.round(fpsN * 1000 / (now - fpsT));
    const i = renderer.info.render;
    drawEl.textContent = `· ${i.calls} wywołań · ${(i.triangles / 1000).toFixed(0)} tys. trójkątów`;
    fpsN = 0; fpsT = now;
    const px = mode === 'ride' ? rider.x : fly.x, pz = mode === 'ride' ? rider.z : fly.z;
    posEl.textContent = `x ${px.toFixed(1)}, z ${pz.toFixed(1)}` + (mode === 'fly' ? `, wys. ${fly.y.toFixed(0)} m` : '');
  }
}

function frame(t) {
  if (mode === 'ride') loop.tick(t);
  else {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFly) / 1000);
    lastFly = now;
    stepFly(dt);
    sun.target.position.set(fly.x, 0, fly.z);
    draw();
  }
  if (mode === 'ride') lastFly = performance.now();
  requestAnimationFrame(frame);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w < h ? 75 : 62;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
applyLevels(false);
$('loading').hidden = true;
requestAnimationFrame(frame);
