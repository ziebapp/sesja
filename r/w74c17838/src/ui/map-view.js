// Duża mapa: czysta część. Widok (przesuwanie i powiększanie, świat ↔ ekran), ikony przeszkód z mapy,
// grupowanie ikon, trafianie palcem, rozpoznawanie gestów. Bez DOM i bez three.js.
// Układ mapy: północ u góry, ekranowe x = x świata, ekranowe y = z świata.
import { projectSpots, hiddenAreas, spotHash, isFound } from './minimap-draw.js';

export const MV = Object.freeze({
  maxScale: 6,        // px na metr przy największym powiększeniu
  pad: 12,            // px marginesu przy całym mieście
  sep: 44,            // px: ikony bliżej siebie łączą się w grupę; pole dotyku każdej ma co najmniej tyle
  sepFar: 64,         // px: to samo przy oddalonym widoku (poniżej farBelow), żeby liczniki nie zasłaniały miasta
  farBelow: 1.5,      // px/m
  hit: 22,            // px promienia pola dotyku
  wheel: 0.0016,      // powiększenie na jednostkę kółka (wykładniczo)
  step: 1.6,          // krok klawiszy +/− i przycisków
  tapZoom: 2,         // krok podwójnego dotknięcia
  keyPan: 90,         // px na naciśnięcie strzałki
  padPan: 700,        // px/s gałką pada
  padZoom: 1.6,       // wykładnik powiększania spustami na sekundę
  longPress: 500,     // ms przytrzymania w miejscu
  tapSlop: 10,        // px: większy ruch to przeciąganie, nie dotknięcie
  doubleTap: 320,     // ms między dotknięciami podwójnego
  doubleSlop: 32,     // px między dotknięciami podwójnego
  settle: 140,        // ms bez ruchu, po których mapa rysuje się ostro
  liveHz: 20,         // tyle razy na sekundę duża mapa odświeża kropki pozostałych graczy
  focusScale: 3,      // px/m po „Pokaż mnie” (gdy widok był dalej)
});

// ---- widok ----
// view: { bounds, w, h, pad, scale (px/m), cx, cz } — punkt świata (cx, cz) leży w środku ekranu.

export function fitScale(bounds, w, h, pad = MV.pad) {
  const mw = bounds[2] - bounds[0], mh = bounds[3] - bounds[1];
  return Math.max(0.01, Math.min((w - 2 * pad) / mw, (h - 2 * pad) / mh));
}

export const minScale = view => Math.min(MV.maxScale, fitScale(view.bounds, view.w, view.h, view.pad));

export function createView(bounds, w, h, pad = MV.pad) {
  return fitView({ bounds: bounds.slice(), w, h, pad, scale: 1, cx: 0, cz: 0 });
}

// Całe miasto na ekranie.
export function fitView(view) {
  view.scale = minScale(view);
  view.cx = (view.bounds[0] + view.bounds[2]) / 2;
  view.cz = (view.bounds[1] + view.bounds[3]) / 2;
  return view;
}

export function toScreen(view, x, z) {
  return [view.w / 2 + (x - view.cx) * view.scale, view.h / 2 + (z - view.cz) * view.scale];
}

export function toWorld(view, sx, sy) {
  return [view.cx + (sx - view.w / 2) / view.scale, view.cz + (sy - view.h / 2) / view.scale];
}

// Skala w dozwolonym zakresie i środek taki, żeby mapy nie dało się zgubić: gdy mapa mieści się
// w osi, jest w niej wyśrodkowana; gdy jest większa, jej brzeg nie wchodzi w głąb ekranu dalej niż pad.
export function clampView(view) {
  const lo = minScale(view);
  view.scale = Number.isFinite(view.scale) ? Math.min(MV.maxScale, Math.max(lo, view.scale)) : lo;
  const axis = (c, b0, b1, size) => {
    const half = (size / 2 - view.pad) / view.scale;
    if (!Number.isFinite(c) || b1 - b0 <= 2 * half) return (b0 + b1) / 2;
    return Math.min(b1 - half, Math.max(b0 + half, c));
  };
  view.cx = axis(view.cx, view.bounds[0], view.bounds[2], view.w);
  view.cz = axis(view.cz, view.bounds[1], view.bounds[3], view.h);
  return view;
}

// Powiększenie razy factor wokół punktu ekranu: punkt świata pod (sx, sy) zostaje pod nim
// (dopóki ograniczenie brzegów nie przesunie widoku).
export function zoomAt(view, sx, sy, factor) {
  if (!(factor > 0) || !Number.isFinite(factor)) return view;
  const [wx, wz] = toWorld(view, sx, sy);
  view.scale = Math.min(MV.maxScale, Math.max(minScale(view), view.scale * factor));
  view.cx = wx - (sx - view.w / 2) / view.scale;
  view.cz = wz - (sy - view.h / 2) / view.scale;
  return clampView(view);
}

// Przesunięcie o (dx, dy) pikseli: mapa idzie za palcem.
export function panBy(view, dx, dy) {
  view.cx -= dx / view.scale;
  view.cz -= dy / view.scale;
  return clampView(view);
}

export function centerOn(view, x, z, scale = view.scale) {
  view.scale = scale; view.cx = x; view.cz = z;
  return clampView(view);
}

export function resizeView(view, w, h) {
  const whole = view.scale <= minScale(view) * 1.0001;
  view.w = w; view.h = h;
  return whole ? fitView(view) : clampView(view);
}

// Widok, w którym mieszczą się punkty (z zapasem), nie dalej niż obecny razy minFactor.
export function frameOn(view, pts, minFactor = 2) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  if (!Number.isFinite(x0 + z0 + x1 + z1)) return view;
  const room = Math.max(60, Math.min(view.w, view.h) * 0.5);
  const need = Math.min(room / Math.max(x1 - x0, 1e-6), room / Math.max(z1 - z0, 1e-6));
  return centerOn(view, (x0 + x1) / 2, (z0 + z1) / 2, Math.max(view.scale * minFactor, Math.min(MV.maxScale, need)));
}

export const viewKey = view => `${view.w}x${view.h}@${view.scale.toFixed(5)}:${view.cx.toFixed(3)},${view.cz.toFixed(3)}`;

// ---- ikony ----

// Klasy obiektów mapy, które dostają ikonę: glif i polska nazwa.
export const ICON_CLASSES = Object.freeze({
  stairs: { type: 'stairs', label: 'Schody' },
  rail: { type: 'rail', label: 'Rail' },
  ledge: { type: 'ledge', label: 'Murek' },
  bank: { type: 'park', label: 'Bank' },
  miniramp: { type: 'park', label: 'Rampa' },
  quarter: { type: 'park', label: 'Quarter' },
  funbox: { type: 'park', label: 'Funbox' },
  kicker: { type: 'park', label: 'Kicker' },
  bench: { type: 'bench', label: 'Ławka' },
  picnic: { type: 'table', label: 'Stół piknikowy' },
  bench90: { type: 'bench', label: 'Ławka z lat 90.' },
});

// „Schody 1 stopień”, „Schody 3 stopnie”, „Schody 5 stopni”.
export function stepsText(n) {
  const k = Math.abs(Math.round(n)), d = k % 10, t = k % 100;
  const word = k === 1 ? 'stopień' : (d >= 2 && d <= 4 && !(t >= 12 && t <= 14) ? 'stopnie' : 'stopni');
  return `${k} ${word}`;
}

export function obstacleLabel(obj) {
  const c = obj && ICON_CLASSES[obj.cls];
  if (!c) return '';
  if (obj.cls === 'stairs' && Number.isFinite(obj.n)) {
    return `Schody ${stepsText(obj.n)}${obj.handrail ? ' z poręczą' : ''}`;
  }
  return c.label;
}

const SPOT_TARGET = { stairs: ['stairs'], rail: ['rail'], ledge: ['ledge'], park: ['miniramp', 'quarter', 'funbox', 'kicker', 'bank'] };

// Ikony dużej mapy: spoty z spots.json (większe, z nazwą) i każda przeszkoda z mapy.
// icon: { id, kind: 'spot' | 'obstacle', type, title, sub, x, z, major, secret, clear, objId, spotId }
// objId: obiekt, przed którym staje rider po przeniesieniu. Kolejność wyniku jest stała (spoty, potem id).
export function buildIcons(map, spots) {
  const list = Array.isArray(spots) ? spots.filter(Boolean) : [];
  const byHash = new Map(list.map(s => [spotHash(s.id), s]));
  const byId = new Map((map.objects || []).map(o => [o.id, o]));
  const out = [];
  for (const m of projectSpots(list, map)) {
    const src = list.find(s => s.id === m.id);
    const hash = spotHash(m.id), wanted = SPOT_TARGET[m.type] || [];
    let target = null;
    (src.objects || []).forEach((o, i) => {
      const baked = byId.get(`hand:${o.cls}:${hash}:${i}`);
      if (!baked || !ICON_CLASSES[o.cls]) return;
      if (!target || (wanted.includes(o.cls) && !wanted.includes(target.cls))) target = baked;
    });
    out.push({
      id: `spot:${m.id}`, kind: 'spot', type: m.type, title: m.name || 'Spot', sub: target ? obstacleLabel(target) : '',
      x: m.x, z: m.z, major: true, secret: m.secret, clear: m.clear, objId: target ? target.id : null, spotId: m.id,
    });
  }
  for (const o of map.objects || []) {
    const c = ICON_CLASSES[o.cls];
    if (!c || !o.p || !Number.isFinite(o.p[0]) || !Number.isFinite(o.p[1])) continue;
    const parts = o.src === 'hand' ? String(o.id).split(':') : null;
    const spot = parts ? byHash.get(parts[2]) : null;
    out.push({
      id: o.id, kind: 'obstacle', type: c.type, title: obstacleLabel(o), sub: spot ? spot.name || '' : '',
      x: o.p[0], z: o.p[1], major: false, secret: !!(spot && spot.secret), clear: 0, objId: o.id, spotId: spot ? spot.id : null,
    });
  }
  return out.sort(iconOrder);
}

function iconOrder(a, b) {
  if (a.major !== b.major) return a.major ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const has = isFound;

// Bez nieodkrytych tajnych spotów: znika ikona spotu, jego przeszkody i wszystko w jego promieniu.
export function visibleIcons(icons, found) {
  const secret = icons.filter(i => i.kind === 'spot' && i.secret && !has(found, i.spotId));
  if (!secret.length) return icons.slice();
  const ids = new Set(secret.map(s => s.spotId));
  const areas = hiddenAreas(secret.map(s => ({ ...s, id: s.spotId })), []);
  return icons.filter((i) => {
    if (i.spotId && ids.has(i.spotId)) return false;
    return !areas.some(a => Math.hypot(i.x - a.x, i.z - a.z) <= a.r);
  });
}

// ---- grupowanie ----

// Ikony bliżej niż sep pikseli łączą się. Zachłannie w stałej kolejności (spoty, potem id): ikona dołącza
// do najbliższego ziarna w zasięgu albo sama zostaje ziarnem, więc ziarna leżą co najmniej sep px od siebie
// i ich pola dotyku się nie nakładają. Wynik zależy tylko od zbioru ikon i skali, nie od przesunięcia widoku.
// Grupa: { id, x, z, count, majors, members, icon } — icon: ikona do pokazania (pojedyncza albo spot), null = licznik.
export function clusterIcons(icons, scale, sep = MV.sep) {
  const r = sep / Math.max(scale, 1e-9);
  const order = icons.slice().sort(iconOrder);
  const grid = new Map();
  const out = [];
  for (const ic of order) {
    const gx = Math.floor(ic.x / r), gz = Math.floor(ic.z / r);
    let best = null, bestD = r;
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        const cell = grid.get(`${ix},${iz}`);
        if (!cell) continue;
        for (const c of cell) {
          const d = Math.hypot(c.x - ic.x, c.z - ic.z);
          if (d < bestD) { bestD = d; best = c; }
        }
      }
    }
    if (best) { best.members.push(ic); best.count++; continue; }
    const c = { id: ic.id, x: ic.x, z: ic.z, count: 1, members: [ic], icon: ic };
    const key = `${gx},${gz}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(c);
    out.push(c);
  }
  for (const c of out) {
    c.majors = c.members.reduce((n, m) => n + (m.major ? 1 : 0), 0);
    if (c.count > 1 && c.majors !== 1) c.icon = null;      // sam spot zostaje spotem; dwa spoty obok siebie to licznik
  }
  return out;
}

export const sepFor = scale => (scale < MV.farBelow ? MV.sepFar : MV.sep);

// Grupa pod palcem: najbliższa w promieniu pola dotyku. null: nic.
export function hitTest(clusters, view, sx, sy, radius = MV.hit) {
  let best = null, bestD = radius;
  for (const c of clusters) {
    const [x, y] = toScreen(view, c.x, c.z);
    const d = Math.hypot(x - sx, y - sy);
    if (d <= bestD) { bestD = d; best = c; }
  }
  return best;
}

// Grupy widoczne na ekranie w kolejności od najbliższej punktu (x, z) świata (Tab, krzyżak pada).
export function cycleOrder(clusters, view, x, z) {
  const m = MV.hit;
  return clusters.filter((c) => {
    const [sx, sy] = toScreen(view, c.x, c.z);
    return sx >= m && sy >= m && sx <= view.w - m && sy <= view.h - m;
  }).map(c => ({ c, d: Math.hypot(c.x - x, c.z - z) }))
    .sort((a, b) => a.d - b.d || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0)).map(e => e.c);
}

// ---- gesty ----
// Wskaźniki (palce, mysz) → czynności. Zdarzenia dostają czas w ms; tick(t) woła się, gdy palec leży
// (wykrycie przytrzymania). Każda metoda zwraca listę czynności:
// { type: 'pan', dx, dy } | { type: 'zoom', x, y, factor } | { type: 'tap', x, y, double } | { type: 'hold', x, y }
export function createGestures(cfg = MV) {
  const pts = new Map();       // id → { x, y, x0, y0, t0, moved, held }
  let lastTap = null;          // { x, y, t }
  let multi = false;           // w tym dotknięciu były dwa palce: puszczenie nie jest dotknięciem
  const pair = () => {
    const [a, b] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  return {
    active: () => pts.size > 0,
    down(id, x, y, t) {
      if (pts.size >= 2) return [];
      pts.set(id, { x, y, x0: x, y0: y, t0: t, moved: false, held: false });
      if (pts.size === 2) multi = true;
      return [];
    },
    move(id, x, y) {
      const p = pts.get(id);
      if (!p) return [];
      const out = [];
      if (pts.size === 2) {
        const a = pair();
        p.x = x; p.y = y;
        const b = pair();
        if (b.x !== a.x || b.y !== a.y) out.push({ type: 'pan', dx: b.x - a.x, dy: b.y - a.y });
        if (a.d > 1 && b.d > 1 && a.d !== b.d) out.push({ type: 'zoom', x: b.x, y: b.y, factor: b.d / a.d });
        return out;
      }
      const dx = x - p.x, dy = y - p.y;
      if (!p.moved && Math.hypot(x - p.x0, y - p.y0) > cfg.tapSlop) {
        p.moved = true;
        // pierwsze przesunięcie liczy się od miejsca dotknięcia, żeby mapa nie zostawała w tyle za palcem
        p.x = x; p.y = y;
        return [{ type: 'pan', dx: x - p.x0, dy: y - p.y0 }];
      }
      if (!p.moved) return out;
      p.x = x; p.y = y;
      if (dx || dy) out.push({ type: 'pan', dx, dy });
      return out;
    },
    up(id, x, y, t) {
      const p = pts.get(id);
      if (!p) return [];
      pts.delete(id);
      const wasMulti = multi;
      if (pts.size === 0) multi = false;
      if (wasMulti || p.moved || p.held) return [];
      const dbl = !!lastTap && t - lastTap.t <= cfg.doubleTap && Math.hypot(x - lastTap.x, y - lastTap.y) <= cfg.doubleSlop;
      lastTap = dbl ? null : { x, y, t };
      return [{ type: 'tap', x, y, double: dbl }];
    },
    cancel(id) {
      pts.delete(id);
      if (pts.size === 0) multi = false;
      return [];
    },
    tick(t) {
      if (pts.size !== 1 || multi) return [];
      const p = pts.values().next().value;
      if (p.moved || p.held || t - p.t0 < cfg.longPress) return [];
      p.held = true;
      lastTap = null;
      return [{ type: 'hold', x: p.x, y: p.y }];
    },
    reset() { pts.clear(); multi = false; lastTap = null; },
  };
}
