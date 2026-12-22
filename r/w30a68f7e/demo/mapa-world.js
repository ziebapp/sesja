// Podgląd mapy: uproszczony świat dla prawdziwej fizyki, zbudowany z wypieczonej mapy.
// Czysty JS (bez three.js i API przeglądarki), działa w przeglądarce i w Node (demo/mapa-smoke.mjs).
// Uproszczenia: podłoże płaskie na y = 0 wszędzie (krawężniki i poziomy bloków nie są symulowane),
// obiekty stoją na y = 0, brzeg domeny (strefy + łączniki) i obrysy budynków to ściany.
// Mała architektura, krawędzie grindowe i ściany są w siatkach przestrzennych, żeby 2000+ obiektów było szybkie.
import { Surface } from '../src/vehicles/params.js';
import { grindEdgesFor, collisionShapesFor } from '../src/map/furniture.js';
import { createEdgeIndex } from '../src/map/edge-index.js';

const EPS = 1e-9;
const INSIDE_MIN = 0.02;
const DEPEN = 0.13;
const SUPPORT_NUDGE = 1e-4;
const SOLID_CELL = 4;          // m, siatka brył
const WALL_CELL = 8;           // m, siatka ścian (odcinki dzielone na kawałki ≤ WALL_CELL)
const BLD_CELL = 32;           // m, siatka obrysów budynków (test punktu)
const OFF = 1 << 20;
const key = (ix, iz) => (ix + OFF) * 2097152 + (iz + OFF);

export const RIDEABLE = new Set([Surface.ASPHALT, Surface.SLABS, Surface.PAVERS, Surface.SETT, Surface.COBBLES,
  Surface.YARD, Surface.OSB]);

const TOP_SURFACE = { ledge: Surface.SLABS, rail: Surface.SLABS, bench: Surface.YARD, stairs: Surface.SLABS,
  planter: Surface.SLABS, picnic: Surface.YARD };

// ---------------------------------------------------------------- bryły (wzorzec z demo-world.js)

function boxSolid(s, surface) {
  const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0), hx = s.sx / 2, hz = s.sz / 2;
  const w = (lx, lz) => [s.cx + lx * c + lz * sn, s.cz - lx * sn + lz * c];
  const top = s.cy + s.sy / 2;
  return makeSolid([w(-hx, -hz), w(hx, -hz), w(hx, hz), w(-hx, hz)], {
    base: s.cy - s.sy / 2, nx: 0, ny: 1, nz: 0, surface, height: () => top,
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
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (area < 0) poly = poly.slice().reverse();
  const edges = poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez) || 1e-12;
    return { ax: p[0], az: p[1], ex: ex / len, ez: ez / len, len, nx: ez / len, nz: -ex / len };
  });
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  return { poly, edges, minX, minZ, maxX, maxZ, stamp: 0, ...o };
}

function inside(s, x, z) {
  for (const e of s.edges) if ((x - e.ax) * e.nx + (z - e.az) * e.nz > EPS * Math.max(1, e.len)) return false;
  return true;
}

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
const cl = { qx: 0, qz: 0, enx: 0, enz: 0, dist: 0 };

function sweepSolid(s, x0, z0, dx, dz, r, out) {
  const c = closest(s, x0, z0, cl);
  if (c.dist < 0) {
    if (dx * c.enx + dz * c.enz >= 0) return false;
    out.t = 0; out.nx = c.enx; out.nz = c.enz; out.qx = x0; out.qz = z0; out.inside = true;
    return true;
  }
  out.inside = false;
  if (c.dist <= r + 1e-7) {
    let nx = c.enx, nz = c.enz;
    if (c.dist > 1e-9) { nx = (x0 - c.qx) / c.dist; nz = (z0 - c.qz) / c.dist; }
    if (dx * nx + dz * nz >= 0) return false;
    out.t = 0; out.nx = nx; out.nz = nz; out.qx = c.qx; out.qz = c.qz;
    return true;
  }
  let bestT = Infinity;
  const a = dx * dx + dz * dz;
  for (const e of s.edges) {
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

// ---------------------------------------------------------------- ściany (odcinki dwustronne)

// Pierwszy styk koła o promieniu r przesuwanego o (dx, dz) z odcinkiem AB. Normalna w stronę koła.
function sweepSeg(ax, az, bx, bz, x0, z0, dx, dz, r, out) {
  const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
  // najbliższy punkt na starcie
  let t0 = L2 > 0 ? ((x0 - ax) * ex + (z0 - az) * ez) / L2 : 0;
  t0 = Math.min(1, Math.max(0, t0));
  const qx = ax + ex * t0, qz = az + ez * t0;
  const d0 = Math.hypot(x0 - qx, z0 - qz);
  const L = Math.sqrt(L2) || 1e-12;
  let px = -ez / L, pz = ex / L;                         // prostopadła
  const s0 = (x0 - ax) * px + (z0 - az) * pz;
  if (s0 < 0) { px = -px; pz = -pz; }
  if (d0 <= r + 1e-7) {
    let nx = px, nz = pz;
    if (d0 > 1e-9) { nx = (x0 - qx) / d0; nz = (z0 - qz) / d0; }
    if (dx * nx + dz * nz >= 0) return false;
    out.t = 0; out.nx = nx; out.nz = nz;
    return true;
  }
  let bestT = Infinity;
  const as = Math.abs(s0), ds = dx * px + dz * pz;
  if (ds < 0 && as > r) {
    const t = (as - r) / -ds;
    if (t <= 1) {
      const cx = x0 + dx * t, cz = z0 + dz * t;
      const along = ((cx - ax) * ex + (cz - az) * ez) / L2;
      if (along >= 0 && along <= 1) { bestT = t; out.nx = px; out.nz = pz; }
    }
  }
  const a = dx * dx + dz * dz;
  for (let k = 0; k < 2; k++) {
    const vx = k ? bx : ax, vz = k ? bz : az;
    const fx = x0 - vx, fz = z0 - vz;
    const b = 2 * (fx * dx + fz * dz), cc = fx * fx + fz * fz - r * r;
    const disc = b * b - 4 * a * cc;
    if (cc > 0 && disc >= 0 && a > 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t >= 0 && t <= 1 && t < bestT) {
        const cx = x0 + dx * t, cz = z0 + dz * t;
        bestT = t; out.nx = (cx - vx) / r; out.nz = (cz - vz) / r;
      }
    }
  }
  if (bestT === Infinity) return false;
  out.t = bestT;
  return true;
}

// ---------------------------------------------------------------- domena

function pointInRing(ring, x, z) {
  let c = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2], zi = ring[i * 2 + 1], xj = ring[j * 2], zj = ring[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function makeDomain(map) {
  const rects = (map.zones?.length ? map.zones.map(zn => zn.rect) : [map.bounds]).filter(Boolean);
  const polys = (map.links || []).map(l => l.poly).filter(p => Array.isArray(p) && p.length >= 6);
  const inDomain = (x, z) => {
    for (const r of rects) if (x >= r[0] - EPS && x <= r[2] + EPS && z >= r[1] - EPS && z <= r[3] + EPS) return true;
    for (const p of polys) if (pointInRing(p, x, z)) return true;
    return false;
  };
  // Brzeg domeny jako odcinki: boki prostokątów i wielokątów pocięte na kawałki ≤ 1 m;
  // zostaje kawałek, którego środek odsunięty na zewnątrz wypada poza domeną.
  const rings = [...rects.map(r => [r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]]), ...polys];
  const segs = [];
  for (const ring of rings) {
    const n = ring.length / 2;
    let area = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1]; }
    const sg = area > 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 1e-6) continue;
      const nx = sg * (bz - az) / L, nz = -sg * (bx - ax) / L;     // na zewnątrz
      const k = Math.max(1, Math.ceil(L));
      let runStart = -1;
      for (let s = 0; s <= k; s++) {
        let wall = false;
        if (s < k) {
          const t = (s + 0.5) / k, mx = ax + (bx - ax) * t, mz = az + (bz - az) * t;
          wall = !inDomain(mx + nx * 0.05, mz + nz * 0.05);
        }
        if (wall && runStart < 0) runStart = s;
        if (!wall && runStart >= 0) {
          segs.push([ax + (bx - ax) * runStart / k, az + (bz - az) * runStart / k, ax + (bx - ax) * s / k, az + (bz - az) * s / k]);
          runStart = -1;
        }
      }
    }
  }
  return { inDomain, segs };
}

// ---------------------------------------------------------------- krawędzie (wzorzec z demo-world.js)

const TRIM_CLEAR = 0.22, TRIM_RISE = 0.05, TRIM_STEP = 0.01, TRIM_MIN_LEFT = 0.3;
const tcl = { qx: 0, qz: 0, enx: 0, enz: 0, dist: 0 };

function dropDuplicateEdges(edges) {
  const k = (p, rev) => {
    const n = p.length / 3, q = [];
    for (let i = 0; i < n; i++) { const j = (rev ? n - 1 - i : i) * 3; q.push(p[j].toFixed(3), p[j + 1].toFixed(3), p[j + 2].toFixed(3)); }
    return q.join(',');
  };
  const seen = new Set();
  return edges.filter(e => {
    const a = k(e.pts, false), b = k(e.pts, true);
    if (seen.has(a) || seen.has(b)) return false;
    seen.add(a);
    return true;
  });
}

// ---------------------------------------------------------------- świat

/**
 * @param map    obiekt z maps/<id>.map.json
 * @param raster Uint8Array cols·rows (zdekodowany .surface.bin) albo null (wszędzie asfalt)
 */
export function createMapWorld(map, raster, { minNy = 0.64, stepUp = 0.02 } = {}) {
  const bounds = map.bounds;
  const surf = map.ground?.surface || {};
  const cell = surf.cell || 0.25, cols = surf.cols || 0, rows = surf.rows || 0;
  const ox = bounds[0], oz = bounds[1];
  const domain = makeDomain(map);
  const inDomain = domain.inDomain;

  function surfaceAt(x, z) {
    if (!raster || !cols) return Surface.ASPHALT;
    const c = Math.floor((x - ox) / cell), r = Math.floor((z - oz) / cell);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return Surface.ASPHALT;
    return raster[r * cols + c];
  }

  // --- obiekty: wszystkie na y = 0
  const objects = (map.objects || []).filter(o => o && Array.isArray(o.p)).map(o => ({ ...o, y: 0 }));

  // --- bryły w siatce
  const solids = [];
  const solidGrid = new Map();
  for (const obj of objects) {
    let shapes;
    try { shapes = collisionShapesFor(obj); } catch { continue; }
    for (const sh of shapes) {
      const s = TOP_SURFACE[obj.cls] ?? Surface.SLABS;
      const solid = sh.kind === 'box' ? boxSolid(sh, s) : rampSolid(sh, s);
      if (!Number.isFinite(solid.minX + solid.maxX + solid.minZ + solid.maxZ)) continue;
      solid.id = obj.id;
      solids.push(solid);
    }
  }
  solids.forEach((s, i) => {
    for (let ix = Math.floor(s.minX / SOLID_CELL); ix <= Math.floor(s.maxX / SOLID_CELL); ix++) {
      for (let iz = Math.floor(s.minZ / SOLID_CELL); iz <= Math.floor(s.maxZ / SOLID_CELL); iz++) {
        const k = key(ix, iz);
        let l = solidGrid.get(k);
        if (!l) solidGrid.set(k, l = []);
        l.push(i);
      }
    }
  });
  let solidQuery = 0;
  // Wywołuje fn(solid) dla brył, których komórki przecinają prostokąt; każda bryła raz.
  function forSolids(minX, minZ, maxX, maxZ, fn) {
    solidQuery++;
    for (let ix = Math.floor(minX / SOLID_CELL); ix <= Math.floor(maxX / SOLID_CELL); ix++) {
      for (let iz = Math.floor(minZ / SOLID_CELL); iz <= Math.floor(maxZ / SOLID_CELL); iz++) {
        const l = solidGrid.get(key(ix, iz));
        if (!l) continue;
        for (let j = 0; j < l.length; j++) {
          const s = solids[l[j]];
          if (s.stamp === solidQuery) continue;
          s.stamp = solidQuery;
          fn(s);
        }
      }
    }
  }
  // Bryły w punkcie bez domknięć (szybka ścieżka sondy podłoża).
  const pointList = (x, z) => solidGrid.get(key(Math.floor(x / SOLID_CELL), Math.floor(z / SOLID_CELL)));

  // --- ściany: brzeg domeny i obrysy budynków
  const buildings = (map.buildings || []).filter(b => Array.isArray(b.outer) && b.outer.length >= 6);
  const rawSegs = [...domain.segs];
  for (const b of buildings) {
    for (const ring of [b.outer, ...(b.holes || [])]) {
      if (!Array.isArray(ring)) continue;
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        rawSegs.push([ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]]);
      }
    }
  }
  const segList = [];
  for (const [ax, az, bx, bz] of rawSegs) {
    const L = Math.hypot(bx - ax, bz - az);
    if (!(L > 1e-6)) continue;
    const k = Math.ceil(L / WALL_CELL);
    for (let i = 0; i < k; i++) {
      segList.push(ax + (bx - ax) * i / k, az + (bz - az) * i / k, ax + (bx - ax) * (i + 1) / k, az + (bz - az) * (i + 1) / k);
    }
  }
  const seg = Float64Array.from(segList);
  const nSeg = seg.length / 4;
  const segStamp = new Uint32Array(nSeg);
  let segQuery = 0;
  const wallGrid = new Map();
  for (let s = 0; s < nSeg; s++) {
    const o = s * 4;
    for (let ix = Math.floor(Math.min(seg[o], seg[o + 2]) / WALL_CELL); ix <= Math.floor(Math.max(seg[o], seg[o + 2]) / WALL_CELL); ix++) {
      for (let iz = Math.floor(Math.min(seg[o + 1], seg[o + 3]) / WALL_CELL); iz <= Math.floor(Math.max(seg[o + 1], seg[o + 3]) / WALL_CELL); iz++) {
        const k = key(ix, iz);
        let l = wallGrid.get(k);
        if (!l) wallGrid.set(k, l = []);
        l.push(s);
      }
    }
  }

  // --- obrysy budynków do testu punktu
  const bldGrid = new Map();
  const bldBox = buildings.map(b => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < b.outer.length; i += 2) {
      minX = Math.min(minX, b.outer[i]); maxX = Math.max(maxX, b.outer[i]);
      minZ = Math.min(minZ, b.outer[i + 1]); maxZ = Math.max(maxZ, b.outer[i + 1]);
    }
    return [minX, minZ, maxX, maxZ];
  });
  bldBox.forEach((bb, i) => {
    for (let ix = Math.floor(bb[0] / BLD_CELL); ix <= Math.floor(bb[2] / BLD_CELL); ix++) {
      for (let iz = Math.floor(bb[1] / BLD_CELL); iz <= Math.floor(bb[3] / BLD_CELL); iz++) {
        const k = key(ix, iz);
        let l = bldGrid.get(k);
        if (!l) bldGrid.set(k, l = []);
        l.push(i);
      }
    }
  });
  // Indeks budynku, w którego obrysie (poza dziedzińcami) leży punkt, albo −1.
  function buildingAt(x, z) {
    const l = bldGrid.get(key(Math.floor(x / BLD_CELL), Math.floor(z / BLD_CELL)));
    if (!l) return -1;
    for (const i of l) {
      const bb = bldBox[i];
      if (x < bb[0] || x > bb[2] || z < bb[1] || z > bb[3]) continue;
      const b = buildings[i];
      if (!pointInRing(b.outer, x, z)) continue;
      if ((b.holes || []).some(h => Array.isArray(h) && pointInRing(h, x, z))) continue;
      return i;
    }
    return -1;
  }

  // --- krawędzie grindowe (bez krawężników: poziomy nie są symulowane)
  let edges = [];
  for (const obj of objects) {
    try { edges.push(...grindEdgesFor(obj)); } catch { /* nieznana klasa */ }
  }
  edges = dropDuplicateEdges(edges).map(e => trimEdgeEnds(e));
  const index = createEdgeIndex(edges);

  function endBlocked(x, y, z) {
    let blocked = false;
    forSolids(x - TRIM_CLEAR, z - TRIM_CLEAR, x + TRIM_CLEAR, z + TRIM_CLEAR, s => {
      if (blocked) return;
      if (x < s.minX - TRIM_CLEAR || x > s.maxX + TRIM_CLEAR || z < s.minZ - TRIM_CLEAR || z > s.maxZ + TRIM_CLEAR) return;
      const c = closest(s, x, z, tcl);
      if (c.dist >= TRIM_CLEAR) return;
      const top = c.dist < 0 ? s.height(x, z) : s.height(c.qx, c.qz);
      if (top > y + TRIM_RISE && s.base < y + 1.7) blocked = true;
    });
    return blocked;
  }
  function trimEdgeEnds(e) {
    if (e.closed) return e;
    const p = e.pts.slice(), n = p.length / 3;
    let changed = false;
    for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
      const a = i * 3, b = j * 3;
      const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      const L = Math.hypot(dx, dy, dz);
      if (!(L > TRIM_MIN_LEFT)) continue;
      let d = 0;
      while (d < L - TRIM_MIN_LEFT && endBlocked(p[a] + dx / L * d, p[a + 1] + dy / L * d, p[a + 2] + dz / L * d)) d += TRIM_STEP;
      if (d > 0) { p[a] += dx / L * d; p[a + 1] += dy / L * d; p[a + 2] += dz / L * d; changed = true; }
    }
    if (!changed) return e;
    let len = 0;
    for (let k = 0; k + 1 < n; k++) len += Math.hypot(p[k * 3 + 3] - p[k * 3], p[k * 3 + 4] - p[k * 3 + 1], p[k * 3 + 5] - p[k * 3 + 2]);
    return { ...e, pts: p, len };
  }

  const inBounds = (x, z) => x >= bounds[0] - EPS && x <= bounds[2] + EPS && z >= bounds[1] - EPS && z <= bounds[3] + EPS;
  const near = (s, x, z) => x >= s.minX - EPS && x <= s.maxX + EPS && z >= s.minZ - EPS && z <= s.maxZ + EPS;

  function supportAt(x, z, skip, maxH) {
    let best = inDomain(x, z) ? 0 : -Infinity;
    const l = pointList(x, z);
    if (l) for (const i of l) {
      const s = solids[i];
      if (s === skip || !near(s, x, z) || !inside(s, x, z)) continue;
      const h = s.height(x, z);
      if (h <= maxH + EPS && h > best) best = h;
    }
    return best;
  }

  const hit = { t: 0, nx: 0, nz: 0, qx: 0, qz: 0, inside: false };
  const wh = { t: 0, nx: 0, nz: 0 };

  return {
    bounds,
    solids,
    edges,
    minNy,
    objects,
    buildings,
    wallSegments: nSeg,
    inDomain,
    surfaceAt,
    buildingAt,
    isRideable(x, z) { return inDomain(x, z) && RIDEABLE.has(surfaceAt(x, z)) && buildingAt(x, z) < 0; },

    probeGround(x, py, z, up, down, out) {
      if (!inBounds(x, z) || !inDomain(x, z)) return false;
      let found = false;
      if (0 >= py - down - EPS && 0 <= py + up + EPS) {
        out.y = 0; out.nx = 0; out.ny = 1; out.nz = 0; out.surface = surfaceAt(x, z);
        found = true;
      }
      const l = pointList(x, z);
      if (l) for (const i of l) {
        const s = solids[i];
        if (!near(s, x, z) || !inside(s, x, z)) continue;
        const gy = s.height(x, z);
        const sunk = py >= s.base - EPS && py < gy && gy - py <= DEPEN;
        if (!sunk && (gy < py - down - EPS || gy > py + up + EPS)) continue;
        if (found && gy <= out.y) continue;
        out.y = gy; out.nx = s.nx; out.ny = s.ny; out.nz = s.nz; out.surface = s.surface;
        found = true;
      }
      return found;
    },

    sweepBody(x0, y0, z0, x1, z1, radius, height, out) {
      const dx = x1 - x0, dz = z1 - z0;
      if (dx === 0 && dz === 0) return false;
      let bestT = Infinity;
      const minX = Math.min(x0, x1) - radius, maxX = Math.max(x0, x1) + radius;
      const minZ = Math.min(z0, z1) - radius, maxZ = Math.max(z0, z1) + radius;
      forSolids(minX, minZ, maxX, maxZ, s => {
        if (s.maxX < minX || s.minX > maxX || s.maxZ < minZ || s.minZ > maxZ) return;
        if (s.base >= y0 + height) return;
        if (!sweepSolid(s, x0, z0, dx, dz, radius, hit) || hit.t >= bestT) return;
        const top = s.height(hit.qx, hit.qz);
        let step;
        if (hit.inside) {
          step = top - y0;
          if (!(step > Math.max(INSIDE_MIN, stepUp))) return;
        } else {
          const sx = hit.qx + hit.nx * SUPPORT_NUDGE, sz = hit.qz + hit.nz * SUPPORT_NUDGE;
          step = top - Math.max(y0, supportAt(sx, sz, s, top));
        }
        if (!(step > stepUp + EPS)) return;
        bestT = hit.t; out.t = hit.t; out.nx = hit.nx; out.nz = hit.nz; out.stepHeight = step;
      });
      // ściany: budynki i brzeg domeny
      segQuery = (segQuery + 1) >>> 0;
      if (segQuery === 0) { segStamp.fill(0); segQuery = 1; }
      for (let ix = Math.floor(minX / WALL_CELL); ix <= Math.floor(maxX / WALL_CELL); ix++) {
        for (let iz = Math.floor(minZ / WALL_CELL); iz <= Math.floor(maxZ / WALL_CELL); iz++) {
          const l = wallGrid.get(key(ix, iz));
          if (!l) continue;
          for (let j = 0; j < l.length; j++) {
            const s = l[j];
            if (segStamp[s] === segQuery) continue;
            segStamp[s] = segQuery;
            const o = s * 4;
            if (Math.max(seg[o], seg[o + 2]) < minX || Math.min(seg[o], seg[o + 2]) > maxX
                || Math.max(seg[o + 1], seg[o + 3]) < minZ || Math.min(seg[o + 1], seg[o + 3]) > maxZ) continue;
            if (!sweepSeg(seg[o], seg[o + 1], seg[o + 2], seg[o + 3], x0, z0, dx, dz, radius, wh) || wh.t >= bestT) continue;
            bestT = wh.t; out.t = wh.t; out.nx = wh.nx; out.nz = wh.nz; out.stepHeight = Infinity;
          }
        }
      }
      // prostokąt bounds: ściana (na wypadek domeny bez stref)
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

// Liczby do panelu.
export function mapStats(map) {
  const cls = {};
  for (const o of map.objects || []) cls[o.cls] = (cls[o.cls] || 0) + 1;
  return {
    budynki: (map.buildings || []).length,
    murki: cls.ledge || 0,
    raile: cls.rail || 0,
    schody: cls.stairs || 0,
    lawki: (cls.bench || 0) + (cls.picnic || 0),
    drzewa: (map.trees || []).length,
    donice: cls.planter || 0,
    latarnie: (map.lamps || []).length,
    cls,
  };
}
