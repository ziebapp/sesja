// Układ przestawionych ławek na mapę w localStorage (klucz sesja.benches.<mapId>).
// storage wstrzykiwany; zły zapis, inna wersja albo wyjątek ze storage dają pusty układ.
// Bez three.js i API przeglądarki.
import { CARRY } from '../vehicles/params.js';
import { collisionShapesFor } from '../map/furniture.js';
import { footprintDistance } from '../physics/carry.js';

export const PREFIX = 'sesja.benches.';
export const VERSION = 1;
const PAD = 0.05;               // m: odstęp ławek przy sprawdzaniu, czy wracająca ławka trafia w inną

const key = mapId => `${PREFIX}${mapId}`;
const isItem = v => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n));

function sanitize(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src) || src.v !== VERSION) return {};
  const items = src.items;
  if (!items || typeof items !== 'object' || Array.isArray(items)) return {};
  const out = {};
  for (const [id, v] of Object.entries(items)) {
    if (!isItem(v)) return {};
    out[id] = [v[0], v[1], v[2]];
  }
  return out;
}

export function loadBenches(storage, mapId) {
  try {
    const text = storage ? storage.getItem(key(mapId)) : null;
    return text == null ? {} : sanitize(JSON.parse(text));
  } catch {
    return {};
  }
}

export function saveBenches(storage, mapId, state) {
  if (!storage) return false;
  try {
    const items = sanitize({ v: VERSION, items: state });
    storage.setItem(key(mapId), JSON.stringify({ v: VERSION, items }));
    return true;
  } catch {
    return false;
  }
}

export function clearBenches(storage, mapId) {
  if (!storage) return false;
  try {
    storage.removeItem(key(mapId));
    return true;
  } catch {
    return false;
  }
}

// „Przywróć ławki”: ławki wracają na miejsca z pliku mapy, ale nie na ridera ani na jego znacznik sesji
// (rider nigdy nie stoi w bryle ławki; powrót do znacznika nie wrzuca go w ławkę). Taka ławka zostaje,
// gdzie stoi, i zostaje w zapisie. Zwraca { kept: [id…] }.
export function restoreBenches(world, storage, mapId, { rider = null, clear = CARRY.markerClear } = {}) {
  const keepOut = [];
  if (rider) {
    keepOut.push([rider.x, rider.z]);
    if (rider.marker) keepOut.push([rider.marker.x, rider.marker.z]);
  }
  const kept = world.resetMovables({ keepOut, clear }) || [];
  if (kept.length) saveBenches(storage, mapId, world.movableState());
  else clearBenches(storage, mapId);
  return { kept };
}

// Narożniki prostopadłościanów obiektu postawionego w p z obrotem rot (rzut na ziemię).
function boxes(obj, p, rot) {
  return collisionShapesFor({ ...obj, p: [p[0], p[1]], rot })
    .filter(b => b.kind === 'box')
    .map((b) => {
      const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => {
        const lx = sx * (b.sx / 2 + PAD / 2), lz = sz * (b.sz / 2 + PAD / 2);
        return [b.cx + lx * c + lz * s, b.cz - lx * s + lz * c];
      });
      return { corners, axes: [[c, -s], [s, c]] };
    });
}
function rectsOverlap(a, b) {
  for (const [ax, az] of [...a.axes, ...b.axes]) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of a.corners) { const q = x * ax + z * az; a0 = Math.min(a0, q); a1 = Math.max(a1, q); }
    for (const [x, z] of b.corners) { const q = x * ax + z * az; b0 = Math.min(b0, q); b1 = Math.max(b1, q); }
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}
const overlap = (A, B) => A.some(a => B.some(b => rectsOverlap(a, b)));

// Stawia zapisane ławki: każda po canPlace i regule spawn, w kolejności id. Odrzucona wraca na
// miejsce z pliku mapy; jeśli to miejsce zajęła inna zapisana ławka, ta też wraca (do ustalenia).
// Zakłada świat w stanie z pliku mapy (świeżo wczytany albo po resetMovables).
export function applyBenches(world, state, { spawn = null, clear = CARRY.markerClear } = {}) {
  const applied = [], rejected = [];
  const ids = Object.keys(state || {}).sort();
  const orig = new Map();
  for (const id of ids) {
    const obj = world.getObject(id);
    if (!obj || !isItem(state[id]) || !world.setObjectHeld(id, true)) { rejected.push(id); continue; }
    orig.set(id, { obj, p: obj.p.slice(), rot: obj.rot || 0 });
  }
  // wszystkie zapisane ławki zdjęte; stawianie po kolei
  const placed = new Set(), back = new Set();
  const out = { reason: null };
  for (const id of orig.keys()) {
    const [x, z, rot] = state[id];
    const { obj } = orig.get(id);
    const ok = world.canPlace(id, [x, z], rot, out)
      && !(spawn && footprintDistance(obj, [x, z], rot, spawn[0], spawn[1]) < clear);
    if (ok) {
      world.moveObject(id, [x, z], rot);
      world.setObjectHeld(id, false);
      placed.add(id);
    } else back.add(id);
  }
  // odrzucone wracają; zapisana ławka stojąca na miejscu wracającej też wraca
  let pending = [...back];
  while (pending.length) {
    const next = [];
    for (const r of pending) {
      const R = orig.get(r);
      const home = boxes(R.obj, R.p, R.rot);
      for (const a of [...placed]) {
        const [x, z, rot] = state[a];
        if (!overlap(home, boxes(orig.get(a).obj, [x, z], rot))) continue;
        placed.delete(a);
        back.add(a);
        next.push(a);
      }
    }
    pending = next;
  }
  for (const id of back) {
    const R = orig.get(id);
    world.moveObject(id, R.p, R.rot);
    world.setObjectHeld(id, false);
  }
  for (const id of orig.keys()) (placed.has(id) ? applied : rejected).push(id);
  return { applied, rejected };
}
