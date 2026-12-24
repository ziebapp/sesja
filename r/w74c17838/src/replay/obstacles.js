// Przeszkody mapy dla ujęć: obrys każdej przeszkody (prostokąt w jej układzie) i szybkie pytanie „nad czym
// jest rider”. Służy do rozpoznania schodów, poręczy, wysokich krawędzi i przeszkód z ręcznie ustawionych
// spotów (maps/*.spots.json → obiekty mapy z src: 'hand'). Czysta logika.

const STAIRS = { rise: 0.15, tread: 0.32, handrail: 0.90, cheek: 0.4 };   // jak w map/furniture.js
const BENCH = { len: 1.8, depth: 0.45, seat: 0.45 };
const SCENERY = new Set(['fence', 'canopy', 'chimney']);
const CELL = 16;

// Obrys przeszkody w jej układzie: połowa szerokości (lokalne x), zakres wzdłuż (lokalne z), wysokość krawędzi.
export function footprint(o) {
  switch (o.cls) {
    case 'ledge': return { hx: o.w / 2, z0: -o.len / 2, z1: o.len / 2, h: o.h };
    case 'rail': return { hx: 0.1, z0: -o.len / 2, z1: o.len / 2, h: o.h };
    case 'stairs': return { hx: o.w / 2 + (o.cheeks ? STAIRS.cheek : 0), z0: -o.podium, z1: o.n * STAIRS.tread, h: o.n * STAIRS.rise };
    case 'bench': return { hx: BENCH.depth / 2, z0: -BENCH.len / 2, z1: BENCH.len / 2, h: BENCH.seat };
    case 'planter': {
      if (o.round || o.r) { const r = o.r || 1; return { hx: r, z0: -r, z1: r, h: o.h ?? 0.5 }; }
      return { hx: (o.w ?? 1.2) / 2, z0: -(o.len ?? 2.4) / 2, z1: (o.len ?? 2.4) / 2, h: o.h ?? 0.5 };
    }
    case 'bank': { const run = o.h / Math.tan((o.deg || 20) * Math.PI / 180); return { hx: o.w / 2, z0: -run / 2, z1: run / 2, h: o.h }; }
    case 'picnic': return { hx: 0.95, z0: -0.9, z1: 0.9, h: 0.7 };
    case 'bench90': return { hx: 0.3, z0: -(o.len ?? 6) / 2, z1: (o.len ?? 6) / 2, h: 0.8 };
    default: {
      // rampy (miniramp, quarter, funbox, kicker): obrys z zapasem, dokładny kształt nie jest tu potrzebny
      const w = o.w ?? 3, l = (o.len ?? 0) + (o.flat ?? 0) + 2 * (o.deck ?? 0) + (o.top ?? 0) + 2 * (o.h ?? 1) * 1.6;
      return { hx: w / 2, z0: -l / 2, z1: l / 2, h: o.h ?? 0.5 };
    }
  }
}

export const isHandSpot = o => !!o && o.src === 'hand';
// Identyfikator spotu z identyfikatora obiektu: 'hand:<cls>:<hash spotu>:<nr>' → hash.
export const spotOf = o => (isHandSpot(o) ? String(o.id).split(':')[2] || null : null);

// objects: przeszkody mapy; live(id): bieżący stan przestawianej przeszkody (ławka) albo null.
export function createObstacleIndex(objects, { live = () => null } = {}) {
  const list = [], grid = new Map();
  for (const o of objects || []) {
    if (!o || SCENERY.has(o.cls) || !Array.isArray(o.p)) continue;
    const fp = footprint(o);
    if (![fp.hx, fp.z0, fp.z1].every(Number.isFinite)) continue;
    const item = { obj: o, fp, r: Math.hypot(fp.hx, Math.max(Math.abs(fp.z0), Math.abs(fp.z1))) };
    list.push(item);
    const k = `${Math.floor(o.p[0] / CELL)},${Math.floor(o.p[1] / CELL)}`;
    let cell = grid.get(k);
    if (!cell) grid.set(k, cell = []);
    cell.push(item);
  }

  // Przeszkoda, w której obrysie (powiększonym o margin) leży punkt; przy kilku wygrywa spot ręczny, potem bliższa osi.
  function find(x, z, margin = 0.75) {
    if (!Number.isFinite(x + z)) return null;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null, bestScore = Infinity;
    for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const cell = grid.get(`${ix},${iz}`);
      if (!cell) continue;
      for (const it of cell) {
        const o = live(it.obj.id) || it.obj, p = o.p || it.obj.p;
        const dx = x - p[0], dz = z - p[1];
        if (Math.abs(dx) > it.r + margin || Math.abs(dz) > it.r + margin) continue;
        const rot = o.rot ?? it.obj.rot ?? 0, s = Math.sin(rot), c = Math.cos(rot);
        const lx = dx * c - dz * s, lz = dx * s + dz * c;     // lokalne (0, 1) → świat (sin, cos)
        if (Math.abs(lx) > it.fp.hx + margin || lz < it.fp.z0 - margin || lz > it.fp.z1 + margin) continue;
        const score = Math.abs(lx) - (isHandSpot(it.obj) ? 100 : 0);
        if (score < bestScore) { bestScore = score; best = it; }
      }
    }
    return best ? best.obj : null;
  }

  return { find, count: list.length, footprint: o => footprint(o) };
}

// Wysokość krawędzi nad podłożem dla grinda na przeszkodzie (poręcz schodów: wysokość poręczy).
export function edgeHeight(o, edgeType) {
  if (!o) return 0;
  if (o.cls === 'stairs') return edgeType === 'rail' ? STAIRS.handrail : 0.15;
  return footprint(o).h || 0;
}

// Opis przeszkody do ujęcia: środek, kierunek długiej osi (schody: w dół biegu), czy spot ręczny.
export function describe(o) {
  if (!o) return null;
  const rot = o.rot || 0;
  return { id: o.id, cls: o.cls, x: o.p[0], z: o.p[1], dx: Math.sin(rot), dz: Math.cos(rot), hand: isHandSpot(o), spot: spotOf(o) };
}
