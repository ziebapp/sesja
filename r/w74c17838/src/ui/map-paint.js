// Duża mapa: rysowanie. Ostra warstwa statyczna dla bieżącego widoku (raster nawierzchni w rozdzielczości
// ekranu i warstwy wektorowe: krawężniki, tory, budynki, przeszkody, drzewa) oraz nakładka z ikonami.
// Kontekst 2D przychodzi z zewnątrz (w testach atrapa); bez DOM.
import { COLORS, surfaceClass, drawGlyph, drawArrow, arrowAngle, bridgeRect } from './minimap-draw.js';
import { toScreen, MV } from './map-view.js';
import { collisionShapesFor } from '../map/furniture.js';
import { drawCrewMap } from './crew-draw.js';   // [znajdź]

export const PAINT = Object.freeze({
  kerbsFrom: 1.2,      // px/m, od którego widać krawężniki
  placesFrom: 0.5,     // px/m, od którego widać nazwy miejsc (bulwar)
  objectsFrom: 1.6,    // px/m, od którego widać obrysy przeszkód
  treesFrom: 2.4,      // px/m, od którego widać korony drzew
  stepsFrom: 4,        // px/m, od którego schody mają kreski stopni
  namesFrom: 0.45,     // px/m, od którego spoty mają podpisy
  playersFrom: 0,      // px/m: nazwy graczy przy każdym powiększeniu ([znajdź]; dawniej dopiero od 0,9)
});

const OBJ_COLORS = Object.freeze({
  ledge: '#8d8272', planter: '#8d8272', stairs: '#cfc6b6', bank: '#9a9184', bench: '#8a5a33', picnic: '#8a5a33', bench90: '#3fa59c',
  miniramp: '#c9a36a', quarter: '#c9a36a', funbox: '#c9a36a', kicker: '#c9a36a', chimney: '#a4583c',
  ramp: '#9a9184', terrace: '#b9b5ac',
});
const KERB = 'rgba(42,33,25,.45)';
const TREE = 'rgba(70,104,54,.55)';
const TAU = Math.PI * 2;

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

function inPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], zi = poly[i + 1], xj = poly[j], zj = poly[j + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Raster nawierzchni dla widoku: w·k × h·k pikseli urządzenia, każdy próbkuje raster mapy (0,25 m) w swoim
// środku. Poza strefami i łącznikami kolor tła. hide: koła nieodkrytych tajnych spotów (jak w rasterGround).
// Zwraca { w, h, data: Uint8ClampedArray RGBA }.
export function rasterView(map, view, k = 1, hide = []) {
  const W = Math.max(1, Math.round(view.w * k)), H = Math.max(1, Math.round(view.h * k));
  const ppm = view.scale * k;
  const wx0 = view.cx - view.w / 2 / view.scale, wz0 = view.cz - view.h / 2 / view.scale;
  const S = map.ground.surface, src = map.surfaceData, [bx, bz] = map.bounds;
  const data = new Uint8ClampedArray(W * H * 4);
  const lut = [], maskable = new Uint8Array(256);
  for (let code = 0; code < 256; code++) {
    const cls = surfaceClass(code);
    lut.push(rgb(COLORS[cls]));
    if (cls === 'plaza' || cls === 'pavement') maskable[code] = 1;
  }
  const yard = rgb(COLORS.yard), bg = rgb(COLORS.void);
  const zones = (map.zones || []).map(zn => zn.rect);
  const links = (map.links || []).map(l => l.poly).filter(p => Array.isArray(p) && p.length >= 6).map((poly) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i < poly.length; i += 2) {
      a = Math.min(a, poly[i]); c = Math.max(c, poly[i]); b = Math.min(b, poly[i + 1]); d = Math.max(d, poly[i + 1]);
    }
    return { poly, box: [a, b, c, d] };
  });
  const everywhere = zones.length === 0;
  // kolumna rastra mapy dla każdej kolumny ekranu (−1 poza rastrem)
  const cols = new Int32Array(W), xs = new Float64Array(W);
  for (let i = 0; i < W; i++) {
    xs[i] = wx0 + (i + 0.5) / ppm;
    const c = Math.floor((xs[i] - bx) / S.cell);
    cols[i] = c >= 0 && c < S.cols ? c : -1;
  }
  const px = x => Math.min(W, Math.max(0, Math.ceil((x - wx0) * ppm - 0.5)));
  const mask = new Uint8Array(W);
  for (let j = 0; j < H; j++) {
    const z = wz0 + (j + 0.5) / ppm;
    const r = Math.floor((z - bz) / S.cell);
    let o = j * W * 4;
    if (!src || r < 0 || r >= S.rows) {
      for (let i = 0; i < W; i++, o += 4) { data[o] = bg[0]; data[o + 1] = bg[1]; data[o + 2] = bg[2]; data[o + 3] = 255; }
      continue;
    }
    mask.fill(everywhere ? 1 : 0);
    for (const rect of zones) if (z >= rect[1] && z < rect[3]) mask.fill(1, px(rect[0]), px(rect[2]));
    for (const l of links) {
      if (z < l.box[1] || z >= l.box[3]) continue;
      for (let i = px(l.box[0]), e = px(l.box[2]); i < e; i++) if (!mask[i] && inPoly(xs[i], z, l.poly)) mask[i] = 1;
    }
    const rowHide = hide.filter(c => Math.abs(z - c.z) <= c.r);
    const row = r * S.cols;
    for (let i = 0; i < W; i++, o += 4) {
      let c = bg;
      if (mask[i] && cols[i] >= 0) {
        const code = src[row + cols[i]];
        c = lut[code];
        if (rowHide.length && maskable[code]) {
          for (let n = 0; n < rowHide.length; n++) {
            const dx = xs[i] - rowHide[n].x, dz = z - rowHide[n].z;
            if (dx * dx + dz * dz <= rowHide[n].r * rowHide[n].r) { c = yard; break; }
          }
        }
      }
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
    }
  }
  return { w: W, h: H, data };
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

function shapePath(ctx, s) {
  if (s.kind === 'box') {
    const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
      const lx = a * s.sx / 2, lz = b * s.sz / 2;
      const x = s.cx + lx * c + lz * sn, z = s.cz - lx * sn + lz * c;
      if (i === 0) ctx.moveTo(x, z); else ctx.lineTo(x, z);
    });
  } else {
    s.corners.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[2]); else ctx.lineTo(p[0], p[2]); });
  }
  ctx.closePath();
}

// Obrys jednej przeszkody w metrach świata; u: metry na piksel ekranu (grubości kresek stałe na ekranie).
function paintObject(ctx, o, u, scale) {
  const c = Math.cos(o.rot || 0), s = Math.sin(o.rot || 0);
  const at = (lx, lz) => [o.p[0] + lx * c + lz * s, o.p[1] - lx * s + lz * c];
  if (o.cls === 'rail') {
    const [ax, az] = at(0, -o.len / 2), [bx, bz] = at(0, o.len / 2);
    ctx.beginPath(); ctx.moveTo(ax, az); ctx.lineTo(bx, bz);
    ctx.strokeStyle = COLORS.ink; ctx.lineWidth = Math.max(2.2 * u, 0.08); ctx.stroke();
    ctx.strokeStyle = COLORS.light; ctx.lineWidth = Math.max(0.9 * u, 0.04); ctx.stroke();
    return;
  }
  if (o.cls === 'fence') {
    if (!o.pts || o.pts.length < 4) return;
    ctx.beginPath(); line(ctx, o.pts);
    ctx.strokeStyle = COLORS.buildingEdge; ctx.lineWidth = 1.2 * u; ctx.stroke();
    return;
  }
  if (o.cls === 'canopy') {
    ctx.beginPath();
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
      const [x, z] = at(a * o.w / 2, b * o.len / 2);
      if (i === 0) ctx.moveTo(x, z); else ctx.lineTo(x, z);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(239,229,211,.35)'; ctx.fill();
    ctx.strokeStyle = COLORS.buildingEdge; ctx.lineWidth = u; ctx.stroke();
    return;
  }
  const shapes = collisionShapesFor(o);
  if (!shapes.length) return;
  ctx.beginPath();
  for (const sh of shapes) shapePath(ctx, sh);
  ctx.fillStyle = OBJ_COLORS[o.cls] || OBJ_COLORS.ledge;
  ctx.fill();
  ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 0.8 * u;
  ctx.stroke();
  if (o.cls === 'stairs' && scale >= PAINT.stepsFrom) {
    const ramp = shapes.find(sh => sh.kind === 'ramp');
    if (ramp && o.n > 1) {
      const [a, b, cc, d] = ramp.corners;
      ctx.beginPath();
      for (let i = 1; i < o.n; i++) {
        const t = i / o.n;
        ctx.moveTo(a[0] + (d[0] - a[0]) * t, a[2] + (d[2] - a[2]) * t);
        ctx.lineTo(b[0] + (cc[0] - b[0]) * t, b[2] + (cc[2] - b[2]) * t);
      }
      ctx.lineWidth = 0.6 * u; ctx.stroke();
    }
  }
}

// Warstwy wektorowe dla widoku na kontekście w px CSS (skalę urządzenia ustawia wołający).
// opts: { hide: koła tajnych spotów, getObject(id): bieżący stan obiektu (przestawione ławki) }.
// Zwraca liczbę narysowanych przeszkód.
export function paintVectors(ctx, map, view, { hide = [], getObject = null } = {}) {
  const sc = view.scale, u = 1 / sc;
  const x0 = view.cx - view.w / 2 / sc, x1 = view.cx + view.w / 2 / sc, z0 = view.cz - view.h / 2 / sc, z1 = view.cz + view.h / 2 / sc;
  const seen = (x, z, m) => x >= x0 - m && x <= x1 + m && z >= z0 - m && z <= z1 + m;
  const hidden = (x, z) => hide.some(c => Math.hypot(x - c.x, z - c.z) <= c.r);
  ctx.save();
  ctx.translate(view.w / 2, view.h / 2);
  ctx.scale(sc, sc);
  ctx.translate(-view.cx, -view.cz);
  ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  // łącznik stref
  ctx.strokeStyle = COLORS.pavement; ctx.lineWidth = 1.5 * u;
  for (const l of map.links || []) {
    if (!l.poly || l.poly.length < 6) continue;
    ctx.beginPath(); ring(ctx, l.poly); ctx.stroke();
  }
  // pomosty nad wodą (raster pod nimi to woda)
  for (const b of map.bridges || []) {
    const r = bridgeRect(b);
    ctx.beginPath(); ring(ctx, r.pts);
    ctx.fillStyle = r.road ? COLORS.road : COLORS.pavement; ctx.fill();
  }
  // krawężniki: cienka ciemna kreska na styku jezdni i chodnika
  if (sc >= PAINT.kerbsFrom) {
    ctx.beginPath();
    for (const k of (map.ground && map.ground.kerbs) || []) if (k.pts && k.pts.length >= 6) ring(ctx, k.pts);
    ctx.strokeStyle = KERB; ctx.lineWidth = Math.min(1.2 * u, 0.2);
    ctx.stroke();
  }
  // tory
  const tracks = (map.tracks || []).map(t => t.pts).filter(p => p && p.length >= 4);
  if (tracks.length) {
    ctx.beginPath();
    for (const pts of tracks) line(ctx, pts);
    const wide = Math.max(2.6 * u, Math.min(1.6, 2.6 * u * sc / 2));
    ctx.strokeStyle = COLORS.track; ctx.lineWidth = wide; ctx.setLineDash([]);
    ctx.stroke();
    ctx.strokeStyle = COLORS.trackTie; ctx.lineWidth = wide * 0.45; ctx.setLineDash([wide, wide * 1.4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // budynki
  ctx.fillStyle = COLORS.building; ctx.strokeStyle = COLORS.buildingEdge; ctx.lineWidth = Math.max(0.7 * u, Math.min(0.25, u));
  for (const b of map.buildings || []) {
    if (!b.outer || b.outer.length < 6) continue;
    ctx.beginPath();
    ring(ctx, b.outer);
    for (const hole of b.holes || []) if (hole && hole.length >= 6) ring(ctx, hole);
    ctx.fill('evenodd');
    ctx.stroke();
  }
  // przeszkody
  let drawn = 0;
  if (sc >= PAINT.objectsFrom) {
    for (const src of map.objects || []) {
      const o = (getObject && getObject(src.id)) || src;
      if (!o.p || !seen(o.p[0], o.p[1], 30) || hidden(o.p[0], o.p[1])) continue;
      paintObject(ctx, o, u, sc);
      drawn++;
    }
  }
  if (sc >= PAINT.treesFrom) {
    ctx.fillStyle = TREE;
    for (const t of map.trees || []) {
      if (!seen(t.p[0], t.p[1], t.crownR) || hidden(t.p[0], t.p[1])) continue;
      ctx.beginPath(); ctx.arc(t.p[0], t.p[1], t.crownR, 0, TAU); ctx.fill();
    }
  }
  ctx.restore();
  // nazwy miejsc (map.placeNames): kursywa wzdłuż ekranu, w punkcie z mapy
  if (sc >= PAINT.placesFrom && map.placeNames && map.placeNames.length) {
    ctx.save();
    ctx.font = 'italic 600 12px system-ui,-apple-system,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const pl of map.placeNames) {
      if (!seen(pl.p[0], pl.p[1], 40) || hidden(pl.p[0], pl.p[1])) continue;
      const [sx, sy] = toScreen(view, pl.p[0], pl.p[1]);
      ctx.lineWidth = 3; ctx.strokeStyle = COLORS.ink; ctx.strokeText(pl.name, sx, sy);
      ctx.fillStyle = COLORS.light; ctx.fillText(pl.name, sx, sy);
    }
    ctx.restore();
  }
  return drawn;
}

function label(ctx, text, sx, sy, s, w) {
  const left = sx + s + 5 + ctx.measureText(text).width > w - 4;
  ctx.textAlign = left ? 'right' : 'left';
  const tx = left ? sx - s - 5 : sx + s + 5;
  ctx.lineWidth = 3; ctx.strokeStyle = COLORS.ink;
  ctx.strokeText(text, tx, sy);
  ctx.fillStyle = COLORS.light;
  ctx.fillText(text, tx, sy);
}

// Nakładka: ikony i liczniki grup, zaznaczenie, miejsce przeniesienia, znacznik sesji, rider.
// st: { view, clusters, selectedId, focusIcon: ikona zaznaczona (gdy nie jest ziarnem grupy), pose: { x, z, yaw, aim },
//       point: { x, z } | null, flag: { x, z } | null, rider: { x, z, heading } | null }
// Zwraca { icons, badges } — ile narysowano.
export function drawOverlay(ctx, st) {
  const v = st.view, m = 24;
  const on = (sx, sy) => sx >= -m && sy >= -m && sx <= v.w + m && sy <= v.h + m;
  let icons = 0, badges = 0;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  const names = [];
  for (const c of st.clusters || []) {
    const [sx, sy] = toScreen(v, c.x, c.z);
    if (!on(sx, sy)) continue;
    if (c.icon) {
      const s = c.icon.major ? 10 : 8;
      drawGlyph(ctx, c.icon.type, sx, sy, s, c.icon.major);
      if (c.icon.major && c.icon.title && v.scale >= PAINT.namesFrom) names.push([c.icon.title, sx, sy, s]);
      icons++;
    } else {
      const hot = c.majors > 0, r = (c.count > 99 ? 12 : 10) + (hot ? 1 : 0);
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU);
      ctx.fillStyle = hot ? COLORS.ink : 'rgba(42,33,25,.82)'; ctx.fill();
      ctx.lineWidth = hot ? 2 : 1; ctx.strokeStyle = hot ? COLORS.accent : 'rgba(255,248,236,.35)'; ctx.stroke();
      ctx.font = `${hot ? 700 : 600} 10px system-ui,-apple-system,sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = hot ? COLORS.accent : COLORS.light;
      ctx.fillText(String(c.count), sx, sy + 0.5);
      badges++;
    }
    if (st.selectedId != null && c.id === st.selectedId) {
      ctx.beginPath(); ctx.arc(sx, sy, MV.hit - 4, 0, TAU);
      ctx.lineWidth = 2.5; ctx.strokeStyle = COLORS.accent; ctx.stroke();
    }
  }
  ctx.font = '600 12px system-ui,-apple-system,sans-serif';
  for (const [text, sx, sy, s] of names) label(ctx, text, sx, sy, s, v.w);
  // przeszkoda wybrana wewnątrz grupy: własny znacznik w jej miejscu
  if (st.focusIcon) {
    const [sx, sy] = toScreen(v, st.focusIcon.x, st.focusIcon.z);
    drawGlyph(ctx, st.focusIcon.type, sx, sy, 8, true);
  }
  if (st.point) {
    const [sx, sy] = toScreen(v, st.point.x, st.point.z);
    ctx.beginPath(); ctx.moveTo(sx - 7, sy); ctx.lineTo(sx + 7, sy); ctx.moveTo(sx, sy - 7); ctx.lineTo(sx, sy + 7);
    ctx.lineWidth = 4; ctx.strokeStyle = COLORS.ink; ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = COLORS.accent; ctx.stroke();
  }
  if (st.pose && Number.isFinite(st.pose.x) && Number.isFinite(st.pose.z)) {
    const [px, py] = toScreen(v, st.pose.x, st.pose.z);
    if (st.pose.aim) {
      const [ax, ay] = toScreen(v, st.pose.aim[0], st.pose.aim[1]);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ax, ay);
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 4; ctx.strokeStyle = COLORS.ink; ctx.stroke();
      ctx.lineWidth = 2; ctx.strokeStyle = COLORS.accent; ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.beginPath(); ctx.arc(px, py, 9, 0, TAU);
    ctx.fillStyle = COLORS.accent; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = COLORS.ink; ctx.stroke();
    drawArrow(ctx, px, py, 6, arrowAngle(st.pose.yaw || 0));
  }
  if (st.flag && Number.isFinite(st.flag.x) && Number.isFinite(st.flag.z)) {
    const [fx, fy] = toScreen(v, st.flag.x, st.flag.z);
    drawGlyph(ctx, 'flag', fx, fy, 9, true);
  }
  // [znajdź] pozostali gracze (gra wspólna): kropka w kolorze bluzy i nazwa nad nią przy każdym powiększeniu (crew-draw.js)
  const dots = drawCrewMap(ctx, st.others, (x, z) => toScreen(v, x, z), on);
  if (st.rider && Number.isFinite(st.rider.x) && Number.isFinite(st.rider.z)) {
    const [rx, ry] = toScreen(v, st.rider.x, st.rider.z);
    drawArrow(ctx, rx, ry, 9, arrowAngle(st.rider.heading || 0));
  }
  ctx.restore();
  return { icons, badges, dots };
}
