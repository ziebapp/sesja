// Grind i manual z modelem balansu. Wszystkie liczby strojenia pochodzą z P (src/vehicles/params.js).
import { EDGE_MU, G } from '../vehicles/params.js';
import { enterAir, setMode, startBail } from './ride.js';
import { stepGround } from './ride-ground.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const RAD2DEG = 180 / Math.PI;

const edge = { edgeId: -1, u: 0, px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, dist: 0, length: 0, type: '', mat: 0 };
const pt = { px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0 };

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
const sgn = v => (v < 0 ? -1 : 1);

// Balans: b̈ = λ²·b + u, λ = (lambda0 + lambdaGrow·modeT)·balanceAssist; co kickPeriod impuls ±kick.
function stepBalance(r, B, u, P, dt) {
  const lambda = (B.lambda0 + B.lambdaGrow * r.modeT) * P.balanceAssist;
  r.kickT += dt;
  if (r.kickT >= P.balance.kickPeriod - EPS) {
    r.kickT -= P.balance.kickPeriod;
    r.balVel += r.rng() < 0.5 ? -P.balance.kick : P.balance.kick;
  }
  r.balVel += (lambda * lambda * r.bal + u) * dt;
  r.bal += r.balVel * dt;
}

function resetBalance(r, bal0) {
  r.bal = bal0; r.balVel = 0; r.kickT = 0;
}

// ---------------------------------------------------------------- grind

// Wejście w grind z lotu; sprawdzane przed ruchem w kroku air. Zwraca true, gdy rider wszedł w grind.
export function tryStartGrind(r, input, world, P) {
  const g = P.grind;
  if (!(input.held.grind || input.grindBufT <= g.buffer + EPS)) return false;
  if (r.vy > g.maxVy + EPS) return false;
  const hs = Math.hypot(r.vx, r.vz);
  if (hs < g.minSpeed - EPS) return false;
  if (!world.nearestGrindEdge(r.x, r.y, r.z, g.dist, edge)) return false;
  if (edge.dist > g.dist + EPS) return false;
  if (edge.py < r.y - g.below - EPS || edge.py > r.y + g.above + EPS) return false;

  const th = Math.hypot(edge.tx, edge.tz);
  if (th < EPS) return false;                                  // krawędź pionowa
  const cosA = Math.max(-1, Math.min(1, (r.vx * edge.tx + r.vz * edge.tz) / (hs * th)));
  const raw = Math.acos(cosA);
  const theta = raw > Math.PI / 2 ? Math.PI - raw : raw;       // złożony do 0..90°
  if (theta > g.maxAngle + EPS) return false;
  const edgeDir = raw > Math.PI / 2 ? -1 : 1;
  // na końcu krawędzi, przodem do wylotu: nie ma czego grindować
  if (edgeDir > 0 ? edge.u >= edge.length - EPS : edge.u <= EPS) return false;

  // kierunek jazdy po krawędzi (poziomo) i prawa strona: dla ruchu na +z to −x
  const dx = edgeDir * edge.tx / th, dz = edgeDir * edge.tz / th;
  const rx = -dz, rz = dx;
  const rightness = (edge.px - r.x) * rx + (edge.pz - r.z) * rz;   // > 0: krawędź po prawej
  const lateral = r.vx * rx + r.vz * rz;                          // > 0: lot w prawo
  const sideSign = sgn(rightness) * r.stanceSign * r.travelSign;

  const bal0 = sgn(rightness) * g.balOffset * (edge.dist / g.dist) + sgn(lateral) * g.balAngle * (theta / g.maxAngle);

  // deska wyrównana do stycznej krawędzi: przodem albo tyłem do kierunku jazdy, jak przed wejściem
  // (ustawienie w poprzek dla boardslide'a to lockYaw po stronie trików, nie yaw fizyki)
  const heading = Math.atan2(dx, dz);
  const fwd = r.travelSign > 0 ? r.yaw : r.yaw + Math.PI;
  const back = Math.abs(wrapAngle(fwd - Math.atan2(r.vx, r.vz))) > Math.PI / 2;
  r.yaw += wrapAngle(heading + (back ? Math.PI : 0) - fwd);
  const spinDeg = r.airYaw * RAD2DEG;

  setMode(r, 'grind');
  r.edgeId = edge.edgeId; r.edgeU = edge.u; r.edgeDir = edgeDir;
  r.edgeLen = edge.length; r.edgeMat = edge.mat;
  r.snapX = r.x - edge.px; r.snapY = r.y - edge.py; r.snapZ = r.z - edge.pz;
  r.speed = hs * Math.cos(theta);
  r.vx = r.speed * edgeDir * edge.tx; r.vz = r.speed * edgeDir * edge.tz; r.vy = 0;
  r.pushPhase = -1;
  resetBalance(r, bal0);
  r.events.push({ type: 'grindStart', edgeId: edge.edgeId, edgeType: edge.type, mat: edge.mat,
    side: sideSign > 0 ? 'toe' : 'heel', spinDeg });
  return true;
}

function endGrind(r, reason) {
  r.events.push({ type: 'grindEnd', reason });
  r.edgeId = -1;
  r.bal = 0; r.balVel = 0;
}

// Zejście z krawędzi w lot z prędkością wzdłuż stycznej (vy = speed·ty·edgeDir).
function leaveEdge(r, reason) {
  r.vx = r.speed * r.edgeDir * pt.tx;
  r.vz = r.speed * r.edgeDir * pt.tz;
  r.vy = r.speed * r.edgeDir * pt.ty;
  endGrind(r, reason);
  enterAir(r);
  r.speed = Math.hypot(r.vx, r.vz);
}

// Deska idzie za styczną łamanej: yaw obraca się o zmianę poziomego kierunku stycznej od (tx0, tz0) do pt
// (przód/tył jak przy wejściu).
function followTangent(r, tx0, tz0) {
  if (Math.hypot(tx0, tz0) > EPS && Math.hypot(pt.tx, pt.tz) > EPS) {
    r.yaw += wrapAngle(Math.atan2(pt.tx, pt.tz) - Math.atan2(tx0, tz0));
  }
}

export function stepGrind(r, input, world, P, dt) {
  const g = P.grind;

  stepBalance(r, g, g.inputK * input.steer, P, dt);
  if (Math.abs(r.bal) >= 1) {
    endGrind(r, 'bail');
    startBail(r, 'balance');
    return;
  }

  // tarcie krawędzi i stok; push i brake nie działają
  world.edgePointAt(r.edgeId, Math.min(r.edgeLen, Math.max(0, r.edgeU)), pt);
  r.speed -= (EDGE_MU[r.edgeMat] * G + G * pt.ty * r.edgeDir) * dt;
  if (r.speed < g.exitSpeed) {
    r.speed = Math.max(0, r.speed);
    leaveEdge(r, 'slow');
    return;
  }

  const tx0 = pt.tx, tz0 = pt.tz;
  const u = r.edgeU + r.speed * r.edgeDir * dt;
  if (!world.edgePointAt(r.edgeId, u, pt)) {
    // wylot za koniec: koniec krawędzi plus reszta drogi po stycznej
    const uEnd = r.edgeDir > 0 ? r.edgeLen : 0;
    world.edgePointAt(r.edgeId, uEnd, pt);
    followTangent(r, tx0, tz0);
    const over = Math.abs(u - uEnd);
    r.x = pt.px + pt.tx * r.edgeDir * over;
    r.y = pt.py + pt.ty * r.edgeDir * over;
    r.z = pt.pz + pt.tz * r.edgeDir * over;
    r.edgeU = uEnd;
    leaveEdge(r, 'end');
    return;
  }
  r.edgeU = u;
  followTangent(r, tx0, tz0);
  // zatrzask: odsunięcie z chwili wejścia maleje liniowo do zera w snapT
  const k = Math.max(0, 1 - r.modeT / g.snapT);
  r.x = pt.px + r.snapX * k;
  r.y = pt.py + r.snapY * k;
  r.z = pt.pz + r.snapZ * k;
  r.vx = r.speed * r.edgeDir * pt.tx;
  r.vy = r.speed * r.edgeDir * pt.ty;
  r.vz = r.speed * r.edgeDir * pt.tz;
  r.groundY = r.y;
}

// ---------------------------------------------------------------- manual

export function startManual(r, nose, P) {
  setMode(r, 'manual');
  r.manualNose = nose;
  r.pushPhase = -1;
  r.manualCmdAge = Infinity;
  resetBalance(r, P.manual.bal0);
  r.events.push({ type: 'manualStart', nose });
}

// Wejście z jazdy po ziemi na komendę manuala.
export function tryStartManual(r, input, P) {
  if (!input.manualCmd || r.speed < P.manual.minEntry - EPS) return false;
  startManual(r, input.manualCmd === 'nose', P);
  return true;
}

// Wejście przy czystym lądowaniu, jeśli komenda padła w ciągu landWindow.
export function tryManualOnLanding(r, P) {
  if (r.mode !== 'ground' || r.manualCmdAge > P.manual.landWindow + EPS) return false;
  if (!r.events.some(e => e.type === 'land' && e.clean)) return false;
  if (r.speed < P.manual.minEntry - EPS) return false;
  startManual(r, r.manualCmdNose, P);
  return true;
}

function endManual(r, reason) {
  r.events.push({ type: 'manualEnd', reason });
  r.bal = 0; r.balVel = 0;
}

export function exitManualOnPop(r) {
  if (r.mode === 'manual') endManual(r, 'pop');
  else if (r.mode === 'grind') endGrind(r, 'pop');
}

// Wejście dla jazdy w manualu: skręt ×steerScale, bez push i brake (tylko opory toczenia i powietrza).
const manualInput = { steer: 0, steerK: 1, lean: 0, push: 0, brake: 0, held: null };

export function stepManual(r, input, world, P, dt) {
  const M = P.manual;
  manualInput.steer = input.steer * M.steerScale;
  manualInput.steerK = M.steerScale;
  manualInput.lean = input.lean;
  manualInput.held = input.held;
  stepGround(r, manualInput, world, P, dt);
  if (r.mode === 'bail') { endManual(r, 'bail'); return; }      // zderzenie ze ścianą
  if (r.mode === 'air') { endManual(r, 'drop'); return; }

  // pochylenie w przód opuszcza nos (w nose manualu podnosi tył, więc znak odwrotny)
  const noseSign = r.manualNose ? -1 : 1;
  stepBalance(r, M, -M.inputK * input.lean * noseSign, P, dt);
  if (r.bal >= 1) {
    endManual(r, 'bail');
    startBail(r, 'balance');
    return;
  }
  if (r.bal <= -1) {
    endManual(r, 'drop');
    setMode(r, 'ground');
    return;
  }
  if (r.speed < M.minSpeed - EPS) {
    endManual(r, 'slow');
    setMode(r, 'ground');
  }
}
