// Miejsce, w którym rider wstaje po glebie: wolne, płaskie podłoże do jazdy obok przeszkody, nie na niej.
// Czysta logika na zapytaniach świata (probeGround, sweepBody, opcjonalnie raycast); liczby z P.standUp.
import { RIDE_CLASS, RideClass } from '../vehicles/params.js';

const EPS = 1e-9;
const KIND_GROUND = 0;         // atrybut `kind` siatki kolizji: 0 = podłoże; atrapy świata go nie podają
const RAY_HEIGHTS = [0.06, 0.5, 1.2];   // m nad podłożem: obwód koła clear sprawdzany jak bryła w sweepBody
const SIGHT = 1.0;             // m nad stopami: wysokość linii między miejscem gleby a miejscem wstawania

const g = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0, kind: 0 };
const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };

const rideable = (surface) => {
  const c = RIDE_CLASS[surface];
  return c === RideClass.CONCRETE || c === RideClass.OSB;
};

const wet = (surface) => RIDE_CLASS[surface] === RideClass.WATER;

// Pole wysokości terenu pod punktem (świat z terenem); na mapie płaskiej i w atrapach świata 0.
// Poziomy porównuje się ponad nie: stok jest „płaski”, krawężnik, klin i wierzch przeszkody nie.
const baseOf = (world, x, z) => (world.hilly && world.terrainY ? world.terrainY(x, z) : 0);

// Najwyższe podłoże pod (x, z) w oknie wokół poziomu najazdu; false, gdy to wierzch obiektu albo budynku.
function groundAt(world, S, x, z, levelY) {
  g.kind = KIND_GROUND;
  if (!world.probeGround(x, levelY + S.headroom, z, 0, S.headroom + S.drop, g)) return false;
  return (g.kind ?? KIND_GROUND) === KIND_GROUND;
}

// Czy w (x, z) da się stanąć: płaskie podłoże nie wyżej niż poziom najazdu (+ riseTol), w kole clear ten sam
// poziom bez wody i żadnej przeszkody wyższej niż próg rollUp. anySurface: także trawa (gdy wokół nie ma
// nawierzchni do jazdy); woda i schody nigdy. Wynik: wysokość podłoża albo null.
// refBase: pole wysokości terenu w miejscu, do którego odnosi się levelY (domyślnie: w samym punkcie).
export function standableAt(world, P, x, z, levelY, anySurface = false, refBase = null) {
  const S = P.standUp, C = P.collide;
  const hilly = !!world.hilly, base = baseOf(world, x, z);
  // poziom najazdu przeniesiony po stoku do tego punktu
  const level = levelY + (refBase === null ? 0 : base - refBase);
  const minNy = hilly ? S.hillNy : S.minNy, levelTol = S.levelTol + (hilly ? S.meshTol : 0), riseTol = hilly ? S.hillRise : S.riseTol;
  if (!groundAt(world, S, x, z, level)) return null;
  const y = g.y;
  if (y > level + riseTol + EPS || g.ny < minNy) return null;
  if (anySurface ? wet(g.surface) || RIDE_CLASS[g.surface] === RideClass.STAIRS : !rideable(g.surface)) return null;
  const n = S.dirs;
  // podłoże w kole: na brzegu gęsto (2·dirs), w 3/4 promienia w kierunkach pośrednich, w połowie co drugi —
  // narożnik niskiego najazdu rampy albo wody nie wchodzi wtedy w koło głębiej niż na kilka centymetrów
  for (const [rad, count, shift] of [[S.clear, 2 * n, 0], [S.clear * 0.75, n, 0.5], [S.clear / 2, n / 2, 0]]) {
    for (let i = 0; i < count; i++) {
      const a = 2 * Math.PI * (i + shift) / count;
      const px = x + Math.sin(a) * rad, pz = z + Math.cos(a) * rad, db = baseOf(world, px, pz) - base;
      if (!groundAt(world, S, px, pz, level + db)) return null;
      if (Math.abs(g.y - db - y) > levelTol + EPS || g.ny < minNy || wet(g.surface)) return null;
    }
  }
  // teren: promienie poziome wbijają się w stok, zanim dojdą do przeszkody, a obwód po płaszczyźnie y leży
  // pod ziemią od strony wzniesienia. Tu promienie idą wzdłuż podłoża: od środka do brzegu koła i po obwodzie,
  // na wysokościach RAY_HEIGHTS nad podłożem swoich końców.
  if (hilly && world.raycast) {
    const R = S.clear / Math.cos(Math.PI / n), ring = [];
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * (i + 0.5) / n, px = x + Math.sin(a) * R, pz = z + Math.cos(a) * R;
      if (!groundAt(world, S, px, pz, level + baseOf(world, px, pz) - base)) return null;
      ring.push([px, g.y, pz]);
    }
    for (let i = 0; i < n; i++) {
      const p = ring[i], q = ring[(i + 1) % n];
      for (const h of RAY_HEIGHTS) {
        if (world.raycast(x, y + h, z, p[0] - x, p[1] - y, p[2] - z, Math.hypot(p[0] - x, p[1] - y, p[2] - z)) !== null) return null;
        if (world.raycast(p[0], p[1] + h, p[2], q[0] - p[0], q[1] - p[1], q[2] - p[2], Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])) !== null) return null;
      }
    }
    // pnie, latarnie i granica domeny: krótkie przesunięcia bryły (te nie zależą od stoku)
    const reach = Math.max(EPS, S.clear - C.radius);
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n;
      if (world.sweepBody(x, y, z, x + Math.sin(a) * reach, z + Math.cos(a) * reach, C.radius, C.height, hit)
          && hit.stepHeight === Infinity) return null;
    }
    return y;
  }
  // przeszkody: promienie od środka (bryła ridera, także pnie, latarnie i granica domeny)…
  const reach = Math.max(EPS, S.clear - C.radius);
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n;
    if (world.sweepBody(x, y, z, x + Math.sin(a) * reach, z + Math.cos(a) * reach, C.radius, C.height, hit)
        && hit.stepHeight > C.rollUp + EPS) return null;
  }
  // …i obwód koła (wielokąt opisany): przeszkoda wchodząca w koło między promieniami musi przeciąć obwód
  if (world.raycast) {
    const R = S.clear / Math.cos(Math.PI / n), side = 2 * R * Math.sin(Math.PI / n);
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * (i + 0.5) / n, b = 2 * Math.PI * (i + 1.5) / n;
      const ax = x + Math.sin(a) * R, az = z + Math.cos(a) * R;
      const dx = x + Math.sin(b) * R - ax, dz = z + Math.cos(b) * R - az;
      for (const h of RAY_HEIGHTS) if (world.raycast(ax, y + h, az, dx, 0, dz, side) !== null) return null;
    }
  }
  return y;
}

// Wybór miejsca wstawania. at: { x, y, z } — gdzie rider leży; (dirX, dirZ) — kierunek jazdy przed glebą;
// levelY — poziom podłoża, po którym jechał (zjechany z wierzchu murka staje na ziemi obok).
// Kolejność: miejsce, w którym leży; potem punkty na pierścieniach co ringStep do maxDist, od najtańszego:
// koszt = odległość × (1 + sideBias·(1 − cos kąta od kierunku „za riderem”)), więc najpierw strona, z której
// przyjechał. Najpierw miejsca na poziomie najazdu (± riseTol), dopiero potem niższe; najpierw nawierzchnia do
// jazdy, a gdy w zasięgu jej nie ma — trawa. Deterministyczne.
// Wypełnia out { x, y, z, dist } i zwraca true; false, gdy w zasięgu nie ma wolnego miejsca.
export function chooseStandPoint(world, P, at, dirX, dirZ, levelY, out) {
  const S = P.standUp;
  const dl = Math.hypot(dirX, dirZ);
  const bx = dl > EPS ? -dirX / dl : 0, bz = dl > EPS ? -dirZ / dl : -1;      // „za riderem”
  const back = Math.atan2(bx, bz);
  const hilly = !!world.hilly, refBase = baseOf(world, at.x, at.z), riseTol = hilly ? S.hillRise : S.riseTol;
  const cands = [{ x: at.x, z: at.z, dist: 0, cost: 0, off: 0, order: 0 }];
  const rings = Math.floor(S.maxDist / S.ringStep + EPS);
  for (let k = 1; k <= rings; k++) {
    const d = k * S.ringStep;
    for (let i = 0; i < S.dirs; i++) {
      // 0, +1, −1, +2, −2, … kroków od kierunku „za riderem”
      const stepI = i === 0 ? 0 : (i % 2 ? (i + 1) / 2 : -i / 2);
      const off = 2 * Math.PI * stepI / S.dirs, a = back + off;
      cands.push({ x: at.x + Math.sin(a) * d, z: at.z + Math.cos(a) * d, dist: d,
        cost: d * (1 + S.sideBias * (1 - Math.cos(off))), off: Math.abs(off), order: cands.length });
    }
  }
  cands.sort((p, q) => p.cost - q.cost || p.off - q.off || p.order - q.order);
  // najpierw nawierzchnia do jazdy; gdy wokół jej nie ma (murek w trawie), lepsza trawa obok niż wierzch przeszkody
  for (const anySurface of [false, true]) {
    let lower = null;
    for (const c of cands) {
      const y = standableAt(world, P, c.x, c.z, levelY, anySurface, refBase);
      if (y === null) continue;
      // ściana albo budynek między miejscem gleby a kandydatem: tam rider nie wstaje
      if (c.dist > 0 && world.raycast) {
        const dx = c.x - at.x, dy = y - at.y, dz = c.z - at.z;
        if (world.raycast(at.x, at.y + SIGHT, at.z, dx, dy, dz, Math.hypot(dx, dy, dz)) !== null) continue;
      }
      if (y >= levelY + baseOf(world, c.x, c.z) - refBase - riseTol - EPS) { out.x = c.x; out.y = y; out.z = c.z; out.dist = c.dist; return true; }
      if (!lower) lower = { x: c.x, y, z: c.z, dist: c.dist };
    }
    if (lower) { out.x = lower.x; out.y = lower.y; out.z = lower.z; out.dist = lower.dist; return true; }
  }
  return false;
}
