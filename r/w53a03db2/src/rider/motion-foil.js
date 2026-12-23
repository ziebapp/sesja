// Poza ridera na pump foilu: surfingowe ustawienie bokiem, kolana pompują z każdym stuknięciem, ręce
// rozłożone do balansu, ciało idzie za przechyłem. Bez three.js.
// Moduł nie zmienia motion.js: przygotowuje dla warstwy ruchu pozę (te same pola co computePose) i widok
// ridera, a szkielet (rig o tej samej budowie co zawsze: board, pelvis, q, joints) liczy stepMotion.
//   foilView(rider, pose, V, dt)  → { pose, rider } dla model.apply(pose, rider, …)
//   stepFoilMotion(m, rider, V, dt) → rig (do testów i modeli bez rider.js)
// Tryb widoku: 'grind' daje w warstwie ruchu ręce balansujące i pochylenie z rider.bal; upadek do wody
// to jej poza gleby (siad w tył i na plecy), deska-foil odpływa.
import { createPose } from './pose.js';
import { stepMotion } from './motion.js';
import { FOIL } from '../vehicles/foil.js';

export const FOIL_POSE = {
  crouch0: 0.22,            // ugięcie nóg w ślizgu
  crouchPump: 0.50,         // dodatkowe ugięcie w szczycie pompnięcia
  crouchLow: 0.25,          // dodatkowe ugięcie, gdy deska siada (mała prędkość)
  balGain: 1.15,            // wychylenie rąk z przechyłu (× roll / roll.max)
  pitchGain: 1.6,           // deska pokazuje pochylenie mocniej niż fizyka (czytelność)
  leanTau: 0.10,            // s: wygładzenie przechyłu całej sylwetki
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const smooth = t => t * t * (3 - 2 * t);

export function createFoilView() {
  return {
    pose: null,
    rider: { x: 0, y: 0, z: 0, yaw: 0, mode: 'grind', modeT: 0, stanceSign: 1, travelSign: 1, bal: 0, speed: 0,
      vx: 0, vy: 0, vz: 0, groundY: 0, airT: 0, airPopped: false, manualNose: false, crouchT: 0, pushPhase: -1, lean: 0,
      carryId: null, walkPhase: 0 },
    roll: 0,                // rad: wygładzony przechył całej sylwetki (model obraca się wokół skrzydła)
    sink: 0,
  };
}

// Ugięcie nóg 0..1 z fazy pompnięcia (pulse: 1 tuż po stuknięciu → 0) i z nośności.
export function pumpCrouch(pulse, lowness = 0, C = FOIL_POSE) {
  return clamp01(C.crouch0 + C.crouchPump * smooth(clamp01(pulse)) + C.crouchLow * clamp01(lowness));
}

// Wypełnia pose (obiekt z createPose; ten sam idzie do gry wspólnej) i widok ridera. Zwraca V.
export function foilView(rider, pose, V, dt = Infinity, F = FOIL) {
  const f = rider.foil || {}, C = FOIL_POSE, r = V.rider;
  const splash = f.state === 'splash';
  const out = pose || V.pose || (V.pose = createPose());
  V.pose = out;
  const lowness = 1 - clamp01((fin(f.h, F.rideH) - F.touchH) / (F.hMin - F.touchH));
  const crouch = splash ? 0.5 : pumpCrouch(fin(f.pulse), lowness, C);
  const bal = clamp(fin(f.roll) / F.roll.max * C.balGain, -1, 1);

  for (const k in out) if (typeof out[k] === 'number') out[k] = 0;
  out.crouch = crouch;
  out.hipY = 0.925 - 0.33 * crouch;
  out.torsoLean = 0.15 + 0.45 * crouch;
  out.torsoTwist = 0.35 * (rider.stanceSign < 0 ? -1 : 1);
  out.armL = 0.7 + 0.9 * bal; out.armR = 0.7 - 0.9 * bal;
  out.kneeL = out.kneeR = 0.4 + 1.1 * crouch;
  out.bodyRoll = 0.2 * bal;
  out.boardPitch = splash ? 0 : clamp(fin(f.pitch) * C.pitchGain, -0.4, 0.4);
  out.pushPhase = -1; out.pushPeriod = 0.65; out.pushStroke = 0.46;
  out.grabId = null;
  out.lying = splash ? clamp01((F.splashT - fin(f.splashT)) / 0.3) : 0;

  r.x = rider.x; r.y = rider.y; r.z = rider.z; r.yaw = rider.yaw;
  r.stanceSign = rider.stanceSign; r.travelSign = 1;
  r.speed = fin(rider.speed); r.vx = fin(rider.vx); r.vz = fin(rider.vz); r.vy = 0;
  r.groundY = fin(rider.groundY);
  r.mode = splash ? 'bail' : 'grind';
  r.modeT = splash ? Math.max(0, F.splashT - fin(f.splashT)) : fin(f.t);
  r.bal = splash ? 0 : bal;

  const target = splash ? clamp(fin(f.roll), -0.5, 0.5) : fin(f.roll);
  const k = Number.isFinite(dt) && dt >= 0 ? Math.min(1, dt / C.leanTau) : 1;
  V.roll += (target - V.roll) * k;
  return V;
}

// Rig pozy foila: ta sama budowa, którą zwraca stepMotion (board, pelvis, q, joints, contact).
export function stepFoilMotion(m, rider, V, dt, F = FOIL) {
  foilView(rider, null, V, dt, F);
  return stepMotion(m, V.pose, V.rider, dt);
}
