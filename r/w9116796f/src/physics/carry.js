// Przenoszenie ławek: podniesienie, chód z ławką, kontrola miejsca i postawienie.
// Rider zostaje w trybie 'ground'; podczas niesienia pętla woła stepCarry zamiast step fizyki.
// Bez three.js i API przeglądarki.
import { CARRY, DT, Surface, WALK } from '../vehicles/params.js';
import { collisionShapesFor } from '../map/furniture.js';
import { step, setMarker, restoreMarker } from './ride.js';
import { stepTricks } from '../tricks/tricks.js';
import { stepCombo } from '../tricks/combo.js';

const EPS = 1e-9;                 // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const WALK_CYCLE = 1.4;           // m drogi na pełny cykl kroków (wygląd pozy, nie fizyka)
const BODY = WALK;                // promień, wysokość i najbardziej strome podłoże ciała pieszego (bez względu na sprzęt)

const near = { id: null, dist: 0 };
const placeOut = { reason: null };
const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

export function createCarry({ spawn = null } = {}) {
  return {
    state: 'idle', id: null, nearId: null, valid: false, reason: null,
    px: 0, pz: 0, rot: 0, tick: 0, events: [],
    spawn: spawn ? [spawn[0], spawn[1]] : null,
  };
}

// Odległość punktu (x, z) od obrysu obiektu postawionego w p z obrotem rot (0 wewnątrz).
export function footprintDistance(obj, p, rot, x, z) {
  let best = Infinity;
  for (const b of collisionShapesFor({ ...obj, p: [p[0], p[1]], rot })) {
    if (b.kind !== 'box') continue;
    const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
    const dx = x - b.cx, dz = z - b.cz;
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    const d = Math.hypot(Math.max(Math.abs(lx) - b.sx / 2, 0), Math.max(Math.abs(lz) - b.sz / 2, 0));
    if (d < best) best = d;
  }
  return best;
}

function holdPose(carry, rider, C) {
  carry.px = rider.x + C.holdDist * Math.sin(rider.yaw);
  carry.pz = rider.z + C.holdDist * Math.cos(rider.yaw);
  carry.rot = rider.yaw + Math.PI / 2;
}

function setValid(carry, ok, reason) { carry.valid = ok; carry.reason = ok ? null : reason; return ok; }

// Czy niesiona ławka może stanąć w (px, pz, rot): canPlace świata, znacznik sesji i spawn.
function validate(carry, rider, world, C) {
  const p = [carry.px, carry.pz];
  placeOut.reason = null;
  if (!world.canPlace(carry.id, p, carry.rot, placeOut)) return setValid(carry, false, placeOut.reason || 'static');
  const obj = world.getObject(carry.id);
  const m = rider.marker;
  if (m && footprintDistance(obj, p, carry.rot, m.x, m.z) < C.markerClear - EPS) return setValid(carry, false, 'marker');
  const s = carry.spawn;
  if (s && footprintDistance(obj, p, carry.rot, s[0], s[1]) < C.markerClear - EPS) return setValid(carry, false, 'spawn');
  return setValid(carry, true, null);
}

function stand(rider) {
  rider.speed = 0; rider.vx = 0; rider.vy = 0; rider.vz = 0;
  rider.travelSign = 1; rider.pushPhase = -1; rider.lean = 0; rider.crouchT = 0;
}

function saveSafe(rider) {
  const { x, y, z, yaw, surface } = rider;
  rider.lastSafe = { x, y, z, yaw, surface };
  rider.safeT = 0;
}

function pickUp(carry, rider, world, id, C) {
  const obj = world.getObject(id);
  stand(rider);
  if (obj) rider.yaw = Math.atan2(obj.p[0] - rider.x, obj.p[1] - rider.z);
  world.setObjectHeld(id, true);
  saveSafe(rider);
  carry.state = 'carrying';
  carry.id = id;
  carry.nearId = id;
  rider.carryId = id;
  rider.walkPhase = 0;
  holdPose(carry, rider, C);
  validate(carry, rider, world, C);
  carry.events.push({ type: 'carryPickup', id });
}

function place(carry, rider, world) {
  const id = carry.id;
  world.moveObject(id, [carry.px, carry.pz], carry.rot);
  world.setObjectHeld(id, false);
  stand(rider);
  rider.pushHold = true;     // ławka stoi tuż przed riderem: samo odpychanie czeka na ruch gracza
  saveSafe(rider);
  carry.state = 'idle';
  carry.id = null;
  carry.nearId = id;
  rider.carryId = null;
  carry.events.push({ type: 'carryPlace', id, p: [carry.px, carry.pz], rot: carry.rot });
}

// Chód: skręt w miejscu albo w ruchu, prędkość tylko do przodu, krawężnik do stepUp przechodzony.
function walk(rider, input, world, C, dt) {
  rider.yaw -= input.steer * C.turnRate * dt;
  const target = Math.max(0, input.lean) * C.walkSpeed;
  const dv = Math.max(-C.walkAccel * dt, Math.min(C.walkAccel * dt, target - rider.speed));
  let v = Math.min(C.walkSpeed, Math.max(0, rider.speed + dv));
  if (v > EPS) {
    const fx = Math.sin(rider.yaw), fz = Math.cos(rider.yaw);
    let x1 = rider.x + fx * v * dt, z1 = rider.z + fz * v * dt;
    let blocked = false;
    if (world.sweepBody(rider.x, rider.y, rider.z, x1, z1, BODY.radius, BODY.height, hit)
        && hit.stepHeight > C.stepUp + EPS) {
      x1 = rider.x + (x1 - rider.x) * hit.t; z1 = rider.z + (z1 - rider.z) * hit.t;
      blocked = true;
    }
    const ok = world.probeGround(x1, rider.y, z1, C.stepUp, C.dropMax, ground)
      && ground.ny >= BODY.minNy && ground.surface !== Surface.WATER;
    if (ok) {
      const d = Math.hypot(x1 - rider.x, z1 - rider.z);
      rider.x = x1; rider.z = z1; rider.y = ground.y; rider.groundY = ground.y;
      rider.nx = ground.nx; rider.ny = ground.ny; rider.nz = ground.nz; rider.surface = ground.surface;
      rider.walkPhase = (rider.walkPhase + d / WALK_CYCLE) % 1;
    } else blocked = true;
    if (blocked) v = 0;
  }
  rider.speed = v;
  rider.travelSign = 1;
  rider.vx = v * Math.sin(rider.yaw); rider.vy = 0; rider.vz = v * Math.cos(rider.yaw);
}

export function stepCarry(carry, rider, input, world, C = CARRY, dt = DT) {
  carry.events.length = 0;
  carry.tick++;
  const pressed = !!input.carryPressed;
  const check = pressed || carry.tick % C.checkEvery === 0;

  if (carry.state !== 'carrying') {
    rider.carryId = null;
    if (rider.walkPhase === undefined) rider.walkPhase = 0;
    if (check) {
      const can = rider.mode === 'ground' && rider.speed < C.maxPickSpeed;
      carry.nearId = can && world.nearestMovable(rider.x, rider.z, C.reach, near) ? near.id : null;
    }
    if (pressed && carry.nearId !== null) pickUp(carry, rider, world, carry.nearId, C);
    return carry;
  }

  // niesienie: fizyka nie działa, więc jej zdarzenia z poprzedniego kroku nie mogą wrócić
  rider.events.length = 0;
  rider.modeT += dt;
  walk(rider, input, world, C, dt);
  holdPose(carry, rider, C);
  if (check) validate(carry, rider, world, C);
  if (pressed) {
    if (carry.valid) place(carry, rider, world);
    else carry.events.push({ type: 'carryDenied', reason: carry.reason });
  }
  return carry;
}

// Oddaje niesioną ławkę na jej ostatnie miejsce (bez moveObject).
export function cancelCarry(carry, rider, world) {
  if (carry.state === 'carrying' && carry.id !== null) {
    world.setObjectHeld(carry.id, false);
    if (rider) rider.pushHold = true;   // jak po postawieniu: samo odpychanie czeka na ruch gracza
  }
  carry.state = 'idle';
  carry.id = null;
  carry.valid = false;
  carry.reason = null;
  carry.events.length = 0;
  if (rider) { rider.carryId = null; rider.walkPhase = 0; }
  return carry;
}

// Jeden krok gry poza wstrzymaniem: fizyka albo niesienie, potem triki, kombo, znacznik.
// Zwraca wynik znacznika i powrotu (null: nie wciśnięte albo pominięte podczas niesienia).
export function stepPlay(S, input, world, P, C = CARRY, dt = DT) {
  const { rider, carry, tricks, combo } = S;
  if (carry.state === 'carrying') stepCarry(carry, rider, input, world, C, dt);
  else {
    step(rider, input, world, P);
    stepCarry(carry, rider, input, world, C, dt);
  }
  stepTricks(tricks, input, rider, dt);
  stepCombo(combo, rider, tricks, dt);
  const res = { marker: null, recall: null };
  if (carry.state !== 'carrying') {
    if (input.pressed.marker) res.marker = setMarker(rider);
    if (input.pressed.recall) res.recall = restoreMarker(rider);
  }
  return res;
}
