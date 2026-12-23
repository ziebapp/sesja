// Jazda po rampie analitycznej (ramp-shape.js): łuk ze wzoru zamiast faset, pompowanie, coping (grind po rurze,
// stalle), air nad copingiem z powrotem na ścianę, drop-in z podestu, fakie i kickturn. Dla deski i roweru.
// step() w ride.js woła stepRamp() przed zwykłymi trybami: gdy rider jest na rampie, cały krok liczy ten plik,
// a tryb ridera zostaje jednym ze znanych reszcie gry (ground / air / grind / bail), więc poza, dźwięk, sieć
// i ujęcia działają bez zmian. Stan rampy siedzi w rider.ramp. Liczby strojenia: vehicles/params-ramp.js.
// Sterowanie na rampie jest w układzie EKRANU (kamera stoi z boku): drążek lewo / prawo to lewa / prawa ściana,
// góra / dół to w poprzek rampy; rider rozpędza się sam w stronę, w którą jedzie (auto-pompowanie = napęd do
// energii docelowej), a air jest tylko ze skoku puszczonego przy copingu. Drążek nigdy nie hamuje (hamuje przycisk):
// w stronę jazdy dokłada, przeciw jeździe nic nie robi, a wolno na dnie zawraca ridera do trzymanej ściany.
// Wychylenie trzymane od wcześniej nie przechodzi w inny ruch: drążek w poprzek trzymany od wjazdu na rampę liczy się
// dopiero po powrocie do środka (auLock), a drążek trzymany od najazdu nie obraca w locie (spinArmed).
import { G, Surface } from '../vehicles/params.js';
import { rampParams } from '../vehicles/params-ramp.js';
import { enterAir, setMode, startBail } from './ride.js';
import { pop } from './ride-air.js';
import { grindVariant } from './ride-grind.js';
import { stepLean } from './steer.js';
import { profile, heightAt, surfacePoint, locate, sFromPY, topAt, pipeAt } from './ramp-shape.js';

const EPS = 1e-9;
const RAD2DEG = 180 / Math.PI;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const sgn = v => (v < 0 ? -1 : 1);

const Q = { p: 0, y: 0, th: 0, k: 0, sgn: 1, zone: 'flat' };
const S = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
const LOC = { p: 0, u: 0 };
const MODE_OF = { ride: 'ground', air: 'air', free: 'air', grind: 'grind', stall: 'grind', bail: 'bail' };

// ---------------------------------------------------------------- reguła copingu (czysta)

// Co robi rider, który dojechał do copingu. Czysta funkcja, L = rampParams(P).
//   a: { speed — prędkość na copingu (m/s), angle — kąt najazdu od prostopadłej do rury (rad, 0..π/2),
//        popped — skok puszczony w strefie wybicia,
//        grind — przycisk Grind (trzymany albo w buforze),
//        stickY — drążek w stronę podestu (+) albo od niego (−), stickX — drążek w poprzek rampy (−1..1) }
// Zwraca { kind: 'air' | 'grind' | 'stall', slot } — slot stalla: 'low' | 'mid' | 'high' | 'U' | 'D' | 'side'.
// Reguła właściciela: z Grindem albo bez wybicia rider nigdy nie wylatuje — pod kątem jedzie grindem po rurze,
// prostopadle robi stall (rock to fakie, axle stall, disaster; rower: stalle na pegach). Air tylko z wybicia
// (skok puszczony przy copingu); drążek nie jest prośbą o air w żadnym kierunku.
export function lipDecision(L, a) {
  const angled = a.angle >= L.grindAngle - EPS && a.speed * Math.sin(a.angle) >= L.grindMinSpeed - EPS;
  const wantsAir = !a.grind && !!a.popped;
  if (wantsAir) return { kind: 'air', slot: null };
  if (angled) return { kind: 'grind', slot: null };
  let slot;
  if (a.grind && a.stickY >= L.dirMin) slot = 'U';
  else if (a.grind && a.stickY <= -L.dirMin) slot = 'D';
  else if (a.grind && Math.abs(a.stickX) >= L.dirMin) slot = 'side';
  else slot = a.speed < L.rockMax ? 'low' : a.speed < L.axleMax ? 'mid' : 'high';
  return { kind: 'stall', slot };
}

// Czy powrót z aira na ścianę jest czysty: kąt deski od linii spadku (rad). Zwraca 'forward' | 'fakie' | null (gleba).
export function reentryKind(L, off) {
  const a = Math.abs(wrap(off));
  if (a <= L.reentry + EPS) return 'forward';
  if (Math.PI - a <= L.reentry + EPS) return 'fakie';
  return null;
}

// Zysk prędkości z pompowania: dc — zmiana przysiadu w kroku (< 0 wyprost), k — krzywizna toru (1/R, 0 poza łukiem).
// Zwraca nową prędkość. Czyste.
export function pumpSpeed(L, v, dc, k) {
  if (!(k > 0) || dc === 0) return v;
  const f = -dc * L.pumpH * k;
  return f > 0 ? v + f * (L.pumpV0 + L.pumpK * v) : Math.max(0, v * (1 + f * L.pumpLoss));
}

// ---------------------------------------------------------------- stan i zapis do ridera

function newState(pipe, st) {
  return { pipe, st, s: 0, u: 0, vs: 0, vu: 0, hdg: 0, c: 0, popT: 0, kick: 0, kickDir: 0,
    side: 1, h: 0, vh: 0, slot: null, t: 0, deckT: 0, armed: false, skew: 0, dir: 1, wx: 0, wy: 0, wz: 0,
    charge: 0, alignT: 0, exitT: 0, lipV: 0, waitT: 0, auLock: false, spinArmed: true };
}

const hdgOfYaw = (pipe, yaw) => wrap(yaw - pipe.rot);

// Położenie, normalna, prędkość 3D i kierunek deski z (s, u, vs, vu, hdg).
function writeSurface(r, st) {
  const pipe = st.pipe;
  const q = profile(pipe, st.s, Q);
  surfacePoint(pipe, st.s, st.u, S);
  r.x = S.x; r.y = S.y; r.z = S.z;
  r.nx = S.nx; r.ny = S.ny; r.nz = S.nz;
  const cs = Math.cos(q.th), sn = Math.sin(q.th) * q.sgn;
  r.vx = st.vs * cs * pipe.dirX + st.vu * pipe.latX;
  r.vz = st.vs * cs * pipe.dirZ + st.vu * pipe.latZ;
  r.vy = st.vs * sn;
  r.speed = Math.hypot(st.vs, st.vu);
  r.yaw = pipe.rot + st.hdg;
  r.groundY = r.y;
  r.surface = Surface.OSB; r.metal = true;
  mark(r, st);
}
function mark(r, st) { st.wx = r.x; st.wy = r.y; st.wz = r.z; }

function release(r) {
  r.ramp = null; r.metal = false;
}

// ---------------------------------------------------------------- wejście na rampę

function capture(r, pipes, L) {
  if (r.mode !== 'ground' && r.mode !== 'air') return null;
  const pipe = pipeAt(pipes, r.x, r.z, 0);
  if (!pipe) return null;
  const l = locate(pipe, r.x, r.z, LOC);
  const h = r.y - pipe.y0, top = topAt(pipe, l.p);
  if (r.mode === 'air') {
    if (h < top - L.captureY) return null;
    const st = newState(pipe, 'free');
    st.auLock = true;
    mark(r, st);
    return st;
  }
  if (Math.abs(h - top) > L.captureY) return null;
  const st = newState(pipe, 'ride');
  st.auLock = true;                 // drążek w poprzek trzymany od wjazdu (odpychanie na ulicy) nie prowadzi, póki nie wróci do środka
  st.s = sFromPY(pipe, l.p, h); st.u = l.u;
  const vd = r.vx * pipe.dirX + r.vz * pipe.dirZ;
  st.vu = r.vx * pipe.latX + r.vz * pipe.latZ;
  st.vs = sgn(vd) * Math.sqrt(Math.max(0, r.vx * r.vx + r.vy * r.vy + r.vz * r.vz - st.vu * st.vu));
  st.hdg = hdgOfYaw(pipe, r.yaw);
  const v = Math.hypot(st.vs, st.vu), a = Math.abs(st.s);
  if (v < L.standSpeed) {
    // stoi (mapa, znacznik, powrót bezpieczeństwa): twarzą do ściany, na podeście do rampy — nigdy w poprzek
    st.vs = 0; st.vu = 0;
    st.hdg = a > pipe.sC ? (st.s > 0 ? Math.PI : 0) : (Math.cos(st.hdg) >= 0 ? 0 : Math.PI);
    r.travelSign = 1;
  } else if (a <= pipe.sA) {
    // wjazd na płaskie dno: prędkość wyrówna się do bliższej ściany (zawsze — na przestrzał się nie przejeżdża)
    st.alignT = L.alignT;
  }
  r.events.push({ type: 'rampEnter' });
  writeSurface(r, st);
  return st;
}

// ---------------------------------------------------------------- jazda po powierzchni

// Znak widoku rampy: +1, gdy kamera patrzy wzdłuż +u (stoi po stronie −u), −1 z drugiej strony. Ten sam wybór
// robi kamera z boku w scene/camera.js (zostaje po stronie, po której już jest). Bez kamery (testy): +1.
export function viewSign(pipe, camYaw) {
  if (!Number.isFinite(camYaw)) return 1;
  return Math.cos(pipe.rot + Math.PI / 2 - camYaw) >= 0 ? 1 : -1;
}

// Drążek w układzie EKRANU przeliczony na układ rampy. Na rampie kamera stoi z boku, więc lewo / prawo na drążku
// to lewa / prawa ściana na ekranie (as: + w stronę ściany s > 0), a góra / dół to w poprzek rampy od kamery
// i do kamery (au: + w stronę +u). out: { as, au, f }.
export function stickOnRamp(pipe, input, out = {}) {
  const f = viewSign(pipe, input.camYaw);
  out.f = f;
  out.as = clamp(input.steer || 0, -1, 1) * f;
  out.au = clamp(input.lean || 0, -1, 1) * f;
  return out;
}

// Energia docelowa samej jazdy (wysokość nad dnem, m): tuż nad copingiem (dojazd z prędkością lipSpeed), a z trzymanym
// skokiem wyżej — o airMax przy pełnym naładowaniu (charge 0..1).
export function driveTargetH(L, pipe, charge = 0) {
  return pipe.H + L.lipSpeed * L.lipSpeed / (2 * G) + L.airMax * clamp(charge, 0, 1);
}

const STK = { as: 0, au: 0, f: 1 };

function pushAccel(r, input, P, L, v, wants, dt) {
  const d = P.drive;
  if (!wants || input.held.jump || v >= L.pushMax) { r.pushPhase = -1; return 0; }
  r.pushPhase = r.pushPhase < 0 ? 0 : r.pushPhase + dt / d.periodT;
  if (r.pushPhase >= 1) r.pushPhase -= 1;
  return r.pushPhase * d.periodT < d.strokeT ? d.pushDv / d.strokeT * Math.max(0, 1 - (v / d.vCap) ** 3) : 0;
}

function stepRide(r, st, input, world, P, L, dt) {
  const pipe = st.pipe;
  const q = profile(pipe, st.s, Q);
  const zone = q.zone, onWall = zone === 'arc' || zone === 'vert', deck = zone === 'deck', side = q.sgn, th = q.th, k = q.k;
  const y0 = q.y;
  if (st.popT > 0) st.popT = Math.max(0, st.popT - dt);
  const as = stickOnRamp(pipe, input, STK).as;
  const au = st.auLock ? 0 : STK.au;
  const auto = P.autoPump !== false;
  // przyciski odpychania i hamulca (pad); strzałka w górę / w dół i gałka dotykowa ustawiają je razem z drążkiem —
  // na rampie to ruch w poprzek, nie gaz i hamulec
  const pushBtn = input.push > 0.5 && !(input.lean > 0.5), brakeBtn = input.brake > 0.5 && !(input.lean < -0.5);
  if (r.pushHold && (au || input.steer)) r.pushHold = false;
  // stoi po przeniesieniu z mapy albo po glebie: sama jazda rusza po chwili bez żadnego wejścia
  if (r.pushHold && auto && !deck) { st.waitT += dt; if (st.waitT >= L.startDelay) r.pushHold = false; }
  if (!r.pushHold) st.waitT = 0;

  // przysiad i wyprost (pompowanie); trzymany skok ładuje wysokość następnego wylotu
  const c0 = st.c;
  st.c += clamp((input.held.jump ? 1 : 0) - st.c, -dt / L.crouchOut, dt / L.crouchIn);
  st.charge = input.held.jump ? Math.min(1, st.charge + dt / L.chargeT) : Math.max(0, st.charge - dt / L.chargeFall);

  // skok: na płaskim dnie i podeście zwykłe wybicie (lot liczy dalej ten plik, lądowanie na powierzchni ze wzoru);
  // na ścianie puszczenie to wyprost, a w strefie wybicia pod copingiem zapowiedź aira
  if (input.released.jump) {
    r.crouchT = 0;
    if (!onWall) {
      writeSurface(r, st);
      r.speed = Math.hypot(r.vx, r.vz);
      setMode(r, 'ground');
      pop(r, world, P);
      const fresh = newState(pipe, 'free');
      fresh.auLock = st.auLock; fresh.spinArmed = Math.abs(input.steer || 0) < L.dirMin;
      r.ramp = fresh; mark(r, fresh);
      return;
    }
    const left = pipe.sC - Math.abs(st.s), up = side * st.vs;
    if (up > 0 && left <= Math.max(L.lipZone, L.lipZoneT * up)) st.popT = L.popMemory;
  }

  // w poprzek rampy: drążek góra / dół prowadzi linię (carving); bez drążka ruch w bok wygasa, a tuż po wjeździe
  // z boku prędkość obraca się w stronę bliższej ściany (wyrównanie, bez straty prędkości)
  const ang0 = Math.atan2(st.vu, st.vs), v0 = Math.hypot(st.vs, st.vu);
  if (deck) st.vu += clamp(au * L.deckSpeed - st.vu, -L.deckAcc * dt, L.deckAcc * dt);
  else if (Math.abs(au) >= L.dirMin) {
    st.alignT = 0;
    const tg = au * L.carveSpeed;
    if (!(st.vu * au > 0 && Math.abs(st.vu) > Math.abs(tg))) st.vu += clamp(tg - st.vu, -L.carveAcc * dt, L.carveAcc * dt);
  } else if (st.alignT > 0 && zone === 'flat' && v0 > 0.3) {
    const a = Math.abs(ang0);
    const want = a < Math.PI / 2 - 1e-3 ? 0 : a > Math.PI / 2 + 1e-3 ? Math.PI : (st.s <= 0 ? 0 : Math.PI);
    const d = wrap(want - ang0), stepA = clamp(d, -L.alignRate * dt, L.alignRate * dt), a1 = ang0 + stepA;
    st.vs = v0 * Math.cos(a1); st.vu = v0 * Math.sin(a1);
    st.alignT = Math.abs(d - stepA) < 1e-3 ? 0 : Math.max(0, st.alignT - dt);
  } else { st.alignT = 0; st.vu -= clamp(st.vu, -L.carveDecay * dt, L.carveDecay * dt); }

  // wzdłuż rampy: grawitacja po łuku; energia ruchu wzdłuż s zachowana między krokami (bez strat na szwach)
  const Es0 = 0.5 * st.vs * st.vs + G * y0;
  const vsPrev = st.vs, sPrev = st.s;
  if (deck) st.vs += clamp(as * L.deckSpeed - st.vs, -L.deckAcc * dt, L.deckAcc * dt);
  else st.vs -= G * Math.sin(th) * side * dt;
  let s1 = st.s + st.vs * dt, u1 = st.u + st.vu * dt;

  // coping: dojazd od środka rampy
  if (Math.abs(sPrev) <= pipe.sC && Math.abs(s1) > pipe.sC) {
    st.vs = vsPrev;                                   // prędkość z początku kroku; brakujący kawałek ściany doliczy lot
    arriveLip(r, st, input, P, L, side, pipe.sC - Math.abs(sPrev), as, au);
    return;
  }
  const wasDeck = Math.abs(sPrev) > pipe.sC;
  if (wasDeck && Math.abs(s1) <= pipe.sC) r.events.push({ type: 'dropIn' });
  // barierki podestu z tyłu i po bokach; na ścianie rider nie zjeżdża z boku rampy
  if (Math.abs(s1) > pipe.sEnd - L.sideMargin) { s1 = sgn(s1) * (pipe.sEnd - L.sideMargin); if (st.vs * sgn(s1) > 0) st.vs = 0; }
  const z1 = profile(pipe, s1, Q);
  const flat1 = z1.zone === 'flat', deck1 = z1.zone === 'deck', wall1 = !flat1 && !deck1, side1 = z1.sgn, y1 = z1.y;
  // bok rampy: wyjeżdża się bokiem tylko z płaskiego dna i dopiero po przytrzymaniu drążka w stronę krawędzi przy niej
  // przez exitHold (czas przy krawędzi liczy się też na ścianie, więc wyjazd nie czeka na kolejne przejazdy przez dno);
  // inaczej krawędź zatrzymuje ruch w bok. Drążek trzymany od wjazdu nie liczy się (auLock).
  const edge = pipe.W / 2 - L.sideMargin;
  const atEdge = Math.abs(u1) >= edge - 1e-6;
  if (atEdge && au * sgn(u1) >= 0.5) st.exitT += dt; else st.exitT = 0;
  const open = flat1 && st.exitT >= L.exitHold;
  if (!open && Math.abs(u1) > edge) { u1 = sgn(u1) * edge; if (st.vu * sgn(u1) > 0) st.vu = 0; }
  if (open && atEdge && au * sgn(u1) >= 0.5 && st.vu * sgn(u1) < L.exitSpeed) st.vu = sgn(u1) * L.exitSpeed;
  st.s = s1; st.u = u1;
  if (!deck && !deck1) {
    const want = 2 * (Es0 - G * y1);
    if (want > 1e-4 && Math.abs(st.vs) > 1e-3) st.vs = sgn(st.vs) * Math.sqrt(want);
  }

  // kierunek jazdy wzdłuż rampy: z prędkości; stojąc — w dół ściany albo tam, dokąd patrzy
  const facing = Math.cos(st.hdg) * r.travelSign >= 0 ? 1 : -1;
  const dS = Math.abs(st.vs) > 0.15 ? sgn(st.vs) : wall1 ? -side1 : facing;
  const along = as * dS;                         // > 0: drążek w stronę ściany, do której jedzie
  let braking = false, turning = false;
  if (!deck1) {
    // pompowanie na łuku: wyprost dokłada; przysiad zabiera tylko bez samej jazdy (z nią przysiad to ładowanie wylotu)
    const dc = st.c - c0, av = Math.abs(st.vs);
    if (dc !== 0 && k > 0 && av > 0.2 && !(auto && dc > 0)) {
      let v2 = pumpSpeed(L, av, dc, k);
      if (v2 > av && av * av / (2 * G) + y1 >= pipe.H + L.maxAir) v2 = av;
      st.vs = sgn(st.vs) * v2;
    }
    if (flat1 && Math.abs(st.vs) < L.turnSpeed && Math.abs(as) >= L.dirMin && (along < 0 || Math.abs(st.vs) < 0.15)) {
      // wolno na płaskim: drążek w stronę ściany obraca ridera i rusza w jej stronę. Kierunek bierze się z drążka,
      // nie z tego, dokąd patrzy deska: po zjeździe fakie deska już patrzy na tę ścianę, więc bez obrotu rider
      // po prostu przestaje jechać tyłem (inaczej napęd ciągnąłby go dalej tyłem i stałby w miejscu)
      const d = wrap((as > 0 ? 0 : Math.PI) - st.hdg);
      if (st.kick <= 0) {
        if (Math.abs(d) > 0.35) { st.kick = Math.abs(d); st.kickDir = sgn(d); }
        else if (Math.abs(st.vs) < 0.15) r.travelSign = 1;
      }
      st.vs += sgn(as) * L.turnAcc * dt;
      turning = true;
      r.pushHold = false;
    } else if (brakeBtn) {
      // hamuje tylko przycisk hamulca: drążek przeciw jeździe nie wytraca prędkości (trzymany stale kierunek ma
      // zaprowadzić ridera do tej ściany, a nie zatrzymać go w pół drogi)
      braking = true;
      st.vs = sgn(st.vs) * Math.max(0, Math.abs(st.vs) - L.brakeAcc * dt);
      if (flat1 && Math.abs(st.vs) < P.drive.stopSpeed) st.vs = 0;
    }
    const dirD = turning ? sgn(as) : Math.abs(st.vs) > 0.15 ? sgn(st.vs) : wall1 ? -side1 : facing;
    if (auto) {
      // sama jazda: napęd w kierunku jazdy do energii docelowej (driveTargetH), nad nią łagodne wytracanie
      r.pushPhase = -1;
      if (!braking && !r.pushHold && !turning) {        // (zawracanie na dnie prowadzi sam drążek)
        const tgt = G * driveTargetH(L, pipe, st.charge), Es = 0.5 * st.vs * st.vs + G * y1;
        if (Es < tgt) {
          const a = (input.held.jump ? L.driveAccCrouch : L.driveAcc) * (along >= L.dirMin || pushBtn ? L.driveStick : 1);
          st.vs = dirD * Math.min(Math.abs(st.vs) + a * dt, Math.sqrt(Math.max(0, 2 * (tgt - G * y1))));
        } else if (Es > tgt + G * L.bleedBand && st.popT <= 0) {
          st.vs = sgn(st.vs) * Math.max(Math.sqrt(Math.max(0, 2 * (tgt - G * y1))), Math.abs(st.vs) - L.driveBleed * dt);
        }
      }
    } else {
      // czysta fizyka: opory, a na płaskim odpychanie (drążek w stronę jazdy, przycisk albo samo odpychanie z ustawień)
      const av2 = Math.abs(st.vs), dec = (L.crr * G + L.kAero * av2 * av2) * dt;
      if (av2 > EPS) st.vs = sgn(st.vs) * Math.max(0, av2 - dec);
      if (wall1) r.pushPhase = -1;
      else {
        const wants = !braking && (along >= L.dirMin || pushBtn || (P.autoPush && !r.pushHold));
        const a = pushAccel(r, input, P, L, Math.abs(st.vs), wants, dt);
        if (a > 0) st.vs += dirD * a * dt;
      }
    }
  }
  const v = Math.hypot(st.vs, st.vu);

  // kierunek deski: idzie za kierunkiem jazdy; gdy jazda się odwraca (szczyt bez skrętu), deska zostaje — fakie.
  // Drążek mocno w dół ściany przy szczycie to kickturn: deska obraca się o 180° i rider zjeżdża przodem.
  const K = L.kick;
  if (st.kick <= 0 && wall1 && z1.th > K.minSlope && Math.abs(st.vs) < K.speed && as * side1 <= -K.steer && side1 * st.vs > -0.4) {
    st.kick = Math.PI; st.kickDir = r.stanceSign < 0 ? -1 : 1;
    r.events.push({ type: 'kickturn' });
  }
  if (st.kick > 0) {
    const d = Math.min(st.kick, Math.PI / K.time * dt);
    st.hdg += st.kickDir * d; st.kick -= d;
    if (st.kick <= EPS) {
      st.kick = 0;
      if (v > 0.2) r.travelSign = Math.cos(Math.atan2(st.vu, st.vs) - st.hdg) >= 0 ? 1 : -1;
    }
  } else if (v > 0.3) {
    let d = wrap(Math.atan2(st.vu, st.vs) + (r.travelSign < 0 ? Math.PI : 0) - st.hdg);
    if (Math.abs(d) > Math.PI / 2) { r.travelSign = -r.travelSign; d = wrap(d - Math.PI); }
    st.hdg += clamp(d, -L.followRate * dt, L.followRate * dt);
  }
  st.hdg = wrap(st.hdg);
  // pochylenie w łuk (tylko rysunek): z tempa obrotu kierunku jazdy po powierzchni
  const turn = v > 1 && v0 > 1 ? wrap(Math.atan2(st.vu, st.vs) - ang0) / dt : 0;
  r.lean = stepLean(r.lean, clamp(-turn / L.leanRate, -1, 1), P.steer, dt);

  // zjazd z płaskiego dna bokiem: dalej zwykła jazda po ziemi
  if (flat1 && Math.abs(st.u) > pipe.W / 2) {
    writeSurface(r, st);
    r.speed = Math.hypot(r.vx, r.vz);
    r.nx = 0; r.ny = 1; r.nz = 0;
    r.events.push({ type: 'rampExit' });
    release(r);
    return;
  }
  if (wall1) r.safeT = 0;            // miejsce powrotu bezpieczeństwa nie zapisuje się na ścianie
  writeSurface(r, st);
}

// ---------------------------------------------------------------- coping

function copingPoint(r, st, L) {
  const pipe = st.pipe;
  surfacePoint(pipe, st.side * pipe.sC, st.u, S);
  r.x = S.x; r.y = S.y + L.copingLift; r.z = S.z;
  r.nx = 0; r.ny = 1; r.nz = 0;
  r.groundY = r.y; r.surface = Surface.OSB; r.metal = false;
  r.yaw = pipe.rot + st.hdg;
  mark(r, st);
}

function arriveLip(r, st, input, P, L, side, gap = 0, as = 0, au = 0) {
  const v = Math.hypot(st.vs, st.vu);
  const grind = !!input.held.grind || input.grindBufT <= P.grind.buffer + EPS;
  // drążek w układzie rampy: w stronę podestu (+) / od niego (−) wybiera stall z Grindem; air daje tylko wybicie
  const fwd = as * side, stickY = Math.abs(fwd) >= L.dirMin ? fwd : 0;
  const d = lipDecision(L, { speed: v, angle: Math.atan2(Math.abs(st.vu), Math.abs(st.vs)), popped: st.popT > 0, grind,
    stickX: au, stickY });
  const popped = st.popT > 0;
  st.side = side; st.popT = 0; st.kick = 0; st.c = 0; st.charge = 0; st.alignT = 0;
  st.lipV = Math.abs(st.vs);
  r.crouchT = 0;
  if (d.kind === 'air') startAir(r, st, input, L, popped, gap);
  else if (d.kind === 'grind') startCopingGrind(r, st, input, P, L, v, grind, stickY);
  else startStall(r, st, P, L, d.slot, grind);
}

function resetBalance(r) { r.bal = 0; r.balVel = 0; r.kickT = 0; }

function startCopingGrind(r, st, input, P, L, v, forced, fwd = 0) {
  const pipe = st.pipe, g = P.grind;
  st.st = 'grind'; st.dir = sgn(st.vu); st.t = 0; st.armed = false;
  const speed = Math.abs(st.vu);
  // odmiana z kąta deski do rury (deska: 50-50, smith / feeble, slajdy); rower równo z rurą
  const travel = st.dir * Math.PI / 2;                              // kierunek jazdy po rurze w mapie (s, u)
  const tX = st.dir * pipe.latX, tZ = st.dir * pipe.latZ;           // kierunek jazdy w świecie
  const inX = -st.side * pipe.dirX, inZ = -st.side * pipe.dirZ;     // wnętrze rampy: stamtąd przyjechał
  const fromLeft = inX * -tZ + inZ * tX < 0;
  const stick = Math.abs(fwd) >= g.variantStick ? fwd : 0;
  const variant = g.angleVariants === false
    ? { id: null, family: 'along', yawOff: Math.abs(wrap(st.hdg - travel)) > Math.PI / 2 ? Math.PI : 0 }
    : grindVariant(g, wrap(st.hdg - travel), stick, fromLeft);
  st.hdg = wrap(travel + variant.yawOff);
  st.vs = 0; st.vu = st.dir * speed;
  const slide = variant.family === 'slide';
  setMode(r, 'grind');
  r.edgeId = -1; r.edgeMat = 0; r.edgeDir = st.dir; r.edgeLen = pipe.W; r.edgeU = st.u + pipe.W / 2;
  r.snapT = 0; r.snapX = 0; r.snapY = 0; r.snapZ = 0;
  r.grindVariant = variant.id; r.grindSlide = slide; r.balAxis = slide ? 'fore' : 'side'; r.grindFromLeft = fromLeft;
  r.pushPhase = -1;
  resetBalance(r);
  r.speed = speed;
  r.vx = st.vu * pipe.latX; r.vz = st.vu * pipe.latZ; r.vy = 0;
  copingPoint(r, st, L);
  const sideSign = (fromLeft ? 1 : -1) * r.stanceSign * r.travelSign;
  r.events.push({ type: 'grindStart', edgeId: -1, edgeType: 'rail', mat: 0, side: sideSign > 0 ? 'toe' : 'heel', spinDeg: 0,
    variant: variant.id, auto: !forced, balAxis: r.balAxis, dir: stick > 0 ? 'U' : stick < 0 ? 'D' : 'C',
    angleDeg: wrap(variant.yawOff) * RAD2DEG, coping: true });
}

function startStall(r, st, P, L, slot, forced) {
  const pipe = st.pipe;
  st.st = 'stall'; st.slot = slot; st.t = 0; st.deckT = 0; st.armed = false;
  st.vs = 0; st.vu = 0;
  // axle stall i rock and roll: deska wzdłuż rury; pozostałe w poprzek, nosem tak, jak przyjechała
  const up = st.side > 0 ? 0 : Math.PI;                              // kierunek „na podest” w mapie (s, u)
  const fakie = r.travelSign < 0;
  st.hdg = slot === 'mid' || slot === 'side' ? wrap(up + Math.PI / 2 * (r.stanceSign < 0 ? -1 : 1)) : wrap(up + (fakie ? Math.PI : 0));
  setMode(r, 'grind');
  r.edgeId = -1; r.edgeMat = 0; r.edgeDir = 1; r.edgeLen = pipe.W; r.edgeU = st.u + pipe.W / 2;
  r.snapT = 0; r.snapX = 0; r.snapY = 0; r.snapZ = 0;
  r.grindVariant = `lip:${slot}`; r.grindSlide = false; r.balAxis = 'fore'; r.pushPhase = -1;
  resetBalance(r);
  r.speed = 0; r.vx = 0; r.vy = 0; r.vz = 0;
  copingPoint(r, st, L);
  r.events.push({ type: 'grindStart', edgeId: -1, edgeType: 'rail', mat: 0, side: null, spinDeg: 0, variant: null, lip: slot,
    auto: !forced, balAxis: 'fore', dir: 'C', angleDeg: 0, coping: true, stall: true });
}

function endLip(r, reason) {
  r.events.push({ type: 'grindEnd', reason });
  r.bal = 0; r.balVel = 0; r.balAxis = 'side'; r.grindSlide = false; r.edgeId = -1;
}

// Powrót z copingu na ścianę: exit 'forward' (nosem w dół) albo 'fakie' (tyłem, deska zostaje nosem do góry).
function tipIn(r, st, L, exit, along = 0) {
  const pipe = st.pipe;
  st.st = 'ride';
  st.s = st.side * (pipe.sC - 0.01);
  st.vs = -st.side * L.dropIn; st.vu = along;
  const down = st.side > 0 ? Math.PI : 0;
  if (Math.abs(along) > L.dropIn) { st.hdg = Math.atan2(st.vu, st.vs); r.travelSign = 1; }
  else if (exit === 'fakie') { st.hdg = wrap(down + Math.PI); r.travelSign = -1; }
  else { st.hdg = down; r.travelSign = 1; }
  st.c = 0; st.popT = 0; st.kick = 0;
  setMode(r, 'ground');
  r.events.push({ type: 'dropIn', from: 'coping' });
  writeSurface(r, st);
}

function lipBalance(r, input, P, L, ease, dt, stick = true) {
  const g = P.grind;
  const lambda = (g.lambda0 + g.lambdaGrow * r.modeT) * (P.balanceAssist ?? 1) * ease;
  const axisIn = !stick ? 0 : r.balAxis === 'fore' ? input.lean : input.steer;
  r.balVel += (lambda * lambda * r.bal + g.inputK * axisIn) * dt;
  r.bal += r.balVel * dt;
  return Math.abs(r.bal) >= 1;
}

function lipBail(r, st, L) {
  endLip(r, 'bail');
  st.s = st.side * (st.pipe.sC - 0.01); st.vs = -st.side * L.dropIn; st.vu *= 0.5;
  bailOnRamp(r, st, 'balance');
}

function stepCopingGrind(r, st, input, P, L, dt) {
  const pipe = st.pipe;
  st.t += dt;
  // skręt trzymany od carvingu (albo drążek od odmiany grinda) nie wywraca: balans z drążka od powrotu drążka do środka
  if (Math.abs(r.balAxis === 'fore' ? input.lean : input.steer) < L.dirMin) st.armed = true;
  if (lipBalance(r, input, P, L, L.balanceEase, dt, st.armed)) { lipBail(r, st, L); return; }
  const speed = Math.max(0, Math.abs(st.vu) - L.grindMu * (r.grindSlide ? P.grind.slideMu : 1) * G * dt);
  st.vu = st.dir * speed;
  st.u += st.vu * dt;
  const end = pipe.W / 2 - L.sideMargin;
  const popped = input.released.jump;
  if (popped) r.crouchT = 0;
  if (popped || speed < L.grindEnd || Math.abs(st.u) >= end) {
    st.u = clamp(st.u, -end, end);
    endLip(r, popped ? 'pop' : speed < L.grindEnd ? 'slow' : 'end');
    tipIn(r, st, L, 'forward', st.vu);
    return;
  }
  r.speed = speed;
  r.vx = st.vu * pipe.latX; r.vz = st.vu * pipe.latZ; r.vy = 0;
  r.edgeU = st.u + pipe.W / 2;
  copingPoint(r, st, L);
}

function stepStall(r, st, input, P, L, dt) {
  const pipe = st.pipe;
  st.t += dt;
  // Drążek nie rusza balansu stalla: wybiera stall (U / D / bok) przy wjeździe, więc to samo wychylenie nie może
  // wywracać. Wjazd na podest (drążek w przód) liczy się dopiero, gdy drążek był w środku już w stallu.
  if (lipBalance(r, input, P, L, L.stallEase, dt, false)) { lipBail(r, st, L); return; }
  // spóźnione wybicie: skok puszczony tuż po dojeździe do rury jeszcze daje air (palec na telefonie)
  if (input.released.jump && st.t <= L.lateRelease && st.lipV >= L.lateMinSpeed && !input.held.grind) {
    r.crouchT = 0;
    endLip(r, 'pop');
    st.vs = st.side * st.lipV; st.vu = 0;
    startAir(r, st, input, L, true, 0);
    return;
  }
  const fwd = stickOnRamp(pipe, input, STK).as * st.side;        // drążek w stronę podestu
  const pushBtn = input.push > 0.5 && !(input.lean > 0.5);
  if (Math.abs(fwd) < L.dirMin && !pushBtn) st.armed = true;
  const forward = st.armed && (pushBtn || fwd >= 0.5);
  st.deckT = forward ? st.deckT + dt : 0;
  if (st.deckT >= L.deckHold && st.t >= 0.15) {
    // z drążkiem w przód wjazd na podest: rider staje pół metra za copingiem, przodem do rampy przy następnym ruchu
    endLip(r, 'deck');
    st.st = 'ride';
    st.s = st.side * (pipe.sC + 0.6); st.vs = 0; st.vu = 0;
    st.hdg = st.side > 0 ? 0 : Math.PI; r.travelSign = 1; r.pushHold = true;
    setMode(r, 'ground');
    writeSurface(r, st);
    return;
  }
  const popped = input.released.jump;
  if (popped) r.crouchT = 0;
  const held = input.held.grind || input.held.jump;
  if (popped || (!held && st.t >= L.stallT) || st.t >= L.holdMax) {
    endLip(r, popped ? 'pop' : 'end');
    tipIn(r, st, L, L.lipExit[st.slot] || 'fakie');
    return;
  }
  copingPoint(r, st, L);
}

// ---------------------------------------------------------------- air nad copingiem

function startAir(r, st, input, L, popped, gap = 0) {
  st.st = 'air'; st.h = -gap * Math.sin(st.pipe.top); st.t = 0;
  // drążek trzymany od najazdu („w stronę ściany”) nie jest prośbą o obrót: obraca dopiero po powrocie do środka
  st.spinArmed = Math.abs(input.steer || 0) < L.dirMin;
  // pionowy lot nad copingiem: cała prędkość wjazdu po ścianie idzie w górę, boczna zostaje; wybicie dokłada popBoost,
  // ale nie ponad lot na wysokość airCap (kolejne wybicia nie windują ridera coraz wyżej)
  const vin = Math.abs(st.vs), cap = Math.sqrt(2 * G * L.airCap);
  st.vh = popped ? Math.max(vin, Math.min(vin + L.popBoost, cap)) : vin; st.vs = 0;
  // deska najechała skosem: w locie prostuje się do linii spadku (bez tego powrót bez obrotu kończył się glebą za kąt)
  const k = wrap(st.hdg - (st.side > 0 ? 0 : Math.PI));
  st.skew = Math.abs(k) > Math.PI / 2 ? wrap(k - Math.PI) : k;
  enterAir(r);
  r.airPopped = popped;
  if (popped) r.events.push({ type: 'pop', h: (st.vh - vin) * (st.vh - vin) / (2 * G), ramp: true });
  writeAir(r, st);
}

function writeAir(r, st) {
  const pipe = st.pipe;
  surfacePoint(pipe, st.side * pipe.sC, st.u, S);
  r.x = S.x; r.z = S.z; r.y = S.y + st.h;
  r.vx = st.vu * pipe.latX; r.vz = st.vu * pipe.latZ; r.vy = st.vh;
  r.speed = Math.hypot(st.vh, st.vu);
  r.yaw = pipe.rot + st.hdg;
  r.groundY = S.y;
  r.nx = 0; r.ny = 1; r.nz = 0; r.metal = false;
  r.airLeft = Math.max(0, (st.vh + Math.sqrt(Math.max(0, st.vh * st.vh + 2 * G * st.h))) / G);
  mark(r, st);
}

function stepRampAir(r, st, input, P, L, dt) {
  const pipe = st.pipe;
  st.t += dt; r.airT += dt;
  if (input.released.jump) r.crouchT = 0;
  // obrót z drążka i przycisków obrotu: wokół normalnej ściany (deska zostaje równolegle do niej). Drążek obraca
  // dopiero po powrocie do środka w locie (świeże wychylenie); przyciski obrotu zawsze
  if (Math.abs(input.steer || 0) < L.dirMin) st.spinArmed = true;
  const turn = clamp((r.spinLock || !st.spinArmed ? 0 : input.steer) + (input.spin || 0), -1, 1);
  const dyaw = turn * L.spinRate * dt;
  const dk = clamp(st.skew, -L.airAlign * dt, L.airAlign * dt);
  st.skew -= dk;
  st.hdg = wrap(st.hdg - dyaw - dk); r.airYaw -= dyaw;
  st.h += st.vh * dt - 0.5 * G * dt * dt;
  st.vh -= G * dt;
  st.u += st.vu * dt;
  // krawędź boczna trzyma też w locie (jak w jeździe): rider nie wylatuje bokiem poza rampę z 4 m
  const edge = pipe.W / 2 - L.sideMargin;
  if (Math.abs(st.u) > edge) { st.u = sgn(st.u) * edge; st.vu = 0; }
  if (st.h > 0 || st.vh > 0) { writeAir(r, st); return; }

  // powrót na ścianę
  st.h = 0;
  const down = st.side > 0 ? Math.PI : 0;
  const vdown = Math.abs(st.vh);
  const kind = r.trickLock ? null : reentryKind(L, st.hdg - down);
  st.s = st.side * (pipe.sC - 0.01);
  st.vs = -st.side * vdown;
  if (!kind) {
    writeAir(r, st);
    r.vy = 0;
    bailOnRamp(r, st, r.trickLock ? 'unfinished' : 'angle');
    return;
  }
  r.travelSign = kind === 'fakie' ? -1 : 1;
  st.hdg = kind === 'fakie' ? wrap(down + Math.PI) : down;
  st.st = 'ride'; st.c = 0; st.popT = 0; st.kick = 0;
  setMode(r, 'ground');
  r.events.push({ type: 'land', clean: true, spinDeg: r.airYaw * RAD2DEG, vy: -vdown, ramp: true });
  writeSurface(r, st);
}

// ---------------------------------------------------------------- lot swobodny nad rampą

function stepFree(r, st, input, P, L, dt) {
  const pipe = st.pipe;
  r.airT += dt;
  if (input.released.jump) r.crouchT = 0;
  if (Math.abs(input.steer || 0) < L.dirMin) st.spinArmed = true;
  const turn = clamp((r.spinLock || !st.spinArmed ? 0 : input.steer) + (input.spin || 0), -1, 1);
  const dyaw = turn * P.air.yawRate * dt;
  r.yaw -= dyaw; r.airYaw -= dyaw;
  const l0 = locate(pipe, r.x, r.z, LOC), p0 = l0.p;
  // Grind (trzymany albo w buforze) przy rurze copingu: rider łapie ją z lotu — z prędkością wzdłuż rury grind, bez niej stall
  if ((input.held.grind || input.grindBufT <= P.grind.buffer + EPS) && r.vy <= P.grind.maxVy + EPS) {
    const dh = r.y - pipe.y0 - pipe.H, dp = Math.abs(Math.abs(p0) - pipe.pC);
    if (dp <= P.grind.dist * P.grind.holdWiden + EPS && dh >= -L.catchBelow && dh <= L.catchAbove && Math.abs(l0.u) <= pipe.W / 2) {
      st.side = sgn(p0); st.u = clamp(l0.u, -pipe.W / 2 + L.sideMargin, pipe.W / 2 - L.sideMargin);
      st.vu = r.vx * pipe.latX + r.vz * pipe.latZ; st.vs = 0;
      st.hdg = hdgOfYaw(pipe, r.yaw); st.c = 0; st.popT = 0; st.kick = 0;
      if (Math.abs(st.vu) >= L.grindMinSpeed) startCopingGrind(r, st, input, P, L, Math.abs(st.vu), true);
      else startStall(r, st, P, L, 'mid', true);
      return;
    }
  }
  r.vy -= G * dt;
  r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
  const l = locate(pipe, r.x, r.z, LOC);
  if (Math.abs(l.u) > pipe.W / 2 + 0.02 || Math.abs(l.p) > pipe.pC + pipe.D + 0.02) {
    release(r);                              // poza obrysem rampy: zwykły lot (świat, przeszkody)
    return;
  }
  let p = l.p;
  const h = r.y - pipe.y0;
  // ściana od środka (pion pod copingiem) i powierzchnia pod riderem
  const hitWall = Math.abs(p0) < pipe.pC && Math.abs(p) >= pipe.pC && h < pipe.H - 0.02;
  if (hitWall) p = sgn(p) * (pipe.pC - 1e-6);
  const top = hitWall ? h : topAt(pipe, p);
  if (!hitWall && h > top) {
    r.groundY = pipe.y0 + top;
    r.airLeft = Math.max(0, (r.vy + Math.sqrt(Math.max(0, r.vy * r.vy + 2 * G * (h - top)))) / G);
    r.speed = Math.hypot(r.vx, r.vz);
    mark(r, st);
    return;
  }
  // lądowanie na powierzchni ze wzoru
  st.s = hitWall ? sFromPY(pipe, sgn(p) * pipe.pC, h) : sFromPY(pipe, p, top);
  st.u = clamp(l.u, -pipe.W / 2, pipe.W / 2);
  const q = profile(pipe, st.s, Q);
  surfacePoint(pipe, st.s, st.u, S);
  const cs = Math.cos(q.th), sn = Math.sin(q.th) * q.sgn;
  const vd = r.vx * pipe.dirX + r.vz * pipe.dirZ;
  const vn = r.vx * S.nx + r.vy * S.ny + r.vz * S.nz;
  const loss = P.landing.loss;
  st.vs = (vd * cs + r.vy * sn) * loss;
  st.vu = (r.vx * pipe.latX + r.vz * pipe.latZ) * loss;
  st.hdg = hdgOfYaw(pipe, r.yaw);
  st.st = 'ride'; st.c = 0; st.popT = 0; st.kick = 0;
  const v = Math.hypot(st.vs, st.vu);
  let cause = null;
  if (r.trickLock) cause = 'unfinished';
  else if (-vn > P.landing.maxVy) cause = 'hardLanding';
  else if (v > L.landMinSpeed) {
    const off = Math.abs(wrap(st.hdg - Math.atan2(st.vu, st.vs)));
    const fold = off > Math.PI / 2 ? Math.PI - off : off;
    if (fold > L.landAngle + EPS) cause = 'angle';
    else { r.travelSign = off > Math.PI / 2 ? -1 : 1; st.hdg = wrap(Math.atan2(st.vu, st.vs) + (r.travelSign < 0 ? Math.PI : 0)); }
  }
  if (cause) {
    writeSurface(r, st);
    bailOnRamp(r, st, cause);
    return;
  }
  setMode(r, 'ground');
  r.events.push({ type: 'land', clean: true, spinDeg: r.airYaw * RAD2DEG, vy: vn, ramp: true });
  writeSurface(r, st);
}

// ---------------------------------------------------------------- gleba

function bailOnRamp(r, st, cause) {
  st.st = 'bail';
  startBail(r, cause);
  r.trickLock = false;
  mark(r, st);
}

// Ciało zsuwa się po ścianie na dno; po bail.time rider stoi na płaskim dnie (albo na podeście, jeśli tam leżał).
function stepRampBail(r, st, P, L, dt) {
  const pipe = st.pipe;
  const q = profile(pipe, st.s, Q);
  const wall = q.zone === 'arc' || q.zone === 'vert';
  st.vs -= G * Math.sin(q.th) * q.sgn * dt;
  if (wall) { const f = Math.max(0, 1 - L.bailDamp * dt); st.vs *= f; st.vu *= f; }
  else {
    const v = Math.hypot(st.vs, st.vu), v2 = Math.max(0, v - L.bailDecel * dt);
    if (v > EPS) { st.vs *= v2 / v; st.vu *= v2 / v; }
  }
  const lim = Math.abs(st.s) > pipe.sC ? pipe.sEnd - L.sideMargin : pipe.sC - 0.01;
  st.s = clamp(st.s + st.vs * dt, -lim, lim);
  st.u = clamp(st.u + st.vu * dt, -pipe.W / 2 + L.sideMargin, pipe.W / 2 - L.sideMargin);
  if (r.modeT >= P.bail.time - EPS) {
    const z = profile(pipe, st.s, Q);
    if (z.zone === 'arc' || z.zone === 'vert') st.s = z.sgn * Math.max(0, pipe.sA - L.standIn);
    st.vs = 0; st.vu = 0; st.st = 'ride'; st.c = 0;
    st.hdg = st.s >= 0 ? Math.PI : 0;                 // twarzą do środka rampy
    if (Math.abs(st.s) > pipe.sC) st.hdg = st.s > 0 ? Math.PI : 0;
    r.travelSign = 1; r.lean = 0; r.pushPhase = -1; r.trickLock = false; r.standT = -1;
    r.pushHold = true;
    setMode(r, 'ground');
    writeSurface(r, st);
    r.events.push({ type: 'recover' });
    return;
  }
  writeSurface(r, st);
}

// ---------------------------------------------------------------- krok

// Krok ridera na rampie. Zwraca true, gdy ten krok policzyła rampa (zwykłe tryby w ride.js są wtedy pomijane).
export function stepRamp(r, input, world, P, dt) {
  const pipes = world.ramps;
  if (!pipes || !pipes.length) { if (r.ramp) release(r); return false; }
  const L = rampParams(P);
  let st = r.ramp || null;
  // stan rampy jest ważny, dopóki nikt z zewnątrz nie przestawił ridera (mapa, znacznik, powrót bezpieczeństwa, sprzęt)
  if (st && (r.mode !== MODE_OF[st.st] || Math.abs(r.x - st.wx) + Math.abs(r.y - st.wy) + Math.abs(r.z - st.wz) > 1e-6)) {
    release(r); st = null;
  }
  if (!st) {
    if (r.carryId) return false;
    st = capture(r, pipes, L);
    if (!st) { r.metal = false; return false; }
    r.ramp = st;
    if (st.st === 'ride') return true;                // krok wejścia: stan przeliczony na powierzchnię
  }
  if (st.auLock && Math.abs(input.lean || 0) < L.dirMin) st.auLock = false;   // drążek wrócił do środka (w dowolnym stanie)
  switch (st.st) {
    case 'ride': stepRide(r, st, input, world, P, L, dt); break;
    case 'air': stepRampAir(r, st, input, P, L, dt); break;
    case 'free': stepFree(r, st, input, P, L, dt); break;
    case 'grind': stepCopingGrind(r, st, input, P, L, dt); break;
    case 'stall': stepStall(r, st, input, P, L, dt); break;
    case 'bail': stepRampBail(r, st, P, L, dt); break;
    default: release(r); return false;
  }
  return true;
}

// Rider postawiony na rampie (test, mapa): s, u, prędkość wzdłuż s i kierunek deski.
export function placeOnRamp(r, pipe, { s = 0, u = 0, vs = 0, vu = 0, hdg = null, travelSign = 1 } = {}) {
  const st = newState(pipe, 'ride');
  st.s = s; st.u = u; st.vs = vs; st.vu = vu;
  st.hdg = hdg ?? (Math.hypot(vs, vu) > 0.01 ? Math.atan2(vu * travelSign, vs * travelSign) : 0);
  r.travelSign = travelSign;
  setMode(r, 'ground');
  r.ramp = st;
  writeSurface(r, st);
  return st;
}
