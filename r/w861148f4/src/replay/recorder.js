// Rejestrator ujęć: pierścień ostatnich sekund tego, co potrzebne, żeby narysować ridera dokładnie tak, jak był
// na ekranie. Zapisywany jest gotowy rig warstwy ruchu (motion.js: obroty kości, stawy, deska), nie wejścia
// sprężyn — odtworzenie nie liczy nic od nowa, więc klatka wychodzi co do liczby taka sama.
// Czysta logika, bez three.js i API przeglądarki. Jedna tablica Float64Array, żadnych alokacji w klatce.
import { BONES } from '../rider/motion.js';

export const JOINTS = ['hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR',
  'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR'];
export const MODES = ['ground', 'air', 'grind', 'manual', 'bail'];

// Układ klatki (liczby w kolejności): czas symulacji, położenie i kierunek narysowanego ridera, tryb,
// waga niesienia ławki, prędkość, wysokość podłoża pod riderem, obrót całości (grind), deska (położenie
// i obrót w układzie ridera, po uwzględnieniu niesienia), miednica, obroty kości, stawy, kąty części roweru
// (BMX: skręt, bary, koła, korba, pedały; na desce zera).
export const BIKE = ['steer', 'bars', 'wheel', 'crank', 'pedalL', 'pedalR'];
export const F = { t: 0, x: 1, y: 2, z: 3, yaw: 4, mode: 5, carry: 6, speed: 7, groundY: 8, rootYaw: 9,
  boardP: 10, boardQ: 13, pelvis: 17, bones: 20, joints: 20 + BONES.length * 4,
  bike: 20 + BONES.length * 4 + JOINTS.length * 3 };
export const STRIDE = F.bike + BIKE.length;
const QUATS = [F.boardQ, ...BONES.map((_, i) => F.bones + i * 4)];

export const REC = { seconds: 8, rate: 120, maxBytes: 3 * 1024 * 1024 };

export function modeCode(mode) { const i = MODES.indexOf(mode); return i < 0 ? 0 : i; }

// Pusty rig o kształcie rig z motion.js (to, co czyta model: rootYaw, board, pelvis, q, joints).
export function createRigLike() {
  const q = {}, joints = {};
  for (const n of BONES) q[n] = [0, 0, 0, 1];
  for (const j of JOINTS) joints[j] = [0, 0, 0];
  return { rootYaw: 0, board: { p: [0, 0, 0], q: [0, 0, 0, 1] }, pelvis: [0, 0, 0], q, joints,
    bike: { steer: 0, bars: 0, wheel: 0, crank: 0, pedal: [0, 0] } };
}

// Zapis klatki do tablicy `a` od pozycji `o`. st: { x, y, z, yaw, mode, carry, speed, groundY } — położenie
// narysowane (interpolowane), nie ostatni krok fizyki. board: opcjonalnie { p: {x,y,z}, q: {x,y,z,w} } z modelu
// (deska po uwzględnieniu niesienia ławki); bez niego deska z rig.
export function writeFrame(a, o, t, st, rig, board = null) {
  a[o + F.t] = t; a[o + F.x] = st.x; a[o + F.y] = st.y; a[o + F.z] = st.z; a[o + F.yaw] = st.yaw;
  a[o + F.mode] = modeCode(st.mode); a[o + F.carry] = st.carry || 0; a[o + F.speed] = st.speed || 0;
  a[o + F.groundY] = Number.isFinite(st.groundY) ? st.groundY : st.y;
  a[o + F.rootYaw] = rig.rootYaw;
  if (board) {
    a[o + F.boardP] = board.p.x; a[o + F.boardP + 1] = board.p.y; a[o + F.boardP + 2] = board.p.z;
    a[o + F.boardQ] = board.q.x; a[o + F.boardQ + 1] = board.q.y; a[o + F.boardQ + 2] = board.q.z; a[o + F.boardQ + 3] = board.q.w;
  } else {
    const p = rig.board.p, q = rig.board.q;
    a[o + F.boardP] = p[0]; a[o + F.boardP + 1] = p[1]; a[o + F.boardP + 2] = p[2];
    a[o + F.boardQ] = q[0]; a[o + F.boardQ + 1] = q[1]; a[o + F.boardQ + 2] = q[2]; a[o + F.boardQ + 3] = q[3];
  }
  a[o + F.pelvis] = rig.pelvis[0]; a[o + F.pelvis + 1] = rig.pelvis[1]; a[o + F.pelvis + 2] = rig.pelvis[2];
  for (let i = 0, k = o + F.bones; i < BONES.length; i++, k += 4) {
    const q = rig.q[BONES[i]];
    a[k] = q[0]; a[k + 1] = q[1]; a[k + 2] = q[2]; a[k + 3] = q[3];
  }
  for (let i = 0, k = o + F.joints; i < JOINTS.length; i++, k += 3) {
    const v = rig.joints[JOINTS[i]];
    a[k] = v[0]; a[k + 1] = v[1]; a[k + 2] = v[2];
  }
  const b = rig.bike, kb = o + F.bike;
  a[kb] = b ? b.steer || 0 : 0; a[kb + 1] = b ? b.bars || 0 : 0; a[kb + 2] = b ? b.wheel || 0 : 0; a[kb + 3] = b ? b.crank || 0 : 0;
  a[kb + 4] = b && b.pedal ? b.pedal[0] || 0 : 0; a[kb + 5] = b && b.pedal ? b.pedal[1] || 0 : 0;
}

// Odczyt riga z klatki (tablica `a` od `o`) do obiektu o kształcie createRigLike().
export function readRig(a, o, rig) {
  rig.rootYaw = a[o + F.rootYaw];
  const p = rig.board.p, bq = rig.board.q;
  p[0] = a[o + F.boardP]; p[1] = a[o + F.boardP + 1]; p[2] = a[o + F.boardP + 2];
  bq[0] = a[o + F.boardQ]; bq[1] = a[o + F.boardQ + 1]; bq[2] = a[o + F.boardQ + 2]; bq[3] = a[o + F.boardQ + 3];
  rig.pelvis[0] = a[o + F.pelvis]; rig.pelvis[1] = a[o + F.pelvis + 1]; rig.pelvis[2] = a[o + F.pelvis + 2];
  for (let i = 0, k = o + F.bones; i < BONES.length; i++, k += 4) {
    const q = rig.q[BONES[i]];
    q[0] = a[k]; q[1] = a[k + 1]; q[2] = a[k + 2]; q[3] = a[k + 3];
  }
  for (let i = 0, k = o + F.joints; i < JOINTS.length; i++, k += 3) {
    const v = rig.joints[JOINTS[i]];
    v[0] = a[k]; v[1] = a[k + 1]; v[2] = a[k + 2];
  }
  const b = rig.bike || (rig.bike = { steer: 0, bars: 0, wheel: 0, crank: 0, pedal: [0, 0] }), kb = o + F.bike;
  b.steer = a[kb]; b.bars = a[kb + 1]; b.wheel = a[kb + 2]; b.crank = a[kb + 3]; b.pedal[0] = a[kb + 4]; b.pedal[1] = a[kb + 5];
  return rig;
}

export function createRecorder({ seconds = REC.seconds, rate = REC.rate } = {}) {
  const cap = Math.max(2, Math.round(seconds * rate));
  const buf = new Float64Array(cap * STRIDE);
  const minDt = 1 / rate - 1e-6;
  let head = 0, count = 0, last = -Infinity;
  const at = i => ((head - count + i) % cap + cap) % cap * STRIDE;   // i-ta klatka od najstarszej

  return {
    capacity: cap,
    byteLength: buf.byteLength,
    get count() { return count; },
    get lastT() { return count ? last : null; },
    get firstT() { return count ? buf[at(0) + F.t] : null; },
    clear() { head = 0; count = 0; last = -Infinity; },
    // Klatka gęściej niż `rate` na sekundę czasu symulacji jest pomijana (zwraca false); czas wstecz czyści zapis.
    push(t, st, rig, board = null) {
      if (!Number.isFinite(t)) return false;
      if (t < last) { head = 0; count = 0; }
      else if (count && t - last < minDt) return false;
      writeFrame(buf, head * STRIDE, t, st, rig, board);
      head = (head + 1) % cap;
      if (count < cap) count++;
      last = t;
      return true;
    },
    // Kopia klatek z przedziału [t0, t1] (po kolei) do nowej tablicy: { data, n, t0, t1 } albo null.
    // Skok położenia o więcej niż `jump` m między klatkami (powrót do znacznika, przeniesienie z mapy)
    // obcina początek: zostaje część po ostatnim skoku.
    extract(t0, t1, { jump = 4 } = {}) {
      let a = -1, b = -1;
      for (let i = 0; i < count; i++) {
        const t = buf[at(i) + F.t];
        if (t < t0 - 1e-9) continue;
        if (t > t1 + 1e-9) break;
        if (a < 0) a = i;
        b = i;
      }
      if (a < 0) return null;
      for (let i = b; i > a; i--) {
        const p = at(i), q = at(i - 1);
        if (Math.hypot(buf[p + F.x] - buf[q + F.x], buf[p + F.y] - buf[q + F.y], buf[p + F.z] - buf[q + F.z]) > jump) { a = i; break; }
      }
      const n = b - a + 1;
      const data = new Float64Array(n * STRIDE);
      for (let i = 0; i < n; i++) { const o = at(a + i); data.set(buf.subarray(o, o + STRIDE), i * STRIDE); }
      return { data, n, t0: data[F.t], t1: data[(n - 1) * STRIDE + F.t] };
    },
  };
}

// Indeks ostatniej klatki wycinka z czasem ≤ t (0, gdy t jest przed pierwszą).
export function frameIndex(seg, t) {
  const d = seg.data;
  let lo = 0, hi = seg.n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (d[mid * STRIDE + F.t] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const wrapPi = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

// Klatka wycinka w czasie t → `out` (Float64Array(STRIDE)). W chwili zapisanej klatki wynik jest jej dokładną
// kopią; między klatkami liczby są mieszane liniowo (kierunek po krótszym łuku, obroty kości jak nlerp),
// tryb bierze się z wcześniejszej klatki.
export function sampleFrame(seg, t, out) {
  const d = seg.data, i = frameIndex(seg, t), o = i * STRIDE;
  const ta = d[o + F.t];
  if (i >= seg.n - 1 || !(t > ta)) { for (let k = 0; k < STRIDE; k++) out[k] = d[o + k]; return out; }
  const p = o + STRIDE, tb = d[p + F.t];
  const f = tb > ta ? Math.min(1, (t - ta) / (tb - ta)) : 0;
  for (let k = 0; k < STRIDE; k++) out[k] = d[o + k] + (d[p + k] - d[o + k]) * f;
  out[F.t] = t;
  out[F.mode] = d[o + F.mode];
  out[F.yaw] = d[o + F.yaw] + wrapPi(d[p + F.yaw] - d[o + F.yaw]) * f;
  out[F.rootYaw] = d[o + F.rootYaw] + wrapPi(d[p + F.rootYaw] - d[o + F.rootYaw]) * f;
  for (let k = F.bike; k < F.bike + BIKE.length; k++) out[k] = d[o + k] + wrapPi(d[p + k] - d[o + k]) * f;   // kąty roweru po krótszym łuku
  for (const q of QUATS) {
    const a = o + q, b = p + q;
    const s = d[a] * d[b] + d[a + 1] * d[b + 1] + d[a + 2] * d[b + 2] + d[a + 3] * d[b + 3] < 0 ? -1 : 1;
    let x = d[a] + (s * d[b] - d[a]) * f, y = d[a + 1] + (s * d[b + 1] - d[a + 1]) * f,
      z = d[a + 2] + (s * d[b + 2] - d[a + 2]) * f, w = d[a + 3] + (s * d[b + 3] - d[a + 3]) * f;
    const l = Math.hypot(x, y, z, w) || 1;
    out[q] = x / l; out[q + 1] = y / l; out[q + 2] = z / l; out[q + 3] = w / l;
  }
  return out;
}

// Położenie ridera w czasie t (bez reszty klatki): out.x, out.y, out.z, out.groundY, out.mode, out.speed.
export function samplePos(seg, t, out) {
  const d = seg.data, i = frameIndex(seg, t), o = i * STRIDE;
  const ta = d[o + F.t];
  let f = 0, p = o;
  if (i < seg.n - 1 && t > ta) { p = o + STRIDE; const tb = d[p + F.t]; f = tb > ta ? Math.min(1, (t - ta) / (tb - ta)) : 0; }
  out.x = d[o + F.x] + (d[p + F.x] - d[o + F.x]) * f;
  out.y = d[o + F.y] + (d[p + F.y] - d[o + F.y]) * f;
  out.z = d[o + F.z] + (d[p + F.z] - d[o + F.z]) * f;
  out.groundY = d[o + F.groundY] + (d[p + F.groundY] - d[o + F.groundY]) * f;
  out.speed = d[o + F.speed] + (d[p + F.speed] - d[o + F.speed]) * f;
  out.mode = MODES[d[o + F.mode]] || 'ground';
  return out;
}
