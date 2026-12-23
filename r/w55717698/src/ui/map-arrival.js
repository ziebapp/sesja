// Przeniesienie z mapy: gdzie postawić ridera. Czysta geometria 2D na danych mapy (obrysy obiektów,
// budynki, drzewa, latarnie, raster nawierzchni); bez three.js i bez DOM.
// Miejsce przed przeszkodą: wolny, twardy punkt 6–10 m przed nią na jej naturalnej linii najazdu,
// przodem do przeszkody. Gdy takiego nie ma: dowolny wolny punkt 6–10 m od obrysu, na końcu najbliższy wolny.
import { collisionShapesFor, MOVABLE } from '../map/furniture.js';
import { isPipe } from '../physics/ramp-shape.js';
import { inDomain } from '../map/zones.js';
import { Surface } from '../vehicles/params.js';

export const ARRIVE = Object.freeze({
  dists: [8, 7, 9, 6, 10],   // m przed przeszkodą, w kolejności prób
  clear: 0.6,                // m wolnego miejsca wokół punktu
  pathClear: 0.25,           // m wolnego miejsca wzdłuż dojazdu
  pathStep: 0.5,             // m między próbkami dojazdu
  stepUp: 0.03,              // m: wyższy próg na dojeździe (krawężnik pod górę) zatrzymałby deskę
  side: 0.35,                // m od krawędzi murka albo raila: jazda obok, nie w czoło
  popReach: 0.5,             // m: na taki podest da się wskoczyć (wysokość ollie)
  ringStep: 2,               // m między próbkami wokół obrysu
  searchMax: 60,             // m: zasięg szukania najbliższego wolnego punktu
  pointMax: 30,              // m: zasięg dla punktu wskazanego na mapie
  flatReach: 0.3,            // m: w tym promieniu podłoże ma być równe (bez krawężnika i klina obniżenia)
  flatTol: 0.01,             // m
  minNy: 0.93,               // teren: najmniejsza składowa pionowa normalnej podłoża w samym punkcie (jak przy wstawaniu)
  maxSlope: 0.3,             // teren: największy stok miejsca, na którym rider staje po przeniesieniu
  meshTol: 0.05,             // m: teren — o tyle siatka podłoża może odejść od pola wysokości na odcinku próbki
});

// Pnie drzew i latarnie: te same promienie co w map/world.js (test pilnuje zgodności).
export const TREE_TRUNK = 0.08;
export const LAMP_R = 0.07;

const CELL = 8;
const HARD = new Set([Surface.ASPHALT, Surface.SLABS, Surface.PAVERS, Surface.SETT, Surface.COBBLES, Surface.YARD, Surface.OSB]);
const STEP_RISE = 0.15;       // wysokość stopnia (map/furniture.js)

function segDist(px, pz, ax, az, bx, bz) {
  const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / l2)) : 0;
  return Math.hypot(px - ax - ex * t, pz - az - ez * t);
}

function inRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function ringDist(x, z, r) {
  let d = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) d = Math.min(d, segDist(x, z, r[j], r[j + 1], r[i], r[i + 1]));
  return d;
}

// Odległość punktu od kształtu kolizyjnego w rzucie z góry (0 wewnątrz).
function shapeDist(s, x, z) {
  if (s.kind === 'box') {
    const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0);
    const dx = x - s.cx, dz = z - s.cz;
    const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
    return Math.hypot(Math.max(Math.abs(lx) - s.sx / 2, 0), Math.max(Math.abs(lz) - s.sz / 2, 0));
  }
  if (!s.ring) s.ring = s.corners.flatMap(p => [p[0], p[2]]);
  return inRing(x, z, s.ring) ? 0 : ringDist(x, z, s.ring);
}

function shapeBox(s) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const add = (x, z) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); };
  if (s.kind === 'box') {
    const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const lx = a * s.sx / 2, lz = b * s.sz / 2;
      add(s.cx + lx * c + lz * sn, s.cz - lx * sn + lz * c);
    }
  } else for (const p of s.corners) add(p[0], p[2]);
  return [x0, z0, x1, z1];
}

// Indeks przeszkód mapy. getObject(id): bieżący stan obiektu (ławki przestawia gracz); bez niego stan z pliku.
export function createObstacleIndex(map, { getObject = null } = {}) {
  const grid = new Map();
  const put = (box, item) => {
    for (let ix = Math.floor((box[0] - 1) / CELL); ix <= Math.floor((box[2] + 1) / CELL); ix++) {
      for (let iz = Math.floor((box[1] - 1) / CELL); iz <= Math.floor((box[3] + 1) / CELL); iz++) {
        const k = `${ix},${iz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(item);
      }
    }
  };
  const movable = [];
  for (const o of map.objects || []) {
    if (MOVABLE.includes(o.cls)) { movable.push(o); continue; }
    for (const s of collisionShapesFor(o)) put(shapeBox(s), { id: o.id, shape: s });
  }
  for (const t of map.trees || []) {
    const r = TREE_TRUNK * t.crownR;
    put([t.p[0] - r, t.p[1] - r, t.p[0] + r, t.p[1] + r], { id: null, circle: [t.p[0], t.p[1], r] });
  }
  for (const l of map.lamps || []) put([l.p[0] - LAMP_R, l.p[1] - LAMP_R, l.p[0] + LAMP_R, l.p[1] + LAMP_R], { id: null, circle: [l.p[0], l.p[1], LAMP_R] });
  for (const b of map.buildings || []) {
    if (!b.outer || b.outer.length < 6) continue;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < b.outer.length; i += 2) {
      x0 = Math.min(x0, b.outer[i]); x1 = Math.max(x1, b.outer[i]); z0 = Math.min(z0, b.outer[i + 1]); z1 = Math.max(z1, b.outer[i + 1]);
    }
    put([x0, z0, x1, z1], { id: null, building: b });
  }
  const S = map.ground.surface, B = map.bounds, data = map.surfaceData;

  function surfaceAt(x, z) {
    const col = Math.floor((x - B[0]) / S.cell), row = Math.floor((z - B[1]) / S.cell);
    if (!data || !(col >= 0 && col < S.cols && row >= 0 && row < S.rows)) return -1;
    return data[row * S.cols + col];
  }

  // Odległość do najbliższej przeszkody, liczona tylko do `limit` (dalej zwraca limit). skipId: obiekt pomijany.
  function clearance(x, z, limit, skipId = null) {
    let best = limit;
    const cell = grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (cell) {
      for (const it of cell) {
        if (it.shape) {
          if (it.id !== skipId) best = Math.min(best, shapeDist(it.shape, x, z));
        } else if (it.circle) {
          best = Math.min(best, Math.max(0, Math.hypot(x - it.circle[0], z - it.circle[1]) - it.circle[2]));
        } else {
          const b = it.building;
          const inHole = (b.holes || []).some(h => h && h.length >= 6 && inRing(x, z, h));
          if (inRing(x, z, b.outer) && !inHole) return 0;
          best = Math.min(best, ringDist(x, z, b.outer));
          for (const h of b.holes || []) if (h && h.length >= 6) best = Math.min(best, ringDist(x, z, h));
        }
        if (best <= 0) return 0;
      }
    }
    for (const m of movable) {
      if (m.id === skipId) continue;
      const cur = (getObject && getObject(m.id)) || m;
      if (Math.abs(cur.p[0] - x) > limit + 3 || Math.abs(cur.p[1] - z) > limit + 3) continue;
      for (const s of collisionShapesFor(cur)) best = Math.min(best, shapeDist(s, x, z));
    }
    return best;
  }

  // 'hard' (twarda nawierzchnia), 'soft' (trawa) albo null (woda, schody, poza miastem albo na jego brzegu).
  function ground(x, z) {
    const m = ARRIVE.clear;
    if (!inDomain(map, x, z) || !inDomain(map, x - m, z) || !inDomain(map, x + m, z) || !inDomain(map, x, z - m) || !inDomain(map, x, z + m)) return null;
    const code = surfaceAt(x, z);
    if (HARD.has(code)) return 'hard';
    return code === Surface.GRASS ? 'soft' : null;
  }

  const current = id => (getObject && getObject(id)) || (map.objects || []).find(o => o.id === id) || null;

  return {
    surfaceAt, clearance, ground, current,
    isFree: (x, z, clear = ARRIVE.clear, skipId = null) => clearance(x, z, clear, skipId) >= clear,
  };
}

// ---- linie najazdu ----

// Obrys obiektu w jego układzie lokalnym (oś długa = lokalne z): [x0, z0, x1, z1].
export function localBox(obj) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const add = (x, z) => {
    const dx = x - obj.p[0], dz = z - obj.p[1];
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    x0 = Math.min(x0, lx); x1 = Math.max(x1, lx); z0 = Math.min(z0, lz); z1 = Math.max(z1, lz);
  };
  for (const sh of collisionShapesFor(obj)) {
    if (sh.kind === 'box') {
      const cc = Math.cos(sh.rot || 0), sn = Math.sin(sh.rot || 0);
      for (const [a, d] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const lx = a * sh.sx / 2, lz = d * sh.sz / 2;
        add(sh.cx + lx * cc + lz * sn, sh.cz - lx * sn + lz * cc);
      }
    } else for (const p of sh.corners) add(p[0], p[2]);
  }
  if (!Number.isFinite(x0 + z0 + x1 + z1)) return [0, 0, 0, 0];
  return [x0, z0, x1, z1];
}

// Lokalne → świat dla obiektu (jak frame() w map/furniture.js).
function toWorld(obj, lx, lz) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  return [obj.p[0] + lx * c + lz * s, obj.p[1] - lx * s + lz * c];
}
function dirWorld(obj, lx, lz) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  return [lx * c + lz * s, -lx * s + lz * c];
}

// Najazdy obiektu w układzie lokalnym: { at: [lx, lz] punkt obrysu, dir: [lx, lz] kierunek jazdy, lat: [...] }.
// fixed: kolejność wynika z kształtu (wyższy koniec, strona łuku); inaczej wybiera się koniec bliżej jezdni.
export function approachLines(obj) {
  const [x0, z0, x1, z1] = localBox(obj);
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, hw = (x1 - x0) / 2;
  const lo = { at: [mx, z0], dir: [0, 1] }, hi = { at: [mx, z1], dir: [0, -1] };
  const wide = [0, 0.6, -0.6, 1.2, -1.2];
  const beside = [hw + ARRIVE.side, -(hw + ARRIVE.side), 0];
  const withLat = (lines, lat) => lines.map(l => ({ ...l, lat }));
  switch (obj.cls) {
    case 'ledge': case 'rail': case 'picnic': case 'bench90':
      return { fixed: false, lines: withLat([lo, hi], beside) };
    case 'bench':          // przód siedziska to lokalne +x
      return { fixed: false, lines: withLat([lo, hi], [hw + ARRIVE.side, -(hw + ARRIVE.side), 0]) };
    case 'stairs': {
      // lokalne z < 0 to podest (wyższy koniec), bieg schodzi w stronę +z. Z góry tylko wtedy, gdy na podest
      // da się wskoczyć; na wysoki wjeżdża się biegiem od dołu.
      const top = { at: [mx, z0], dir: [0, 1] }, bottom = { at: [mx, z1], dir: [0, -1] };
      const reachable = (obj.n || 0) * STEP_RISE <= ARRIVE.popReach + 1e-9;
      return { fixed: true, lines: withLat(reachable ? [top, bottom] : [bottom, top], [0, 0.5, -0.5, 1, -1]) };
    }
    case 'bank': case 'kicker': case 'quarter':      // wznosi się w stronę +z: najazd od stopy
      return { fixed: true, lines: withLat([lo], wide) };
    case 'funbox':                                    // najazdy z obu końców
      return { fixed: false, lines: withLat([lo, hi], wide) };
    case 'miniramp':                                  // wjazd na płaskie dno z otwartego boku, łuki po obu stronach (rampę ze wzoru obsługuje pipeArrival)
      return { fixed: false, lines: withLat([{ at: [x0, mz], dir: [1, 0] }, { at: [x1, mz], dir: [-1, 0] }], wide) };
    default:
      return { fixed: false, lines: withLat([lo, hi], wide) };
  }
}

// Najbliższy punkt obrysu obiektu (prostokąt lokalny) do punktu świata.
export function nearestOnObject(obj, x, z) {
  const [x0, z0, x1, z1] = localBox(obj);
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  const dx = x - obj.p[0], dz = z - obj.p[1];
  const lx = Math.min(x1, Math.max(x0, dx * c - dz * s)), lz = Math.min(z1, Math.max(z0, dx * s + dz * c));
  return toWorld(obj, lx, lz);
}

const yawTo = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

// Równe podłoże wokół punktu. groundY(x, z): wysokość podłoża z fizyki świata; bez niej nie ma czego sprawdzać.
// baseY(x, z): pole wysokości terenu — równość liczy się ponad nie (stok jest równy, krawężnik i klin nie).
export function flat(groundY, x, z, baseY = null) {   // [znajdź] eksport: z tej samej próby korzysta crew-arrival.js
  if (!groundY) return true;
  const rel = (px, pz) => groundY(px, pz) - (baseY ? baseY(px, pz) : 0);
  const y = rel(x, z), r = ARRIVE.flatReach, tol = ARRIVE.flatTol + (baseY ? ARRIVE.meshTol : 0);
  if (!Number.isFinite(y)) return false;
  for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
    if (!(Math.abs(rel(x + dx, z + dz) - y) <= tol)) return false;
  }
  // teren: nie na stromym stoku (rider po przeniesieniu stoi)
  if (baseY) {
    const sx = (groundY(x + r, z) - groundY(x - r, z)) / (2 * r), sz = (groundY(x, z + r) - groundY(x, z - r)) / (2 * r);
    if (!(Math.hypot(sx, sz) <= ARRIVE.maxSlope)) return false;
    // … ani na wąskim pochyłym trójkącie siatki podłoża, którego sondy wokół punktu nie widzą
    // (groundY.ny: składowa pionowa normalnej podłoża w punkcie, gdy wołający ją zna)
    if (groundY.ny && !(groundY.ny(x, z) >= ARRIVE.minNy)) return false;
  }
  return true;
}

// Czy dojazd z (x, z) do celu jest przejezdny: twardo, bez przeszkód i bez progu pod górę.
// groundY(x, z): wysokość podłoża (z fizyki świata); bez niej progi nie są sprawdzane.
function pathOk(index, x, z, tx, tz, skipId, groundY, baseY = null) {
  const L = Math.hypot(tx - x, tz - z);
  const n = Math.floor((L - 0.4) / ARRIVE.pathStep);
  // próg liczy się ponad pole wysokości terenu: stok pod górę nie jest progiem
  const gy = groundY && baseY ? (px, pz) => groundY(px, pz) - baseY(px, pz) : groundY;
  const stepUp = ARRIVE.stepUp + (baseY ? ARRIVE.meshTol : 0);
  let prev = gy ? gy(x, z) : NaN;
  for (let i = 1; i <= n; i++) {
    const t = i * ARRIVE.pathStep / L;
    const px = x + (tx - x) * t, pz = z + (tz - z) * t;
    if (index.ground(px, pz) !== 'hard') return false;
    if (index.clearance(px, pz, ARRIVE.pathClear, skipId) < ARRIVE.pathClear) return false;
    if (gy) {
      const y = gy(px, pz);
      if (!Number.isFinite(y) || (Number.isFinite(prev) && y - prev > stepUp)) return false;
      prev = y;
    }
  }
  return true;
}

// Rampa ze wzoru (halfpipe): rider staje na płaskim dnie, ćwierć długości dna przed środkiem, TWARZĄ DO ŚCIANY —
// nigdy w poprzek rampy (jazda po rampie i kamera z boku zaczynają od razu we właściwym układzie).
export function pipeArrival(obj) {
  const back = (obj.flat || 0) / 4;
  const [x, z] = toWorld(obj, 0, -back), [ax, az] = toWorld(obj, 0, (obj.flat || 0) / 2 + (obj.r || 0));
  return { x, z, yaw: yawTo(x, z, ax, az), aim: [ax, az], ground: 'hard', pass: 1 };
}

// Miejsce dla ridera przed obiektem: { x, z, yaw, aim: [x, z], ground: 'hard' | 'soft', pass }.
// pass 1: linia najazdu z wolnym dojazdem; 2: linia najazdu; 3: dowolna strona obrysu; 4: najbliższy wolny punkt.
// null: w zasięgu nie ma gdzie stanąć.
export function arrivalPose(index, obj, { groundY = null, baseY = null } = {}) {
  if (!obj || !obj.p) return null;
  if (isPipe(obj)) return pipeArrival(obj);
  const { fixed, lines } = approachLines(obj);
  const cands = lines.map((l) => {
    const list = [];
    for (const lat of l.lat) {
      const at = [l.at[0] + (l.dir[0] === 0 ? lat : 0), l.at[1] + (l.dir[0] === 0 ? 0 : lat)];
      const [ax, az] = toWorld(obj, at[0], at[1]);
      const [ux, uz] = dirWorld(obj, l.dir[0], l.dir[1]);
      for (const d of ARRIVE.dists) list.push({ x: ax - ux * d, z: az - uz * d, ax, az });
    }
    return list;
  });
  const usable = c => index.ground(c.x, c.z) === 'hard' && index.isFree(c.x, c.z) && flat(groundY, c.x, c.z, baseY);
  // koniec bliżej jezdni: ten, którego najazd leży na asfalcie; potem ten z większą liczbą wolnych miejsc
  const order = cands.map((list, i) => {
    const free = list.filter(usable);
    const road = free.some(c => index.surfaceAt(c.x, c.z) === Surface.ASPHALT) ? 1 : 0;
    return { i, free, score: fixed ? 0 : road * 1000 + free.length };
  }).sort((a, b) => b.score - a.score || a.i - b.i);
  const done = (c, ground, pass) => ({ x: c.x, z: c.z, yaw: yawTo(c.x, c.z, c.ax, c.az), aim: [c.ax, c.az], ground, pass });

  for (const o of order) for (const c of o.free) if (pathOk(index, c.x, c.z, c.ax, c.az, obj.id, groundY, baseY)) return done(c, 'hard', 1);
  for (const o of order) if (o.free.length) return done(o.free[0], 'hard', 2);

  // wokół obrysu: każdy bok, co ringStep, w odległości 6–10 m, przodem do najbliższego punktu obrysu
  const [x0, z0, x1, z1] = localBox(obj);
  const ring = [];
  const side = (ax, az, bx, bz, nx, nz) => {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / ARRIVE.ringStep));
    for (let i = 0; i <= n; i++) {
      const t = n === 0 ? 0.5 : i / n, lx = ax + (bx - ax) * t, lz = az + (bz - az) * t;
      const [wx, wz] = toWorld(obj, lx, lz), [ux, uz] = dirWorld(obj, nx, nz);
      for (const d of ARRIVE.dists) ring.push({ x: wx + ux * d, z: wz + uz * d, ax: wx, az: wz, d, off: Math.abs(t - 0.5) });
    }
  };
  side(x0, z0, x1, z0, 0, -1); side(x0, z1, x1, z1, 0, 1); side(x0, z0, x0, z1, -1, 0); side(x1, z0, x1, z1, 1, 0);
  ring.sort((a, b) => ARRIVE.dists.indexOf(a.d) - ARRIVE.dists.indexOf(b.d) || a.off - b.off);
  const ringFree = ring.filter(usable);
  for (const c of ringFree) if (pathOk(index, c.x, c.z, c.ax, c.az, obj.id, groundY, baseY)) return done(c, 'hard', 3);
  if (ringFree.length) return done(ringFree[0], 'hard', 3);
  for (const c of ring) if (index.ground(c.x, c.z) === 'soft' && index.isFree(c.x, c.z) && flat(groundY, c.x, c.z, baseY)) return done(c, 'soft', 3);

  const [cx, cz] = toWorld(obj, (x0 + x1) / 2, (z0 + z1) / 2);
  const p = freePointNear(index, cx, cz, { max: ARRIVE.searchMax, groundY, baseY });
  if (!p) return null;
  const [ax, az] = nearestOnObject(obj, p.x, p.z);
  return done({ x: p.x, z: p.z, ax, az }, p.ground, 4);
}

// Najbliższy wolny punkt do (x, z): najpierw twardy, potem trawa. { x, z, ground } albo null.
// wet(x, z): miejsce pod wodą mimo trawy w rastrze (teren: zalany brzeg) — odpada.
export function freePointNear(index, x, z, { max = ARRIVE.pointMax, step = 0.5, groundY = null, baseY = null, wet = null } = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  let soft = null;
  const test = (px, pz) => {
    const g = index.ground(px, pz);
    if (!g || !index.isFree(px, pz) || !flat(groundY, px, pz, baseY) || (wet && wet(px, pz))) return null;
    if (g === 'hard') return { x: px, z: pz, ground: g };
    if (!soft) soft = { x: px, z: pz, ground: g };
    return null;
  };
  const here = test(x, z);
  if (here) return here;
  for (let r = step; r <= max + 1e-9; r += step) {
    // trawa blisko wygrywa z twardym dopiero wtedy, gdy twardego nie ma w promieniu 8 m dalej
    if (soft && r > Math.hypot(soft.x - x, soft.z - z) + 8) return soft;
    const n = Math.max(8, Math.ceil(2 * Math.PI * r / step));
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n;
      const hit = test(x + r * Math.sin(a), z + r * Math.cos(a));
      if (hit) return hit;
    }
  }
  return soft;
}
