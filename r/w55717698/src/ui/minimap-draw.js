// Minimapa: czysta część. Przeliczenia świat ↔ ekran, uproszczone kolory nawierzchni, warstwy
// wektorowe, wybór glifów spotów i rysowanie przez kontekst 2D podany z zewnątrz (w testach atrapa).
// Bez DOM. Układ gry: x na wschód, z na południe; kierunek jazdy h ma przód (sin h, cos h).
// Na mapie z północą u góry ekranowe x = x świata, ekranowe y = z świata.
import { SURFACES } from '../vehicles/params.js';
import { fnv1a } from '../core/rng.js';
import { drawCrewMini } from './crew-draw.js';   // [znajdź]

export const MM = Object.freeze({
  size: 148,          // px, średnica na komputerze i tablecie
  sizePhone: 112,     // px, gdy krótszy bok ekranu < phoneBelow
  phoneBelow: 600,
  margin: 14,         // px od bezpiecznej krawędzi (jak ikony HUD)
  border: 2,          // px, jasna obwódka
  narrowBelow: 354,   // px szerokości: poniżej minimapa nie mieści się obok ikon dotykowych
  narrowTop: 70,      // px od góry na wąskim ekranie: pod paskiem ikon (64 px) z odstępem
  radius: 90,         // m widoczne od ridera do brzegu
  radiusFast: 150,    // m przy szybkiej jeździe
  speedLo: 5,         // m/s, od tej prędkości mapa zaczyna się oddalać
  speedHi: 8,         // m/s, od tej prędkości pełne oddalenie
  zoomTau: 0.6,       // s, stała wygładzania oddalenia
  hz: 30,             // odświeżeń na sekundę najwyżej
  pxPerM: 4 / 3,      // skala statycznej warstwy: 1 piksel = 3 × 3 komórki rastra nawierzchni (0,25 m)
  revealDist: 30,     // m, podejście odkrywające tajny spot
  fullPad: 12,        // px marginesu dużej mapy
});

export const COLORS = Object.freeze({
  void: '#1f1913',       // poza miastem i tło koła
  road: '#5d574f',
  pavement: '#b3a999',
  plaza: '#d8c39b',
  yard: '#8c8577',       // podwórka i wnętrza kwartałów
  grass: '#7b9157',
  water: '#5a8ca3',
  building: '#efe5d3',
  buildingEdge: '#6a5d4e',
  track: '#3b322a',
  trackTie: '#cfc4b0',
  ink: '#2a2119',        // tło glifów, obrys strzałki
  light: '#fff8ec',
  accent: '#ffd36b',
});

const CLASS_BY_NAME = {
  asphalt: 'road', slabs: 'pavement', pavers: 'pavement', stairs: 'pavement',
  sett: 'plaza', cobbles: 'plaza', osb: 'plaza', yard: 'yard', grass: 'grass', water: 'water',
};
export function surfaceClass(code) {
  return CLASS_BY_NAME[SURFACES[code]] || 'void';
}

// ---- układ na ekranie ----

// Koło minimapy dla ekranu w × h z bezpiecznymi wcięciami. x, y: lewy górny róg razem z obwódką.
export function computeMinimapLayout({ w, h, inset = {} }) {
  const l = inset.left || 0, t = inset.top || 0, r = inset.right || 0;
  const size = Math.min(w, h) < MM.phoneBelow ? MM.sizePhone : MM.size;
  const rad = size / 2 + MM.border;
  const x = l + MM.margin;
  const y = t + (w - l - r < MM.narrowBelow ? MM.narrowTop : MM.margin);
  return { x, y, size, r: rad, cx: x + rad, cy: y + rad };
}

// ---- kierunek, oddalenie, czas ----

const TAU = Math.PI * 2;
export const wrapAngle = a => a - TAU * Math.floor((a + Math.PI) / TAU);

export function radiusForSpeed(speed) {
  const v = Number.isFinite(speed) ? speed : 0;
  const t = Math.max(0, Math.min(1, (v - MM.speedLo) / (MM.speedHi - MM.speedLo)));
  return MM.radius + (MM.radiusFast - MM.radius) * t * t * (3 - 2 * t);
}

// Wykładnicze dochodzenie do celu ze stałą czasową tau.
export function approach(current, target, dt, tau) {
  if (!Number.isFinite(current)) return target;
  if (!(dt > 0)) return current;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

export function createThrottle(hz) {
  const step = 1000 / hz;
  let next = -Infinity;
  return (now) => {
    if (!Number.isFinite(now) || now < next) return false;
    // siatka co 1/hz: nierówne klatki nie przekraczają hz, a 60 kl./s daje równo co drugą klatkę
    next = now - next > 4 * step ? now + step - 1 : next + step;
    return true;
  };
}

// ---- świat ↔ koło minimapy (kierunek jazdy w górę) ----
// view: { x, z, heading, radius, size } — rider w środku koła o średnicy size (px).

export function worldToMini(x, z, view) {
  const k = view.size / 2 / view.radius, c = view.size / 2;
  const dx = x - view.x, dz = z - view.z;
  const s = Math.sin(view.heading), co = Math.cos(view.heading);
  return [c + (-dx * co + dz * s) * k, c - (dx * s + dz * co) * k];
}

export function miniToWorld(sx, sy, view) {
  const k = view.size / 2 / view.radius, c = view.size / 2;
  const rx = (sx - c) / k, up = (c - sy) / k;      // w prawo od kierunku jazdy, wzdłuż kierunku
  const s = Math.sin(view.heading), co = Math.cos(view.heading);
  return [view.x - rx * co + up * s, view.z + rx * s + up * co];
}

// Jednostkowy kierunek północy (−z) na kole przy danym kierunku jazdy.
export function northDir(heading) {
  return [-Math.sin(heading), Math.cos(heading)];
}

// ---- statyczna warstwa: rozmiar, raster nawierzchni, wektory ----

export function staticSize(bounds, pxPerM) {
  return { w: Math.ceil((bounds[2] - bounds[0]) * pxPerM), h: Math.ceil((bounds[3] - bounds[1]) * pxPerM) };
}

function inPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], zi = poly[i + 1], xj = poly[j], zj = poly[j + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// Raster nawierzchni w uproszczonych kolorach; poza strefami i łącznikiem kolor tła.
// hide: koła { x, z, r } nieodkrytych tajnych spotów; w nich place i chodniki (podesty spotu) mają
// kolor podwórka, żeby kształt miejsca nie zdradzał go przed odkryciem.
// Zwraca { w, h, data: Uint8ClampedArray RGBA } do ImageData.
export function rasterGround(map, pxPerM = MM.pxPerM, hide = []) {
  const [x0, z0] = map.bounds;
  const { w, h } = staticSize(map.bounds, pxPerM);
  const S = map.ground.surface, src = map.surfaceData;
  const data = new Uint8ClampedArray(w * h * 4);
  const lut = [];
  const maskable = new Uint8Array(256);
  for (let code = 0; code < 256; code++) {
    const cls = surfaceClass(code);
    lut.push(rgb(COLORS[cls]));
    if (cls === 'plaza' || cls === 'pavement') maskable[code] = 1;
  }
  const yard = rgb(COLORS.yard);
  const bg = rgb(COLORS.void);
  const zones = (map.zones || []).map(zn => zn.rect);
  const links = (map.links || []).map(l => l.poly).filter(p => Array.isArray(p) && p.length >= 6).map((poly) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i < poly.length; i += 2) {
      a = Math.min(a, poly[i]); c = Math.max(c, poly[i]); b = Math.min(b, poly[i + 1]); d = Math.max(d, poly[i + 1]);
    }
    return { poly, box: [a, b, c, d] };
  });
  const all = zones.length === 0;
  const inBox = (x, z, r) => x >= r[0] && x < r[2] && z >= r[1] && z < r[3];
  for (let j = 0; j < h; j++) {
    const z = z0 + (j + 0.5) / pxPerM;
    const row = Math.min(S.rows - 1, Math.max(0, Math.floor((z - z0) / S.cell))) * S.cols;
    const rowZones = zones.filter(r => z >= r[1] && z < r[3]);
    const rowLinks = links.filter(l => z >= l.box[1] && z < l.box[3]);
    const rowHide = hide.filter(c => Math.abs(z - c.z) <= c.r);
    let o = j * w * 4;
    for (let i = 0; i < w; i++, o += 4) {
      const x = x0 + (i + 0.5) / pxPerM;
      let inside = all;
      for (let n = 0; !inside && n < rowZones.length; n++) inside = x >= rowZones[n][0] && x < rowZones[n][2];
      for (let n = 0; !inside && n < rowLinks.length; n++) inside = inBox(x, z, rowLinks[n].box) && inPoly(x, z, rowLinks[n].poly);
      let c = bg;
      if (inside && src) {
        const col = Math.min(S.cols - 1, Math.max(0, Math.floor((x - x0) / S.cell)));
        const code = src[row + col];
        c = lut[code];
        if (maskable[code]) {
          for (let n = 0; n < rowHide.length; n++) {
            const dx = x - rowHide[n].x, dz = z - rowHide[n].z;
            if (dx * dx + dz * dz <= rowHide[n].r * rowHide[n].r) { c = yard; break; }
          }
        }
      }
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
    }
  }
  return { w, h, data };
}

// Kształty z mapy do narysowania na rastrze: obrysy budynków, tory, łącznik stref.
export function buildLayers(map) {
  return {
    buildings: (map.buildings || []).map(b => ({ outer: b.outer, holes: b.holes || [] })),
    tracks: (map.tracks || []).map(t => t.pts),
    links: (map.links || []).map(l => l.poly),
    // pomosty (mosty i kładki nad wodą): prostokąty [x, z, …] z rodzajem — raster pod nimi to woda
    bridges: (map.bridges || []).map(bridgeRect),
  };
}

// Obrys pomostu z mapy: { pts: [x, z, …] (cztery rogi), road: czy jezdnia }.
export function bridgeRect(b) {
  const s = Math.sin(b.rot || 0), c = Math.cos(b.rot || 0), L = b.len / 2, W = b.w / 2, pts = [];
  for (const [l, w] of [[-L, -W], [L, -W], [L, W], [-L, W]]) pts.push(b.p[0] + s * l + c * w, b.p[1] + c * l - s * w);
  return { pts, road: b.kind === 'road' };
}

function ring(ctx, pts) {
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.closePath();
}
function line(ctx, pts) {
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
}

// Rysuje warstwy wektorowe na statycznym płótnie (piksele = metry × pxPerM od rogu bounds).
export function paintLayers(ctx, layers, { bounds, pxPerM }) {
  ctx.save();
  ctx.scale(pxPerM, pxPerM);
  ctx.translate(-bounds[0], -bounds[1]);
  ctx.lineJoin = 'round';
  // łącznik stref: cienki obrys, żeby przejazd między strefami było widać na tle
  ctx.strokeStyle = COLORS.pavement;
  ctx.lineWidth = 1.5;
  for (const poly of layers.links) {
    if (!poly || poly.length < 6) continue;
    ctx.beginPath(); ring(ctx, poly); ctx.stroke();
  }
  // pomosty nad wodą: jezdnia albo chodnik
  for (const b of layers.bridges || []) {
    ctx.beginPath(); ring(ctx, b.pts);
    ctx.fillStyle = b.road ? COLORS.road : COLORS.pavement; ctx.fill();
  }
  // tory: ciemna linia i jasne podkłady
  if (layers.tracks.length) {
    ctx.beginPath();
    for (const pts of layers.tracks) if (pts && pts.length >= 4) line(ctx, pts);
    ctx.strokeStyle = COLORS.track; ctx.lineWidth = 2.6; ctx.setLineDash([]);
    ctx.stroke();
    ctx.strokeStyle = COLORS.trackTie; ctx.lineWidth = 1.2; ctx.setLineDash([2.5, 3.5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.fillStyle = COLORS.building;
  ctx.strokeStyle = COLORS.buildingEdge;
  ctx.lineWidth = 0.7;
  for (const b of layers.buildings) {
    if (!b.outer || b.outer.length < 6) continue;
    ctx.beginPath();
    ring(ctx, b.outer);
    for (const hole of b.holes) if (hole && hole.length >= 6) ring(ctx, hole);
    ctx.fill('evenodd');
    ctx.stroke();
  }
  ctx.restore();
}

// Wycinek statycznej warstwy wokół ridera: źródło w pikselach warstwy, cel w metrach względem ridera.
// Koło o promieniu radius mieści się w kwadracie ±radius niezależnie od obrotu. null: nic do narysowania.
export function cropRect(view, layer) {
  const { bounds, pxPerM, w, h } = layer;
  const sx = Math.max(0, Math.floor((view.x - view.radius - bounds[0]) * pxPerM));
  const sy = Math.max(0, Math.floor((view.z - view.radius - bounds[1]) * pxPerM));
  const ex = Math.min(w, Math.ceil((view.x + view.radius - bounds[0]) * pxPerM));
  const ey = Math.min(h, Math.ceil((view.z + view.radius - bounds[1]) * pxPerM));
  if (!(ex > sx && ey > sy)) return null;
  const sw = ex - sx, sh = ey - sy;
  return {
    sx, sy, sw, sh,
    dx: sx / pxPerM + bounds[0] - view.x, dy: sy / pxPerM + bounds[1] - view.z, dw: sw / pxPerM, dh: sh / pxPerM,
  };
}

// ---- spoty ----

// Kotwica spotu w układzie mapy. spots.json podaje ją jako lat/lon, a strefy mapy są przesunięte
// (przesunięć nie ma w pliku mapy), więc położenie odtwarzamy z obiektu, który wypiek postawił dla
// spotu: id `hand:<cls>:<fnv1a(id spotu)>:<nr>`, p = kotwica + obrót(off, a), a = π − bearing.
const MOVABLE_CLS = new Set(['bench', 'picnic']);     // gracz może je przestawić: nie są punktem odniesienia
export const spotHash = id => fnv1a(String(id)).toString(16).padStart(8, '0');
export function spotAnchor(spot, objectsById) {
  const hash = spotHash(spot.id);
  const a = Math.PI - (Number(spot.bearing) || 0) * Math.PI / 180;
  const list = spot.objects || [];
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (MOVABLE_CLS.has(o.cls)) continue;
    const baked = objectsById.get(`hand:${o.cls}:${hash}:${i}`);
    if (!baked || !baked.p) continue;
    const [ox, oz] = o.off || [0, 0];
    return [baked.p[0] - (ox * Math.cos(a) + oz * Math.sin(a)), baked.p[1] - (-ox * Math.sin(a) + oz * Math.cos(a))];
  }
  return null;
}

const PARK = new Set(['miniramp', 'quarter', 'funbox', 'kicker']);
const SIMPLE = { stairs: 'stairs', rail: 'rail', ledge: 'ledge', bank: 'park' };
const ORDER = ['stairs', 'rail', 'ledge', 'park'];

// Typ glifu spotu: z rampami i funboksami „park”, inaczej najliczniejsza przeszkoda. null: nie ma czego pokazać.
export function spotType(spot) {
  const count = { stairs: 0, rail: 0, ledge: 0, park: 0 };
  for (const o of spot.objects || []) {
    if (PARK.has(o.cls)) return 'park';
    if (SIMPLE[o.cls]) count[SIMPLE[o.cls]]++;
  }
  let best = null;
  for (const t of ORDER) if (count[t] > 0 && (best === null || count[t] > count[best])) best = t;
  return best;
}

export function projectSpots(spots, map) {
  const byId = new Map();
  for (const o of map.objects || []) if (o.src === 'hand') byId.set(o.id, o);
  const out = [];
  for (const s of Array.isArray(spots) ? spots : []) {
    const type = s ? spotType(s) : null;
    const at = type ? spotAnchor(s, byId) : null;
    if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) continue;
    out.push({ id: s.id, name: s.name || '', x: at[0], z: at[1], type, secret: !!s.secret, clear: s.clear || 0, major: true });
  }
  return out;
}

// Ważniejsze obiekty z OSM poza spotami: schody i poręcze. Mniejsze glify bez nazw.
export function notableObjects(map, spots = []) {
  const out = [];
  for (const o of map.objects || []) {
    if (o.src !== 'osm' || (o.cls !== 'stairs' && o.cls !== 'rail') || !o.p) continue;
    const [x, z] = o.p;
    if (spots.some(s => Math.hypot(s.x - x, s.z - z) <= Math.max(s.clear, 8))) continue;
    out.push({ id: o.id, name: '', x, z, type: o.cls, secret: false, clear: 0, major: false });
  }
  return out;
}

// Tajne spoty. Decyzja z 22.12: wszystkie miejsca są na mapie od początku i można się do nich przenieść,
// więc każdy spot liczy się jako odkryty. hidden = true przywraca ukrywanie do czasu podjechania (MM.revealDist);
// kod odkrywania zostaje i jest testowany w obu ustawieniach.
export const SECRETS_HIDDEN = false;
export const SECRETS = { hidden: SECRETS_HIDDEN };
// Czy spot o tym id jest odkryty (przy wyłączonym ukrywaniu każdy).
export const isFound = (found, id) => !SECRETS.hidden || (found instanceof Set ? found.has(id) : Array.isArray(found) && found.includes(id));
const has = isFound;

export function visibleMarkers(markers, found) {
  return markers.filter(m => !m.secret || has(found, m.id));
}

// Koła do zamaskowania na statycznej mapie: nieodkryte tajne spoty z ich promieniem `clear`.
export function hiddenAreas(spots, found) {
  return spots.filter(s => s.secret && !has(found, s.id)).map(s => ({ x: s.x, z: s.z, r: Math.max(s.clear || 0, MM.revealDist) }));
}

// Tajne spoty odkryte w tym położeniu ridera (jeszcze nie na liście found).
export function revealSecrets(spots, found, x, z, dist = MM.revealDist) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return [];
  return spots.filter(s => s.secret && !has(found, s.id) && Math.hypot(s.x - x, s.z - z) <= dist).map(s => s.id);
}

// ---- glify (własne, proste kreski w polu ±1) ----

export const GLYPHS = {
  // trzy stopnie
  stairs(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.8, 0.7); ctx.lineTo(-0.8, 0.25); ctx.lineTo(-0.25, 0.25); ctx.lineTo(-0.25, -0.2);
    ctx.lineTo(0.3, -0.2); ctx.lineTo(0.3, -0.65); ctx.lineTo(0.8, -0.65);
    ctx.stroke();
  },
  // poręcz na dwóch nogach
  rail(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.85, -0.25); ctx.lineTo(0.85, -0.25);
    ctx.moveTo(-0.5, -0.25); ctx.lineTo(-0.5, 0.6);
    ctx.moveTo(0.5, -0.25); ctx.lineTo(0.5, 0.6);
    ctx.stroke();
  },
  // niski pełny blok
  ledge(ctx) {
    ctx.beginPath();
    ctx.rect(-0.8, -0.15, 1.6, 0.6);
    ctx.fill();
  },
  // przekrój rampy: dwa łuki i płaskie dno
  park(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.85, -0.6);
    ctx.quadraticCurveTo(-0.8, 0.5, -0.2, 0.5);
    ctx.lineTo(0.2, 0.5);
    ctx.quadraticCurveTo(0.8, 0.5, 0.85, -0.6);
    ctx.stroke();
  },
  // ławka z boku: siedzisko, oparcie, dwie nogi
  bench(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.8, 0.05); ctx.lineTo(0.8, 0.05);
    ctx.moveTo(-0.7, 0.05); ctx.lineTo(-0.7, -0.65);
    ctx.moveTo(-0.5, 0.05); ctx.lineTo(-0.5, 0.65);
    ctx.moveTo(0.5, 0.05); ctx.lineTo(0.5, 0.65);
    ctx.stroke();
  },
  // stół piknikowy z boku: blat na skrzyżowanych nogach i dwie ławy
  table(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.6, -0.5); ctx.lineTo(0.6, -0.5);
    ctx.moveTo(-0.3, -0.5); ctx.lineTo(-0.6, 0.65);
    ctx.moveTo(0.3, -0.5); ctx.lineTo(0.6, 0.65);
    ctx.moveTo(-0.9, 0.1); ctx.lineTo(0.9, 0.1);
    ctx.stroke();
  },
  // chorągiewka na maszcie
  flag(ctx) {
    ctx.beginPath();
    ctx.moveTo(-0.45, 0.8); ctx.lineTo(-0.45, -0.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-0.45, -0.8); ctx.lineTo(0.7, -0.4); ctx.lineTo(-0.45, 0);
    ctx.closePath();
    ctx.fill();
  },
};

export const LEGEND = [
  ['stairs', 'Schody'], ['rail', 'Rail'], ['ledge', 'Murek'], ['park', 'Rampa, skatepark'], ['bench', 'Ławka, stół'],
  ['flag', 'Znacznik sesji'], ['rider', 'Ty'],
];

// Glif w ciemnym krążku o promieniu s (major) albo mniejszy, bez obwódki krążka (pozostałe).
export function drawGlyph(ctx, type, x, y, s, major = true) {
  const g = GLYPHS[type];
  if (!g) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, s, 0, TAU);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();
  const color = type === 'flag' || major ? COLORS.accent : COLORS.light;
  if (major) { ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke(); }
  const k = s * 0.62;
  ctx.scale(k, k);
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = 1.5 / k; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  g(ctx);
  ctx.restore();
}

// Strzałka ridera czubkiem w górę, obrócona o angle.
export function drawArrow(ctx, x, y, s, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -s); ctx.lineTo(0.72 * s, 0.85 * s); ctx.lineTo(0, 0.42 * s); ctx.lineTo(-0.72 * s, 0.85 * s);
  ctx.closePath();
  ctx.fillStyle = COLORS.light; ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 1.5; ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// Pozostali gracze (gra wspólna): kolorowa kropka z ciemną obwódką.
export function drawDot(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color || COLORS.light;
  ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = COLORS.ink;
  ctx.stroke();
}

// ---- klatka minimapy ----
// st: { size, x, z, heading, radius, layer: { bounds, pxPerM, w, h }, markers, flag: { x, z } | null }
// Jednostki kontekstu: px CSS (skalę urządzenia ustawia wołający). Koło przycina CSS (border-radius).
export function drawMinimap(ctx, image, st) {
  const R = st.size / 2;
  ctx.fillStyle = COLORS.void;
  ctx.fillRect(0, 0, st.size, st.size);
  const crop = image ? cropRect(st, st.layer) : null;
  if (crop) {
    const k = R / st.radius;
    ctx.save();
    ctx.translate(R, R);
    ctx.rotate(st.heading + Math.PI);
    ctx.scale(k, k);
    ctx.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, crop.dx, crop.dy, crop.dw, crop.dh);
    ctx.restore();
  }
  const phone = st.size < MM.size;
  let drawn = 0;
  for (const m of st.markers || []) {
    const s = m.major ? (phone ? 7 : 8) : 5;
    const [sx, sy] = worldToMini(m.x, m.z, st);
    if (Math.hypot(sx - R, sy - R) > R - s) continue;
    drawGlyph(ctx, m.type, sx, sy, s, m.major);
    drawn++;
  }
  // znacznik sesji: poza promieniem zostaje na obwodzie i pokazuje kierunek powrotu
  let flag = null;
  if (st.flag && Number.isFinite(st.flag.x) && Number.isFinite(st.flag.z)) {
    let [fx, fy] = worldToMini(st.flag.x, st.flag.z, st);
    const d = Math.hypot(fx - R, fy - R), lim = R - 9;
    if (d > lim) { fx = R + (fx - R) * lim / d; fy = R + (fy - R) * lim / d; }
    drawGlyph(ctx, 'flag', fx, fy, 8, true);
    flag = [fx, fy];
  }
  // [znajdź] pozostali gracze: kropka w kolorze bluzy; poza promieniem grot na obwodzie w stronę gracza (crew-draw.js)
  const crew = drawCrewMini(ctx, st.others, (x, z) => worldToMini(x, z, st), R);
  drawArrow(ctx, R, R, phone ? 7 : 8);
  // kreska i litera północy przy obwodzie
  const [nx, ny] = northDir(st.heading);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(R + nx * (R - 5), R + ny * (R - 5));
  ctx.lineTo(R + nx * R, R + ny * R);
  ctx.strokeStyle = COLORS.light; ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = '700 10px system-ui,-apple-system,sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 3; ctx.strokeStyle = COLORS.ink;
  ctx.strokeText('N', R + nx * (R - 12), R + ny * (R - 12));
  ctx.fillStyle = COLORS.light;
  ctx.fillText('N', R + nx * (R - 12), R + ny * (R - 12));
  ctx.restore();
  return { markers: drawn, flag, crew };
}

// ---- duża mapa: północ u góry, całe miasto ----

export function fitMap(bounds, w, h, pad = MM.fullPad) {
  const mw = bounds[2] - bounds[0], mh = bounds[3] - bounds[1];
  const scale = Math.max(0.01, Math.min((w - 2 * pad) / mw, (h - 2 * pad) / mh));
  return { scale, ox: (w - mw * scale) / 2 - bounds[0] * scale, oy: (h - mh * scale) / 2 - bounds[1] * scale };
}

export function mapToScreen(x, z, fit) {
  return [fit.ox + x * fit.scale, fit.oy + z * fit.scale];
}

// Obrót strzałki (rysowanej czubkiem w górę), żeby wskazywała kierunek jazdy na mapie z północą u góry.
export function arrowAngle(heading) {
  return Math.PI - heading;
}

// st: { w, h, layer, markers, flag, rider: { x, z, heading } }
export function drawFullMap(ctx, image, st) {
  const b = st.layer.bounds;
  const fit = fitMap(b, st.w, st.h, MM.fullPad);
  ctx.fillStyle = COLORS.void;
  ctx.fillRect(0, 0, st.w, st.h);
  if (image) {
    const [x0, y0] = mapToScreen(b[0], b[1], fit);
    ctx.drawImage(image, x0, y0, (b[2] - b[0]) * fit.scale, (b[3] - b[1]) * fit.scale);
  }
  const big = fit.scale >= 0.45;      // na wąskim ekranie nazwy by się zlały
  ctx.save();
  ctx.font = '600 12px system-ui,-apple-system,sans-serif';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const m of st.markers || []) {
    const [sx, sy] = mapToScreen(m.x, m.z, fit);
    const s = m.major ? 9 : 5;
    drawGlyph(ctx, m.type, sx, sy, s, m.major);
    if (!m.major || !m.name || !big) continue;
    const left = sx + s + 5 + ctx.measureText(m.name).width > st.w - 4;
    ctx.textAlign = left ? 'right' : 'left';
    const tx = left ? sx - s - 5 : sx + s + 5;
    ctx.lineWidth = 3; ctx.strokeStyle = COLORS.ink;
    ctx.strokeText(m.name, tx, sy);
    ctx.fillStyle = COLORS.light;
    ctx.fillText(m.name, tx, sy);
  }
  ctx.restore();
  if (st.flag && Number.isFinite(st.flag.x) && Number.isFinite(st.flag.z)) {
    const [fx, fy] = mapToScreen(st.flag.x, st.flag.z, fit);
    drawGlyph(ctx, 'flag', fx, fy, 9, true);
  }
  for (const o of st.others || []) {
    if (!Number.isFinite(o.x) || !Number.isFinite(o.z)) continue;
    const [ox, oy] = mapToScreen(o.x, o.z, fit);
    drawDot(ctx, ox, oy, 5, o.color);
  }
  if (st.rider && Number.isFinite(st.rider.x) && Number.isFinite(st.rider.z)) {
    const [rx, ry] = mapToScreen(st.rider.x, st.rider.z, fit);
    drawArrow(ctx, rx, ry, 9, arrowAngle(st.rider.heading || 0));
  }
  return fit;
}
