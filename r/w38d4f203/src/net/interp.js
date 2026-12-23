// Bufor migawek zdalnego ridera i odtwarzanie z opóźnieniem. Czyste funkcje, bez sieci i three.js.
// Migawki przychodzą 13 razy na sekundę; obraz pokazuje stan sprzed ok. 120 ms i płynnie przechodzi między
// dwiema sąsiednimi. Gdy nowych brakuje, rider jedzie dalej z ostatnią prędkością (na stoku także pionową) najwyżej 250 ms,
// potem stoi i blednie. Zegar nadawcy przeliczany jest na nasz po najszybszej dostawie (bez drgań sieci).
import { createPose, POSE_FIELDS } from '../rider/pose.js';
import { SNAP, MODES, POSE_COUNT, FOIL_FLAG, VEHICLE_MASK, FOIL_ROLL_LIMIT } from './protocol.js';
import { VEHICLE_IDS } from '../vehicles/ids.js';
import { VEHICLES } from '../vehicles/params.js';

// Sprzęty, które w ogóle mają foila (BMX nie): bit foila przy innym numerze to podrobiona migawka i jest pomijany.
const FOIL_VEHICLE = VEHICLE_IDS.map(id => !!VEHICLES[id] && VEHICLES[id].foil !== false);

export const INTERP = Object.freeze({
  delay: 120,          // ms opóźnienia obrazu
  extrapolate: 250,    // ms jazdy z ostatnią prędkością bez nowych migawek
  fadeMs: 1500,        // ms blednięcia po zatrzymaniu
  minAlpha: 0.3,
  snapGap: 600,        // ms: większa przerwa między migawkami → skok zamiast przesuwania
  snapDist: 12,        // m: większy odstęp (powrót do znacznika, spawn, przeniesienie z mapy) → skok
  size: 16,            // migawek w buforze
  drift: 0.02,         // tempo, w jakim przelicznik zegara podąża za wolniejszymi dostawami
  stale: 3000,         // ms: migawka starsza od najnowszej o tyle jest odrzucana
});

const N = i => i - 1;                                    // indeks w tablicy liczb (bez typu wiadomości)
const iT = N(SNAP.T), iX = N(SNAP.X), iY = N(SNAP.Y), iZ = N(SNAP.Z), iYaw = N(SNAP.YAW);
const iVx = N(SNAP.VX), iVy = N(SNAP.VY), iVz = N(SNAP.VZ);
const iMode = N(SNAP.MODE), iStance = N(SNAP.STANCE), iVehicle = N(SNAP.VEHICLE), iPose = N(SNAP.POSE);
const ANGULAR = new Set(['boardRoll', 'boardYaw']);      // pełne obroty deski: przejście krótszą drogą
const POSE_ANGULAR = POSE_FIELDS.map(k => ANGULAR.has(k));
const TAU = Math.PI * 2;
const wrap = a => a - TAU * Math.round(a / TAU);
const BAIL = MODES.indexOf('bail');
const VERTICAL = new Set(['air', 'ground', 'manual']);   // tryby, w których migawka niesie prędkość pionową ruchu po torze

export function createInterp() {
  return { items: [], offset: null };
}

// Obraz zdalnego ridera: pola jak rider (dla modelu), poza, nazwa triku, krycie.
export function createRemoteView() {
  // foil: rider na pump foilu (bit w polu „pojazd” migawki); foilRoll: przechył deski, rad
  return { x: 0, y: 0, z: 0, yaw: 0, stanceSign: 1, mode: 'ground', vehicle: 0, speed: 0,
    pose: createPose(), trick: '', alpha: 1, visible: false, age: 0, foil: false, foilRoll: 0 };
}

// Nowa migawka (wynik decode) odebrana w chwili now (ms naszego zegara). Zwraca false, gdy odrzucona.
export function pushSnapshot(buf, msg, now) {
  const n = msg.n, t = n[iT], items = buf.items;
  const newest = items.length ? items[items.length - 1].n[iT] : -Infinity;
  if (t < newest - INTERP.stale) return false;
  const d = now - t;
  buf.offset = buf.offset === null || d < buf.offset ? d : buf.offset + (d - buf.offset) * INTERP.drift;
  let i = items.length;
  while (i > 0 && items[i - 1].n[iT] > t) i--;
  if (i > 0 && items[i - 1].n[iT] === t) return false;   // powtórka
  if (i === 0 && items.length >= INTERP.size) return false;
  items.splice(i, 0, msg);
  if (items.length > INTERP.size) items.shift();
  return true;
}

function writeOne(view, s) {
  const n = s.n;
  view.x = n[iX]; view.y = n[iY]; view.z = n[iZ]; view.yaw = n[iYaw];
  for (let k = 0; k < POSE_COUNT; k++) view.pose[POSE_FIELDS[k]] = n[iPose + k];
  discrete(view, s);
}
function discrete(view, s) {
  const n = s.n;
  view.mode = MODES[n[iMode]];
  view.stanceSign = n[iStance];
  view.vehicle = n[iVehicle] & VEHICLE_MASK;
  view.foil = (n[iVehicle] & FOIL_FLAG) !== 0 && FOIL_VEHICLE[view.vehicle] === true;
  view.speed = Math.hypot(n[iVx], n[iVz]);
  view.trick = s.trick;
}

// Stan do narysowania w chwili now. view.visible = false, gdy nie ma jeszcze żadnej migawki.
export function sampleInterp(buf, now, view) {
  return foilRoll(sampleRaw(buf, now, view));
}
function sampleRaw(buf, now, view) {
  const items = buf.items;
  if (!items.length) { view.visible = false; view.foil = false; return view; }
  view.visible = true;
  const tp = now - buf.offset - INTERP.delay;
  const last = items[items.length - 1];
  if (tp >= last.n[iT]) {
    const age = tp - last.n[iT];
    writeOne(view, last);
    if (last.n[iMode] !== BAIL) {
      const k = Math.min(age, INTERP.extrapolate) / 1000;
      view.x += last.n[iVx] * k; view.z += last.n[iVz] * k;
      if (VERTICAL.has(MODES[last.n[iMode]])) view.y += last.n[iVy] * k;   // lot, a na stoku także jazda i manual
    }
    view.age = age;
    const over = age - INTERP.extrapolate;
    view.alpha = over <= 0 ? 1 : Math.max(INTERP.minAlpha, 1 - (1 - INTERP.minAlpha) * over / INTERP.fadeMs);
    return view;
  }
  view.age = 0; view.alpha = 1;
  let j = items.length - 1;
  while (j > 0 && items[j - 1].n[iT] > tp) j--;
  const b = items[j];
  if (j === 0) { writeOne(view, b); return view; }       // obraz starszy niż bufor: najstarsza migawka
  const a = items[j - 1];
  const an = a.n, bn = b.n, span = bn[iT] - an[iT];
  if (span > INTERP.snapGap || Math.hypot(bn[iX] - an[iX], bn[iY] - an[iY], bn[iZ] - an[iZ]) > INTERP.snapDist) {
    writeOne(view, a);
    return view;
  }
  const u = span > 0 ? (tp - an[iT]) / span : 1;
  view.x = an[iX] + (bn[iX] - an[iX]) * u;
  view.y = an[iY] + (bn[iY] - an[iY]) * u;
  view.z = an[iZ] + (bn[iZ] - an[iZ]) * u;
  view.yaw = an[iYaw] + wrap(bn[iYaw] - an[iYaw]) * u;
  for (let k = 0; k < POSE_COUNT; k++) {
    const va = an[iPose + k], d = bn[iPose + k] - va;
    view.pose[POSE_FIELDS[k]] = va + (POSE_ANGULAR[k] ? wrap(d) : d) * u;
  }
  discrete(view, u < 0.5 ? a : b);
  return view;
}

// Przechył foila jedzie w polu pozy walkPhase (protocol.js): po próbkowaniu trafia do view.foilRoll, a poza dostaje 0.
function foilRoll(view) {
  const v = view.pose.walkPhase;
  view.foilRoll = view.foil && Number.isFinite(v) ? Math.max(-FOIL_ROLL_LIMIT, Math.min(FOIL_ROLL_LIMIT, v)) : 0;
  if (view.foil) view.pose.walkPhase = 0;
  return view;
}

// Usuwa migawki starsze niż potrzebne do odtwarzania (zostaje jedna przed chwilą obrazu).
export function trimInterp(buf, now) {
  if (buf.offset === null) return;
  const tp = now - buf.offset - INTERP.delay;
  const items = buf.items;
  while (items.length > 2 && items[1].n[iT] <= tp) items.shift();
}

// Podpis z nickiem nad zdalnym riderem: pełne krycie do near, potem słabnie, poza far niewidoczny.
export const LABEL = Object.freeze({ near: 30, far: 80, minAlpha: 0.35, height: 2.05 });
export function labelFade(dist) {
  if (!Number.isFinite(dist) || dist > LABEL.far) return 0;
  if (dist <= LABEL.near) return 1;
  return 1 - (1 - LABEL.minAlpha) * (dist - LABEL.near) / (LABEL.far - LABEL.near);
}
