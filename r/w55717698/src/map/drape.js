// Sadzanie obiektów mapy na terenie. Bez three.js.
// groundY(x, z): wysokość najwyższej powierzchni podłoża pod punktem (wierzch bloku albo jezdnia).
//
// Obiekt dostaje:
//   y    wysokość płaszczyzny podstawy w obj.p,
//   sl   [ax, az] spadki tej płaszczyzny wzdłuż lokalnych osi (murki, poręcze i reszta idą ze stokiem),
//   dn   o ile bryły sięgają pod płaszczyznę (nic nie wisi nad ziemią od strony spadku),
//   base bezwzględna wysokość dołu ścian pochylni,
//   y0   wysokość z pliku mapy (nad jezdnią; dla mapy światła),
//   ys   ogrodzenie: wysokość podłoża w każdym punkcie.
// Płaszczyzna przechodzi przez najwyższy (względem siebie) punkt podłoża pod obrysem, więc wierzch
// nie jest zakopany. Ławki (ruchome), stoły i komin stoją poziomo; tak samo obiekty rysowane bez spadku:
// rampa ze wzoru (fizyka liczy ją od poziomego dna), trybuny, ławka z lat 90., ścianka tenisowa i scenki miejsc.
import { collisionShapesFor, MOVABLE } from './furniture.js';

export const DRAPE = { level: new Set([...MOVABLE, 'picnic', 'chimney', 'terrace', 'bench90']), maxSlope: 0.35, minSpan: 0.6, step: 2, sink: 0.02 };

// Punkty kontrolne obrysu w układzie lokalnym: narożniki brył, środki i punkty co `step` wzdłuż boków.
function samples(obj) {
  const flatObj = { ...obj, y: 0, sl: undefined, dn: 0, ys: undefined };
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  const out = [[0, 0]];
  const local = (x, z) => { const dx = x - obj.p[0], dz = z - obj.p[1]; return [dx * c - dz * s, dx * s + dz * c]; };
  const edge = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / DRAPE.step));
    for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  };
  for (const sh of collisionShapesFor(flatObj)) {
    let ring;
    if (sh.kind === 'box') {
      const bc = Math.cos(sh.rot || 0), bs = Math.sin(sh.rot || 0);
      ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
        const lx = u * sh.sx / 2, lz = v * sh.sz / 2;
        return local(sh.cx + lx * bc + lz * bs, sh.cz - lx * bs + lz * bc);
      });
    } else ring = sh.corners.map((q) => local(q[0], q[2]));
    for (let i = 0; i < ring.length; i++) edge(ring[i], ring[(i + 1) % ring.length]);
  }
  return out;
}

export function drapeObject(obj, groundY) {
  const y0 = obj.y0 ?? obj.y ?? 0;
  if (obj.cls === 'fence' && obj.pts) {
    const ys = [];
    for (let i = 0; i < obj.pts.length; i += 2) { const g = groundY(obj.pts[i], obj.pts[i + 1]); ys.push(Number.isFinite(g) ? g : 0); }
    return { ...obj, y0, y: Math.min(...ys), ys, dn: 0.3 };
  }
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  const pts = [];
  for (const [lx, lz] of samples(obj)) {
    const g = groundY(obj.p[0] + lx * c + lz * s, obj.p[1] - lx * s + lz * c);
    if (Number.isFinite(g)) pts.push([lx, lz, g]);
  }
  if (!pts.length) return { ...obj, y0 };
  let ax = 0, az = 0;
  // src 'lm': schody i podjazd przy budynku charakterystycznym (podest ma trafić w próg wejścia)
  const level = DRAPE.level.has(obj.cls) || (obj.cls === 'miniramp' && obj.r > 0) || obj.look === 'tenniswall' || (obj.src === 'lm' && (obj.cls === 'stairs' || obj.cls === 'ramp'));
  if (!level) {
    // płaszczyzna najmniejszych kwadratów; wąski wymiar nie dostaje spadku
    let n = pts.length, mx = 0, mz = 0, mg = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [lx, lz, g] of pts) { mx += lx; mz += lz; mg += g; x0 = Math.min(x0, lx); x1 = Math.max(x1, lx); z0 = Math.min(z0, lz); z1 = Math.max(z1, lz); }
    mx /= n; mz /= n; mg /= n;
    let sxx = 0, sxz = 0, szz = 0, sxg = 0, szg = 0;
    for (const [lx, lz, g] of pts) { const dx = lx - mx, dz = lz - mz, dg = g - mg; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; sxg += dx * dg; szg += dz * dg; }
    const wide = x1 - x0 >= DRAPE.minSpan, long = z1 - z0 >= DRAPE.minSpan;
    if (wide && long) {
      const det = sxx * szz - sxz * sxz;
      if (det > 1e-9) { ax = (sxg * szz - szg * sxz) / det; az = (szg * sxx - sxg * sxz) / det; }
    } else if (long && szz > 1e-9) az = szg / szz;
    else if (wide && sxx > 1e-9) ax = sxg / sxx;
    const g = Math.hypot(ax, az);
    if (g > DRAPE.maxSlope) { ax *= DRAPE.maxSlope / g; az *= DRAPE.maxSlope / g; }
  }
  let top = -Infinity, low = Infinity;
  for (const [lx, lz, g] of pts) { top = Math.max(top, g - ax * lx - az * lz); low = Math.min(low, g); }
  // ławka (ruchoma) ma bryłę bez zagłębienia: stoi poziomo na najwyższym punkcie, nogi dorysowuje siatka ławek
  if (MOVABLE.includes(obj.cls)) return { ...obj, y0, y: Math.round(top * 1e4) / 1e4 };
  let dn = 0;
  for (const [lx, lz, g] of pts) dn = Math.max(dn, top + ax * lx + az * lz - g);
  const r = (v) => Math.round(v * 1e4) / 1e4;
  const out = { ...obj, y0, y: r(top), dn: r(dn + DRAPE.sink), base: r(low - DRAPE.sink) };
  if (ax || az) out.sl = [ax, az]; else delete out.sl;
  return out;
}

// Wysokość płaszczyzny podstawy obiektu w punkcie lokalnym (lx, lz).
export const baseAt = (obj, lx, lz) => obj.y + (obj.sl ? obj.sl[0] * lx + obj.sl[1] * lz : 0);

// Próg wejścia budynku charakterystycznego na terenie: budynek stoi na najwyższym punkcie swojego obrysu, schody
// wejścia (obiekt `stairs` ze źródła 'lm' przy jego ścianie) na podłożu przed wejściem — próg portalu (lm.door.sill,
// liczony od podstawy budynku) ląduje na wysokości podestu schodów. Zwraca budynek (kopię, gdy próg się zmienił).
// base: wysokość podstawy budynku w świecie, stairRise: wysokość stopnia.
export function doorOnStairs(b, objects, base, stairRise, reach = 3) {
  if (!b.lm || !b.lm.door) return b;
  let best = null;
  for (const o of objects) {
    if (o.src !== 'lm' || o.cls !== 'stairs') continue;
    let d = Infinity;
    for (let i = 0, n = b.outer.length, j = n - 2; i < n; j = i, i += 2) {
      const ax = b.outer[j], az = b.outer[j + 1], ex = b.outer[i] - ax, ez = b.outer[i + 1] - az, l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((o.p[0] - ax) * ex + (o.p[1] - az) * ez) / l2)) : 0;
      d = Math.min(d, Math.hypot(o.p[0] - ax - ex * t, o.p[1] - az - ez * t));
    }
    if (d <= reach && (!best || d < best.d)) best = { d, o };
  }
  if (!best) return b;
  const sill = Math.round((best.o.y + best.o.n * stairRise - base) * 1e4) / 1e4;
  return { ...b, lm: { ...b.lm, door: { ...b.lm.door, sill } } };
}

// Budynek na terenie: podstawa na najniższym punkcie obrysu (ściany sięgają ziemi od strony spadku),
// rise = różnica między najwyższym i najniższym punktem. Próbki: wierzchołki i punkty co `step` na bokach.
export function buildingBase(b, groundY, step = 2) {
  let lo = Infinity, hi = -Infinity;
  for (const ring of [b.outer, ...(b.holes || [])]) {
    const n = ring.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
      const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
      for (let q = 0; q < k; q++) {
        const g = groundY(ax + (bx - ax) * q / k, az + (bz - az) * q / k);
        if (Number.isFinite(g)) { if (g < lo) lo = g; if (g > hi) hi = g; }
      }
    }
  }
  if (!(lo < Infinity)) return { base: 0, rise: 0 };
  return { base: lo, rise: hi - lo };
}
