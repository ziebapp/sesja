// Demo: jedna miejscówka i analityczny świat dla fizyki. Czysty JS, bez three.js i API przeglądarki.
// Interfejs świata jak w „Wspólne interfejsy” planu i w test/helpers/world-stubs.js.
import { Surface } from '../src/vehicles/params.js';
import { grindEdgesFor, collisionShapesFor } from '../src/map/furniture.js';
import { createEdgeIndex } from '../src/map/edge-index.js';

const EPS = 1e-9;
// Środek koła wewnątrz rzutu bryły, poniżej jej wierzchu o więcej niż INSIDE_MIN: bryła jest przeszkodą
// (zabezpieczenie po przeskokach pozycji, np. wyjściu z grinda lub kroku w powietrzu).
const INSIDE_MIN = 0.02;
// Wypychanie w górę: środek w bryle nie głębiej niż DEPEN pod wierzchem → sonda podłoża zwraca wierzch.
const DEPEN = 0.13;
// Odsunięcie punktu styku w stronę jeźdźca przy szukaniu podłoża sąsiedniej bryły.
const SUPPORT_NUDGE = 1e-4;

// ---------------------------------------------------------------- miejscówka

// Plac: podniesiony blok z kostki, krawężnik 0,12 dookoła, jeden obniżony zjazd na północnej krawędzi.
export const PLAZA = { minX: -24, minZ: -16, maxX: 24, maxZ: 16, h: 0.12 };
// Obniżony krawężnik: rampa poza placem, od asfaltu (z = 17,5) do krawędzi placu (z = 16).
export const KERB_RAMP = { x0: 13.5, x1: 16.5, zLow: 17.5, zHigh: 16 };

const Y = PLAZA.h;                         // podstawa obiektów na placu
const R90 = Math.PI / 2;
const STAIRS_PZ = 8.5;                     // z górnej krawędzi schodów (nosek najwyższego stopnia)
const BANK_DEG = 20, STAIRS_H = 5 * 0.15;
const BANK_RUN = STAIRS_H / Math.tan(BANK_DEG * Math.PI / 180);

// Obiekty w schemacie mapy: { id, cls, p:[x,z], y, rot, src, …wymiary }. Oś długa przy rot = 0 wzdłuż z.
export const SPOT_OBJECTS = [
  // rząd trzech granitowych murków 6 × 0,5 × 0,40 z przerwami 5 m, wzdłuż x na z = −8
  { id: 'murek-1', cls: 'ledge', p: [-8, -8], y: Y, rot: R90, src: 'hand', len: 6, w: 0.5, h: 0.40, mat: 1 },
  { id: 'murek-2', cls: 'ledge', p: [3, -8], y: Y, rot: R90, src: 'hand', len: 6, w: 0.5, h: 0.40, mat: 1 },
  { id: 'murek-3', cls: 'ledge', p: [14, -8], y: Y, rot: R90, src: 'hand', len: 6, w: 0.5, h: 0.40, mat: 1 },
  // manual pad 6 × 1,5 × 0,18
  { id: 'manual-pad', cls: 'ledge', p: [-5, -1], y: Y, rot: R90, src: 'hand', len: 6, w: 1.5, h: 0.18, mat: 3 },
  // dwie poręcze na linii z = 4: płaska 0,35 i wyższa 0,45
  { id: 'porecz-niska', cls: 'rail', p: [-6, 4], y: Y, rot: R90, src: 'hand', len: 5, h: 0.35 },
  { id: 'porecz-wysoka', cls: 'rail', p: [6, 4], y: Y, rot: R90, src: 'hand', len: 5, h: 0.45 },
  // ławki bez oparcia
  { id: 'lawka-1', cls: 'bench', p: [-14, 11], y: Y, rot: R90, src: 'hand', backrest: false },
  { id: 'lawka-2', cls: 'bench', p: [-8, 11], y: Y, rot: R90, src: 'hand', backrest: false },
  // okrągła donica
  { id: 'donica', cls: 'planter', p: [0, 11], y: Y, rot: 0, src: 'hand', round: true, len: 2, h: 0.5 },
  // schody: 5 stopni, szer. 6, podest 5, poręcz i policzki; schodzą w stronę −z (rot = π)
  { id: 'schody', cls: 'stairs', p: [15, STAIRS_PZ], y: Y, rot: Math.PI, src: 'hand',
    n: 5, w: 6, podium: 5, handrail: true, cheeks: true },
  // bank 20° oparty o tylną krawędź podestu: wjazd od obniżonego krawężnika na podest
  { id: 'bank', cls: 'bank', p: [15, STAIRS_PZ + 5 + BANK_RUN / 2], y: Y, rot: Math.PI, src: 'hand',
    w: 6, h: STAIRS_H, deg: BANK_DEG },
];

// Krawężnik placu jako krawędź grindowa (bez odcinka obniżonego zjazdu).
export const PLAZA_KERB = {
  id: 'plac-kraweznik', cls: 'curb', p: [0, 0], y: 0, rot: 0, src: 'hand', h: PLAZA.h, closed: false,
  pts: [KERB_RAMP.x1, PLAZA.maxZ, PLAZA.maxX, PLAZA.maxZ, PLAZA.maxX, PLAZA.minZ,
        PLAZA.minX, PLAZA.minZ, PLAZA.minX, PLAZA.maxZ, KERB_RAMP.x0, PLAZA.maxZ],
};

// Start: zachodni skraj placu, przodem (+x) do rzędu murków, 12,5 m rozbiegu.
export const SPAWN = { x: -23.5, y: PLAZA.h, z: -9.2, yaw: R90 };

// Nawierzchnia wierzchów brył według klasy obiektu.
const TOP_SURFACE = { ledge: Surface.SLABS, rail: Surface.SLABS, bench: Surface.YARD, stairs: Surface.SLABS,
                      planter: Surface.SLABS };

// ---------------------------------------------------------------- bryły

// Bryła: wypukły wielokąt w rzucie (x, z) i wysokość wierzchu w punkcie.
function boxSolid(s, surface) {
  const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0), hx = s.sx / 2, hz = s.sz / 2;
  const w = (lx, lz) => [s.cx + lx * c + lz * sn, s.cz - lx * sn + lz * c];
  const top = s.cy + s.sy / 2;
  return makeSolid([w(-hx, -hz), w(hx, -hz), w(hx, hz), w(-hx, hz)], {
    base: s.cy - s.sy / 2, nx: 0, ny: 1, nz: 0, surface,
    height: () => top,
  });
}

function rampSolid(s, surface) {
  const k = s.corners, [a, b, , d] = k;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const L = Math.hypot(n[0], n[1], n[2]);
  n = n.map(q => q / L);
  if (n[1] < 0) n = n.map(q => -q);
  return makeSolid(k.map(p => [p[0], p[2]]), {
    base: Math.min(...k.map(p => p[1])), nx: n[0], ny: n[1], nz: n[2], surface: s.surface ?? surface,
    height: (x, z) => a[1] - (n[0] * (x - a[0]) + n[2] * (z - a[2])) / n[1],
  });
}

function makeSolid(poly, o) {
  // orientacja przeciwna do ruchu wskazówek w (x, z) → normalne krawędzi na zewnątrz
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (area < 0) poly = poly.slice().reverse();
  const edges = poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez);
    // przy dodatnim polu (x, z) wnętrze jest po lewej (ex, ez) → na zewnątrz (ez, −ex)
    return { ax: p[0], az: p[1], ex: ex / len, ez: ez / len, len, nx: ez / len, nz: -ex / len };
  });
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  return { poly, edges, minX, minZ, maxX, maxZ, ...o };
}

function inside(s, x, z) {
  for (const e of s.edges) if ((x - e.ax) * e.nx + (z - e.az) * e.nz > EPS * Math.max(1, e.len)) return false;
  return true;
}

// Najbliższy punkt brzegu i odległość (ze znakiem: < 0 wewnątrz).
function closest(s, x, z, out) {
  let best = Infinity, isIn = true;
  for (const e of s.edges) {
    const px = x - e.ax, pz = z - e.az;
    if (px * e.nx + pz * e.nz > 0) isIn = false;
    const t = Math.min(e.len, Math.max(0, px * e.ex + pz * e.ez));
    const qx = e.ax + e.ex * t, qz = e.az + e.ez * t;
    const d = Math.hypot(x - qx, z - qz);
    if (d < best) { best = d; out.qx = qx; out.qz = qz; out.enx = e.nx; out.enz = e.nz; }
  }
  out.dist = isIn ? -best : best;
  return out;
}

// Pierwszy styk koła o promieniu r przesuwanego o (dx, dz) z wielokątem bryły (od zewnątrz).
function sweepSolid(s, x0, z0, dx, dz, r, out) {
  const c = closest(s, x0, z0, cl);
  if (c.dist < 0) {                                           // środek w rzucie bryły: decyduje sweepBody po wysokości
    if (dx * c.enx + dz * c.enz >= 0) return false;           // wyjazd z bryły albo jazda wzdłuż boku
    out.t = 0; out.nx = c.enx; out.nz = c.enz; out.qx = x0; out.qz = z0; out.inside = true;
    return true;
  }
  out.inside = false;
  if (c.dist <= r + 1e-7) {
    let nx = c.enx, nz = c.enz;
    if (c.dist > 1e-9) { nx = (x0 - c.qx) / c.dist; nz = (z0 - c.qz) / c.dist; }
    if (dx * nx + dz * nz >= 0) return false;                 // odjazd albo jazda wzdłuż
    out.t = 0; out.nx = nx; out.nz = nz; out.qx = c.qx; out.qz = c.qz;
    return true;
  }
  let bestT = Infinity;
  const a = dx * dx + dz * dz;
  for (const e of s.edges) {
    // bok krawędzi
    const s0 = (x0 - e.ax) * e.nx + (z0 - e.az) * e.nz;
    const ds = dx * e.nx + dz * e.nz;
    if (ds < 0 && s0 > r) {
      const t = (s0 - r) / -ds;
      if (t <= 1 && t < bestT) {
        const cx = x0 + dx * t, cz = z0 + dz * t;
        const along = (cx - e.ax) * e.ex + (cz - e.az) * e.ez;
        if (along >= 0 && along <= e.len) {
          bestT = t; out.nx = e.nx; out.nz = e.nz; out.qx = cx - e.nx * r; out.qz = cz - e.nz * r;
        }
      }
    }
    // narożnik (początek krawędzi)
    const fx = x0 - e.ax, fz = z0 - e.az;
    const b = 2 * (fx * dx + fz * dz), cc = fx * fx + fz * fz - r * r;
    const disc = b * b - 4 * a * cc;
    if (cc > 0 && disc >= 0 && a > 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t >= 0 && t <= 1 && t < bestT) {
        const cx = x0 + dx * t, cz = z0 + dz * t;
        bestT = t; out.nx = (cx - e.ax) / r; out.nz = (cz - e.az) / r; out.qx = e.ax; out.qz = e.az;
      }
    }
  }
  if (bestT === Infinity) return false;
  out.t = bestT;
  return true;
}
const cl = { qx: 0, qz: 0, enx: 0, enz: 0, dist: 0 };

// ---------------------------------------------------------------- krawędzie grindowe

// Koniec krawędzi dosunięty do wyższej bryły (nosek stopnia przy policzku schodów) jest skracany tak,
// żeby wylot z grinda za koniec zostawiał środek jeźdźca przed bryłą, a nie w niej: zderzenie
// z policzkiem łapie wtedy zwykły sweep, zamiast wylądować wewnątrz jego rzutu.
const TRIM_CLEAR = 0.22, TRIM_RISE = 0.05, TRIM_STEP = 0.01, TRIM_MIN_LEFT = 0.3;
const tcl = { qx: 0, qz: 0, enx: 0, enz: 0, dist: 0 };

function endBlocked(solids, x, y, z) {
  for (const s of solids) {
    if (x < s.minX - TRIM_CLEAR || x > s.maxX + TRIM_CLEAR || z < s.minZ - TRIM_CLEAR || z > s.maxZ + TRIM_CLEAR) continue;
    const c = closest(s, x, z, tcl);
    if (c.dist >= TRIM_CLEAR) continue;
    const top = c.dist < 0 ? s.height(x, z) : s.height(c.qx, c.qz);
    if (top > y + TRIM_RISE && s.base < y + 1.7) return true;
  }
  return false;
}

// Krawędź pokrywająca się z wcześniejszą (górna krawędź banku = tylna krawędź podestu) jest pomijana:
// inaczej nearestGrindEdge zawsze wybiera tę pierwszą, a druga tylko dubluje geometrię.
function dropDuplicateEdges(edges) {
  const key = (p, rev) => {
    const n = p.length / 3, q = [];
    for (let i = 0; i < n; i++) { const k = (rev ? n - 1 - i : i) * 3; q.push(p[k].toFixed(3), p[k + 1].toFixed(3), p[k + 2].toFixed(3)); }
    return q.join(',');
  };
  const seen = new Set();
  return edges.filter(e => {
    const a = key(e.pts, false), b = key(e.pts, true);
    if (seen.has(a) || seen.has(b)) return false;
    seen.add(a);
    return true;
  });
}

function trimEdgeEnds(e, solids) {
  if (e.closed) return e;
  const p = e.pts.slice(), n = p.length / 3;
  let changed = false;
  for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
    const a = i * 3, b = j * 3;
    const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
    const L = Math.hypot(dx, dy, dz);
    if (!(L > TRIM_MIN_LEFT)) continue;
    let d = 0;
    while (d < L - TRIM_MIN_LEFT && endBlocked(solids, p[a] + dx / L * d, p[a + 1] + dy / L * d, p[a + 2] + dz / L * d)) d += TRIM_STEP;
    if (d > 0) {
      p[a] += dx / L * d; p[a + 1] += dy / L * d; p[a + 2] += dz / L * d;
      changed = true;
    }
  }
  if (!changed) return e;
  let len = 0;
  for (let k = 0; k + 1 < n; k++) len += Math.hypot(p[k * 3 + 3] - p[k * 3], p[k * 3 + 4] - p[k * 3 + 1], p[k * 3 + 5] - p[k * 3 + 2]);
  return { ...e, pts: p, len };
}

// ---------------------------------------------------------------- świat

export function createDemoWorld(objects = SPOT_OBJECTS, { half = 60, minNy = 0.64, kerb = PLAZA_KERB, stepUp = 0.02 } = {}) {
  const bounds = [-half, -half, half, half];
  const solids = [];
  // plac i obniżony krawężnik
  solids.push(boxSolid({ cx: (PLAZA.minX + PLAZA.maxX) / 2, cy: PLAZA.h / 2, cz: (PLAZA.minZ + PLAZA.maxZ) / 2,
    sx: PLAZA.maxX - PLAZA.minX, sy: PLAZA.h, sz: PLAZA.maxZ - PLAZA.minZ, rot: 0 }, Surface.PAVERS));
  solids[0].id = 'plac';
  solids.push(rampSolid({ kind: 'ramp', corners: [
    [KERB_RAMP.x0, 0, KERB_RAMP.zLow], [KERB_RAMP.x1, 0, KERB_RAMP.zLow],
    [KERB_RAMP.x1, PLAZA.h, KERB_RAMP.zHigh], [KERB_RAMP.x0, PLAZA.h, KERB_RAMP.zHigh]] }, Surface.SLABS));
  solids[1].id = 'zjazd';
  for (const obj of objects) {
    for (const sh of collisionShapesFor(obj)) {
      const surf = TOP_SURFACE[obj.cls] ?? Surface.SLABS;
      const solid = sh.kind === 'box' ? boxSolid(sh, surf) : rampSolid(sh, surf);
      solid.id = obj.id;
      solids.push(solid);
    }
  }

  let edges = [];
  if (kerb) edges.push(...grindEdgesFor(kerb));
  for (const obj of objects) edges.push(...grindEdgesFor(obj));
  edges = dropDuplicateEdges(edges).map(e => trimEdgeEnds(e, solids));
  const index = createEdgeIndex(edges);

  const inBounds = (x, z) => x >= bounds[0] - EPS && x <= bounds[2] + EPS && z >= bounds[1] - EPS && z <= bounds[3] + EPS;
  const near = (s, x, z) => x >= s.minX - EPS && x <= s.maxX + EPS && z >= s.minZ - EPS && z <= s.maxZ + EPS;

  // Najwyższe podłoże w punkcie spośród ziemi i brył innych niż `skip`, nie wyżej niż maxH.
  function supportAt(x, z, skip, maxH) {
    let best = inBounds(x, z) ? 0 : -Infinity;
    for (const s of solids) {
      if (s === skip || !near(s, x, z) || !inside(s, x, z)) continue;
      const h = s.height(x, z);
      if (h <= maxH + EPS && h > best) best = h;
    }
    return best;
  }

  const hit = { t: 0, nx: 0, nz: 0, qx: 0, qz: 0, inside: false };

  return {
    bounds,
    solids,
    edges,
    minNy,

    probeGround(x, py, z, up, down, out) {
      if (!inBounds(x, z)) return false;
      let found = false;
      if (0 >= py - down - EPS && 0 <= py + up + EPS) {
        out.y = 0; out.nx = 0; out.ny = 1; out.nz = 0; out.surface = Surface.ASPHALT;
        found = true;
      }
      for (const s of solids) {
        if (!near(s, x, z) || !inside(s, x, z)) continue;
        const gy = s.height(x, z);
        // środek wpadł w bryłę płytko pod wierzchem (np. upadek tuż przy krawężniku): wierzch jako podłoże
        const sunk = py >= s.base - EPS && py < gy && gy - py <= DEPEN;
        if (!sunk && (gy < py - down - EPS || gy > py + up + EPS)) continue;
        if (found && gy <= out.y) continue;
        out.y = gy; out.nx = s.nx; out.ny = s.ny; out.nz = s.nz; out.surface = s.surface;
        found = true;
      }
      return found;
    },

    // Pierwsza przeszkoda na poziomym odcinku. stepHeight: wierzch bryły w punkcie styku ponad
    // wyższym z (stopy, podłoże sąsiedniej bryły w tym punkcie) — styk rampy z podestem nie jest progiem.
    sweepBody(x0, y0, z0, x1, z1, radius, height, out) {
      const dx = x1 - x0, dz = z1 - z0;
      if (dx === 0 && dz === 0) return false;
      let bestT = Infinity;
      const minX = Math.min(x0, x1) - radius, maxX = Math.max(x0, x1) + radius;
      const minZ = Math.min(z0, z1) - radius, maxZ = Math.max(z0, z1) + radius;
      for (const s of solids) {
        if (s.maxX < minX || s.minX > maxX || s.maxZ < minZ || s.minZ > maxZ) continue;
        if (s.base >= y0 + height) continue;
        if (!sweepSolid(s, x0, z0, dx, dz, radius, hit) || hit.t >= bestT) continue;
        const top = s.height(hit.qx, hit.qz);
        let step;
        if (hit.inside) {
          step = top - y0;                                    // stoi na wierzchu (rampa, podest) → brak przeszkody
          if (!(step > Math.max(INSIDE_MIN, stepUp))) continue;
        } else {
          // podłoże sąsiedniej bryły tuż przed stykiem, po stronie jeźdźca: wspólny bok rampy i podestu
          // nie jest progiem, a narożnik zachodzących na siebie brył (donica) jest
          const sx = hit.qx + hit.nx * SUPPORT_NUDGE, sz = hit.qz + hit.nz * SUPPORT_NUDGE;
          step = top - Math.max(y0, supportAt(sx, sz, s, top));
        }
        // próg do pokonania (≤ stepUp) nie jest przeszkodą i nie może zasłonić dalszej przeszkody
        if (!(step > stepUp + EPS)) continue;
        bestT = hit.t; out.t = hit.t; out.nx = hit.nx; out.nz = hit.nz; out.stepHeight = step;
      }
      // brzeg świata: ściana
      const walls = [[x0 - bounds[0], -dx, 1, 0], [bounds[2] - x0, dx, -1, 0],
                     [z0 - bounds[1], -dz, 0, 1], [bounds[3] - z0, dz, 0, -1]];
      for (const [s0, toward, nx, nz] of walls) {
        if (!(toward > 0)) continue;
        const t = s0 <= radius + 1e-7 ? 0 : (s0 - radius) / toward;
        if (t <= 1 && t < bestT) { bestT = t; out.t = t; out.nx = nx; out.nz = nz; out.stepHeight = Infinity; }
      }
      return bestT !== Infinity;
    },

    nearestGrindEdge(x, y, z, radius, out) { return index.nearest(x, y, z, radius, out); },
    edgePointAt(edgeId, u, out) { return index.pointAt(edgeId, u, out); },
  };
}
