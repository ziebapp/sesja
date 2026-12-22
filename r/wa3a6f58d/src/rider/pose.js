// Poza ridera z jego stanu i pozy trików. Czysta funkcja, bez three.js i API przeglądarki.
// Układ ciała: klatka piersiowa na +z, lewa strona na +x, w górę +y, początek na podłożu pod środkiem
// deski. Nos deski leży po stronie stanceSign·(+x): regular ma z przodu lewą nogę, goofy prawą.
// Kąty w radianach. boardPitch > 0 unosi nos, bodyRoll > 0 przechyla w prawo względem kierunku jazdy.

const deg = Math.PI / 180;

// Deska rysowana jest o 12% większa niż wzorzec 0,80 × 0,20 m (przy postaci 1,78 m wzorzec wyglądał na za mały):
// blat ok. 0,90 × 0,225 m, koła Ø ok. 60 mm, trucki w tej samej proporcji. To tylko wygląd — wymiary fizyki
// (src/vehicles/params.js) zostają bez zmian. Ustawienie stóp i wysokość blatu idą za tą skalą.
export const BOARD_SCALE = 1.12;

// Wymiary postaci (wzrost 1,78 m) i deski, wspólne dla pozy i modelu.
export const BODY = {
  height: 1.78,
  deckTop: 0.098 * BOARD_SCALE,      // m: wierzch blatu nad podłożem (wzorzec: koła Ø 0,054, trucki, blat 0,013)
  // długości kończyn jak w siatce postaci (assets/postac/rider.json → rest), żeby stopy trzymały się deski
  ankle: 0.127,          // m: kostka nad podeszwą (but z grubą podeszwą)
  thigh: 0.372, shin: 0.392,
  hipHalf: 0.083,        // m: staw biodrowy od osi ciała
  stanceHalf: 0.26 * BOARD_SCALE,    // m: stopa od środka deski wzdłuż deski (nad śrubami trucka)
  truckZ: 0.22 * BOARD_SCALE,        // m: oś trucka od środka deski
};

// Strojenie wyglądu pozy (nie fizyki).
const POSE = {
  hipStand: 0.925, crouchDrop: 0.33, hipBack: 0.10,  // m
  pushDrop: 0.10, pushOut: 0.22, pushReach: 0.05,   // m: odpychanie tylną nogą
  tuckH: 0.45, tuckCrouch: 0.9,                     // lot: pełne podciągnięcie na 0,45 m nad podłożem (pełne ollie to 0,5 m)
  grabCrouch: 0.9, grindCrouch: 0.35, manualCrouch: 0.2, slideCrouch: 0.55,   // powerslide: nisko na ugiętych nogach
  lean0: 0.15, leanCrouch: 0.45, leanManual: 0.25,
  twist0: 0.35, twistPush: 0.3, twistLean: 0.15,
  arm0: 0.25, armCrouch: 0.3, armTuck: 0.5, armBalance: 0.7, armBal: 0.9, armBail: 1.2,
  rollLean: 0.3, rollBal: 0.2, rollSlide: 0.24,    // powerslide: odchylenie ciała od kierunku jazdy (rad)
  grindPitch: 12 * deg, manualPitch: 15 * deg,
  airPitch: 21 * deg, airPitchDown: 0.3, airPitchIn: 0.02,   // lot: nos w górę przy wybiciu, lekko w dół przy opadaniu; s narastania
  airVyRef: 3.1,                                    // m/s: prędkość pionowa pełnego wybicia (√(2·G·pop.hMax))
  lyingIn: 0.3, lyingHold: 1.0,                     // s: gleba narasta do 0,3 s, od 1,0 s wraca
  carryIn: 0.2,                                     // s: poza niesienia ławki narasta do 1
  carryDrop: 0.12, carryStride: 0.22, carryStep: 0.08,  // m: niższe biodro, długość i uniesienie kroku
  carryLean: 0.12, carryArm: 0.15,                  // rad: tułów i rozstaw rąk przy niesieniu
};

export const POSE_FIELDS = ['hipY', 'crouch', 'torsoLean', 'torsoTwist', 'armL', 'armR', 'kneeL', 'kneeR',
  'pushLeg', 'boardRoll', 'boardYaw', 'boardPitch', 'bodyRoll', 'lying', 'carry', 'walkPhase',
  // dane dla warstwy ruchu (motion.js): faza pchnięcia (−1 = brak), część okresu z nogą na ziemi, okres (s),
  // przyspieszenie boczne w skręcie (m/s², + ku lewej stronie deski patrząc na nos), chwyt i podciągnięcie 0..1
  'pushPhase', 'pushStroke', 'pushPeriod', 'aLat', 'grab', 'tuck',
  // obrót deski wokół osi poprzecznej w triku (hardflip, impossible), kąt θ (koniec deski z przodu jazdy w górę)
  // zapisany jako sin θ i 1 − cos θ: pełny obrót wraca do zera bez skoku, więc sieć interpoluje go liniowo;
  // wrap 0..1: oś obrotu przechodzi przez tylną stopę (impossible)
  'flipS', 'flipC', 'wrap'];

export function createPose() {
  const p = {};
  for (const k of POSE_FIELDS) p[k] = 0;
  return p;
}

const NO_DRIVE = Object.freeze({});
const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

// Biodro (side: +1 lewe, −1 prawe) w układzie ciała.
export function hipPos(pose, side, out) {
  out.x = side * BODY.hipHalf; out.y = pose.hipY; out.z = -POSE.hipBack * pose.crouch;
  return out;
}

// Uniesienie środka deski przy pochyleniu: niższy koniec zostaje na wysokości podłoża.
export function boardLift(pitch) { return BODY.truckZ * Math.abs(Math.sin(pitch)); }

// Kostka (side: +1 lewa, −1 prawa) w układzie ciała. Tylna noga (strona −stanceSign) przy
// odpychaniu schodzi z deski na podłoże przed palcami.
// Przy niesieniu ławki (pose.carry) stopy schodzą z deski na ziemię i idą krokiem walkPhase.
export function anklePos(pose, side, stanceSign, out) {
  const s = stanceSign < 0 ? -1 : 1;
  const back = side === -s ? pose.pushLeg : 0;
  const along = s * side * BODY.stanceHalf;                    // położenie wzdłuż deski, + ku nosowi
  const deckY = BODY.deckTop + boardLift(pose.boardPitch) + along * Math.sin(pose.boardPitch);
  out.x = side * (BODY.stanceHalf + POSE.pushReach * back);
  out.y = deckY * (1 - back) + BODY.ankle;
  out.z = POSE.pushOut * back;
  const k = clamp01(fin(pose.carry));
  if (k > 0) {
    const a = 2 * Math.PI * fin(pose.walkPhase) + (side > 0 ? 0 : Math.PI);
    out.x += (side * BODY.hipHalf - out.x) * k;
    out.y += (BODY.ankle + POSE.carryStep * Math.max(0, Math.cos(a)) - out.y) * k;
    out.z += (POSE.carryStride * Math.sin(a) - out.z) * k;
  }
  return out;
}

// Zgięcie kolana (0 = noga prosta) dla odległości biodro–kostka d.
export function kneeFlex(d) {
  const { thigh: T, shin: S } = BODY;
  const c = (d * d - T * T - S * S) / (2 * T * S);
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

const hip = { x: 0, y: 0, z: 0 }, ank = { x: 0, y: 0, z: 0 };
function legKnee(pose, side, stanceSign) {
  hipPos(pose, side, hip);
  anklePos(pose, side, stanceSign, ank);
  return kneeFlex(Math.hypot(ank.x - hip.x, ank.y - hip.y, ank.z - hip.z));
}

function lyingAt(t, P) {
  const end = Math.max(POSE.lyingHold + 1e-6, fin(P.bail && P.bail.time, POSE.lyingHold));
  const up = clamp01(t / POSE.lyingIn);
  const down = t <= POSE.lyingHold ? 1 : clamp01((end - t) / (end - POSE.lyingHold));
  return Math.min(up, down);
}

// Powerslide: składowa kierunku jazdy w poprzek deski (−1..1; + gdy jazda idzie ku lewej stronie deski, +x modelu).
export function slideSide(rider) {
  return rider.mode === 'powerslide' ? Math.sin(fin(rider.slideHeading) - fin(rider.yaw)) : 0;
}

// dt (s) wygładza wejście i wyjście z pozy niesienia; bez dt poza niesienia przeskakuje od razu.
export function computePose(rider, trickPose, P, out, dt = Infinity) {
  const s = rider.stanceSign < 0 ? -1 : 1;
  const travel = rider.travelSign < 0 ? -1 : 1;
  const mode = rider.mode;
  const air = mode === 'air', grind = mode === 'grind', manual = mode === 'manual', bail = mode === 'bail';
  const slide = mode === 'powerslide';
  const lean = Math.max(-1, Math.min(1, fin(rider.lean)));
  const bal = Math.max(-1, Math.min(1, fin(rider.bal)));
  const tp = trickPose || {};

  const height = Math.max(0, fin(rider.y - rider.groundY));
  const tuck = air ? clamp01(height / POSE.tuckH) : 0;
  const grab = air ? clamp01(fin(tp.grab)) : 0;
  let crouch = clamp01(fin(rider.crouchT) / P.pop.crouchFull);
  crouch = Math.max(crouch, tuck * POSE.tuckCrouch, grab * POSE.grabCrouch);
  if (grind) crouch = Math.max(crouch, POSE.grindCrouch);
  if (manual) crouch = Math.max(crouch, POSE.manualCrouch);
  if (slide) crouch = Math.max(crouch, POSE.slideCrouch);

  const phase = fin(rider.pushPhase, -1);
  const pushLeg = mode === 'ground' && phase >= 0 ? clamp01(Math.sin(Math.PI * Math.min(1, phase))) : 0;

  out.crouch = crouch;
  out.pushLeg = pushLeg;
  out.grab = grab;
  out.grabId = grab > 0 ? tp.grabId || null : null;      // który chwyt (pole nieliczbowe, poza POSE_FIELDS)
  out.tuck = tuck;
  const drive = P.drive || NO_DRIVE;
  const period = fin(drive.periodT) > 0 ? drive.periodT : 0.65;
  out.pushPhase = mode === 'ground' && phase >= 0 ? Math.min(phase, 1) : -1;
  out.pushPeriod = period;
  out.pushStroke = Math.max(0.05, Math.min(0.95, fin(drive.strokeT, 0.3) / period));
  // skręt: ω jazdy z ride-ground.js (yaw maleje przy lean > 0), a = ω·v w stronę środka łuku
  let aLat = 0;
  const st = P.steer;
  if (st && (mode === 'ground' || manual)) {
    const v = Math.max(0, fin(rider.speed));
    aLat = -lean * travel * Math.min(st.omegaMax * v, st.aLatMax) * clamp01(v / st.lowSpeed);
  }
  out.aLat = fin(aLat);
  out.hipY = POSE.hipStand - POSE.crouchDrop * crouch - POSE.pushDrop * pushLeg;

  // deska
  out.boardRoll = fin(tp.boardRoll) * deg;
  out.boardYaw = (fin(tp.boardYaw) + (grind ? fin(tp.lockYaw) : 0)) * deg;
  let pitch = 0;
  if (grind && tp.contact === 'back') pitch = POSE.grindPitch;
  else if (grind && tp.contact === 'front') pitch = -POSE.grindPitch;
  else if (manual) pitch = rider.manualNose ? -POSE.manualPitch : POSE.manualPitch;
  else if (air && rider.airPopped) {
    // ollie: po wybiciu koniec deski z przodu jazdy idzie w górę, w szczycie deska się wyrównuje, przed lądowaniem lekko opada
    const k = Math.max(-POSE.airPitchDown, Math.min(1, fin(rider.vy) / POSE.airVyRef));
    pitch = travel * POSE.airPitch * k * clamp01(fin(rider.airT) / POSE.airPitchIn);
  }
  out.boardPitch = pitch;
  const theta = air ? fin(tp.boardFlip) * deg * travel : 0;
  out.flipS = Math.sin(theta) + 0;
  out.flipC = 1 - Math.cos(theta);
  out.wrap = air ? clamp01(fin(tp.wrap)) : 0;

  // tułów i ramiona
  out.torsoLean = POSE.lean0 + POSE.leanCrouch * crouch + (manual ? POSE.leanManual * (rider.manualNose ? 1 : -1) : 0);
  out.torsoTwist = s * (POSE.twist0 + POSE.twistPush * pushLeg + POSE.twistLean * lean * travel);
  const balancing = grind || manual;
  const arm = balancing || slide ? POSE.armBalance : POSE.arm0 + POSE.armCrouch * crouch + POSE.armTuck * tuck;
  const armBal = balancing ? POSE.armBal * bal : 0;
  out.armL = arm + armBal;
  out.armR = arm - armBal;
  out.bodyRoll = balancing && grind ? POSE.rollBal * bal : (air || bail ? 0 : POSE.rollLean * lean * travel);
  // powerslide: deska stoi w poprzek jazdy (yaw fizyki), ciało odchyla się od kierunku jazdy, ręce szeroko
  if (slide) out.bodyRoll = POSE.rollSlide * slideSide(rider);

  // gleba
  out.lying = bail ? lyingAt(fin(rider.modeT), P) : 0;
  if (bail) { out.armL += POSE.armBail * out.lying; out.armR += POSE.armBail * out.lying; }

  // niesienie ławki: ręce do przodu, tułów prosto, niższe biodro, deska na ławce (model)
  const target = rider.carryId ? 1 : 0;
  const prevCarry = clamp01(fin(out.carry));
  const rate = dt > 0 ? dt / POSE.carryIn : 0;
  out.carry = Number.isFinite(rate) ? prevCarry + Math.max(-rate, Math.min(rate, target - prevCarry)) : target;
  out.walkPhase = fin(rider.walkPhase) % 1;
  const k = out.carry;
  if (k > 0) {
    const mix = (a, b) => a + (b - a) * k;
    out.hipY -= POSE.carryDrop * k;
    out.torsoLean = mix(out.torsoLean, POSE.carryLean);
    out.torsoTwist = mix(out.torsoTwist, 0);
    out.armL = mix(out.armL, POSE.carryArm);
    out.armR = mix(out.armR, POSE.carryArm);
    out.bodyRoll = mix(out.bodyRoll, 0);
    out.boardRoll = mix(out.boardRoll, 0); out.boardYaw = mix(out.boardYaw, 0); out.boardPitch = mix(out.boardPitch, 0);
    out.flipS = mix(out.flipS, 0); out.flipC = mix(out.flipC, 0); out.wrap = mix(out.wrap, 0);
  }

  // kolana z odległości biodro–kostka (te same wymiary co model)
  out.kneeL = legKnee(out, 1, s);
  out.kneeR = legKnee(out, -1, s);
  return out;
}
