// Sprężyny drugiego rzędu do ruchu wtórnego postaci. Czysta matematyka, bez three.js.
// Krok liczony wzorem zamkniętym (nie Eulerem): stabilny dla dowolnego dt, ten sam wynik niezależnie
// od liczby klatek. zeta = 1 to tłumienie krytyczne (bez przestrzelenia), zeta < 1 daje przestrzelenie
// o ułamek exp(−π·ζ/√(1 − ζ²)) skoku.

// ω·T dla sprężyny krytycznej, przy którym odchyłka spada do 5%: (1 + ωT)·e^(−ωT) = 0,05.
export const SETTLE = 4.744;
// Częstość sprężyny krytycznej, która dochodzi do celu (5%) w czasie T sekund.
export const settleOmega = T => SETTLE / T;
// Największe przestrzelenie (ułamek skoku) dla tłumienia zeta.
export function overshootOf(zeta) {
  if (!(zeta < 1)) return 0;
  if (!(zeta > 0)) return 1;
  return Math.exp(-Math.PI * zeta / Math.sqrt(1 - zeta * zeta));
}

export function createSpring(x = 0) { return { x, v: 0 }; }

export function snapSpring(s, target) {
  if (Number.isFinite(target)) s.x = target;
  else if (!Number.isFinite(s.x)) s.x = 0;
  s.v = 0;
  return s.x;
}

// Krok sprężyny do `target`. dt ≤ 0: bez zmian; dt albo stan nieskończony: skok do celu.
export function stepSpring(s, target, omega, zeta, dt) {
  if (!Number.isFinite(target)) target = Number.isFinite(s.x) ? s.x : 0;
  if (!Number.isFinite(s.x) || !Number.isFinite(s.v)) return snapSpring(s, target);
  if (dt === 0 || dt < 0) return s.x;
  if (!Number.isFinite(dt) || !(omega > 0)) return snapSpring(s, target);
  const y = s.x - target, v = s.v;
  let y1, v1;
  if (zeta < 1) {
    const z = zeta > 0 ? zeta : 0;
    const wd = omega * Math.sqrt(1 - z * z);
    const e = Math.exp(-z * omega * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt);
    const b = (v + z * omega * y) / wd;
    y1 = e * (y * c + b * sn);
    v1 = e * ((wd * b - z * omega * y) * c - (z * omega * b + wd * y) * sn);
  } else {
    const e = Math.exp(-omega * dt), c2 = v + omega * y;
    y1 = (y + c2 * dt) * e;
    v1 = (v - omega * c2 * dt) * e;
  }
  if (!Number.isFinite(y1) || !Number.isFinite(v1)) return snapSpring(s, target);
  s.x = target + y1;
  s.v = v1;
  return s.x;
}
