// Obiektyw „rybie oko”: odwzorowanie stereograficzne nałożone na zwykły (prostoliniowy) obraz sceny.
// Czysta matematyka, bez three.js. Współrzędne ekranu: środek (0, 0), góra/dół = ±1, lewo/prawo = ±aspect.
// Narożnik ekranu trafia dokładnie w narożnik obrazu źródłowego, więc przejście nigdy nie sięga poza kadr.

const RAD = Math.PI / 180;

// diagDeg: połowa kąta widzenia po przekątnej ekranu (stopnie, < 90).
export function lensParams(aspect, diagDeg) {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const tD = Math.min(85, Math.max(1, diagDeg)) * RAD;
  const rD = Math.hypot(a, 1);
  const kOut = Math.tan(tD / 2) / rD;     // t = r·kOut = tan(θ/2)
  const tanSrc = Math.tan(tD) / rD;       // tangens połowy pionowego kąta obrazu źródłowego
  return {
    kOut, tanSrc, rD,
    fov: 2 * Math.atan(tanSrc) / RAD,     // pionowy kąt kamery, którą rysowana jest scena
    centerScale: 2 * kOut / tanSrc,       // < 1: środek kadru jest powiększany 1/centerScale razy
  };
}

// Promień w obrazie źródłowym dla promienia r na ekranie (te same jednostki: pół wysokości = 1).
export function lensSourceRadius(r, p) {
  const t = r * p.kOut;
  return 2 * t / ((1 - t * t) * p.tanSrc);
}

// Odwrotność: punkt obrazu źródłowego (NDC kamery sceny, −1..1 w obu osiach) → punkt ekranu po obiektywie (NDC).
// Do podpisów i innych elementów DOM, które mają stać nad punktem świata widzianym przez obiektyw.
export function lensScreenFromSource(nx, ny, aspect, p, out = {}) {
  const rs = Math.hypot(nx * aspect, ny);
  if (!(rs > 1e-9)) { out.x = nx; out.y = ny; return out; }
  const tan = rs * p.tanSrc;                       // tangens kąta od osi
  const t = tan / (1 + Math.sqrt(1 + tan * tan));  // tan(θ/2)
  const k = t / p.kOut / rs;
  out.x = nx * k; out.y = ny * k;
  return out;
}

// Kąt od osi obiektywu (stopnie) widziany w promieniu r na ekranie.
export function lensAngleDeg(r, p) {
  return 2 * Math.atan(r * p.kOut) / RAD;
}

// Nadpróbkowanie bufora, które oddaje środkowi kadru ostrość: mnożnik pixelRatio, ograniczony z góry
// (koszt wypełnienia) i przez łączny limit pixelRatio.
export function lensSupersample(pixelRatio, centerScale, { max = 1.4, maxRatio = 2.5 } = {}) {
  const pr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const want = Math.min(max, 1 / Math.max(0.1, centerScale));
  return Math.max(1, Math.min(want, maxRatio / pr));
}
