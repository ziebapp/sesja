// Trzy wirtualne kamery ujęcia, jak w filmie deskorolkowym. Czysta geometria: świat tylko przez
// world.raycast i world.probeGround, bez three.js.
//  side   — filmer stoi 9–14 m z boku przeszkody, długi obiektyw (ok. 28°), panorama za riderem;
//  low    — kamera na ziemi tuż za miejscem lądowania, patrzy w górę przez mocne rybie oko, lekko drży w ręce;
//  follow — filmer jedzie obok ridera: 2,5 m z boku, 0,6 m nad ziemią, delikatny obiektyw.
// Każde położenie jest sprawdzane: podłoże pod kamerą, odstęp od ścian, widoczność ridera z co najmniej
// MIN_VIS próbek toru (inaczej druga strona, potem wyżej, potem bliżej).
import { samplePos } from './recorder.js';

export const MIN_VIS = 0.8;
export const SIDE = {
  dists: [11.5, 14, 9], height: 1.2, raised: [2.2, 3.4, 5], near: [7, 5.5, 4, 3], fov: 28,
  chest: 0.9, headroom: 2.3, lag: 0.06, followY: 0.65, fovMax: 62,
};
export const LOW = {
  ahead: [1.6, 2.0, 1.2, 2.6, 0.8], lat: [0.7, -0.7, 1.1, -1.1, 0.35, -0.35], height: 0.25, look: 0.85,
  wobblePos: 0.012, wobbleAim: 0.05, maxStep: 1.0,
};
export const FOLLOW = { side: 2.5, height: 0.6, back: 0.5, tau: 0.22, tauY: 0.35, tauDir: 0.4, step: 1 / 30, min: 0.9, look: 0.75, gap: 0.35, rate: 2.5 };
const CLEAR = 0.3;       // m: wolne miejsce wokół kamery
const FOOT = [[0, 0], [0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]];   // m: punkty sondy podłoża pod kamerą jadącą
const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0.7, 0, 0.7], [-0.7, 0, 0.7], [0.7, 0, -0.7], [-0.7, 0, -0.7], [0, 1, 0]];

const g = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
const hit = (world, ox, oy, oz, dx, dy, dz, len) => {
  const h = world.raycast ? world.raycast(ox, oy, oz, dx, dy, dz, len) : null;
  return h != null && Number.isFinite(h) ? h : null;
};

// Drzewa nie należą do siatki kolizji, a zasłaniają obraz: świat dla kamer dostaje ich pnie (walec) i korony
// (elipsoida) jako przeszkody promienia. trees: [{ p: [x, z], h, crownR }] z mapy; liczą się te do `radius` m
// od (cx, cz). Drzewo stoi na polu wysokości terenu (world.terrainY; na mapie płaskiej y = 0), tak rysuje je build.js.
export const TREE = { trunk: 0.1, trunkMin: 0.18, trunkTop: 0.5, crownY: 0.66, crownRy: 0.4, crownR: 1.15, post: 0.14, postNear: 2.5 };
export function withTrees(world, trees, cx, cz, radius = 45, lamps = null) {
  const close = t => t && Array.isArray(t.p) && Math.hypot(t.p[0] - cx, t.p[1] - cz) <= radius + (t.crownR || 0);
  // latarnia: sam słup (bez korony), cienki, ale tuż przed obiektywem zasłania pół kadru
  const baseY = p => (world.terrainY ? world.terrainY(p[0], p[1]) : 0);
  const near = [...(trees || []).filter(close).map(t => ({ p: t.p, h: t.h, crownR: t.crownR, y0: baseY(t.p) })),
    ...(lamps || []).filter(close).map(l => ({ p: l.p, h: l.h || 5, post: true, y0: baseY(l.p) }))];
  if (!near.length) return world;
  const treeHit = (ox, oyW, oz, dx, dy, dz, len) => {
    let best = Infinity;
    for (const t of near) {
      const px = ox - t.p[0], pz = oz - t.p[1], oy = oyW - t.y0;   // wysokości liczone od stopy drzewa
      if (t.post) {
        const a2 = dx * dx + dz * dz, c2 = px * px + pz * pz - TREE.post * TREE.post;
        if (a2 > 1e-9 && c2 < len * len) {
          const b2 = px * dx + pz * dz, d2 = b2 * b2 - a2 * c2;
          if (d2 >= 0) { const u = c2 <= 0 ? 0 : (-b2 - Math.sqrt(d2)) / a2, y = oy + dy * u; if (u >= 0 && u < best && y >= 0 && y <= t.h) best = u; }
        }
        continue;
      }
      const R = (t.crownR || 2) * TREE.crownR;
      // szybkie odrzucenie: odcinek daleko od osi drzewa
      const along = Math.max(0, Math.min(len, -(px * dx + pz * dz)));
      if (Math.hypot(px + dx * along, pz + dz * along) > R + 0.01 && (dx * dx + dz * dz > 1e-6 || Math.hypot(px, pz) > R)) continue;
      // korona: elipsoida → kula po przeskalowaniu y
      const k = R / (t.h * TREE.crownRy), py = (oy - t.h * TREE.crownY) * k, ey = dy * k;
      const A = dx * dx + ey * ey + dz * dz, B = px * dx + py * ey + pz * dz, C = px * px + py * py + pz * pz - R * R;
      if (C <= 0) return 0;                               // początek w koronie
      const D = B * B - A * C;
      if (D >= 0 && A > 1e-12) { const u = (-B - Math.sqrt(D)) / A; if (u >= 0 && u < best) best = u; }
      // pień: walec od ziemi do połowy wysokości
      const r = Math.max(TREE.trunkMin, (t.crownR || 2) * TREE.trunk), a2 = dx * dx + dz * dz;
      if (a2 > 1e-9) {
        const b2 = px * dx + pz * dz, c2 = px * px + pz * pz - r * r, d2 = b2 * b2 - a2 * c2;
        if (d2 >= 0) { const u = c2 <= 0 ? 0 : (-b2 - Math.sqrt(d2)) / a2, y = oy + dy * u; if (u >= 0 && u < best && y >= 0 && y <= t.h * TREE.trunkTop) best = u; }
      }
    }
    return best;
  };
  return {
    probeGround: (...a) => world.probeGround(...a),
    terrainY: world.terrainY, hilly: world.hilly,
    // kamera pod koroną albo tuż przy pniu miałaby liście i pień w kadrze
    nearTree: (x, z) => near.some(t => Math.hypot(t.p[0] - x, t.p[1] - z) < (t.post ? TREE.postNear : (t.crownR || 2) * TREE.crownR + 0.5)),
    raycast(ox, oy, oz, dx, dy, dz, maxDist) {
      const l = Math.hypot(dx, dy, dz);
      if (!(l > 1e-9) || !(maxDist > 0)) return null;
      const h = world.raycast(ox, oy, oz, dx, dy, dz, maxDist);
      const t = treeHit(ox, oy, oz, dx / l, dy / l, dz / l, maxDist);
      const best = Math.min(h != null && Number.isFinite(h) ? h : Infinity, t);
      return best <= maxDist ? best : null;
    },
  };
}

// Wysokość podłoża pod (x, z) w oknie wokół yRef: najwyższa powierzchnia do `up` nad i `down` pod; null: brak.
export function groundAt(world, x, yRef, z, up = 1.5, down = 6) {
  return world.probeGround(x, yRef, z, up, down, g) ? g.y : null;
}

// Czy punkt (px, py, pz) widać z kamery (cx, cy, cz).
export function sees(world, cx, cy, cz, px, py, pz) {
  const dx = cx - px, dy = cy - py, dz = cz - pz, l = Math.hypot(dx, dy, dz);
  return l < 0.15 || hit(world, px, py, pz, dx, dy, dz, l - 0.08) === null;
}

// Ułamek punktów toru (na wysokości `lift` nad deską) widocznych z kamery.
export function visibility(world, cam, pts, lift = SIDE.chest) {
  if (!pts.length) return 0;
  let n = 0;
  for (const p of pts) if (sees(world, cam.x, cam.y, cam.z, p.x, p.y + lift, p.z)) n++;
  return n / pts.length;
}

// Kamera nie siedzi w geometrii: wokół niej jest CLEAR wolnego miejsca.
export function isClear(world, x, y, z, r = CLEAR) {
  for (const d of DIRS) if (hit(world, x, y, z, d[0], d[1], d[2], r) !== null) return false;
  return true;
}

// Czy nad punktem jest strop (wnętrze budynku, podcień): takie miejsce przegrywa z otwartym.
export function roofed(world, x, y, z) { return hit(world, x, y, z, 0, 1, 0, 60) !== null; }
const score = (world, cam) => cam.vis - (roofed(world, cam.x, cam.y, cam.z) ? 0.5 : 0);

// Tor ridera z wycinka: punkty co `step` sekund z przedziału [a, b].
export function pathPoints(seg, a, b, step = 1 / 30) {
  const out = [], lo = Math.max(a, seg.t0), hi = Math.min(b, seg.t1);
  const n = Math.max(1, Math.ceil((hi - lo) / step));
  for (let i = 0; i <= n; i++) {
    const t = lo + (hi - lo) * i / n;
    out.push(samplePos(seg, t, { t }));
  }
  return out;
}

// Lot momentu albo — gdy go nie ma (ujęcie na życzenie bez skoku) — zastępczy odcinek jazdy.
export function flightOf(m) {
  const seg = m.seg;
  if (Number.isFinite(m.t0) && Number.isFinite(m.landT) && m.from && m.to) {
    let dir = m.dir;
    if (!dir || !(Math.hypot(dir.x, dir.z) > 0.5)) dir = { x: 0, z: 1 };
    return { real: true, t0: m.t0, landT: m.landT, apexT: m.apexT ?? (m.t0 + m.landT) / 2, from: m.from, to: m.to, dir, apexY: m.apexY ?? Math.max(m.from.y, m.to.y) };
  }
  const len = seg.t1 - seg.t0, t0 = seg.t0 + len * 0.45, landT = seg.t0 + len * 0.8;
  const from = samplePos(seg, t0, {}), to = samplePos(seg, landT, {});
  let dx = to.x - from.x, dz = to.z - from.z;
  const l = Math.hypot(dx, dz);
  if (l < 0.2) { dx = 0; dz = 1; } else { dx /= l; dz /= l; }
  return { real: false, t0, landT, apexT: (t0 + landT) / 2, from, to, dir: { x: dx, z: dz }, apexY: Math.max(from.y, to.y) };
}

function chooseSide(world, f, pts, sun) {
  const fx = (f.from.x + f.to.x) / 2, fy = (f.from.y + f.to.y) / 2, fz = (f.from.z + f.to.z) / 2;
  const nx = f.dir.z, nz = -f.dir.x;                  // w prawo od kierunku lotu
  // najpierw strona, z której słońce świeci na ridera (kamera ma je za plecami)
  const first = sun && nx * sun.x + nz * sun.z < 0 ? -1 : 1;
  const tries = [];
  for (const d of SIDE.dists) for (const s of [first, -first]) tries.push([d, s, SIDE.height]);
  for (const h of SIDE.raised) for (const d of [SIDE.dists[0], SIDE.dists[2]]) for (const s of [first, -first]) tries.push([d, s, h]);
  for (const d of SIDE.near) for (const h of [SIDE.height, SIDE.raised[0]]) for (const s of [first, -first]) tries.push([d, s, h]);
  let best = null;
  for (const [dist, s, h] of tries) {
    const x = fx + nx * s * dist, z = fz + nz * s * dist;
    const gy = groundAt(world, x, fy + 0.5, z, 2.5, 8);
    if (gy === null) continue;
    const cam = { x, y: gy + h, z, dist, side: s, lift: h, vis: 0, ok: false };
    if (!isClear(world, x, cam.y, z) || (world.nearTree && world.nearTree(x, z))) continue;
    // długi obiektyw: czysto ma być od deski po miejsce nad głową (gałąź w górze kadru też przeszkadza)
    cam.vis = Math.min(visibility(world, cam, pts), visibility(world, cam, pts, SIDE.headroom));
    if (cam.vis >= MIN_VIS) { cam.ok = true; best = cam; break; }
    cam.score = score(world, cam);
    if (!best || cam.score > best.score) best = cam;
  }
  if (!best) best = { x: fx + nx * first * 4, y: fy + SIDE.height, z: fz + nz * first * 4, dist: 4, side: first, lift: SIDE.height, vis: 0, ok: false };
  // bliżej niż 9 m (wąska ulica) kąt rośnie tak, żeby kadr obejmował tyle samo co z 11,5 m
  const half = SIDE.dists[0] * Math.tan(SIDE.fov * Math.PI / 360);
  best.fov = best.dist >= SIDE.dists[2] ? SIDE.fov : Math.min(SIDE.fovMax, 2 * Math.atan(half / best.dist) * 180 / Math.PI);
  return best;
}

function chooseLow(world, f, pts) {
  const L = f.to, nx = f.dir.z, nz = -f.dir.x;
  const spots = [];
  for (const a of LOW.ahead) for (const l of LOW.lat) spots.push([L.x + f.dir.x * a + nx * l, L.z + f.dir.z * a + nz * l]);
  // zapas: pod środkiem lotu (z dołu przerwy) i z boku miejsca wybicia
  const mx = (f.from.x + f.to.x) / 2, mz = (f.from.z + f.to.z) / 2;
  for (const l of [1.0, -1.0, 1.8, -1.8]) spots.push([mx + nx * l, mz + nz * l]);
  for (const l of [1.4, -1.4]) spots.push([L.x + nx * l, L.z + nz * l]);
  // wysoka przeszkoda tuż przed lądowaniem (rampa) zasłania lot: dalej od niej
  for (const a of [3.4, 4.6, 6]) for (const l of [0.9, -0.9]) spots.push([L.x + f.dir.x * a + nx * l, L.z + f.dir.z * a + nz * l]);
  let best = null;
  for (const [x, z] of spots) {
    const gy = groundAt(world, x, L.y + 0.4, z, 0.6, 3);
    if (gy === null || Math.abs(gy - L.y) > LOW.maxStep) continue;
    const cam = { x, y: gy + LOW.height, z, vis: 0, ok: false };
    if (!isClear(world, x, cam.y, z, 0.2)) continue;
    cam.vis = visibility(world, cam, pts);
    if (cam.vis >= MIN_VIS) { cam.ok = true; best = cam; break; }
    cam.score = score(world, cam);
    if (!best || cam.score > best.score) best = cam;
  }
  return best || { x: L.x + f.dir.x * LOW.ahead[0] + nx * LOW.lat[0], y: L.y + LOW.height, z: L.z + f.dir.z * LOW.ahead[0] + nz * LOW.lat[0], vis: 0, ok: false };
}

// Tor kamery jadącej obok: [t, x, y, z] co FOLLOW.step; sideSign: +1 po prawej od kierunku jazdy.
export function followPath(world, pts, sideSign, dir0) {
  const n = pts.length, path = new Float32Array(n * 4);
  let dx = dir0.x, dz = dir0.z, cx = 0, cy = 0, cz = 0, seen = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 2)], b = pts[Math.min(n - 1, i + 2)];
    const dt = i ? Math.max(1e-3, p.t - pts[i - 1].t) : 0;
    const vx = b.x - a.x, vz = b.z - a.z, vl = Math.hypot(vx, vz), span = Math.max(1e-3, b.t - a.t);
    if (vl / span > 0.6) {
      const k = i ? 1 - Math.exp(-dt / FOLLOW.tauDir) : 1;
      dx += (vx / vl - dx) * k; dz += (vz / vl - dz) * k;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    }
    const chest = p.y + FOLLOW.look;
    let wx = p.x + dz * sideSign * FOLLOW.side - dx * FOLLOW.back, wz = p.z - dx * sideSign * FOLLOW.side - dz * FOLLOW.back;
    const base = Math.min(p.y, Number.isFinite(p.groundY) ? p.groundY : p.y);
    const gy = groundAt(world, wx, base + 0.3, wz, 1.0, 4);
    let wy = (gy === null ? base : gy) + FOLLOW.height;
    // ściana między riderem a kamerą: kamera podjeżdża bliżej
    const ex = wx - p.x, ey = wy - chest, ez = wz - p.z, el = Math.hypot(ex, ey, ez);
    const h = hit(world, p.x, chest, p.z, ex, ey, ez, el + FOLLOW.gap);
    let pulled = false;
    if (h !== null) {
      const k = Math.max(FOLLOW.min, h - FOLLOW.gap) / el;
      wx = p.x + ex * k; wy = chest + ey * k; wz = p.z + ez * k;
      pulled = true;
    }
    if (i === 0) { cx = wx; cy = wy; cz = wz; }
    else {
      const k = 1 - Math.exp(-dt / FOLLOW.tau), ky = 1 - Math.exp(-dt / FOLLOW.tauY);
      cx += (wx - cx) * k; cz += (wz - cz) * k; cy += (wy - cy) * ky;
    }
    // wygładzony tor nie może wejść w ścianę ani pod podłoże
    if (!sees(world, cx, cy, cz, p.x, chest, p.z) || (pulled && !isClear(world, cx, cy, cz, 0.2))) { cx = wx; cy = wy; cz = wz; }
    // podłoże pod kamerą i tuż obok niej (FOLLOW.foot): tor biegnący wzdłuż krawędzi podestu albo murka na stoku
    // nie może ocierać się o jego wierzch
    for (const [ox, oz] of FOOT) {
      const under = groundAt(world, cx + ox, cy + 0.2, cz + oz, 0.3, 3);
      if (under !== null && cy < under + 0.25) cy = under + 0.25;
    }
    if (sees(world, cx, cy, cz, p.x, chest, p.z)) seen++;
    path[i * 4] = p.t; path[i * 4 + 1] = cx; path[i * 4 + 2] = cy; path[i * 4 + 3] = cz;
  }
  // próg na torze kamery (podest, murek): kamera wznosi się przed nim i opada za nim, zamiast przejść przez naroże
  for (let i = 1; i < n; i++) path[i * 4 + 2] = Math.max(path[i * 4 + 2], path[i * 4 - 2] - FOLLOW.rate * (path[i * 4] - path[i * 4 - 4]));
  for (let i = n - 2; i >= 0; i--) path[i * 4 + 2] = Math.max(path[i * 4 + 2], path[i * 4 + 6] - FOLLOW.rate * (path[i * 4 + 4] - path[i * 4]));
  return { path, n, side: sideSign, vis: n ? seen / n : 0 };
}

// Plan trzech kamer dla momentu `m` (z wycinkiem m.seg). sun: kierunek do słońca { x, z } (opcjonalnie).
export function planShots(world, m, { sun = null, trees = null, lamps = null } = {}) {
  const seg = m.seg, f = flightOf(m);
  if (trees || lamps) world = withTrees(world, trees, (f.from.x + f.to.x) / 2, (f.from.z + f.to.z) / 2, 45, lamps);
  const pts = pathPoints(seg, f.t0 - 0.6, f.landT + 0.4);
  const side = chooseSide(world, f, pts, sun);
  const low = chooseLow(world, f, pathPoints(seg, f.t0 - 0.1, f.landT + 0.1));
  const all = pathPoints(seg, seg.t0, seg.t1, FOLLOW.step);
  const first = all[0], last = all[all.length - 1];
  let d0 = { x: last.x - first.x, z: last.z - first.z };
  const l0 = Math.hypot(d0.x, d0.z);
  d0 = l0 > 0.5 ? { x: d0.x / l0, z: d0.z / l0 } : f.dir;
  // jadący filmer trzyma się tej strony, po której stoi kamera z boku, chyba że druga widzi wyraźnie więcej
  const want = (f.dir.z * d0.x - f.dir.x * d0.z) >= -0.5 ? side.side : -side.side;
  let follow = followPath(world, all, want, d0);
  if (follow.vis < MIN_VIS) {
    const other = followPath(world, all, -want, d0);
    if (other.vis > follow.vis + 0.05) follow = other;
  }
  return {
    flight: f,
    focus: { x: (f.from.x + f.to.x) / 2, y: (f.from.y + f.to.y) / 2, z: (f.from.z + f.to.z) / 2 },
    side, low, follow,
  };
}

const P = { x: 0, y: 0, z: 0, groundY: 0, mode: '', speed: 0 };

// Kamera ujęcia w chwili t nagrania → out { px, py, pz, tx, ty, tz, fov }. fov: pionowy kąt bez obiektywu
// (ujęcia z obiektywem biorą kąt z trybu kamery gry). aspect: szerokość / wysokość ekranu.
export function cameraAt(plan, shot, t, seg, aspect, out) {
  if (shot === 'side') {
    const c = plan.side;
    samplePos(seg, Math.max(seg.t0, t - SIDE.lag), P);
    out.px = c.x; out.py = c.y; out.pz = c.z;
    out.tx = P.x; out.tz = P.z;
    out.ty = P.y * SIDE.followY + plan.focus.y * (1 - SIDE.followY) + SIDE.chest;
    // pion: obiektyw łapie węższy pas w poziomie, więc kąt pionowy rośnie (rider zostaje czytelny)
    out.fov = aspect >= 1 ? c.fov : Math.min(SIDE.fovMax, 2 * Math.atan(Math.tan(c.fov * Math.PI / 360) / aspect * 0.8) * 180 / Math.PI);
    return out;
  }
  samplePos(seg, t, P);
  if (shot === 'low') {
    const c = plan.low, w = LOW.wobblePos, a = LOW.wobbleAim;
    out.px = c.x + w * Math.sin(t * 7.3); out.py = c.y + w * 0.6 * Math.sin(t * 9.1 + 1); out.pz = c.z + w * Math.sin(t * 6.1 + 2);
    out.tx = P.x + a * Math.sin(t * 5.3 + 0.5); out.ty = P.y + LOW.look + a * Math.sin(t * 4.1 + 2.1); out.tz = P.z + a * Math.sin(t * 4.7 + 4);
    out.fov = 100;
    return out;
  }
  const F = plan.follow, d = F.path;
  let lo = 0, hi = F.n - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (d[mid * 4] <= t) lo = mid; else hi = mid - 1; }
  const o = lo * 4, q = Math.min(F.n - 1, lo + 1) * 4;
  const k = d[q] > d[o] ? Math.min(1, Math.max(0, (t - d[o]) / (d[q] - d[o]))) : 0;
  out.px = d[o + 1] + (d[q + 1] - d[o + 1]) * k; out.py = d[o + 2] + (d[q + 2] - d[o + 2]) * k; out.pz = d[o + 3] + (d[q + 3] - d[o + 3]) * k;
  out.tx = P.x; out.ty = P.y + FOLLOW.look; out.tz = P.z;
  out.fov = 76;
  return out;
}

// Nieruchoma kamera do zdjęcia sekwencyjnego: stoi tam, gdzie kamera z boku, i obejmuje cały lot.
export function sequenceCamera(plan, aspect, out) {
  const c = plan.side, f = plan.flight;
  const top = Math.max(f.apexY, f.from.y, f.to.y) + 1.9, bottom = Math.min(f.from.y, f.to.y) - 0.5;
  const cy = (top + bottom) / 2;
  const span = Math.hypot(f.to.x - f.from.x, f.to.z - f.from.z) / 2 + 1.6;
  const dist = Math.max(1, Math.hypot(c.x - plan.focus.x, c.z - plan.focus.z));
  const vH = Math.atan(span / dist), vV = Math.atan((top - bottom) / 2 / dist);
  const half = Math.max(vV, Math.atan(Math.tan(vH) / aspect), SIDE.fov * Math.PI / 360 * 0.6);
  out.px = c.x; out.py = c.y; out.pz = c.z;
  out.tx = plan.focus.x; out.ty = cy; out.tz = plan.focus.z;
  out.fov = Math.min(80, 2 * half * 180 / Math.PI * 1.08);
  return out;
}
