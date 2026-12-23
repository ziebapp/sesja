// Świat gry: zapytania fizyki na siatce kolizyjnej z BVH, raster nawierzchni, krawędzie grindowe
// i obiekty ruchome (ławki) trzymane poza BVH w siatce przestrzennej.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { collisionShapesFor, grindEdgesFor, kerbObjects, MOVABLE } from './furniture.js';
import { createEdgeIndex } from './edge-index.js';
import { inDomain } from './zones.js';
import { terrainOf } from './terrain.js';
import { detailOf } from './shore.js';
import { Surface } from '../vehicles/params.js';
import { pipesFor } from '../physics/ramp-shape.js';   // [rampy]

// Wymiary pni i latarni (wspólne z rysowaniem w build.js): pień = TREE_TRUNK · crownR.
export const TREE_TRUNK = 0.08;
export const LAMP_R = 0.07;

const EPS = 1e-9;
const SWEEP = { heights: [0.05, 0.5, 1.2], stepProbe: [0.005, 0.05], stepWindow: 0.5, domainStep: 0.25 };
const CELL = 4;
// levelTol: nierówność podłoża pod ławką ponad sam stok (krawężnik, klin); maxSlope: największy stok pod ławką;
// meshTol: o ile siatka podłoża może odchodzić od pola wysokości między punktami obrysu
const PLACE = { lift: 0.03, pad: 0.05, levelTol: 0.01, levelNy: 0.999, maxSlope: 0.12, meshTol: 0.04, probeTop: 2.5, probeDown: 3.5, roofCheck: 100 };
const BORDER = { reach: 6, step: 0.25 };      // m: tyle przed granicą mapy jazda zaczyna zwalniać
const SURF_RASTER = 255, KIND_GROUND = 0, KIND_MOVABLE = 2, KIND_UNDER = 3;   // KIND_MOVABLE = KIND.OBJECT, KIND_UNDER = KIND.UNDER z build.js
const UNDER_MARGIN = 0.02;     // zapas ponad kerbH przy odrzucaniu jezdni leżącej pod klinem albo blokiem
const RIDEABLE = new Set([Surface.ASPHALT, Surface.SLABS, Surface.PAVERS, Surface.SETT, Surface.COBBLES, Surface.YARD, Surface.OSB]);
const OFF = 1 << 20;
const cellKey = (ix, iz) => (ix + OFF) * 2097152 + (iz + OFF);

// --- prostopadłościany obrócone wokół y (bryły ławek) ----------------------------------------

function obb(s) {
  const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0);
  return { cx: s.cx, cy: s.cy, cz: s.cz, hx: s.sx / 2, hy: s.sy / 2, hz: s.sz / 2, c, s: sn, rot: s.rot || 0 };
}
const toLocal = (b, x, z) => { const dx = x - b.cx, dz = z - b.cz; return [dx * b.c - dz * b.s, dx * b.s + dz * b.c]; };
const insideXZ = (b, x, z) => { const [lx, lz] = toLocal(b, x, z); return Math.abs(lx) <= b.hx + EPS && Math.abs(lz) <= b.hz + EPS; };
function distXZ(b, x, z) {
  const [lx, lz] = toLocal(b, x, z);
  return Math.hypot(Math.max(Math.abs(lx) - b.hx, 0), Math.max(Math.abs(lz) - b.hz, 0));
}

// Promień (o, d) w układzie lokalnym bryły: [tEnter, osie normalnej] albo null. d nie musi być jednostkowy.
function rayBox(b, ox, oy, oz, dx, dy, dz, far) {
  const [lox, loz] = toLocal(b, ox, oz);
  const ldx = dx * b.c - dz * b.s, ldz = dx * b.s + dz * b.c, loy = oy - b.cy;
  let t0 = -Infinity, t1 = far, axis = -1, sign = 0;
  const slab = (o, d, h, ax) => {
    if (Math.abs(d) < EPS) return Math.abs(o) <= h;
    let a = (-h - o) / d, bb = (h - o) / d, sg = -1;
    if (a > bb) { [a, bb] = [bb, a]; sg = 1; }
    if (a > t0) { t0 = a; axis = ax; sign = sg; }
    if (bb < t1) t1 = bb;
    return t0 <= t1;
  };
  if (!slab(lox, ldx, b.hx, 0) || !slab(loy, dy, b.hy, 1) || !slab(loz, ldz, b.hz, 2)) return null;
  if (t1 < 0) return null;
  // normalna wejścia w układzie świata (oś lokalna x → (c, −s), z → (s, c))
  let nx = 0, ny = 0, nz = 0;
  if (t0 < 0) { t0 = 0; axis = -1; }
  if (axis === 0) { nx = sign * b.c; nz = -sign * b.s; }
  else if (axis === 2) { nx = sign * b.s; nz = sign * b.c; }
  else if (axis === 1) ny = sign;
  return { t: t0, nx, ny, nz };
}

// Rzut obrysu (lista prostokątów) na oś: [min, max].
function rectCorners(b, pad) {
  const out = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const lx = sx * (b.hx + pad), lz = sz * (b.hz + pad);
    out.push([b.cx + lx * b.c + lz * b.s, b.cz - lx * b.s + lz * b.c]);
  }
  return out;
}
function rectsOverlap(a, padA, b) {
  const ca = rectCorners(a, padA), cb = rectCorners(b, 0);
  const axes = [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]];
  for (const [ax, az] of axes) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of ca) { const p = x * ax + z * az; a0 = Math.min(a0, p); a1 = Math.max(a1, p); }
    for (const [x, z] of cb) { const p = x * ax + z * az; b0 = Math.min(b0, p); b1 = Math.max(b1, p); }
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}

// --- świat ---------------------------------------------------------------------------------

export function createWorld(map, collisionGeometry, { minNy = 0.64, movable = MOVABLE } = {}) {
  const bvh = collisionGeometry.boundsTree || (collisionGeometry.boundsTree = new MeshBVH(collisionGeometry));
  const surfAttr = collisionGeometry.getAttribute('surf');
  const kindAttr = collisionGeometry.getAttribute('kind');
  const S = map.ground.surface, B = map.bounds, data = map.surfaceData;
  const bounds = B.slice();
  const T = terrainOf(map), hilly = !T.flat;

  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3());

  function surfaceAt(x, z) {
    const col = Math.floor((x - B[0]) / S.cell), row = Math.floor((z - B[1]) / S.cell);
    if (!(col >= 0 && col < S.cols && row >= 0 && row < S.rows)) return -1;
    return data[row * S.cols + col];
  }

  // Teren: woda jest taflą na swoim poziomie, a siatka podłoża przy brzegu bywa nad nią także tam, gdzie raster
  // mówi „woda”. Podłoże nad taflą to brzeg (trawa), nie woda; pod taflą raster decyduje jak dotąd.
  const WATER_OVER = 0.05;
  function waterLevel(x, z) {
    const H = T.height, i = Math.floor((x - H.x0) / H.cell), j = Math.floor((z - H.z0) / H.cell);
    let y = -Infinity;
    for (let dj = 0; dj <= 1; dj++) for (let di = 0; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii >= 0 && jj >= 0 && ii < H.cols && jj < H.rows && T.water[jj * H.cols + ii]) y = Math.max(y, LV ? LV[jj * H.cols + ii] : H.node(ii, jj) + H.bed);
    }
    // Mapa z polem brzegu: w oczku kaskady cieku (węzły o różnych poziomach) tafla jest pochyłym czworokątem
    // o poziomach z węzłów (build.js, T.waterFill) — ten sam poziom dostaje fizyka, bez stopni na oczkach siatki.
    const LF = LV ? T.waterFill : null;
    if (LF && y > -Infinity && i >= 0 && j >= 0 && i < H.cols - 1 && j < H.rows - 1) {
      const k = j * H.cols + i, fin = (v) => (v === v ? v : y);
      const a = fin(LF[k]), b = fin(LF[k + 1]), c = fin(LF[k + H.cols]), e = fin(LF[k + H.cols + 1]);
      if (a !== y || b !== y || c !== y || e !== y) {
        const fx = (x - H.x0) / H.cell - i, fz = (z - H.z0) / H.cell - j, p = a + (b - a) * fx, q = c + (e - c) * fx;
        return p + (q - p) * fz;
      }
    }
    return y;
  }
  // Mapa z polem brzegu: woda jest tam, gdzie pole mówi „woda” (także pod mostem, gdzie raster ma dno),
  // a podłoże leży nie wyżej niż tafla; skarpa nad taflą to trawa.
  // Mapa bez pola brzegu: brzeg (raster: trawa), który w oczku z wodą schodzi pod taflę głębiej niż WATER_UNDER, jest już
  // pod wodą — tafla jest tam narysowana (build.js), więc jazda kończy się na linii brzegu, a nie metr dalej pod wodą.
  const WATER_UNDER = 0.05;
  const SHOAL = { in: 0.25, over: 0.35 };
  const SOFT = new Set([Surface.GRASS, Surface.YARD]);
  const D = detailOf(map), LV = hilly && T.water ? T.water.level || null : null;
  function surfaceOn(x, z, y) {
    const s = surfaceAt(x, z);
    if (!hilly || !T.water) return s;
    if (D.none) {
      if (s === Surface.WATER) return y > waterLevel(x, z) + WATER_OVER ? Surface.GRASS : s;
      return SOFT.has(s) && y < waterLevel(x, z) - WATER_UNDER ? Surface.WATER : s;
    }
    // mielizna: w środku obrysu wody (dalej niż SHOAL.in od linii brzegowej) siatka dna między brzegami o różnych
    // poziomach (kaskada cieku) bywa do kilkudziesięciu cm nad taflą — to dalej woda, nie wyspa z trawy
    const d = D.shoreAt(x, z);
    if (d < 0 && y <= waterLevel(x, z) + (d < -SHOAL.in ? SHOAL.over : WATER_OVER)) return Surface.WATER;
    return s === Surface.WATER ? Surface.GRASS : s;
  }

  // --- okręgi drzew i latarni ---
  const circleGrid = new Map();
  const circles = [];
  const addCircle = (x, z, r) => {
    const c = { x, z, r };
    circles.push(c);
    for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
        const k = cellKey(ix, iz);
        if (!circleGrid.has(k)) circleGrid.set(k, []);
        circleGrid.get(k).push(c);
      }
    }
  };
  for (const t of map.trees || []) addCircle(t.p[0], t.p[1], TREE_TRUNK * t.crownR);
  for (const l of map.lamps || []) addCircle(l.p[0], l.p[1], LAMP_R);

  function forCells(grid, x0, z0, x1, z1, fn) {
    const seen = new Set();
    for (let ix = Math.floor(Math.min(x0, x1) / CELL); ix <= Math.floor(Math.max(x0, x1) / CELL); ix++) {
      for (let iz = Math.floor(Math.min(z0, z1) / CELL); iz <= Math.floor(Math.max(z0, z1) / CELL); iz++) {
        const list = grid.get(cellKey(ix, iz));
        if (!list) continue;
        for (const item of list) if (!seen.has(item)) { seen.add(item); fn(item); }
      }
    }
  }

  // --- obiekty ruchome ---
  const objects = new Map();          // id → obiekt (ruchome jako kopie ze stanem)
  const movables = new Map();         // id → { obj, orig, held, boxes, keys }
  const moveGrid = new Map();         // komórka → Set(wpis)
  for (const o of map.objects) {
    if (movable.includes(o.cls)) {
      const obj = { ...o, p: o.p.slice() };
      objects.set(o.id, obj);
      movables.set(o.id, { obj, orig: { p: o.p.slice(), rot: o.rot || 0, y: o.y || 0 }, held: false, boxes: [], keys: [] });
    } else objects.set(o.id, o);
  }

  function unlink(m) {
    for (const k of m.keys) {
      const set = moveGrid.get(k);
      set.delete(m);
      if (!set.size) moveGrid.delete(k);
    }
    m.keys = [];
    m.boxes = [];
  }
  function link(m) {
    unlink(m);
    m.boxes = collisionShapesFor(m.obj).filter((s) => s.kind === 'box').map(obb);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const b of m.boxes) for (const [x, z] of rectCorners(b, 0)) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const k = cellKey(ix, iz);
        if (!moveGrid.has(k)) moveGrid.set(k, new Set());
        moveGrid.get(k).add(m);
        m.keys.push(k);
      }
    }
  }
  function forMovableBoxes(x0, z0, x1, z1, fn) {
    const seen = new Set();
    for (let ix = Math.floor(Math.min(x0, x1) / CELL); ix <= Math.floor(Math.max(x0, x1) / CELL); ix++) {
      for (let iz = Math.floor(Math.min(z0, z1) / CELL); iz <= Math.floor(Math.max(z0, z1) / CELL); iz++) {
        const set = moveGrid.get(cellKey(ix, iz));
        if (!set) continue;
        for (const m of set) if (!seen.has(m)) { seen.add(m); for (const b of m.boxes) fn(b, m); }
      }
    }
  }
  for (const m of movables.values()) link(m);

  // --- krawędzie ---
  const edges = [];
  for (const o of kerbObjects(map.ground, T)) edges.push(...grindEdgesFor(o));
  for (const o of map.objects) edges.push(...grindEdgesFor(o));
  for (const o of map.bridges || []) { edges.push(...grindEdgesFor(o)); objects.set(o.id, o); }
  const index = createEdgeIndex(edges);

  // --- podłoże ---
  const groundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0, kind: 0 };
  const lowHit = { ...groundHit };
  const underLift = (map.ground.kerbH || 0) + UNDER_MARGIN;

  // Najwyższy trójkąt siatki pod (x, z) w przedziale [yBottom, yTop]; wypełnia groundHit.
  function bvhGround(x, z, yTop, yBottom) {
    if (!(yTop >= yBottom)) return false;
    ray.origin.set(x, yTop, z);
    ray.direction.set(0, -1, 0);
    let h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, yTop - yBottom);
    // spód pomostu (sonda zaczęła w płycie) nie jest podłożem: liczy się to, co pod nim
    if (h && kindAttr && kindAttr.getX(h.face.a) === KIND_UNDER) {
      const skip = h.distance + 1e-4;
      h = yTop - yBottom > skip ? bvh.raycastFirst(ray, THREE.DoubleSide, skip, yTop - yBottom) : null;
    }
    if (!h) return false;
    let { x: nx, y: ny, z: nz } = h.face.normal;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const surf = surfAttr ? surfAttr.getX(h.face.a) : SURF_RASTER;
    groundHit.y = yTop - h.distance;
    groundHit.nx = nx; groundHit.ny = ny; groundHit.nz = nz;
    groundHit.surface = surf === SURF_RASTER ? surfaceOn(x, z, groundHit.y) : surf;
    groundHit.kind = kindAttr ? kindAttr.getX(h.face.a) : KIND_GROUND;
    return true;
  }

  function probeGround(x, y, z, up, down, out) {
    if (!Number.isFinite(x + y + z)) return false;
    let found = bvhGround(x, z, y + up, y - down);
    if (found) {
      // Jezdnia y = 0 leży też pod klinami obniżeń i pod blokami, a boki klina nie są przeszkodą: trafienie,
      // nad którym do underLift wyżej (ponad oknem sondy) jest powierzchnia do jazdy, to spód — liczy się górna.
      const lowY = groundHit.y, top = lowY + underLift;
      if (top > y + up + EPS) {
        Object.assign(lowHit, groundHit);
        if (!(bvhGround(x, z, top, y + up) && groundHit.ny >= minNy && groundHit.y > lowY + EPS)) Object.assign(groundHit, lowHit);
      }
    }
    let gy = found ? groundHit.y : -Infinity;
    if (found) {
      out.y = gy; out.nx = groundHit.nx; out.ny = groundHit.ny; out.nz = groundHit.nz; out.surface = groundHit.surface;
      out.kind = groundHit.kind;       // 0 = podłoże (jezdnia, chodnik, klin), inne = wierzch budynku albo obiektu
    }
    forMovableBoxes(x, z, x, z, (b) => {
      const top = b.cy + b.hy;
      if (top > gy && top >= y - down - EPS && top <= y + up + EPS && insideXZ(b, x, z)) {
        gy = top; found = true;
        out.y = top; out.nx = 0; out.ny = 1; out.nz = 0; out.surface = surfaceAt(x, z); out.kind = KIND_MOVABLE;
      }
    });
    return found;
  }

  // Pierwsza przeszkoda promienia poziomego na wysokości oy: { d, nx, nz } albo null.
  // Trafienie w powierzchnię do jazdy kończy promień: dalej jest już pod podłożem.
  function rayObstacle(ox, oy, oz, ux, uz, far) {
    ray.origin.set(ox, oy, oz);
    ray.direction.set(ux, 0, uz);
    const hits = bvh.raycast(ray, THREE.DoubleSide, 0, far);
    hits.sort((a, b) => a.distance - b.distance);
    let best = null, limit = far;
    for (const h of hits) {
      const n = h.face.normal;
      if (Math.abs(n.y) >= minNy) { limit = h.distance; break; }
      const hl = Math.hypot(n.x, n.z);
      let nx = n.x / hl, nz = n.z / hl;
      if (nx * ux + nz * uz > 0) { nx = -nx; nz = -nz; }
      best = { d: h.distance, nx, nz };
      break;
    }
    forMovableBoxes(ox, oz, ox + ux * limit, oz + uz * limit, (b) => {
      const r = rayBox(b, ox, oy, oz, ux, 0, uz, limit);
      if (!r || (best && r.t >= best.d)) return;
      let nx = r.nx, nz = r.nz;
      if (r.ny !== 0 || (nx === 0 && nz === 0)) { nx = -ux; nz = -uz; }
      best = { d: r.t, nx, nz };
    });
    return best && best.d <= limit ? best : null;
  }

  // Pierwszy punkt odcinka [0, L], w którym punkt wiodący (środek + radius w kierunku ruchu) opuszcza domenę.
  function domainExit(x0, z0, ux, uz, L, radius) {
    const lead = (s) => inDomain(map, x0 + ux * (s + radius), z0 + uz * (s + radius));
    if (!lead(0)) return 0;
    let prev = 0;
    for (let s = Math.min(SWEEP.domainStep, L); ; s = Math.min(s + SWEEP.domainStep, L)) {
      if (!lead(s)) {
        let a = prev, b = s;
        for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (lead(m)) a = m; else b = m; }
        return a;
      }
      prev = s;
      if (s >= L) return null;
    }
  }
  function domainNormal(x, z, ux, uz) {
    let nx = 0, nz = 0;
    for (let i = 0; i < 16; i++) {
      const a = 2 * Math.PI * i / 16, dx = Math.sin(a), dz = Math.cos(a);
      if (inDomain(map, x + dx * 0.05, z + dz * 0.05)) { nx += dx; nz += dz; }
    }
    const l = Math.hypot(nx, nz);
    if (!(l > 1e-6)) return [-ux, -uz];
    nx /= l; nz /= l;
    if (nx * ux + nz * uz > 0) { nx = -nx; nz = -nz; }
    return [nx, nz];
  }

  function circleHit(x0, z0, ux, uz, L, radius) {
    let best = null;
    forCells(circleGrid, x0 - radius, z0 - radius, x0 + ux * L + radius, z0 + uz * L + radius, (c) => {
      const R = c.r + radius, fx = x0 - c.x, fz = z0 - c.z;
      const b = fx * ux + fz * uz, cc = fx * fx + fz * fz - R * R;
      let s;
      if (cc <= 0) { if (b >= 0) return; s = 0; }          // już dotyka; odjazd nie jest przeszkodą
      else {
        const disc = b * b - cc;
        if (disc < 0) return;
        s = -b - Math.sqrt(disc);
        if (s < 0 || s > L) return;
      }
      if (best && s >= best.s) return;
      const px = x0 + ux * s - c.x, pz = z0 + uz * s - c.z, pl = Math.hypot(px, pz) || 1;
      best = { s, nx: px / pl, nz: pz / pl };
    });
    return best;
  }

  const stepG = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
  function sweepBody(x0, y0, z0, x1, z1, radius, height, out) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
    if (!(L > EPS) || !Number.isFinite(L + y0)) return false;
    const ux = dx / L, uz = dz / L, far = L + radius;
    // d: odległość środka od przeszkody liczona jak dla promienia (styk przy d = radius)
    let best = null, upper = false;
    SWEEP.heights.forEach((h, k) => {
      const r = rayObstacle(x0, y0 + h, z0, ux, uz, far);
      if (!r) return;
      if (k > 0) upper = true;
      if (!best || r.d < best.d) best = { ...r, low: k === 0 };
    });
    const circ = circleHit(x0, z0, ux, uz, L, radius);
    if (circ && (!best || circ.s + radius < best.d)) best = { d: circ.s + radius, nx: circ.nx, nz: circ.nz, wall: true };
    const s = domainExit(x0, z0, ux, uz, L, radius);
    if (s !== null && (!best || s + radius < best.d)) {
      const [nx, nz] = domainNormal(x0 + ux * (s + radius), z0 + uz * (s + radius), ux, uz);
      best = { d: s + radius, nx, nz, wall: true };
    }
    if (!best) return false;
    out.t = Math.min(1, Math.max(0, (best.d - radius) / L));
    out.nx = best.nx; out.nz = best.nz;
    if (best.wall || upper) out.stepHeight = Infinity;
    else {
      // próg: najwyższe podłoże tuż za punktem trafienia, w oknie do wysokości promienia 0,5 m
      let top = -Infinity;
      const lo = SWEEP.heights[0];
      for (const ahead of SWEEP.stepProbe) {
        const px = x0 + ux * (best.d + ahead), pz = z0 + uz * (best.d + ahead);
        if (probeGround(px, y0 + lo, pz, SWEEP.stepWindow - lo, 1e-3, stepG)) top = Math.max(top, stepG.y);
      }
      out.stepHeight = top > -Infinity ? Math.max(top - y0, lo) : Infinity;
    }
    return true;
  }

  function raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    const l = Math.hypot(dx, dy, dz);
    if (!(l > EPS) || !(maxDist > 0)) return null;
    dx /= l; dy /= l; dz /= l;
    ray.origin.set(ox, oy, oz);
    ray.direction.set(dx, dy, dz);
    const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, maxDist);
    let best = h ? h.distance : Infinity;
    for (const m of movables.values()) {
      if (m.held) continue;
      for (const b of m.boxes) {
        const r = rayBox(b, ox, oy, oz, dx, dy, dz, maxDist);
        if (r && r.t < best) best = r.t;
      }
    }
    return best <= maxDist ? best : null;
  }

  // --- ławki: przestawianie i stawianie ---

  // Okno sondy stoi na polu wysokości terenu (na mapie płaskiej: 0).
  function staticGround(x, z) {
    const h = hilly ? T.heightAt(x, z) : 0;
    return bvhGround(x, z, h + PLACE.probeTop, h + PLACE.probeTop - PLACE.probeDown);
  }

  // Najwyższe podłoże (jezdnia, chodnik, klin — nie wierzch obiektu ani budynku) pod (x, z): wypełnia out
  // { y, nx, ny, nz, surface } i zwraca true.
  const topY = (() => { collisionGeometry.computeBoundingBox(); return collisionGeometry.boundingBox.max.y + 1; })();
  const lowY = collisionGeometry.boundingBox.min.y - 1;
  function groundLevel(x, z, out) {
    if (!Number.isFinite(x + z)) return false;
    ray.origin.set(x, topY, z);
    ray.direction.set(0, -1, 0);
    let best = null;
    for (const h of bvh.raycast(ray, THREE.DoubleSide, 0, topY - lowY)) {
      if (kindAttr && kindAttr.getX(h.face.a) !== KIND_GROUND) continue;
      if (Math.abs(h.face.normal.y) < minNy) continue;
      if (!best || h.distance < best.distance) best = h;
    }
    if (!best) return false;
    let { x: nx, y: ny, z: nz } = best.face.normal;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const surf = surfAttr ? surfAttr.getX(best.face.a) : SURF_RASTER;
    out.y = topY - best.distance; out.nx = nx; out.ny = ny; out.nz = nz;
    out.surface = surf === SURF_RASTER ? surfaceOn(x, z, out.y) : surf;
    return true;
  }

  // Odległość wzdłuż kierunku (ux, uz) do granicy mapy, najwyżej BORDER.reach; Infinity, gdy dalej.
  function borderAhead(x, z, ux, uz) {
    if (!inDomain(map, x + ux * BORDER.reach, z + uz * BORDER.reach) || !inDomain(map, x + ux * BORDER.reach / 2, z + uz * BORDER.reach / 2)) {
      const s = domainExit(x, z, ux, uz, BORDER.reach, 0);
      return s === null ? Infinity : s;
    }
    return Infinity;
  }

  // Punkty obrysu ławki i wysokość, na której staje: najwyższy punkt podłoża pod obrysem (stoi poziomo,
  // nogi sięgają niżej). Zwraca null, gdy pod którymś punktem nie ma podłoża.
  function benchSeat(obj, p, rot) {
    const cand = { ...obj, p: [p[0], p[1]], rot, y: 0 };
    const boxes = collisionShapesFor(cand).filter((s) => s.kind === 'box').map(obb);
    let y = -Infinity;
    if (!staticGround(p[0], p[1])) return null;
    y = groundHit.y;
    if (hilly) for (const b of boxes) for (const [x, z] of rectCorners(b, 0)) if (staticGround(x, z) && groundHit.kind === KIND_GROUND && groundHit.y > y) y = groundHit.y;
    return y;
  }

  function moveObject(id, p, rot) {
    const m = movables.get(id);
    if (!m) return false;
    const obj = m.obj;
    obj.p = [p[0], p[1]];
    obj.rot = rot;
    const seat = benchSeat(obj, p, rot);
    if (seat !== null) obj.y = seat;
    if (!m.held) {
      link(m);
      index.replaceObject(id, grindEdgesFor(obj));
    }
    return true;
  }

  function setObjectHeld(id, held) {
    const m = movables.get(id);
    if (!m) return false;
    m.held = !!held;
    if (m.held) { unlink(m); index.removeObject(id); }
    else { link(m); index.replaceObject(id, grindEdgesFor(m.obj)); }
    return true;
  }

  // Ławki wracają na miejsca z pliku mapy. keepOut: punkty [x, z] (rider, znacznik sesji), na które ławka
  // nie może wrócić — ławka, której miejsce leży bliżej niż clear od takiego punktu, zostaje tam, gdzie stoi;
  // zostaje też ławka, na której miejscu stoi ławka zostawiona. Zwraca id zostawionych.
  function resetMovables({ keepOut = [], clear = 0 } = {}) {
    const home = new Map(), kept = new Set();
    const moved = (m) => m.obj.p[0] !== m.orig.p[0] || m.obj.p[1] !== m.orig.p[1] || (m.obj.rot || 0) !== m.orig.rot;
    if (keepOut.length) {
      for (const [id, m] of movables) {
        if (!moved(m)) continue;
        const boxes = collisionShapesFor({ ...m.obj, p: m.orig.p.slice(), rot: m.orig.rot, y: m.orig.y }).filter((s) => s.kind === 'box').map(obb);
        home.set(id, boxes);
        if (keepOut.some(([x, z]) => boxes.some((b) => distXZ(b, x, z) < clear - EPS))) kept.add(id);
      }
      for (let grew = kept.size > 0; grew;) {
        grew = false;
        for (const [id, boxes] of home) {
          if (kept.has(id)) continue;
          const blocked = [...kept].some((k) => {
            const cur = movables.get(k).held ? collisionShapesFor(movables.get(k).obj).filter((s) => s.kind === 'box').map(obb) : movables.get(k).boxes;
            return boxes.some((a) => cur.some((b) => rectsOverlap(a, PLACE.pad, b)));
          });
          if (blocked) { kept.add(id); grew = true; }
        }
      }
    }
    for (const [id, m] of movables) {
      if (!kept.has(id)) { m.obj.p = m.orig.p.slice(); m.obj.rot = m.orig.rot; m.obj.y = m.orig.y; }
      m.held = false;
      link(m);
      index.replaceObject(id, grindEdgesFor(m.obj));
    }
    return [...kept];
  }

  function movableState() {
    const out = {};
    for (const [id, m] of movables) {
      const o = m.obj;
      if (o.p[0] !== m.orig.p[0] || o.p[1] !== m.orig.p[1] || (o.rot || 0) !== m.orig.rot) out[id] = [o.p[0], o.p[1], o.rot || 0];
    }
    return out;
  }

  function nearestMovable(x, z, radius, out) {
    let best = null, bestD = Infinity;
    for (const [id, m] of movables) {
      if (m.held) continue;
      for (const b of m.boxes) {
        const d = distXZ(b, x, z);
        if (d < bestD) { bestD = d; best = id; }
      }
    }
    if (best === null || bestD > radius) return false;
    out.id = best; out.dist = bestD;
    return true;
  }

  const tmpBox = new THREE.Box3(), tmpMat = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), yAxis = new THREE.Vector3(0, 1, 0);
  function canPlace(id, p, rot, out) {
    const m = movables.get(id);
    out.reason = null;
    if (!m) return false;                       // nieznany obiekt albo klasa spoza movable
    const cand = { ...m.obj, p: [p[0], p[1]], rot, y: 0 };
    const boxes = collisionShapesFor(cand).filter((s) => s.kind === 'box').map(obb);
    // obrys: prostokąt lokalny obejmujący bryły
    const c = Math.cos(rot), s = Math.sin(rot);
    let lx0 = Infinity, lz0 = Infinity, lx1 = -Infinity, lz1 = -Infinity;
    for (const b of boxes) {
      for (const [x, z] of rectCorners(b, 0)) {
        const dx = x - p[0], dz = z - p[1], lx = dx * c - dz * s, lz = dx * s + dz * c;
        lx0 = Math.min(lx0, lx); lx1 = Math.max(lx1, lx); lz0 = Math.min(lz0, lz); lz1 = Math.max(lz1, lz);
      }
    }
    const at = (lx, lz) => [p[0] + lx * c + lz * s, p[1] - lx * s + lz * c];
    const pts = [[p[0], p[1]], at(lx0, lz0), at(lx1, lz0), at(lx1, lz1), at(lx0, lz1)];
    const fail = (reason) => { out.reason = reason; return false; };

    if (!pts.every(([x, z]) => inDomain(map, x, z))) return fail('bounds');
    if (!pts.every(([x, z]) => RIDEABLE.has(surfaceAt(x, z)))) return fail('surface');
    const ys = [];
    let centerKind = KIND_GROUND;
    // teren: podłoże pod ławką może być stokiem do maxSlope; nierówność liczy się ponad pole wysokości
    // (krawężnik i klin dalej odpadają), a ławka staje poziomo na najwyższym punkcie
    const nyMin = hilly ? 1 / Math.sqrt(1 + PLACE.maxSlope * PLACE.maxSlope) - 1e-6 : PLACE.levelNy;
    const rel = [];
    for (const [i, [x, z]] of pts.entries()) {
      if (!staticGround(x, z) || groundHit.ny < nyMin) return fail('level');
      if (i === 0) centerKind = groundHit.kind;
      ys.push(groundHit.y);
      rel.push(groundHit.y - (hilly ? T.heightAt(x, z) : 0));
    }
    if (rel.some((r) => Math.abs(r - rel[0]) > PLACE.levelTol + (hilly ? PLACE.meshTol : 0))) return fail('level');
    if (hilly && pts.some(([x, z], i) => i > 0 && Math.abs(ys[i] - ys[0]) > PLACE.maxSlope * Math.hypot(x - p[0], z - p[1]) + PLACE.levelTol + PLACE.meshTol)) return fail('level');
    const y = Math.max(...ys);
    // static: bryła uniesiona o lift przecina siatkę, punkt obrysu pod dachem albo środek na innym obiekcie
    if (centerKind !== KIND_GROUND) return fail('static');
    for (const b of collisionShapesFor({ ...cand, y })) {
      if (b.kind !== 'box') continue;
      tmpBox.min.set(-b.sx / 2, -b.sy / 2, -b.sz / 2);
      tmpBox.max.set(b.sx / 2, b.sy / 2, b.sz / 2);
      tmpMat.compose(new THREE.Vector3(b.cx, b.cy + PLACE.lift, b.cz), tmpQ.setFromAxisAngle(yAxis, b.rot || 0), new THREE.Vector3(1, 1, 1));
      if (bvh.intersectsBox(tmpBox, tmpMat)) return fail('static');
    }
    for (const [x, z] of pts) {
      ray.origin.set(x, y + PLACE.lift, z);
      ray.direction.set(0, 1, 0);
      if (bvh.raycastFirst(ray, THREE.DoubleSide, 0, PLACE.roofCheck)) return fail('static');
    }
    // object: obrys powiększony o pad a inne ławki, drzewa i latarnie
    const fp = obb({ cx: at((lx0 + lx1) / 2, (lz0 + lz1) / 2)[0], cy: 0, cz: at((lx0 + lx1) / 2, (lz0 + lz1) / 2)[1],
      sx: lx1 - lx0, sy: 0, sz: lz1 - lz0, rot });
    const ext = Math.max(lx1 - lx0, lz1 - lz0) + PLACE.pad + 1;
    let hitObj = false;
    forMovableBoxes(p[0] - ext, p[1] - ext, p[0] + ext, p[1] + ext, (b, other) => {
      if (!hitObj && other !== m && rectsOverlap(fp, PLACE.pad, b)) hitObj = true;
    });
    if (hitObj) return fail('object');
    forCells(circleGrid, p[0] - ext, p[1] - ext, p[0] + ext, p[1] + ext, (cc) => {
      if (!hitObj && distXZ(fp, cc.x, cc.z) <= cc.r + PLACE.pad) hitObj = true;
    });
    if (hitObj) return fail('object');
    return true;
  }

  return {
    bounds,
    ramps: pipesFor(map.objects),      // [rampy] rampy liczone ze wzoru (physics/ride-ramp.js)
    probeGround,
    sweepBody,
    nearestGrindEdge: (x, y, z, radius, out) => index.nearest(x, y, z, radius, out),
    edgePointAt: (edgeId, u, out) => index.pointAt(edgeId, u, out),
    surfaceAt,
    raycast,
    get edgeCount() { return index.count; },
    moveObject,
    setObjectHeld,
    canPlace,
    nearestMovable,
    movableState,
    resetMovables,
    getObject: (id) => objects.get(id) ?? null,
    groundLevel,
    borderAhead,
    // wysokość pola terenu w punkcie (bez krawężników i obiektów); 0 na mapie płaskiej
    terrainY: (x, z) => T.heightAt(x, z),
    // poziom tafli wody przy (x, z) na mapie z terenem (sondy podłoża trafiają tam w dno, o `bed` niżej);
    // null: mapa płaska albo w tym oczku pola wysokości nie ma wody
    waterLevel: (x, z) => { if (!hilly || !T.water) return null; const y = waterLevel(x, z); return Number.isFinite(y) ? y : null; },
    hilly,
    underLift,                 // krawężnik + zapas: tyle nad stopami może leżeć wierzch chodnika, którego lico rider minął
  };
}
