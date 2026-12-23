// Warstwa ruchu postaci: ze stanu fizyki (rider) i pozy docelowej (pose.js) liczy w każdej klatce pozę
// szkieletu. Czysta matematyka (sprężyny + IK), bez three.js: rysowana siatka tylko odbiera wynik.
//
// Układ ridera: początek na podłożu pod środkiem deski, +z ku nosowi deski, +x w lewo (patrząc na nos),
// +y w górę. Poza spoczynkowa szkieletu: postać stoi prosto, klatka piersiowa ku +z, lewa strona na +x,
// ręce i nogi w dół (−y), wszystkie kości bez obrotu. rig.q[kość] to obrót kości w układzie ridera
// (bezwzględny, nie względem rodzica): kość −y leży wzdłuż kończyny, +x to oś zawiasu kolana i łokcia.
// Nową siatkę podpina się tak: obrót kości w świecie ridera = rig.q[kość] · (obrót spoczynkowy kości siatki).
import { BODY, BOARD_SCALE, boardLift, slideSide } from './pose.js';
import { createSpring, snapSpring, stepSpring, SETTLE } from './spring.js';
import { vec, quat, qSet, qCopy, qRx, qRy, qRz, qMul, qRotate, qNlerp, vSet, vCopy, vLerp,
  createChain, solveTwoBone, limbQuat } from './ik.js';

const Y_HIP = BODY.deckTop + BODY.ankle + BODY.shin + BODY.thigh;

// Wymiary szkieletu (m) w pozie spoczynkowej: takie same jak w siatce postaci (assets/postac/rider.json → rest,
// średnia lewej i prawej strony); razem dają 1,78 m od podeszwy do czubka głowy.
export const DIM = {
  thigh: BODY.thigh, shin: BODY.shin, ankle: BODY.ankle, hipHalf: BODY.hipHalf,
  spine: 0.220, neck: 0.350, head: 0.0755,      // stawy biodrowe → kręgosłup → szyja → głowa (w górę)
  headTop: 0.246,                               // czubek głowy nad kością głowy
  shoulderHalf: 0.177, shoulderUp: 0.304,       // bark względem kości kręgosłupa
  upperArm: 0.256, forearm: 0.252,
  toe: 0.151, heel: 0.126,                      // podeszwa od kostki: do czubka i do pięty
  hipRest: Y_HIP,                               // wysokość bioder w pozie spoczynkowej (na desce)
};

// Kości: [nazwa, rodzic, przesunięcie od rodzica w pozie spoczynkowej]. Kolejność: rodzic przed dzieckiem.
export const SKELETON = [
  ['root', null, 0, 0, 0],
  ['pelvis', 'root', 0, Y_HIP, 0],
  ['spine', 'pelvis', 0, DIM.spine, 0],
  ['neck', 'spine', 0, DIM.neck, 0],
  ['head', 'neck', 0, DIM.head, 0],
  ['upperArmL', 'spine', DIM.shoulderHalf, DIM.shoulderUp, 0],
  ['forearmL', 'upperArmL', 0, -DIM.upperArm, 0],
  ['handL', 'forearmL', 0, -DIM.forearm, 0],
  ['thighL', 'pelvis', DIM.hipHalf, 0, 0],
  ['shinL', 'thighL', 0, -DIM.thigh, 0],
  ['footL', 'shinL', 0, -DIM.shin, 0],
  ['upperArmR', 'spine', -DIM.shoulderHalf, DIM.shoulderUp, 0],
  ['forearmR', 'upperArmR', 0, -DIM.upperArm, 0],
  ['handR', 'forearmR', 0, -DIM.forearm, 0],
  ['thighR', 'pelvis', -DIM.hipHalf, 0, 0],
  ['shinR', 'thighR', 0, -DIM.thigh, 0],
  ['footR', 'shinR', 0, -DIM.shin, 0],
];
export const BONES = SKELETON.map(b => b[0]);

const deg = Math.PI / 180;
const DECK_FLAT = 0.27 * BOARD_SCALE, KICK_TAN = Math.tan(20 * deg);     // płaska część blatu i wznios nosa/ogona (jak w rider.js)
const LEG_MAX = (DIM.thigh + DIM.shin) * 0.992;            // noga prawie prosta: dalej miednica schodzi niżej

// Strojenie ruchu (wygląd, nie fizyka). Czasy „T” to czas dojścia sprężyny krytycznej do celu (5%).
export const MOTION = {
  // czasy przejść między stanami, s (wymaganie: 0,12–0,25 s, bez przeskoków)
  tStance: 0.25, tPushIn: 0.20, tPushOut: 0.35, tCrouch: 0.14, tExtend: 0.12, tGrab: 0.15, tPitch: 0.12, tStick: 0.12,
  tPop: 0.045, tSlide: 0.15, tFree: 0.08,   // wybicie: nos strzela w górę; przednia stopa sunie; gleba: stopy puszczają deskę
  tRootYaw: 0.16, tLean: 0.25, tTilt: 0.12, tTorso: 0.16, tBend: 0.20, tHead: 0.22, tSet: 0.12, tIdle: 0.25,
  // miednica
  hipStand: 0.90, crouchDrop: 0.33, grabDrop: 0.20, hipBack: 0.10, grabBack: 0.05, hipMin: 0.45,
  open: 0.20,                 // rad: biodra lekko otwarte ku kierunkowi jazdy
  pelvisShare: 0.3,           // część pochylenia tułowia brana przez miednicę
  weightPitch: 0.6, weightMax: 0.20,   // m/rad i m: ciężar nad niższym truckiem (manual, 5-0, nosegrind)
  manualBal: 0.05,            // m: przesunięcie bioder z balansem w manualu
  // odpychanie: biodra i klatka do przodu, tylna noga schodzi na ziemię obok deski
  pushYaw: 1.12, hipSwing: 0.16,
  pushOut: 0.21,              // m: stopa od osi deski (po stronie palców)
  // m wzdłuż deski od jej środka: stopa stawiana na wysokości przednich śrub, odrywana za końcem ogona (0,40)
  pushFwd: 0.22, pushBack: 0.46,
  pushHeel: 0.60,             // rad: pięta w górę pod koniec pchnięcia (stopa schodzi z ziemi przez palce)
  // zamach po pchnięciu: stopa idzie wysoko w tył, kolano zgięte, pięta ku pośladkowi
  pushLift: 0.34, pushKick: 1.30,       // m ponad stopę na palcach i rad (palce w dół) w szczycie zamachu
  pushPeak: 0.30, pushHang: 1.6,        // część powrotu, w której stopa jest najwyżej; > 1: stopa zostaje z tyłu na czas zamachu
  pushDrop: 0.17, pushShift: 0.10, pushSide: 0.06, stepArc: 0.04,
  footOpen: 0.26, footPush: 1.15, footBack: 0.05,
  // tułów i głowa
  twist0: 0.32, twistPush: 0.30, twistTurn: 0.28, twistStroke: 0.30, twistOmega: 14, twistZeta: 0.8,
  lean0: 0.13, leanCrouch: 0.45, leanGrab: 0.55, leanPush: 0.30, leanLand: 0.9, leanCarry: 0.12,
  bendPitch: 0.5, bendMax: 0.3, bendBal: 0.25,
  lookTurn: 0.55, headMax: 1.25, headDown: 0.08, headCrouch: 0.22, idleLook: 0.22,
  // przechył w skręcie (z przyspieszenia bocznego) i w grindzie (z balansu)
  leanGain: 0.8, leanHeel: 0.8, rollBal: 0.2, deckTilt: 0.45,
  slideLean: 0.26, slideArm: 0.25,           // powerslide: odchylenie ciała od kierunku jazdy i dodatkowy rozstaw rąk (rad)
  leanUpright: 0.7, turnDrop: 0.16, heelPitch: 0.35,   // tułów bardziej pionowo niż nogi (ugięcie w biodrach), niżej w skręcie
  // lądowanie: miednica leci dalej w dół z prędkością uderzenia (sprężyna ω, ζ), amortyzacja nogami
  landGain: 0.9, landOmega: 9, landZeta: 0.9, landMax: 0.34, landArm: 0.45, landCap: 10,
  // stopy
  kneeOut: 0.5, kneeIn: 0.2,            // kolana na zewnątrz; w przysiadzie i w locie mniej (bez „pałąka”)
  popRef: 0.20, setFront: 0.12, slideFront: 0.20, slideBack: 0.10, hover: 0.13, flick: 0.17,
  // triki: tylna stopa zagarnia ogon w bok (shove-it); stopy wyżej, gdy deska staje dęba (hardflip);
  // impossible: oś obrotu przy tylnej stopie (wzdłuż deski od środka, nad blatem), deska mija goleń po stronie
  // palców, tylna stopa zostaje tuż nad blatem, przednia ucieka w górę i w stronę pięt
  scoop: 0.12, hoverPitch: 0.22,
  wrapPivot: 0.30, wrapPivotY: 0.05, wrapSide: 0.24, wrapDrop: 0.10, wrapBackHover: 0.04,
  wrapFrontLift: 0.20, wrapFrontOut: 0.08, wrapFrontFwd: 0.08,
  popHold: 0.14,              // m: tyle tylne koła zostają przy ziemi po wybiciu (ogon strzela), potem deska dogania stopy
  // ręce (kąty w rad): odwiedzenie, wymach do przodu, zgięcie łokcia
  arm0: 0.26, armFwd: 0.08, elbow0: 0.42, armCrouch: 0.30, armTuck: 0.45, armTurn: 0.5, armTurnIn: 0.35, armTurnSw: 0.30,
  armBalance: 0.75, armBal: 0.9, armNoise: 0.09,
  armPushAb: 0.30, armPushSw: 0.85, armPushBend: 0.75,
  armCarryAb: 0.15, armCarrySw: 0.75, armCarryBend: 0.55,
  armRoll: [9, 0.6], armAir: [13, 0.6], armBalSpring: [15, 0.5], armPush: [12, 0.6], armBailSpring: [14, 0.7],
  armCarry: [26, 1],
  // chód z ławką i gleba
  carryDrop: 0.12, carryStride: 0.22, carryStep: 0.08, walkBob: 0.012,
  // gleba: stopy puszczają deskę, rider siada za deską (po stronie pleców) i przetacza się na plecy; deska jedzie dalej
  fallOmega: 13, fallZeta: 0.8,           // sprężyna upadku: ciało dobija do ziemi i lekko odbija
  bailSit: [0.03, 0.30], bailLie: [0.25, 0.32],   // s: [początek, czas trwania] siadu i położenia się
  bailOff: 0.58, bailHip: 0.108,          // m: miednica za deską i nad podłożem
  bailSitPitch: 0.5, bailLiePitch: 1.52, bailCurl: 0.3,   // rad: tułów w tył (siad, leżenie), barki zwinięte do przodu
  bailReach: [0.60, 0.50], bailReachLie: [0.66, 0.56],   // m: stopy przed biodrami (noga przednia, tylna)
  bailToe: 0.45,              // rad: palce w górę, pięta na ziemi
  bailRoll: 0.72, bailRollT: 0.6,         // m i s: tyle deska odjeżdża w kierunku jazdy
  bailArm: { ab: 0.42, sw: -1.0, be: 0.7 }, lieArm: { ab: 0.55, sw: -0.06, be: 0.16 },   // ręce: podparcie z tyłu, potem luźno
  // drobny ruch w miejscu
  breath: 0.012, breathRoll: 0.14, swayZ: 0.03, swayX: 0.02, liveRoll: 0.35,
};
const M = MOTION;

const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const smooth = t => t * t * (3 - 2 * t);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// Cykl odpychającej stopy. phase 0..1 okresu pchnięcia, stroke = część okresu, w której fizyka przyspiesza
// (drive.strokeT / periodT): dokładnie wtedy stopa jest na ziemi i idzie prosto w tył, od przednich śrub
// za koniec ogona. Potem zamach: stopa wysoko w tył (kolano zgięte, pięta ku pośladkowi) i nisko do przodu.
// out: z (m wzdłuż jazdy od środka deski), y (kostka nad podłożem), pitch (palce w dół, rad), contact,
// swing (+1 stopa z przodu … −1 z tyłu), dip (0..1 obniżenie bioder), kick (0..1 wysokość zamachu).
export function pushCycle(phase, stroke, out = {}) {
  const f = clamp(fin(stroke, 0.46), 0.05, 0.95);
  let p = fin(phase);
  p -= Math.floor(p);
  const span = M.pushFwd + M.pushBack;
  let lift = 0;
  out.kick = 0;
  if (p < f) {
    const u = p / f;
    out.contact = true;
    out.z = M.pushFwd - span * u;                     // stała prędkość w tył: stopa stoi na ziemi
    out.pitch = M.pushHeel * smooth(clamp01((u - 0.5) / 0.5));
    out.swing = 1 - 2 * u;
  } else {
    const v = (p - f) / (1 - f);
    // Hermite po czasie w = v^pushHang: po oderwaniu stopa zostaje z tyłu (zamach w górę), potem szybko idzie
    // do przodu; przy postawieniu ma prędkość stopy na ziemi (bez szarpnięcia)
    const w = Math.pow(v, M.pushHang), w2 = w * w, w3 = w2 * w;
    const m = -span * (1 - f) / f / M.pushHang;
    out.contact = false;
    // szczyt zamachu w pushPeak powrotu: b = 1 dla v = pushPeak
    const b = Math.sin(Math.PI * Math.pow(v, Math.log(0.5) / Math.log(M.pushPeak))) ** 2;
    out.z = (2 * w3 - 3 * w2 + 1) * -M.pushBack + (-2 * w3 + 3 * w2) * M.pushFwd + (w3 - w2) * m;
    lift = M.pushLift * b;
    out.kick = b;
    // pięta idzie dalej w górę aż do szczytu zamachu, przed postawieniem stopa wraca na płasko
    out.pitch = M.pushHeel * (1 - smooth(clamp01((v - 0.45) / 0.45))) + (M.pushKick - M.pushHeel) * b;
    out.swing = -1 + 2 * smooth(v);
  }
  // czubek buta na ziemi przy pięcie w górze: kostka z geometrii buta
  out.y = DIM.ankle * Math.cos(out.pitch) + DIM.toe * Math.sin(out.pitch) + lift;
  // biodra najniżej w drugiej połowie pchnięcia (noga sięga daleko w tył), najwyżej przy powrocie stopy
  out.dip = 0.5 + 0.5 * Math.cos(2 * Math.PI * (p - 0.7 * f));
  return out;
}

const SPRINGS = ['stance', 'travel', 'push', 'crouch', 'grab', 'pitch', 'stick', 'set', 'rootYaw', 'lean', 'tilt',
  'land', 'twist', 'tlean', 'bend', 'headYaw', 'headPitch', 'idle', 'tuck', 'lying', 'slide', 'sit', 'free', 'heel',
  'ab0', 'sw0', 'be0', 'ab1', 'sw1', 'be1'];
const SIDE = [1, -1], TAG = ['L', 'R'];
// nazwy kości i stawów dla lewej i prawej strony: gotowe, żeby w klatce nie sklejać napisów
const KEY = {};
for (const n of ['thigh', 'shin', 'foot', 'upperArm', 'forearm', 'hand', 'hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist']) KEY[n] = TAG.map(t => n + t);
const ARM_SPR = [['ab0', 'sw0', 'be0'], ['ab1', 'sw1', 'be1']];
const JOINTS = ['hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist'];

function createRig() {
  const q = {}, joints = {};
  for (const n of BONES) q[n] = quat();
  for (const j of JOINTS) for (const t of TAG) joints[j + t] = vec();
  return {
    rootYaw: 0,                            // obrót całości wokół y (ustawienie w grindzie, np. boardslide)
    board: { p: vec(), q: quat() },        // deska w układzie ridera
    pelvis: vec(),                         // położenie kości miednicy
    q,                                     // obroty kości w układzie ridera
    joints,                                // położenia stawów (hip/knee/ankle/shoulder/elbow/wrist + L/R)
    contact: { L: 'deck', R: 'deck' },     // na czym stoi stopa: 'deck' | 'ground' | 'air'
    landing: 0,                            // m: bieżąca amortyzacja lądowania
  };
}

export function createMotion() {
  const s = {};
  for (const n of SPRINGS) s[n] = createSpring(0);
  return { init: false, time: 0, phase: 0, prevMode: 'ground', airVy: 0, s, rig: createRig(),
    cyc: { z: 0, y: 0, pitch: 0, contact: false, swing: 0, dip: 0, kick: 0 },
    legs: [createChain(), createChain()], arms: [createChain(), createChain()] };
}

let _snap = false, _h = 0;
// Sprężyna krytyczna dochodząca do celu w czasie T.
function go(sp, target, T) {
  return _snap ? snapSpring(sp, target) : stepSpring(sp, target, SETTLE / T, 1, _h);
}
function goW(sp, target, omega, zeta) {
  return _snap ? snapSpring(sp, target) : stepSpring(sp, target, omega, zeta, _h);
}

const qT = quat(), pivot = vec();
const qa = quat(), qb = quat(), qDeck = quat(), qP = quat(), qC = quat(), qH = quat(), qU = quat(), qF = quat();
const va = vec(), vb = vec(), P0 = vec(), spineP = vec(), pole = vec(), elbowFk = vec(), wristFk = vec(), grabT = vec();
const tgt = [vec(), vec()], fq = [quat(), quat()], hip = [vec(), vec()], lpole = [vec(), vec()];
const GRAB = {
  // [ręka od strony nosa?, x w stronę pięt (+) albo palców (−), wzdłuż deski ku nosowi]
  indy: [false, -0.145, -0.02], melon: [true, 0.145, 0.02], nosegrab: [true, 0, 0.45], tailgrab: [false, 0, -0.45],
};

// Krok ruchu. pose: wynik computePose; rider: stan fizyki; dt: czas klatki w s
// (brak albo wartość nieskończona: poza od razu w celu, bez wygładzania). Zwraca rig.
export function stepMotion(m, pose, rider, dt) {
  _snap = !m.init || !Number.isFinite(dt) || dt < 0;
  _h = _snap ? 0 : Math.min(dt, 0.1);
  m.init = true;
  m.time += _h;
  const S = m.s, rig = m.rig, J = rig.joints, Q = rig.q, T = m.time;
  const mode = rider.mode;
  const air = mode === 'air', grind = mode === 'grind', manual = mode === 'manual', bail = mode === 'bail';
  const sliding = mode === 'powerslide', slideLat = slideSide(rider);
  const s = rider.stanceSign < 0 ? -1 : 1, t = rider.travelSign < 0 ? -1 : 1;
  const sS = clamp(go(S.stance, s, M.tStance), -1, 1), tS = clamp(go(S.travel, t, M.tStance), -1, 1);
  const carry = clamp01(fin(pose.carry));
  // gleba etapami z czasu od upadku: stopy puszczają deskę (free), siad za deską (sit), przetoczenie na plecy (lie);
  // wstawanie prowadzi pose.lying (po lyingHold wraca do 0)
  const tb = bail ? Math.max(0, fin(rider.modeT)) : 0;
  const hold = bail ? (tb > 0.3 ? clamp01(fin(pose.lying)) : 1) : 0;
  const free = clamp01(go(S.free, bail ? hold : 0, bail && tb <= 0.3 ? M.tFree : 0.2));
  // wstawanie w odwrotnej kolejności: najpierw siad (lie → 0), potem na nogi (sit → 0)
  const sitT = smooth(clamp01((tb - M.bailSit[0]) / M.bailSit[1])) * smooth(clamp01(hold * 1.8));
  const lieT = smooth(clamp01((tb - M.bailLie[0]) / M.bailLie[1])) * smooth(clamp01(hold * 2 - 1));
  const sit = clamp(goW(S.sit, sitT, M.fallOmega, M.fallZeta), 0, 1.04);
  const lie = clamp(goW(S.lying, lieT, M.fallOmega, M.fallZeta), 0, 1.04);
  const bal = clamp(fin(rider.bal), -1, 1);
  const speed = Math.max(0, fin(rider.speed));
  const aLat = clamp(fin(pose.aLat), -12, 12), aN = clamp(aLat / 6.5, -1, 1);
  const walkPhase = fin(pose.walkPhase);

  // lądowanie: miednica dostaje prędkość uderzenia, ręce odbijają na boki
  let impact = 0;
  if (air) m.airVy = fin(rider.vy);
  else if (m.prevMode === 'air' && !bail && !_snap) impact = clamp(-m.airVy, 0, M.landCap);
  m.prevMode = mode;
  if (impact > 0) {
    S.land.v -= impact * M.landGain;
    S.ab0.v += impact * M.landArm; S.ab1.v += impact * M.landArm;
  }
  goW(S.land, 0, M.landOmega, M.landZeta);
  const land = clamp(-S.land.x, -0.03, M.landMax);
  rig.landing = land;

  // odpychanie: faza z fizyki; po ostatnim pchnięciu faza biegnie dalej, aż stopa wróci na deskę
  const phaseIn = fin(pose.pushPhase, -1), pushing = phaseIn >= 0 && carry === 0;
  if (pushing) m.phase = phaseIn;
  else if (S.push.x > 1e-3) m.phase += _h / Math.max(0.2, fin(pose.pushPeriod, 0.65));
  else m.phase = 0;
  const k = clamp01(go(S.push, pushing ? 1 : 0, pushing ? M.tPushIn : M.tPushOut));
  const cyc = pushCycle(m.phase, pose.pushStroke, m.cyc);
  const pushSide = -s * t;                       // strona ciała (+1 lewa) nogi odpychającej: ta z tyłu jazdy

  const crouchT = clamp01(fin(pose.crouch));
  // wyprost (wybicie, wyjście z przysiadu) jest szybszy niż ugięcie
  const crouch = clamp01(go(S.crouch, crouchT, crouchT < S.crouch.x ? M.tExtend : M.tCrouch));
  const grab = clamp01(go(S.grab, clamp01(fin(pose.grab)), M.tGrab));
  const tuck = clamp01(go(S.tuck, air ? clamp01(fin(pose.tuck)) : 0, M.tCrouch));
  // wybicie: nos idzie w górę od razu (ogon strzela o ziemię), powrót do poziomu spokojniej
  const pitchT = clamp(fin(pose.boardPitch), -1.2, 1.2);
  const popped = air && !!rider.airPopped;
  const pitch = go(S.pitch, pitchT, popped && Math.abs(pitchT) > Math.abs(S.pitch.x) ? M.tPop : M.tPitch);
  const roll = fin(pose.boardRoll), byaw = grind ? 0 : fin(pose.boardYaw);
  // obrót wokół osi poprzecznej w triku: kąt θ (koniec deski z przodu jazdy w górę) z sin θ i 1 − cos θ
  const fs = fin(pose.flipS), fc = fin(pose.flipC);
  const theta = Math.abs(fs) + Math.abs(fc) > 1e-6 ? Math.atan2(fs, 1 - fc) : 0;
  const wrapK = clamp01(fin(pose.wrap));
  // stopy puszczają deskę, gdy ta się obraca (flip, shove-it, impossible), i łapią ją pod koniec obrotu
  const ra = Math.abs(roll) % (2 * Math.PI), ya = Math.abs(byaw) % Math.PI;
  const ta = ((theta * t) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const flipping = (ra > 0.2 && ra < 2 * Math.PI - 0.9) || (ya > 0.2 && ya < Math.PI - 0.6) || (ta > 0.2 && ta < 2 * Math.PI - 0.7);
  const stick = clamp01(go(S.stick, flipping ? 0 : 1, M.tStick));
  rig.rootYaw = go(S.rootYaw, grind ? fin(pose.boardYaw) : 0, M.tRootYaw);

  // przechył: w skręcie z przyspieszenia bocznego (w stronę środka łuku), w grindzie z balansu
  let leanT = 0;
  if (grind) leanT = M.rollBal * bal;
  else if (sliding) leanT = M.slideLean * slideLat;        // powerslide: ciało odchylone od kierunku jazdy
  else if (!air && !bail) leanT = -Math.atan(aLat / 9.81) * M.leanGain * (aLat * s > 0 ? M.leanHeel : 1);   // na pięty płycej
  const phi = go(S.lean, leanT * (1 - carry), M.tLean);
  const tilt = go(S.tilt, air || bail ? 0 : leanT * M.deckTilt * (1 - carry), M.tTilt);

  // deska: obrót triku wprost z pozy na prawdziwych osiach — odchylenie wokół pionu (shove-it), θ wokół osi
  // poprzecznej (hardflip, impossible), przechył wokół osi podłużnej (flip); pochylenie ollie wygładzone
  qRy(qT, byaw); qRx(qb, -theta); qMul(qT, qT, qb); qRz(qb, roll); qMul(qT, qT, qb);
  qRy(qa, byaw); qRx(qb, -pitch - theta); qMul(qa, qa, qb); qRz(qb, roll + tilt); qMul(rig.board.q, qa, qb);
  // tuż po wybiciu tylne koła zostają jeszcze przy ziemi (rider już idzie w górę, tylna noga się prostuje),
  // potem deska dogania stopy
  const height = Math.max(0, fin(rider.y) - fin(rider.groundY));
  const anchor = popped ? Math.min(height, M.popHold) * (1 - smooth(clamp01((fin(rider.airT) - 0.03) / 0.10))) : 0;
  const lift = boardLift(pitch) - anchor;
  // gleba: deska jedzie dalej w kierunku jazdy i wytraca prędkość; przy wstawaniu wraca pod nogi
  const ru = clamp01(tb / M.bailRollT);
  vSet(rig.board.p, 0, lift, t * M.bailRoll * ru * (2 - ru) * hold);
  // trik obraca deskę wokół środka blatu (nie wokół punktu na ziemi); impossible: wokół osi przy tylnej stopie,
  // a deska w połowie obrotu mija goleń po stronie palców
  vSet(pivot, 0, BODY.deckTop + M.wrapPivotY * wrapK, -t * M.wrapPivot * wrapK);
  qRotate(va, qT, pivot[0], pivot[1], pivot[2]);
  const half = 0.5 * (1 - Math.cos(ta));           // 0 → 1 → 0 przez pełny obrót θ
  rig.board.p[0] += pivot[0] - va[0] - s * M.wrapSide * wrapK * half;
  rig.board.p[1] += pivot[1] - va[1] - M.wrapDrop * wrapK * half;   // tylna noga prostuje się w dół przez obrót
  rig.board.p[2] += pivot[2] - va[2];
  qRx(qDeck, -pitch); qRz(qb, tilt); qMul(qDeck, qDeck, qb);          // blat bez obrotu triku: na nim stoją stopy

  // drobny ruch: oddech i przenoszenie ciężaru (w miejscu pełny, w jeździe słabszy)
  const standing = mode === 'ground' && speed < 0.4 && !pushing && carry === 0;
  const idle = clamp01(go(S.idle, standing ? 1 : 0, M.tIdle));
  const live = bail ? 0 : (idle + M.liveRoll * (1 - idle)) * (1 - carry);
  const breath = Math.sin(T * 1.7), sway = Math.sin(T * 0.83 + 1.3), sway2 = Math.sin(T * 1.27 + 0.4);

  // miednica: obrót wokół y od ustawienia bokiem (klatka ku −s·x) do kierunku jazdy przy odpychaniu
  const side0 = -sS * Math.PI / 2;
  const psi = (side0 + sS * tS * (M.open + (M.pushYaw - M.open) * k) - pushSide * cyc.swing * M.hipSwing * k) * (1 - carry);
  const cs = Math.sin(psi), cc = Math.cos(psi);
  const back = M.hipBack * crouch + M.grabBack * grab;
  let wz = clamp(-M.weightPitch * pitch * (air ? 0.35 : 1), -M.weightMax, M.weightMax) + (manual ? M.manualBal * bal : 0);
  wz += (tS * M.pushShift - wz) * k;
  const px = (-cs * back - s * M.pushSide * k + s * idle * M.swayX * sway2) * (1 - carry);
  const pz = (-cc * back + wz + live * M.swayZ * sway) * (1 - carry);
  let py = M.hipStand - M.crouchDrop * crouch - M.grabDrop * grab - M.pushDrop * cyc.dip * k - land - M.turnDrop * Math.abs(aN) * (air || bail ? 0 : 1)
    - M.carryDrop * carry + (bail ? 0 : (idle + M.breathRoll * (1 - idle)) * (1 - carry)) * M.breath * breath + carry * M.walkBob * Math.cos(4 * Math.PI * walkPhase);
  if (py < M.hipMin) py = M.hipMin;
  const sp = Math.sin(phi), cp = Math.cos(phi), ry = py - BODY.deckTop;
  vSet(P0, px * cp - ry * sp, BODY.deckTop + px * sp + ry * cp, pz);
  if (sit > 0) {
    // siad: biodra najpierw w dół, potem w tył za deskę (łuk, nie obrót sztywnej deski wokół stóp)
    const off = M.bailOff * sit * sit;
    P0[0] += (-cs * off - P0[0]) * Math.min(1, sit); P0[2] += (-cc * off - P0[2]) * Math.min(1, sit);
    P0[1] += (M.bailHip - P0[1]) * Math.min(1, sit);
  }

  // tułów
  const twistT = (sS * tS * (M.twist0 + M.twistPush * k) + (air ? 0 : M.twistTurn * aN * tS)
    + pushSide * cyc.swing * M.twistStroke * k) * (1 - carry);
  const twist = goW(S.twist, twistT, M.twistOmega, M.twistZeta);
  // skręt na pięty: biodra w tył, klatka nad palce (inaczej wygląda na upadek na plecy)
  const heel = go(S.heel, air || bail || grind ? 0 : Math.max(0, aN * s), M.tLean);
  let tlT = M.lean0 + M.leanCrouch * crouch + M.leanGrab * grab + M.leanPush * k * (0.5 + 0.5 * cyc.dip)
    + M.leanLand * Math.max(0, land) + live * 0.012 * breath + M.heelPitch * heel;
  tlT += (M.leanCarry - tlT) * carry;
  const tl = go(S.tlean, tlT, M.tTorso);
  const bendNose = clamp(M.bendPitch * pitch * (air ? 0.3 : 1), -M.bendMax, M.bendMax) + (manual ? M.bendBal * bal : 0);
  const bend = go(S.bend, -sS * bendNose * (1 - k) * (1 - carry), M.tBend);
  // gleba: miednica i tułów odchylają się w tył (siad), potem kładą na plecy; barki zwinięte do przodu
  const fallPitch = M.bailSitPitch * sit + (M.bailLiePitch - M.bailSitPitch) * lie;
  const curl = M.bailCurl * sit * (1 - 0.7 * clamp01(lie));
  qRz(qP, phi); qRy(qa, psi); qMul(qP, qP, qa); qRx(qa, tl * M.pelvisShare * (1 - clamp01(sit)) - fallPitch); qMul(qP, qP, qa);
  qRz(qa, bend * 0.4); qMul(qP, qP, qa);
  qRy(qa, twist); qMul(qC, qP, qa); qRx(qa, tl * (1 - M.pelvisShare) * (1 - clamp01(sit)) + curl); qMul(qC, qC, qa);
  qRz(qa, bend * 0.6); qMul(qC, qC, qa);
  qRz(qa, -phi * M.leanUpright); qMul(qC, qa, qC);                    // barki wracają ku pionowi

  // nogi: cele kostek i obroty stóp
  // ollie: tylna stopa cofa się na ogon już w przysiadzie, przednia sunie ku nosowi, gdy nos idzie w górę
  const popK = air ? clamp01(pitch * t / M.popRef) : 0;
  const set = clamp01(go(S.set, air ? popK : (mode === 'ground' ? crouchT : 0), M.tSet));
  const slide = clamp01(go(S.slide, popK, M.tSlide));
  const kneeOut = M.kneeOut - M.kneeIn * Math.max(crouch, tuck);
  // flip: przednia stopa schodzi z deski tam, gdzie krawędź idzie w dół (kickflip: w stronę pięt, heelflip: palców);
  // shove-it: tylna stopa zagarnia ogon w bok, w stronę jego ruchu
  const kf = roll < -0.02 ? 1 : roll > 0.02 ? -1 : 0;
  const sc = byaw < -0.02 ? 1 : byaw > 0.02 ? -1 : 0;
  const up = M.hoverPitch * Math.abs(Math.sin(theta)) * (1 - wrapK);
  const kk = k;
  for (let i = 0; i < 2; i++) {
    const sd = SIDE[i], lead = sd * s * t > 0, p = tgt[i], q = fq[i];
    let along = sS * sd * BODY.stanceHalf;
    along += lead ? t * (M.slideFront * slide - M.setFront * set) : -t * M.slideBack * set;
    const rise = Math.max(0, Math.abs(along) - DECK_FLAT) * KICK_TAN;
    const footYaw = side0 + sS * tS * (lead ? M.footOpen + (M.footPush - M.footOpen) * k : M.footBack);
    // na blacie
    qRotate(p, qDeck, 0, BODY.deckTop + rise + BODY.ankle, along);
    p[1] += lift;
    qRy(qa, footYaw); qMul(q, qDeck, qa);
    if (stick < 1) {
      // nad obracającą się deską
      if (lead) vSet(va, kf * M.flick + s * M.wrapFrontOut * wrapK, lift + BODY.deckTop + BODY.ankle + M.hover + up + M.wrapFrontLift * wrapK, along * 0.94 + t * M.wrapFrontFwd * wrapK);
      else vSet(va, sc * t * M.scoop, lift + BODY.deckTop + BODY.ankle + M.hover + up + (M.wrapBackHover - M.hover - M.wrapDrop * half) * wrapK, along * 0.94);
      vLerp(p, va, p, stick);
      qNlerp(q, qa, q, stick);
    }
    if (!lead && kk > 0) {
      vSet(va, -s * M.pushOut, cyc.y, t * cyc.z);
      vLerp(p, p, va, kk);
      p[1] += M.stepArc * 4 * kk * (1 - kk);
      qRy(qa, t > 0 ? 0 : Math.PI); qRx(qb, cyc.pitch); qMul(qa, qa, qb);
      qNlerp(q, q, qa, kk);
    }
    if (carry > 0) {
      const a = 2 * Math.PI * walkPhase + (sd > 0 ? 0 : Math.PI);
      vSet(va, sd * BODY.hipHalf, BODY.ankle + M.carryStep * Math.max(0, Math.cos(a)), M.carryStride * Math.sin(a));
      vLerp(p, p, va, carry);
      qSet(qa, 0, 0, 0, 1); qNlerp(q, q, qa, carry);
    }
    qRotate(hip[i], qP, sd * DIM.hipHalf, 0, 0);
    hip[i][0] += P0[0]; hip[i][1] += P0[1]; hip[i][2] += P0[2];
    // kolano do przodu i na zewnątrz; noga odpychająca pracuje w płaszczyźnie jazdy (kolano prosto w przód)
    const pl = lpole[i];
    qRotate(pl, qP, sd * kneeOut * (lead ? 1 : 1 - kk), 0, 1);
    if (!lead && kk > 0) { pl[0] *= 1 - kk; pl[2] += (t - pl[2]) * kk; }
    if (free > 0) {
      // gleba: stopy od razu puszczają deskę i lądują piętami na ziemi przed biodrami, kolana w górze
      const j = lead ? 0 : 1, sc = clamp01(sit), lc = clamp01(lie);
      const reach = 0.14 + (M.bailReach[j] + (M.bailReachLie[j] - M.bailReach[j]) * lc - 0.14) * sc;
      const toe = M.bailToe * sc;
      const gy = DIM.ankle * Math.cos(toe) + DIM.heel * Math.sin(toe);
      vSet(va, hip[i][0] + cs * reach + cc * sd * 0.05, gy + (BODY.deckTop + 0.03) * (1 - sc), hip[i][2] + cc * reach - cs * sd * 0.05);
      vLerp(p, p, va, free);
      qRy(qa, psi + sd * 0.2); qRx(qb, -toe); qMul(qa, qa, qb);
      qNlerp(q, q, qa, free);
      vSet(va, cs * 0.35 + cc * sd * 0.3, 1, cc * 0.35 - cs * sd * 0.3);
      vLerp(pl, pl, va, free);
    }
    rig.contact[TAG[i]] = carry > 0.5 ? (Math.cos(2 * Math.PI * walkPhase + (sd > 0 ? 0 : Math.PI)) > 0 ? 'air' : 'ground')
      : !lead && kk > 0.5 ? (cyc.contact ? 'ground' : 'air') : stick > 0.5 && !bail ? 'deck' : 'air';
  }
  // noga nie sięga celu: miednica schodzi niżej (stopa odpychająca zostaje na ziemi, stopy zostają na desce)
  let drop = 0;
  for (let i = 0; i < 2; i++) {
    const dy = hip[i][1] - tgt[i][1], dh2 = (hip[i][0] - tgt[i][0]) ** 2 + (hip[i][2] - tgt[i][2]) ** 2;
    if (dy > 0 && dh2 < LEG_MAX * LEG_MAX) drop = Math.max(drop, dy - Math.sqrt(LEG_MAX * LEG_MAX - dh2));
  }
  drop = Math.min(drop, 0.3);
  P0[1] -= drop;
  for (let i = 0; i < 2; i++) {
    const c = m.legs[i];
    hip[i][1] -= drop;
    solveTwoBone(c, hip[i], tgt[i], DIM.thigh, DIM.shin, lpole[i]);
    limbQuat(Q[KEY.thigh[i]], hip[i], c.mid, c.n, 1);
    limbQuat(Q[KEY.shin[i]], c.mid, c.end, c.n, 1);
    qCopy(Q[KEY.foot[i]], fq[i]);
    vCopy(J[KEY.hip[i]], hip[i]); vCopy(J[KEY.knee[i]], c.mid); vCopy(J[KEY.ankle[i]], c.end);
  }
  vCopy(rig.pelvis, P0);
  qSet(Q.root, 0, 0, 0, 1);
  qCopy(Q.pelvis, qP); qCopy(Q.spine, qC);

  // głowa: patrzy tam, dokąd jedzie rider (lekko w skręt), niezależnie od pochylenia tułowia
  const chestYaw = psi + twist;
  const lookYaw = Math.atan2(M.lookTurn * aN * (air ? 0 : 1), tS) * (1 - carry);
  const rel = clamp(wrap(lookYaw - chestYaw), -M.headMax, M.headMax) + s * idle * M.idleLook * (Math.sin(T * 0.53) + 0.5 * Math.sin(T * 1.31 + 1));
  const hy = go(S.headYaw, rel, M.tHead);
  const hp = go(S.headPitch, M.headDown + M.headCrouch * crouch + 0.3 * grab, M.tHead);
  qRz(qH, phi * 0.25); qRy(qa, chestYaw + hy); qMul(qH, qH, qa); qRx(qa, hp); qMul(qH, qH, qa);
  if (sit > 0) { qRx(qa, 0.6 * clamp01(sit) * (1 - 0.45 * clamp01(lie))); qMul(qa, qC, qa); qNlerp(qH, qH, qa, clamp01(sit * 1.5)); }   // gleba: głowa z tułowiem, broda do klatki
  qNlerp(Q.neck, qC, qH, 0.45);
  qCopy(Q.head, qH);

  // ręce: kąty ze sprężyn (opóźnienie i przestrzelenie), potem IK do nadgarstka (chwyt deski)
  qRotate(spineP, qP, 0, DIM.spine, 0);
  spineP[0] += P0[0]; spineP[1] += P0[1]; spineP[2] += P0[2];
  const balancing = grind || manual;
  const sprA = bail ? M.armBailSpring : balancing || sliding ? M.armBalSpring : air ? M.armAir : M.armRoll;
  const mixK = Math.max(k, carry), sprB = carry > k ? M.armCarry : M.armPush;
  const omega = sprA[0] + (sprB[0] - sprA[0]) * mixK, zeta = sprA[1] + (sprB[1] - sprA[1]) * mixK;
  const g = GRAB[pose.grabId] || GRAB.indy;
  for (let i = 0; i < 2; i++) {
    const sd = SIDE[i], c = m.arms[i], front = sd * s > 0, ph = front ? 0 : 2.1;
    // w skręcie ręka po zewnętrznej stronie łuku idzie wyżej
    const turnArm = Math.abs(aN) * (sd * aN < 0 ? M.armTurn : M.armTurnIn) * (air ? 0.5 : 1);
    let ab = M.arm0 + M.armCrouch * crouch + M.armTuck * tuck + turnArm + (live + idle) * 0.03 * sway2 * sd * s;
    let sw = M.armFwd + 0.25 * crouch - M.armTurnSw * aN * s * (air ? 0 : 1) + (live + idle) * 0.04 * sway;
    let be = M.elbow0 + 0.3 * crouch;
    if (balancing) { ab = M.armBalance + sd * M.armBal * bal; be = 0.5; }
    else if (sliding) { ab = M.armBalance + M.slideArm; be = 0.4; }       // powerslide: ręce szeroko
    if (balancing || air || sliding) {
      // łapanie równowagi: drobne, nieregularne ruchy rąk (w locie słabsze)
      const nz = M.armNoise * (balancing ? 1 : 0.45);
      ab += nz * (Math.sin(T * 5.3 + ph) + 0.6 * Math.sin(T * 8.9 + ph * 1.7));
      sw += nz * 1.2 * Math.sin(T * 4.1 + ph * 1.3);
      be += nz * 1.3 * Math.sin(T * 3.3 + ph + 1);
    }
    // wymach przeciwny do nogi: gdy noga odpychająca idzie w tył, ręka po jej stronie idzie w przód
    const swing = sd === pushSide ? -cyc.swing : cyc.swing;
    ab += (M.armPushAb - ab) * k;
    sw += (M.armPushSw * swing - 0.05 - sw) * k;
    be += (M.armPushBend + 0.25 * Math.max(0, swing) - be) * k;
    if (sit > 0) {
      // gleba: ręce sięgają w tył do podparcia, po położeniu się leżą luźno przy ciele
      const sc = clamp01(sit), lc = clamp01(lie), A = M.bailArm, L = M.lieArm, side = front ? -0.05 : 0.08;
      ab += (A.ab + (L.ab - A.ab) * lc + side - ab) * sc;
      sw += (A.sw + (L.sw - A.sw) * lc - sw) * sc;
      be += (A.be + (L.be - A.be) * lc + side - be) * sc;
    }
    ab += (M.armCarryAb - ab) * carry; sw += (M.armCarrySw - sw) * carry; be += (M.armCarryBend - be) * carry;
    const K = ARM_SPR[i];
    const abS = clamp(goW(S[K[0]], clamp(ab, 0.03, 1.6), omega, zeta), -0.1, 2.0);
    const swS = clamp(goW(S[K[1]], sw, omega, zeta), -1.4, 1.8);
    const beS = clamp(goW(S[K[2]], be, omega, zeta), 0.12, 2.3);
    const sh = J[KEY.shoulder[i]];
    qRotate(sh, qC, sd * DIM.shoulderHalf, DIM.shoulderUp, 0);
    sh[0] += spineP[0]; sh[1] += spineP[1]; sh[2] += spineP[2];
    qRx(qa, -swS); qRz(qb, sd * abS); qMul(qa, qa, qb); qMul(qU, qC, qa);
    qRotate(va, qU, 0, -DIM.upperArm, 0);
    vSet(elbowFk, sh[0] + va[0], sh[1] + va[1], sh[2] + va[2]);
    qRx(qa, -beS); qMul(qF, qU, qa);
    qRotate(vb, qF, 0, -DIM.forearm, 0);
    vSet(wristFk, elbowFk[0] + vb[0], elbowFk[1] + vb[1], elbowFk[2] + vb[2]);
    // chwyt: nadgarstek dochodzi do krawędzi deski
    const mine = grab > 0 && (sd * s > 0) === g[0];
    if (mine) {
      qRotate(grabT, rig.board.q, s * g[1], BODY.deckTop + 0.06, g[2]);
      grabT[1] += lift;
      vLerp(wristFk, wristFk, grabT, smooth(grab));
    }
    // gleba: dłoń opiera się o ziemię, nie wchodzi pod nią
    if (sit > 0 && wristFk[1] < 0.05) wristFk[1] += (0.05 - wristFk[1]) * clamp01(sit * 2);
    vSet(pole, va[0], va[1], va[2]);
    solveTwoBone(c, sh, wristFk, DIM.upperArm, DIM.forearm, pole);
    limbQuat(Q[KEY.upperArm[i]], sh, c.mid, c.n, -1);
    limbQuat(Q[KEY.forearm[i]], c.mid, c.end, c.n, -1);
    qCopy(Q[KEY.hand[i]], Q[KEY.forearm[i]]);
    vCopy(J[KEY.elbow[i]], c.mid); vCopy(J[KEY.wrist[i]], c.end);
  }

  return rig;
}
