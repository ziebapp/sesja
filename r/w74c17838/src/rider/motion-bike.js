// Warstwa ruchu ridera na BMX: ze stanu fizyki i pozy (pose.js) liczy w każdej klatce ustawienie roweru
// i pozę szkieletu — dłonie na chwytach, stopy na pedałach (IK z ik.js). Czysta matematyka, bez three.js.
// Wynik ma ten sam kształt co rig z motion.js (pelvis, q, joints…), plus rig.bike z kątami części roweru;
// rig.board to rower w układzie ridera (początek na podłożu w połowie rozstawu osi, +z przód, +x lewa strona).
//
// Do czasu własnej fizyki roweru (zadania 3–7 z bmx-projekt-szkic.md) wejściem jest stan deski:
// odpychanie = pedałowanie, przysiad i ollie = hop (pochylenie z pose.boardPitch), manual = przód w górze,
// grind = rower prosto. Gleba i niesienie ławki biorą ciało z warstwy ruchu deski (motion.js), rower leży obok.
import { DIM, createMotion, stepMotion } from './motion.js';
import { createSpring, snapSpring, stepSpring, SETTLE } from './spring.js';
import { vec, quat, qSet, qCopy, qRx, qRy, qRz, qAxis, qMul, qRotate, qNlerp, vSet, vCopy, vLerp,
  createChain, solveTwoBone, limbQuat } from './ik.js';
import { BIKE, GEO } from './bike-geometry.js';

const deg = Math.PI / 180;

// Strojenie wyglądu (nie fizyki). Czasy „t…” to czas dojścia sprężyny krytycznej do celu.
export const BIKE_MOTION = {
  // biodra względem suportu (m): w górę i w tył; jazda na stojąco, kolana lekko ugięte
  hipUp: 0.755, hipBack: 0.085, lean: 0.78,
  pedalUp: 0.035, pedalFwd: 0.075, pedalLean: -0.06,      // pedałowanie: wyżej i nad suportem
  crouchDrop: 0.25, crouchBack: 0.24, crouchLean: 0.16,   // przykucnięcie przed hopem
  tuckDrop: 0.16, tuckLean: 0.10,                          // lot: kolana ugięte, rower pod ciałem
  pitchBack: 0.70, pitchUp: 0.10, pitchLean: 0.55,        // przód w górze: biodra w tył, tułów bliżej pionu
  pelvisShare: 0.72,          // część pochylenia tułowia w miednicy (zgięcie w biodrach, plecy prawie proste)
  bob: 0.018, sway: 0.028, rock: 3.5 * deg, twistPedal: 0.07,   // kołysanie przy pedałowaniu
  // stopy
  footFwd: 0.045,             // m: oś pedału przed kostką (pedał pod śródstopiem)
  toeOut: 0.07, ankling: 0.16, footLevel: 0.5,
  kneeOut: 0.16, kneeCrouch: 0.22,
  // dłonie
  gripUp: 0.016, gripBack: 0.066, handFlex: 0.5,
  elbowOut: 0.9, elbowDown: 0.55, elbowBack: 0.35,
  fixGain: 0.6, fixMax: 0.08,                              // dociąganie dłoni siatki do chwytu
  armMax: 0.985, legMax: 0.985,                            // część pełnej długości kończyny, do której sięga
  // rower
  manualPitch: 1.85,          // przód w manualu względem pozy deski (15° → ok. 28°)
  crankLevel: 0.75,           // korby trzymają poziom względem ziemi, gdy rower się pochyla
  steerMax: 34 * deg, steerIdle: 26 * deg, steerRef: 0.6, steerTwist: 0.25,
  leanGain: 0.8, rollBal: 0.12,
  tSteer: 0.12, tLean: 0.25, tPitch: 0.14, tPop: 0.06, tCrouch: 0.14, tExtend: 0.11, tPedal: 0.22, tLevel: 0.10,
  tStick: 0.09, tTorso: 0.16, tHead: 0.22, tFoot: 0.30, tOff: 0.14, tOn: 0.30, tLie: 0.20,
  pedalHold: 0.20,            // s: tyle pedałowanie trwa po ostatniej fazie napędu (bez szarpania między pchnięciami)
  // lądowanie (jak w motion.js): miednica leci dalej w dół z prędkością uderzenia
  landGain: 0.8, landOmega: 10, landZeta: 0.9, landMax: 0.26, landCap: 10, landLean: 0.6,
  // postój: tylna stopa na ziemi obok roweru, rower lekko przechylony w jej stronę
  stopSpeed: 0.25, stopOut: 0.30, stopBack: 0.02, stopLean: 4 * deg, stopHip: 0.05, stopUpright: 0.30,
  // gleba i odłożony rower
  lieRoll: 64 * deg, lieLift: 0.035, lieSteer: 0.55, slide: 0.9, slideT: 0.7,
  headDown: 0.10, headCrouch: 0.20, lookTurn: 0.5, breath: 0.008,
};
const M = BIKE_MOTION;
const ARM_MAX = (DIM.upperArm + DIM.forearm) * M.armMax, LEG_MAX = (DIM.thigh + DIM.shin) * M.legMax;

const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const smooth = t => t * t * (3 - 2 * t);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const TAU = Math.PI * 2;

const SPRINGS = ['pedal', 'crouch', 'tuck', 'pitch', 'steer', 'lean', 'land', 'stick', 'tlean', 'twist', 'headYaw', 'headPitch',
  'stop', 'off', 'lie'];
const SIDE = [1, -1], TAG = ['L', 'R'];
const KEY = {};
for (const n of ['thigh', 'shin', 'foot', 'upperArm', 'forearm', 'hand', 'hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist']) KEY[n] = TAG.map(t => n + t);
const BONE_NAMES = ['root', 'pelvis', 'spine', 'neck', 'head', ...['upperArm', 'forearm', 'hand', 'thigh', 'shin', 'foot'].flatMap(n => KEY[n])];
const JOINT_NAMES = ['hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist'].flatMap(n => KEY[n]);

function createRig() {
  const q = {}, joints = {};
  for (const n of BONE_NAMES) q[n] = quat();
  for (const n of JOINT_NAMES) joints[n] = vec();
  return {
    rootYaw: 0,
    board: { p: vec(), q: quat() },        // rower w układzie ridera
    pelvis: vec(), q, joints,
    contact: { L: 'pedal', R: 'pedal' },   // na czym stoi stopa: 'pedal' | 'ground' | 'air'
    landing: 0,
    reach: { handL: true, handR: true, footL: true, footR: true },   // czy kończyna dosięga celu
    // części roweru: skręt kierownicy, obrót kierownicy z triku, kąt korby (lewe ramię: 0 = w przód),
    // obrót kół, pochylenie pedałów [L, R] względem ramy (palce w dół > 0), przechył i pochylenie ramy
    bike: { steer: 0, bars: 0, crank: 0, wheel: 0, pedal: [0, 0], roll: 0, pitch: 0, lying: 0, pedalling: 0 },
  };
}

export function createBikeMotion() {
  const s = {};
  for (const n of SPRINGS) s[n] = createSpring(0);
  return { init: false, time: 0, prevMode: 'ground', airVy: 0, s, rig: createRig(),
    crank: 0, wheel: 0, hold: 0, at: { have: false, x: 0, z: 0 }, side: 1,
    fix: [vec(), vec()], want: [vec(), vec()], on: 0,                          // poprawka celu nadgarstka z narysowanej siatki (fitHands)
    foot: createMotion(), footOn: false,          // ciało bez roweru (gleba, ławka): warstwa ruchu deski
    legs: [createChain(), createChain()], arms: [createChain(), createChain()] };
}

let _snap = false, _h = 0;
function go(sp, target, T) {
  return _snap ? snapSpring(sp, target) : stepSpring(sp, target, SETTLE / T, 1, _h);
}
function goW(sp, target, omega, zeta) {
  return _snap ? snapSpring(sp, target) : stepSpring(sp, target, omega, zeta, _h);
}

const qa = quat(), qb = quat(), qBike = quat(), qSteer = quat(), qP = quat(), qC = quat(), qH = quat(), qLean = quat();
const va = vec(), vb = vec(), pBike = vec(), P0 = vec(), bbW = vec(), spineP = vec(), pole = vec(), mid = vec();
const ankle = [vec(), vec()], fq = [quat(), quat()], hip = [vec(), vec()], lpole = [vec(), vec()];
const grip = [vec(), vec()], wrist = [vec(), vec()], sh = [vec(), vec()];
const A = GEO.axis;

// Punkt roweru (układ roweru) → układ ridera.
function toRider(out, x, y, z) {
  qRotate(out, qBike, x, y, z);
  out[0] += pBike[0]; out[1] += pBike[1]; out[2] += pBike[2];
  return out;
}

// Krok ruchu. pose: wynik computePose; rider: stan fizyki; dt: czas klatki w s (brak albo wartość nieskończona:
// poza od razu w celu); at: { x, z, yaw } — narysowane położenie ridera, z którego liczona jest droga kół i korb
// (bez niego droga = prędkość · dt). Zwraca rig.
export function stepBikeMotion(m, pose, rider, dt, at) {
  _snap = !m.init || !Number.isFinite(dt) || dt < 0;
  _h = _snap ? 0 : Math.min(dt, 0.1);
  m.init = true;
  m.time += _h;
  const S = m.s, rig = m.rig, J = rig.joints, Q = rig.q, bike = rig.bike, T = m.time;
  const mode = rider.mode;
  const air = mode === 'air', grind = mode === 'grind', manual = mode === 'manual', bail = mode === 'bail', ground = mode === 'ground';
  const s = rider.stanceSign < 0 ? -1 : 1, t = rider.travelSign < 0 ? -1 : 1;
  const carry = clamp01(fin(pose.carry));
  const bal = clamp(fin(rider.bal), -1, 1);
  const speed = Math.max(0, fin(rider.speed));
  const aLat = clamp(fin(pose.aLat), -12, 12);

  // droga od poprzedniej klatki wzdłuż roweru (+ w przód)
  let d = 0;
  if (at && Number.isFinite(at.x + at.z + at.yaw)) {
    if (m.at.have) {
      const dx = at.x - m.at.x, dz = at.z - m.at.z;
      if (dx * dx + dz * dz < 1) d = dx * Math.sin(at.yaw) + dz * Math.cos(at.yaw);
    }
    m.at.have = true; m.at.x = at.x; m.at.z = at.z;
  } else d = speed * t * _h;
  m.wheel = (m.wheel + d / BIKE.wheelR) % TAU;

  // pedałowanie: tylko w przód i tylko gdy fizyka daje napęd (freecoaster: w fakie i przy toczeniu korby stoją)
  const driving = ground && fin(pose.pushPhase, -1) >= 0 && t > 0 && carry === 0;
  m.hold = driving && !_snap ? M.pedalHold : Math.max(0, m.hold - _h) * (_snap ? 0 : 1);
  const pedalling = driving || (m.hold > 0 && ground && t > 0);
  const k = clamp01(go(S.pedal, pedalling ? 1 : 0, M.tPedal));
  if (pedalling) m.crank = (m.crank + TAU * Math.max(0, d) / BIKE.development) % TAU;
  else m.crank += wrap(-m.crank) * (_snap ? 1 : 1 - Math.exp(-_h / M.tLevel));
  bike.pedalling = k;

  // lądowanie
  let impact = 0;
  if (air) m.airVy = fin(rider.vy);
  else if (m.prevMode === 'air' && !bail && !_snap) impact = clamp(-m.airVy, 0, M.landCap);
  m.prevMode = mode;
  if (impact > 0) S.land.v -= impact * M.landGain;
  goW(S.land, 0, M.landOmega, M.landZeta);
  const land = clamp(-S.land.x, -0.03, M.landMax);
  rig.landing = land;

  const crouchT = clamp01(fin(pose.crouch)) * (air ? 0 : 1);
  const crouch = clamp01(go(S.crouch, crouchT, crouchT < S.crouch.x ? M.tExtend : M.tCrouch));
  const tuck = clamp01(go(S.tuck, air ? clamp01(fin(pose.tuck)) : 0, M.tCrouch));

  // rider poza rowerem (gleba, niesienie ławki); rower leży na boku po stronie przeciwnej niż siada rider
  const off = bail || carry > 0;
  const offK = smooth(clamp01(go(S.off, off ? 1 : 0, off ? M.tOff : M.tOn)));
  const lieT = bail ? clamp01(Math.max(fin(pose.lying), fin(rider.modeT) > 0.3 ? 0 : fin(rider.modeT) / 0.3)) : carry > 0 ? 1 : 0;
  const lie = clamp01(go(S.lie, lieT, M.tLie));
  if (!off && lie < 0.02) m.side = s;
  bike.lying = lie;

  // postój: tylna stopa na ziemi
  const stopped = ground && speed < M.stopSpeed && !pedalling && crouchT < 0.05 && !off;
  const stop = clamp01(go(S.stop, stopped ? 1 : 0, M.tFoot));
  const downSide = -s;                                  // strona ciała stopy stawianej na ziemi (noga z tyłu)

  // pochylenie ramy: hop i manual z pozy deski
  const pitchT = clamp(fin(pose.boardPitch) * (manual ? M.manualPitch : 1), -0.9, 0.9) * (1 - lie);
  const popped = air && !!rider.airPopped;
  const pitch = go(S.pitch, pitchT, popped && Math.abs(pitchT) > Math.abs(S.pitch.x) ? M.tPop : M.tPitch);
  // przechył: w skręcie z przyspieszenia bocznego, w grindzie z balansu; przy pedałowaniu rower kołysze się pod riderem
  let leanT = 0;
  if (grind) leanT = M.rollBal * bal;
  else if (!air && !bail) leanT = -Math.atan(aLat / 9.81) * M.leanGain;
  const phi0 = go(S.lean, leanT * (1 - carry), M.tLean);
  const sinC = Math.sin(m.crank), cosC = Math.cos(m.crank);
  const rock = s * M.rock * k * sinC;
  const phiBody = phi0 + stop * downSide * -M.stopLean * 0.4;
  const phi = phi0 + rock + stop * downSide * -M.stopLean + lie * (m.side * M.lieRoll - phi0);
  // skręt kierownicy: z promienia łuku (L·a/v²), na postoju z wychylenia sterowania
  let steerT = 0;
  if (!air && !bail) {
    steerT = Math.atan2(BIKE.wheelbase * aLat, Math.max(speed * speed, M.steerRef));
    steerT += -fin(rider.lean) * t * M.steerIdle * (1 - clamp01(speed / 0.6));
    steerT = clamp(steerT, -M.steerMax, M.steerMax);
  }
  const steer = go(S.steer, steerT, M.tSteer) + lie * m.side * M.lieSteer;
  const bars = air ? fin(pose.boardYaw) : 0;            // obrót kierownicy z triku (dziś kanał yaw atrapy tabeli)
  const barsOff = Math.abs(wrap(bars)) > 0.3 ? 1 : 0;
  const stick = clamp01(go(S.stick, barsOff ? 0 : 1, M.tStick));

  // rower w układzie ridera: obrót wokół linii styku kół z podłożem, niższe koło zostaje na ziemi
  qRz(qLean, phi); qRx(qa, -pitch); qMul(qBike, qLean, qa);
  const lift = BIKE.wheelR * (1 - Math.cos(pitch)) + BIKE.wheelbase / 2 * Math.abs(Math.sin(pitch));
  const tb = bail ? Math.max(0, fin(rider.modeT)) : 0, ru = clamp01(tb / M.slideT);
  vSet(pBike, 0, lift + lie * M.lieLift, t * M.slide * ru * (2 - ru) * (bail ? 1 : 0) * lie);
  vCopy(rig.board.p, pBike); qCopy(rig.board.q, qBike);
  rig.rootYaw = 0;
  bike.roll = phi; bike.pitch = pitch; bike.steer = steer; bike.bars = bars; bike.wheel = m.wheel;

  // korby: przy pochylonym rowerze zostają bliżej poziomu względem ziemi
  const crank = m.crank + pitch * M.crankLevel;
  bike.crank = crank + (s > 0 ? 0 : Math.PI);

  // stopy na pedałach
  for (let i = 0; i < 2; i++) {
    const sd = SIDE[i], lead = sd * s > 0, ang = crank + (lead ? 0 : Math.PI), p = ankle[i], q = fq[i];
    const toe = pitch * M.footLevel + M.ankling * k * Math.sin(ang - 0.5);      // palce w dół względem ramy
    bike.pedal[i] = toe;
    qRx(qa, toe); qMul(q, qBike, qa);
    GEO.pedal(sd, ang, va);
    toRider(p, va[0], va[1], va[2]);
    qRotate(vb, q, 0, BIKE.pedalThick / 2 + DIM.ankle, -M.footFwd);
    p[0] += vb[0]; p[1] += vb[1]; p[2] += vb[2];
    qRy(qa, sd * M.toeOut); qMul(q, q, qa);
    rig.contact[TAG[i]] = 'pedal';
    if (stop > 0 && sd === downSide) {
      // stopa obok roweru, płasko na ziemi
      vSet(va, sd * M.stopOut, DIM.ankle, GEO.bb[2] + M.stopBack);
      vLerp(p, p, va, stop);
      p[1] += 0.05 * 4 * stop * (1 - stop);
      qRy(qa, sd * 0.22); qNlerp(q, q, qa, stop);
      if (stop > 0.5) rig.contact[TAG[i]] = 'ground';
    }
  }

  // miednica: nad suportem, w tył i w dół przy przykucnięciu; przy uniesionym przodzie biodra idą w tył
  toRider(bbW, GEO.bb[0], GEO.bb[1], GEO.bb[2]);
  const sp = Math.sin(pitch), up = Math.max(0, sp) * (air ? 0.5 : 1);
  const bob = M.bob * k * Math.cos(2 * m.crank) + (1 - k) * M.breath * Math.sin(T * 1.7);
  let hy = M.hipUp + M.pedalUp * k - M.crouchDrop * crouch - M.tuckDrop * tuck - land - M.pitchUp * Math.abs(sp) + bob - M.stopHip * stop;
  let hz = -M.hipBack + M.pedalFwd * k - M.crouchBack * crouch - M.pitchBack * sp;
  const hx = s * M.sway * k * sinC + stop * downSide * 0.05;
  qRz(qa, phiBody);
  qRotate(P0, qa, hx, hy, hz);
  P0[0] += bbW[0]; P0[1] += bbW[1]; P0[2] += bbW[2];

  // tułów: zgięcie w biodrach, plecy prawie proste; głowa patrzy w kierunku jazdy
  const tlT = M.lean + M.pedalLean * k + M.crouchLean * crouch + M.tuckLean * tuck + M.landLean * Math.max(0, land)
    - M.pitchLean * up - M.stopUpright * stop;
  const tl = go(S.tlean, tlT, M.tTorso);
  const twist = go(S.twist, steer * M.steerTwist * (air ? 0 : 1) - s * M.twistPedal * k * cosC, M.tTorso);
  qRz(qP, phiBody); qRy(qa, twist * 0.4); qMul(qP, qP, qa); qRx(qa, tl * M.pelvisShare); qMul(qP, qP, qa);
  qRz(qC, phiBody * 0.8); qRy(qa, twist); qMul(qC, qC, qa); qRx(qa, tl); qMul(qC, qC, qa);

  // chwyty po skręcie kierownicy; dłonie puszczają kierownicę, gdy ta się obraca (barspin)
  qAxis(qSteer, A.u[0], A.u[1], A.u[2], steer + bars * stick);
  for (let i = 0; i < 2; i++) {
    const g = GEO.grip[i];
    qRotate(va, qSteer, g[0] - A.p[0], g[1] - A.p[1], g[2] - A.p[2]);
    toRider(grip[i], va[0] + A.p[0], va[1] + A.p[1], va[2] + A.p[2]);
    if (stick < 1) { grip[i][1] += 0.07 * (1 - stick); grip[i][2] -= 0.05 * (1 - stick); }
  }

  // zasięg: gdy ręce albo nogi nie sięgają, miednica idzie w stronę chwytów / pedałów
  for (let pass = 0; pass < 2; pass++) {
    qRotate(spineP, qP, 0, DIM.spine, 0);
    let ex = 0;
    vSet(mid, 0, 0, 0);
    for (let i = 0; i < 2; i++) {
      const sd = SIDE[i];
      qRotate(sh[i], qC, sd * DIM.shoulderHalf, DIM.shoulderUp, 0);
      sh[i][0] += P0[0] + spineP[0]; sh[i][1] += P0[1] + spineP[1]; sh[i][2] += P0[2] + spineP[2];
      // nadgarstek: nad chwytem i za nim, w stronę barku
      const g = grip[i], w = wrist[i];
      let dx = sh[i][0] - g[0], dy = sh[i][1] - g[1], dz = sh[i][2] - g[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      qRotate(va, qBike, 0, M.gripUp, 0);
      vSet(w, g[0] + va[0] + dx / dl * M.gripBack, g[1] + va[1] + dy / dl * M.gripBack, g[2] + va[2] + dz / dl * M.gripBack);
      dx = w[0] - sh[i][0]; dy = w[1] - sh[i][1]; dz = w[2] - sh[i][2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist - ARM_MAX > ex) { ex = dist - ARM_MAX; vSet(mid, dx / dist, dy / dist, dz / dist); }
    }
    if (ex > 0) { ex = Math.min(ex, 0.5); P0[0] += mid[0] * ex; P0[1] += mid[1] * ex; P0[2] += mid[2] * ex; }
    ex = 0;
    for (let i = 0; i < 2; i++) {
      qRotate(hip[i], qP, SIDE[i] * DIM.hipHalf, 0, 0);
      hip[i][0] += P0[0]; hip[i][1] += P0[1]; hip[i][2] += P0[2];
      const dx = ankle[i][0] - hip[i][0], dy = ankle[i][1] - hip[i][1], dz = ankle[i][2] - hip[i][2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist - LEG_MAX > ex) { ex = dist - LEG_MAX; vSet(mid, dx / dist, dy / dist, dz / dist); }
    }
    if (ex > 0) { ex = Math.min(ex, 0.5); P0[0] += mid[0] * ex; P0[1] += mid[1] * ex; P0[2] += mid[2] * ex; }
  }

  // nogi
  const kneeOut = M.kneeOut + M.kneeCrouch * Math.max(crouch, tuck);
  for (let i = 0; i < 2; i++) {
    const sd = SIDE[i], c = m.legs[i];
    qRotate(hip[i], qP, sd * DIM.hipHalf, 0, 0);
    hip[i][0] += P0[0]; hip[i][1] += P0[1]; hip[i][2] += P0[2];
    qRotate(lpole[i], qLean, sd * kneeOut, 0.15, 1);
    solveTwoBone(c, hip[i], ankle[i], DIM.thigh, DIM.shin, lpole[i]);
    limbQuat(Q[KEY.thigh[i]], hip[i], c.mid, c.n, 1);
    limbQuat(Q[KEY.shin[i]], c.mid, c.end, c.n, 1);
    qCopy(Q[KEY.foot[i]], fq[i]);
    vCopy(J[KEY.hip[i]], hip[i]); vCopy(J[KEY.knee[i]], c.mid); vCopy(J[KEY.ankle[i]], c.end);
    rig.reach[i ? 'footR' : 'footL'] = c.reached;
  }
  vCopy(rig.pelvis, P0);
  qSet(Q.root, 0, 0, 0, 1);
  qCopy(Q.pelvis, qP); qCopy(Q.spine, qC);

  // głowa
  const aN = clamp(aLat / 6.5, -1, 1);
  const hyaw = go(S.headYaw, M.lookTurn * aN * (air ? 0 : 1), M.tHead);
  const hp = go(S.headPitch, M.headDown + M.headCrouch * crouch, M.tHead);
  qRz(qH, phiBody * 0.3); qRy(qa, hyaw); qMul(qH, qH, qa); qRx(qa, hp); qMul(qH, qH, qa);
  qNlerp(Q.neck, qC, qH, 0.5);
  qCopy(Q.head, qH);

  // ręce: IK do nadgarstka przy chwycie, łokcie na zewnątrz
  qRotate(spineP, qP, 0, DIM.spine, 0);
  const elbowOut = M.elbowOut + 0.5 * crouch;
  for (let i = 0; i < 2; i++) {
    const sd = SIDE[i], c = m.arms[i], shd = J[KEY.shoulder[i]];
    qRotate(shd, qC, sd * DIM.shoulderHalf, DIM.shoulderUp, 0);
    shd[0] += P0[0] + spineP[0]; shd[1] += P0[1] + spineP[1]; shd[2] += P0[2] + spineP[2];
    const g = grip[i], w = wrist[i];
    const dx = shd[0] - g[0], dy = shd[1] - g[1], dz = shd[2] - g[2], dl = Math.hypot(dx, dy, dz) || 1;
    qRotate(va, qBike, 0, M.gripUp, 0);
    vSet(w, g[0] + va[0] + dx / dl * M.gripBack, g[1] + va[1] + dy / dl * M.gripBack, g[2] + va[2] + dz / dl * M.gripBack);
    vCopy(m.want[i], w);
    w[0] += m.fix[i][0]; w[1] += m.fix[i][1]; w[2] += m.fix[i][2];
    qRotate(pole, qLean, sd * elbowOut, -M.elbowDown, -M.elbowBack);
    solveTwoBone(c, shd, w, DIM.upperArm, DIM.forearm, pole);
    limbQuat(Q[KEY.upperArm[i]], shd, c.mid, c.n, -1);
    limbQuat(Q[KEY.forearm[i]], c.mid, c.end, c.n, -1);
    qRx(qa, -M.handFlex * stick); qMul(Q[KEY.hand[i]], Q[KEY.forearm[i]], qa);
    vCopy(J[KEY.elbow[i]], c.mid); vCopy(J[KEY.wrist[i]], c.end);
    rig.reach[i ? 'handR' : 'handL'] = c.reached && stick > 0.5;
  }

  // gleba i ławka: ciało z warstwy ruchu deski, płynne przejście
  if (off || offK > 1e-3) {
    if (!m.footOn) m.foot.init = false;
    m.footOn = true;
    const R = stepMotion(m.foot, pose, rider, dt);
    for (const n of BONE_NAMES) qNlerp(Q[n], Q[n], R.q[n], offK);
    for (const n of JOINT_NAMES) vLerp(J[n], J[n], R.joints[n], offK);
    vLerp(rig.pelvis, rig.pelvis, R.pelvis, offK);
    if (offK > 0.5) { rig.contact.L = R.contact.L; rig.contact.R = R.contact.R; rig.reach.handL = rig.reach.handR = false; }
  } else m.footOn = false;
  m.on = 1 - offK;

  return rig;
}

// Siatka postaci ma własne barki i długości rąk, więc dłoń ląduje do kilku cm od nadgarstka z IK.
// hands: [lewa, prawa] — narysowane położenia stawów dłoni w układzie ridera (po nałożeniu rig na siatkę).
// Różnica do zamierzonego miejsca wchodzi w poprawkę celu na następną klatkę (zbiega w kilku klatkach).
export function fitHands(m, hands) {
  for (let i = 0; i < 2; i++) {
    const f = m.fix[i], h = hands[i], w = m.want[i];
    if (m.on < 0.99 || !h) { f[0] *= 0.8; f[1] *= 0.8; f[2] *= 0.8; continue; }
    for (let a = 0; a < 3; a++) f[a] = clamp(f[a] + (w[a] - h[a]) * M.fixGain, -M.fixMax, M.fixMax);
  }
}
