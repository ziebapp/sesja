// Kwaterniony, wektory i analityczne IK dwóch kości (biodro–kolano–kostka, bark–łokieć–nadgarstek).
// Czysta matematyka na tablicach, bez three.js. Wektor: [x, y, z]; kwaternion: [x, y, z, w].

export const vec = () => [0, 0, 0];
export const quat = () => [0, 0, 0, 1];

export function qSet(out, x, y, z, w) { out[0] = x; out[1] = y; out[2] = z; out[3] = w; return out; }
export function qCopy(out, a) { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; out[3] = a[3]; return out; }

// Obrót o kąt `a` wokół osi jednostkowej (x, y, z).
export function qAxis(out, x, y, z, a) {
  const s = Math.sin(a / 2);
  return qSet(out, x * s, y * s, z * s, Math.cos(a / 2));
}
export const qRx = (out, a) => qSet(out, Math.sin(a / 2), 0, 0, Math.cos(a / 2));
export const qRy = (out, a) => qSet(out, 0, Math.sin(a / 2), 0, Math.cos(a / 2));
export const qRz = (out, a) => qSet(out, 0, 0, Math.sin(a / 2), Math.cos(a / 2));

// out = a·b (najpierw b, potem a). out może być tym samym co a albo b.
export function qMul(out, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

// out = q obraca wektor (x, y, z).
export function qRotate(out, q, x, y, z) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

export function qNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(l > 1e-12) || !Number.isFinite(l)) return qSet(q, 0, 0, 0, 1);
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
  return q;
}

// Mieszanie po krótszej drodze (liniowe z normalizacją): t = 0 → a, t = 1 → b.
export function qNlerp(out, a, b, t) {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const k = d < 0 ? -t : t, u = 1 - t;
  out[0] = a[0] * u + b[0] * k; out[1] = a[1] * u + b[1] * k;
  out[2] = a[2] * u + b[2] * k; out[3] = a[3] * u + b[3] * k;
  return qNormalize(out);
}

// Kwaternion z ortonormalnej bazy (kolumny X, Y, Z macierzy obrotu).
export function qFromBasis(out, X, Y, Z) {
  const m00 = X[0], m10 = X[1], m20 = X[2], m01 = Y[0], m11 = Y[1], m21 = Y[2], m02 = Z[0], m12 = Z[1], m22 = Z[2];
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    qSet(out, (m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s);
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    qSet(out, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    qSet(out, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    qSet(out, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
  }
  return qNormalize(out);
}

export function vSet(out, x, y, z) { out[0] = x; out[1] = y; out[2] = z; return out; }
export function vCopy(out, a) { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; return out; }
export function vLerp(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}
export const vDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const REACH = 0.9995;          // część pełnej długości: kończyna nigdy nie prostuje się do końca (bez „strzału” kolana)
const dirT = vec(), poleT = vec();

export function createChain() { return { mid: vec(), end: vec(), n: vec(), flex: 0, reached: true }; }

// IK dwóch kości: z punktu `from` (biodro) do `target` (kostka), długości L1 i L2, staw środkowy (kolano)
// wychylony w stronę wektora `pole`. Wynik: out.mid (kolano), out.end (kostka — równa target, gdy cel jest
// w zasięgu, inaczej najbliższy osiągalny punkt na prostej from→target), out.n (jednostkowa oś zawiasu:
// pole⊥ × kierunek), out.flex (zgięcie stawu w rad, 0 = prosto), out.reached. Długości kości są zachowane zawsze.
export function solveTwoBone(out, from, target, L1, L2, pole) {
  let dx = target[0] - from[0], dy = target[1] - from[1], dz = target[2] - from[2];
  let D = Math.hypot(dx, dy, dz);
  if (!(D > 1e-9) || !Number.isFinite(D)) { dx = 0; dy = -1; dz = 0; D = 0; } else { dx /= D; dy /= D; dz /= D; }
  const lo = Math.abs(L1 - L2) + 1e-4, hi = (L1 + L2) * REACH;
  const Dc = D < lo ? lo : D > hi ? hi : D;
  out.reached = Dc === D;
  vSet(dirT, dx, dy, dz);
  // składowa pole prostopadła do osi kończyny; zapasowe kierunki, gdy pole leży na osi albo jest zerowe
  let px = pole[0], py = pole[1], pz = pole[2];
  if (!Number.isFinite(px + py + pz)) { px = 0; py = 0; pz = 1; }
  let k = px * dx + py * dy + pz * dz;
  px -= k * dx; py -= k * dy; pz -= k * dz;
  let pl = Math.hypot(px, py, pz);
  if (pl < 1e-6) {
    px = 0; py = 0; pz = 1; k = dz; px -= k * dx; py -= k * dy; pz -= k * dz; pl = Math.hypot(px, py, pz);
    if (pl < 1e-6) { px = 1; py = 0; pz = 0; k = dx; px -= k * dx; py -= k * dy; pz -= k * dz; pl = Math.hypot(px, py, pz); }
  }
  px /= pl; py /= pl; pz /= pl;
  vSet(poleT, px, py, pz);
  const a = (L1 * L1 - L2 * L2 + Dc * Dc) / (2 * Dc);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  vSet(out.mid, from[0] + dx * a + px * h, from[1] + dy * a + py * h, from[2] + dz * a + pz * h);
  vSet(out.end, from[0] + dx * Dc, from[1] + dy * Dc, from[2] + dz * Dc);
  // oś zawiasu: pole⊥ × kierunek (oba jednostkowe i prostopadłe)
  vSet(out.n, py * dz - pz * dy, pz * dx - px * dz, px * dy - py * dx);
  const c = (L1 * L1 + L2 * L2 - Dc * Dc) / (2 * L1 * L2);
  out.flex = Math.PI - Math.acos(c > 1 ? 1 : c < -1 ? -1 : c);
  return out;
}

const X = vec(), Y = vec(), Z = vec();

// Orientacja kości leżącej od `from` do `to`: oś −y kości wzdłuż from→to, oś x = sign·n (oś zawiasu).
// sign = +1 dla nóg (kolano zgina się dodatnim obrotem wokół x), −1 dla rąk (łokieć ujemnym).
export function limbQuat(out, from, to, n, sign) {
  let yx = from[0] - to[0], yy = from[1] - to[1], yz = from[2] - to[2];
  const yl = Math.hypot(yx, yy, yz);
  if (!(yl > 1e-9)) { yx = 0; yy = 1; yz = 0; } else { yx /= yl; yy /= yl; yz /= yl; }
  let xx = n[0] * sign, xy = n[1] * sign, xz = n[2] * sign;
  const d = xx * yx + xy * yy + xz * yz;
  xx -= d * yx; xy -= d * yy; xz -= d * yz;
  let xl = Math.hypot(xx, xy, xz);
  if (!(xl > 1e-9)) {
    // oś zawiasu równoległa do kości: dowolna prostopadła
    if (Math.abs(yx) < 0.9) { xx = 1 - yx * yx; xy = -yx * yy; xz = -yx * yz; } else { xx = -yz * yx; xy = -yz * yy; xz = 1 - yz * yz; }
    xl = Math.hypot(xx, xy, xz);
  }
  xx /= xl; xy /= xl; xz /= xl;
  vSet(X, xx, xy, xz); vSet(Y, yx, yy, yz);
  vSet(Z, xy * yz - xz * yy, xz * yx - xx * yz, xx * yy - xy * yx);
  return qFromBasis(out, X, Y, Z);
}
