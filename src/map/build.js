// Siatki mapy do rysowania i geometria kolizyjna. Siatki są dzielone na strefy (łącznik należy do strefy `from`):
// na strefę podłoże, budynki, mała architektura w trzech grupach (kamień, stal, drewno) i drzewa;
// wspólne dla mapy latarnie i ławki (obiekty ruchome, InstancedMesh).
import * as THREE from 'three';
import { collisionShapesFor, kerbObjects, MOVABLE } from './furniture.js';
import { zoneVisibility, distToRect, pointInPoly } from './zones.js';
import { TREE_TRUNK, LAMP_R } from './world.js';
import { Surface } from '../vehicles/params.js';
import { fnv1a } from '../core/rng.js';
import { SURFACE_COLORS, WINDOW, ROOF_COLORS, hexToRgb, srgbToLinear, glslVec3 } from '../scene/palette.js';

const EPS = 1e-9;
const DROP = { run: 0.6 };                    // klin obniżenia 1:5 wsunięty w jezdnię
const KIND = { GROUND: 0, BUILDING: 1, OBJECT: 2 };   // atrybut `kind` geometrii kolizyjnej
const SURF_RASTER = 255;                      // atrybut `surf`: nawierzchnia z rastra
const STAIRS = { rise: 0.15, tread: 0.32, handrailInset: 0.2, handrail: 0.90 };
const PLANTER = { w: 1.2, h: 0.5, roundR: 1.0 };
const LOOK = {
  roundSegs: 6, chimneySegs: 10, postR: 0.04, canopyPostR: 0.12, beam: 0.05, fencePost: 2.5, fenceBars: [0.12, 0.55, 0.95],
  canopyRoof: 0.12, gauge: 1.435, railStrip: 0.07, trackY: 0.02, coping: 0.02,
};

const hex = (h) => { const c = new THREE.Color().setHex(h); return [c.r, c.g, c.b]; };
const COL = {
  granite: hex(0x9c9a95), concrete: hex(0xaaa69d), steel: hex(0x5f656a), wood: hex(0x8a6a48),
  osb: hex(0xcaa56d), osbSide: hex(0x9a7849), soil: hex(0x4f4632), green: hex(0x5d7a3a),
  sheet: hex(0x858b90), rust: hex(0x8c4b2b), brick: hex(0x8e4f3c),
  canopyRoof: hex(0x6a7075), bankTop: hex(0x93908a), trunk: hex(0x5a4330), crown: hex(0x5e8540),
  lampPost: hex(0x34383c), lampHead: hex(0xffd59a), benchTop: hex(0x9a7043), benchSide: hex(0x5e4630),
};
// Dachy ceglaste według `tint` (paleta złotej godziny).
const ROOFS = ROOF_COLORS.map(hex);
const darken = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
// Tynk budynków według `tint` (0..7).
const PLASTER = [0xd9cbb0, 0xe3d6bd, 0xcfbfa4, 0xd8c6a0, 0xc9b9a7, 0xe0cdb5, 0xbfb6a6, 0xd5c2a9].map(hex);
// mat (EDGE_MATERIALS) → grupa siatki i kolor
const MAT_GROUP = ['steel', 'stone', 'wood', 'stone'];
// Grupa kamienna (murki, donice, schody, banki) tylko przyjmuje cień: setki generowanych murków
// i donic Stadionu nie mieszczą się w budżecie cieni strefy (casters ≤ 14 000), a castShadow jest per siatka.
const GROUP_CASTS = { stone: false, steel: true, wood: true };
const MAT_COLOR = [COL.steel, COL.granite, COL.wood, COL.concrete];

// --- bufor trójkątów -----------------------------------------------------------------------

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const UP = [0, 1, 0];

class Buf {
  // layout: [[nazwa, rozmiar], …] atrybutów poza pozycją
  constructor(layout) {
    this.layout = layout;
    this.pos = [];
    this.attr = layout.map(() => []);
    this.count = 0;
  }
  // Trójkąt skierowany normalną w stronę `want` (null: kolejność bez zmian). va, vb, vc: wartości atrybutów.
  tri(a, b, c, want, va, vb = va, vc = vb) {
    const n = cross(sub(b, a), sub(c, a));
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!(len > 1e-10)) return;
    if (want && n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0) { [b, c] = [c, b]; [vb, vc] = [vc, vb]; }
    for (const [p, v] of [[a, va], [b, vb], [c, vc]]) {
      this.pos.push(p[0], p[1], p[2]);
      let o = 0;
      this.layout.forEach(([, size], i) => { for (let k = 0; k < size; k++) this.attr[i].push(v[o++]); });
    }
    this.count++;
  }
  quad(a, b, c, d, want, va, vb = va, vc = vb, vd = vc) {
    this.tri(a, b, c, want, va, vb, vc);
    this.tri(a, c, d, want, va, vc, vd);
  }
  geometry(types = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    this.layout.forEach(([name, size], i) => {
      const T = types[name] || Float32Array;
      g.setAttribute(name, new THREE.BufferAttribute(new T(this.attr[i]), size));
    });
    return g;
  }
}

// --- kształty: prostopadłościany i pochylnie --------------------------------------------------

// Narożniki i normalne ścian prostopadłościanu {cx,cy,cz,sx,sy,sz,rot} (układ jak w furniture.js).
function boxFrame(b) {
  const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
  const at = (lx, ly, lz) => [b.cx + lx * c + lz * s, b.cy + ly, b.cz - lx * s + lz * c];
  return { at, ax: [c, 0, -s], az: [s, 0, c] };
}

// Wierzch i cztery boki (bez dna). col(face) → wartości atrybutów dla ściany 'top' albo 'side'.
function addBox(buf, b, top, side = top) {
  const { at, ax, az } = boxFrame(b);
  const x = b.sx / 2, y = b.sy / 2, z = b.sz / 2;
  buf.quad(at(-x, y, -z), at(x, y, -z), at(x, y, z), at(-x, y, z), UP, top);
  buf.quad(at(x, -y, -z), at(x, y, -z), at(x, y, z), at(x, -y, z), ax, side);
  buf.quad(at(-x, -y, -z), at(-x, y, -z), at(-x, y, z), at(-x, -y, z), ax.map((v) => -v), side);
  buf.quad(at(-x, -y, z), at(x, -y, z), at(x, y, z), at(-x, y, z), az, side);
  buf.quad(at(-x, -y, -z), at(x, -y, -z), at(x, y, -z), at(-x, y, -z), az.map((v) => -v), side);
}

const edgeKey = (p, q) => {
  const k = (v) => v.map((x) => Math.round(x * 1000)).join(',');
  const a = k(p), b = k(q);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
};

// Krawędzie wspólne dla dwóch pochylni jednego obiektu (fasety łuku) nie dostają ściany.
function sharedRampEdges(shapes) {
  const seen = new Map();
  for (const s of shapes) {
    if (s.kind !== 'ramp') continue;
    for (let i = 0; i < 4; i++) {
      const key = edgeKey(s.corners[i], s.corners[(i + 1) % 4]);
      seen.set(key, (seen.get(key) || 0) + 1);
    }
  }
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}

// Wierzch pochylni i ściany boczne/tylna do baseY. topBuf/wallBuf mogą być tym samym buforem.
function addRamp(topBuf, wallBuf, s, baseY, shared, top, wall = top) {
  const k = s.corners;
  topBuf.quad(k[0], k[1], k[2], k[3], UP, typeof top === 'function' ? top(0) : top,
    ...(typeof top === 'function' ? [top(1), top(2), top(3)] : []));
  const cx = (k[0][0] + k[1][0] + k[2][0] + k[3][0]) / 4, cz = (k[0][2] + k[1][2] + k[2][2] + k[3][2]) / 4;
  for (let i = 0; i < 4; i++) {
    const p = k[i], q = k[(i + 1) % 4];
    if (Math.max(p[1], q[1]) - baseY <= 1e-6 || shared.has(edgeKey(p, q))) continue;
    const want = [(p[0] + q[0]) / 2 - cx, 0, (p[2] + q[2]) / 2 - cz];
    const p0 = [p[0], baseY, p[2]], q0 = [q[0], baseY, q[2]];
    wallBuf.tri(p, q, q0, want, wall);
    wallBuf.tri(p, q0, p0, want, wall);
  }
}

// Belka o przekroju kwadratowym między dwoma punktami (bez denek).
function addBeam(buf, a, b, size, col) {
  const d = sub(b, a), L = Math.hypot(d[0], d[1], d[2]);
  if (!(L > EPS)) return;
  const t = d.map((v) => v / L);
  let u = Math.abs(t[1]) < 0.9 ? cross(t, UP) : cross(t, [1, 0, 0]);
  const ul = Math.hypot(...u); u = u.map((v) => v / ul);
  const w = cross(u, t);
  const h = size / 2;
  const off = (p, su, sw) => [p[0] + (u[0] * su + w[0] * sw) * h, p[1] + (u[1] * su + w[1] * sw) * h, p[2] + (u[2] * su + w[2] * sw) * h];
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let i = 0; i < 4; i++) {
    const [su0, sw0] = corners[i], [su1, sw1] = corners[(i + 1) % 4];
    const want = [(u[0] * (su0 + su1) + w[0] * (sw0 + sw1)), (u[1] * (su0 + su1) + w[1] * (sw0 + sw1)), (u[2] * (su0 + su1) + w[2] * (sw0 + sw1))];
    buf.quad(off(a, su0, sw0), off(b, su0, sw0), off(b, su1, sw1), off(a, su1, sw1), want, col);
  }
}

// Walec (graniastosłup) o osi pionowej: boki i wierzch.
function addCylinder(buf, x, y, z, r0, r1, h, segs, side, top) {
  const ring = (r, yy) => Array.from({ length: segs }, (_, i) => {
    const a = 2 * Math.PI * i / segs;
    return [x + r * Math.sin(a), yy, z + r * Math.cos(a)];
  });
  const lo = ring(r0, y), hi = ring(r1, y + h);
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs, a = 2 * Math.PI * (i + 0.5) / segs;
    buf.quad(lo[i], lo[j], hi[j], hi[i], [Math.sin(a), 0, Math.cos(a)], side);
  }
  if (top) for (let i = 1; i < segs - 1; i++) buf.tri(hi[0], hi[i], hi[i + 1], UP, top);
}

// Słupek: graniastosłup trójkątny bez denek od punktu p w górę.
const addPost = (buf, p, h, r, col) => addCylinder(buf, p[0], p[1], p[2], r, r, h, 3, col, null);

// Układ lokalny obiektu jak w furniture.js.
function frame(obj) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  const [px, pz] = obj.p, y = obj.y || 0;
  return {
    pt: (lx, ly, lz) => [px + lx * c + lz * s, y + ly, pz - lx * s + lz * c],
    box: (lx, ly, lz, sx, sy, sz) => ({ cx: px + lx * c + lz * s, cy: y + ly + sy / 2, cz: pz - lx * s + lz * c, sx, sy, sz, rot: obj.rot || 0 }),
  };
}

// --- mała architektura: rysowanie ---------------------------------------------------------

function drawObject(obj, G) {
  const shapes = collisionShapesFor(obj);
  const f = frame(obj), y0 = obj.y || 0;
  const shared = sharedRampEdges(shapes);
  const matOf = (def) => obj.mat ?? def;
  switch (obj.cls) {
    case 'ledge': {
      const m = matOf(1);
      for (const s of shapes) addBox(G[MAT_GROUP[m]], s, MAT_COLOR[m]);
      break;
    }
    case 'rail': {
      const b = LOOK.beam;
      addBeam(G.steel, f.pt(0, obj.h, -obj.len / 2), f.pt(0, obj.h, obj.len / 2), b, COL.steel);
      for (const lz of [-obj.len / 2 + b, obj.len / 2 - b]) { const q = f.pt(0, 0, lz); addPost(G.steel, q, obj.h, LOOK.postR, COL.steel); }
      break;
    }
    case 'stairs': {
      const m = matOf(3), col = MAT_COLOR[m], g = G[MAT_GROUP[m]];
      const H = obj.n * STAIRS.rise, w = obj.w / 2;
      addBox(g, shapes[0], col);
      for (let k = 1; k <= obj.n; k++) {
        const z0 = (k - 1) * STAIRS.tread, z1 = k * STAIRS.tread;
        const yTop = H - (k - 1) * STAIRS.rise, yLow = H - k * STAIRS.rise;
        g.quad(f.pt(-w, yLow, z0), f.pt(w, yLow, z0), f.pt(w, yTop, z0), f.pt(-w, yTop, z0), sub(f.pt(0, 0, 1), f.pt(0, 0, 0)), col);
        if (k === obj.n) continue;
        g.quad(f.pt(-w, yLow, z0), f.pt(w, yLow, z0), f.pt(w, yLow, z1), f.pt(-w, yLow, z1), UP, col);
        for (const sx of [-w, w]) {
          const out = sub(f.pt(Math.sign(sx), 0, 0), f.pt(0, 0, 0));
          g.quad(f.pt(sx, 0, z0), f.pt(sx, 0, z1), f.pt(sx, yLow, z1), f.pt(sx, yLow, z0), out, col);
        }
      }
      for (const s of shapes.slice(2)) {
        if (s.kind === 'ramp') addRamp(g, g, s, y0, shared, col);
        else addBox(G.steel, s, COL.steel);
      }
      if (obj.handrail) {
        const lx = obj.w / 2 - STAIRS.handrailInset, run = obj.n * STAIRS.tread;
        addBeam(G.steel, f.pt(lx, H + STAIRS.handrail, 0), f.pt(lx, STAIRS.handrail, run), LOOK.beam, COL.steel);
      }
      break;
    }
    case 'bank':
      for (const s of shapes) addRamp(G.stone, G.stone, s, y0, shared, COL.bankTop, COL.concrete);
      break;
    case 'planter': {
      const h = obj.h ?? PLANTER.h, m = matOf(3);
      const g = G[MAT_GROUP[m]];
      if (obj.round) addCylinder(g, obj.p[0], y0, obj.p[1], PLANTER.roundR, PLANTER.roundR, h, LOOK.roundSegs, MAT_COLOR[m], COL.green);
      else addBox(g, shapes[0], COL.green, MAT_COLOR[m]);
      break;
    }
    case 'miniramp': {
      // blacha łuków z plamami rdzy z fnv1a(id); podesty i boki z drewna, przyciemnione
      const seed = fnv1a(String(obj.id));
      let facet = 0;
      for (const s of shapes) {
        if (s.kind === 'ramp') {
          const i = facet++;
          const vert = (v) => {
            const hsh = (fnv1a(`${seed}:${i}:${v}`) >>> 0) / 4294967296;
            const k = hsh < 0.35 ? 1 : 0;
            return k ? darken(COL.rust, 0.85 + 0.3 * hsh) : darken(COL.sheet, 0.85 + 0.3 * hsh);
          };
          addRamp(G.steel, G.wood, s, y0, shared, vert, darken(COL.osbSide, 0.7));
        } else addBox(G.wood, s, darken(COL.osb, 0.75), darken(COL.osbSide, 0.7));
      }
      addCoping(obj, f, G);
      break;
    }
    case 'quarter':
    case 'kicker':
    case 'funbox':
      for (const s of shapes) {
        if (s.kind === 'ramp') addRamp(G.wood, G.wood, s, y0, shared, COL.osb, COL.osbSide);
        else addBox(G.wood, s, COL.osb, COL.osbSide);
      }
      if (obj.cls === 'quarter') addCoping(obj, f, G);
      break;
    case 'picnic':
      for (const s of shapes) addBox(G.wood, s, COL.benchTop, COL.benchSide);
      break;
    case 'fence': {
      const p = obj.pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], L = Math.hypot(bx - ax, bz - az);
        if (!(L > EPS)) continue;
        const n = Math.max(1, Math.ceil(L / LOOK.fencePost - EPS));
        for (let k = 0; k <= n; k++) {
          if (k === 0 && i > 0) continue;
          const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          addPost(G.steel, [x, y0, z], obj.h, LOOK.postR, COL.steel);
        }
        for (const hh of LOOK.fenceBars) addBeam(G.steel, [ax, y0 + obj.h * hh, az], [bx, y0 + obj.h * hh, bz], LOOK.beam * 0.6, COL.steel);
      }
      break;
    }
    case 'canopy':
      for (const s of shapes) addPost(G.steel, [s.cx, s.cy - s.sy / 2, s.cz], s.sy, LOOK.canopyPostR, COL.steel);
      addBox(G.steel, f.box(0, obj.h - LOOK.canopyRoof, 0, obj.w, LOOK.canopyRoof, obj.len), COL.canopyRoof, darken(COL.canopyRoof, 0.8));
      break;
    case 'chimney':
      addCylinder(G.stone, obj.p[0], y0, obj.p[1], obj.r, obj.r * 0.7, obj.h, LOOK.chimneySegs, COL.brick, darken(COL.brick, 0.4));
      break;
    default:
      for (const s of shapes) {
        if (s.kind === 'ramp') addRamp(G.stone, G.stone, s, y0, shared, COL.concrete);
        else addBox(G.stone, s, COL.concrete);
      }
  }
}

// Rura copingu nad szczytem łuku (jak krawędź `rail` z grindEdgesFor).
function addCoping(obj, f, G) {
  const top = 48 * Math.PI / 180, R = obj.h / (1 - Math.cos(top)), run = R * Math.sin(top);
  const zs = obj.cls === 'miniramp' ? [-(obj.flat / 2 + run), obj.flat / 2 + run] : [-(run + obj.deck) / 2 + run];
  for (const zc of zs) addBeam(G.steel, f.pt(-obj.w / 2, obj.h + LOOK.coping, zc), f.pt(obj.w / 2, obj.h + LOOK.coping, zc), LOOK.beam, COL.steel);
}

// Tory: dwie stalowe taśmy na y = 0,02, rysowane w siatce podłoża (aKind 2), bez kolizji.
function drawTrack(t, buf) {
  const p = t.pts, h = LOOK.gauge / 2, w = LOOK.railStrip / 2;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], L = Math.hypot(bx - ax, bz - az);
    if (!(L > EPS)) continue;
    const nx = -(bz - az) / L, nz = (bx - ax) / L;
    for (const side of [-h, h]) {
      const q = (x, z, o) => [x + nx * (side + o), LOOK.trackY, z + nz * (side + o)];
      buf.quad(q(ax, az, -w), q(bx, bz, -w), q(bx, bz, w), q(ax, az, w), UP, [2]);
    }
  }
}

// --- kolizja obiektów ----------------------------------------------------------------------

function collideObject(obj, col) {
  const shapes = collisionShapesFor(obj);
  const shared = sharedRampEdges(shapes);
  const attr = (surf) => [surf, KIND.OBJECT];
  for (const s of shapes) {
    if (s.kind === 'box') addBox(col, s, attr(SURF_RASTER));
    else if (s.kind === 'ramp') addRamp(col, col, s, obj.y || 0, shared, attr(s.surface ?? SURF_RASTER), attr(SURF_RASTER));
  }
}

// --- podłoże ------------------------------------------------------------------------------

function ringCum(ring) {
  const n = ring.length / 2, cum = [0];
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2;
    cum.push(cum[i] + Math.hypot(ring[b] - ring[a], ring[b + 1] - ring[a + 1]));
  }
  return cum;
}

function ringPoint(ring, cum, s) {
  const n = ring.length / 2, L = cum[n];
  s = ((s % L) + L) % L;
  let i = 0;
  while (i < n - 1 && cum[i + 1] <= s) i++;
  const a = i * 2, b = ((i + 1) % n) * 2, seg = cum[i + 1] - cum[i];
  const t = seg > EPS ? (s - cum[i]) / seg : 0;
  return [ring[a] + (ring[b] - ring[a]) * t, ring[a + 1] + (ring[b + 1] - ring[a + 1]) * t];
}

// Polilinia po pierścieniu od s do e (e może przekraczać L), z wierzchołkami po drodze.
function ringArc(ring, cum, s, e) {
  const n = ring.length / 2, L = cum[n];
  const pts = [ringPoint(ring, cum, s)];
  for (let lap = 0; lap <= 1; lap++) {
    for (let i = 0; i < n; i++) {
      const v = cum[i] + lap * L;
      if (v > s + EPS && v < e - EPS) pts.push([ring[i * 2], ring[i * 2 + 1]]);
    }
  }
  pts.push(ringPoint(ring, cum, e));
  return pts;
}

// Wypukły wielokąt [x,z,…] przycięty półpłaszczyzną keep(x, z) ≥ 0 (funkcja liniowa).
function clipPoly(poly, f) {
  const out = [], n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = poly[i * 2], az = poly[i * 2 + 1], bx = poly[((i + 1) % n) * 2], bz = poly[((i + 1) % n) * 2 + 1];
    const fa = f(ax, az), fb = f(bx, bz);
    if (fa >= 0) out.push(ax, az);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push(ax + (bx - ax) * t, az + (bz - az) * t); }
  }
  return out;
}

// Półpłaszczyzna na zewnątrz boku prostokąta, na którym leży punkt (x, z), albo null.
function outsideSide(rect, x, z) {
  const tol = 0.05;
  if (Math.abs(x - rect[2]) < tol) return (px) => px - rect[2];
  if (Math.abs(x - rect[0]) < tol) return (px) => rect[0] - px;
  if (Math.abs(z - rect[3]) < tol) return (px, pz) => pz - rect[3];
  if (Math.abs(z - rect[1]) < tol) return (px, pz) => rect[1] - pz;
  return null;
}

// Część wielokąta łącznika leżąca poza prostokątami obu stref.
function linkGroundPoly(map, link) {
  let poly = link.poly.slice();
  const rect = (id) => map.zones.find((z) => z.id === id)?.rect;
  const a = link.axis;
  for (const [id, x, z] of [[link.from, a[0], a[1]], [link.to, a[2], a[3]]]) {
    const r = rect(id), f = r && outsideSide(r, x, z);
    if (f) poly = clipPoly(poly, f);
  }
  return poly;
}

function makeZoneOf(map) {
  return (x, z) => {
    for (const zone of map.zones) {
      const r = zone.rect;
      if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) return zone.id;
    }
    for (const l of map.links || []) if (pointInPoly(l.poly, x, z)) return l.from;
    let best = map.zones[0];
    for (const zone of map.zones) if (distToRect(zone.rect, x, z) < distToRect(best.rect, x, z)) best = zone;
    return best.id;
  };
}

const centroid = (pts) => {
  let x = 0, z = 0;
  const n = pts.length / 2;
  for (let i = 0; i < pts.length; i += 2) { x += pts[i]; z += pts[i + 1]; }
  return [x / n, z / n];
};

const v2 = (pts) => { const out = []; for (let i = 0; i < pts.length; i += 2) out.push(new THREE.Vector2(pts[i], pts[i + 1])); return out; };

// Wielokąt z dziurami → trójkąty [[x,z],[x,z],[x,z]].
function triangulate(outer, holes) {
  const contour = v2(outer), hs = holes.map(v2);
  const all = [...contour, ...hs.flat()];
  return THREE.ShapeUtils.triangulateShape(contour, hs).map((t) => t.map((q) => [all[q].x, all[q].y]));
}

// Wypukły wielokąt [[x,y,z],…] przycięty do f(x, z) ≥ 0 (f liniowa, y interpolowane wzdłuż boków).
function clip3(poly, f) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], fa = f(a[0], a[2]), fb = f(b[0], b[2]);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

// Prostokąt obejmujący obszar strefy: jej prostokąt i należące do niej części łączników.
function zoneRegions(map) {
  const regions = {};
  for (const zone of map.zones) regions[zone.id] = zone.rect.slice();
  for (const link of map.links || []) {
    const r = regions[link.from], poly = linkGroundPoly(map, link);
    for (let i = 0; i < poly.length; i += 2) {
      r[0] = Math.min(r[0], poly[i]); r[1] = Math.min(r[1], poly[i + 1]);
      r[2] = Math.max(r[2], poly[i]); r[3] = Math.max(r[3], poly[i + 1]);
    }
  }
  return regions;
}

// Podział wypukłego wielokąta między strefy: cięcie po boku strefy `to` każdego łącznika,
// potem przycięcie kawałka do obszaru jego strefy (tekstura strefy pokrywa cały kawałek).
function makeSplitter(map, zoneOf, regions) {
  const cuts = [];
  for (const link of map.links || []) {
    const r = map.zones.find((z) => z.id === link.to)?.rect;
    const f = r && outsideSide(r, link.axis[2], link.axis[3]);
    if (f) cuts.push(f);
  }
  return (poly) => {
    let pieces = [poly];
    for (const f of cuts) pieces = pieces.flatMap((q) => [clip3(q, (x, z) => -f(x, z)), clip3(q, f)]).filter((q) => q.length >= 3);
    const out = [];
    for (let q of pieces) {
      let cx = 0, cz = 0;
      for (const v of q) { cx += v[0]; cz += v[2]; }
      const id = zoneOf(cx / q.length, cz / q.length), r = regions[id];
      for (const h of [(x) => x - r[0], (x, z) => z - r[1], (x) => r[2] - x, (x, z) => r[3] - z]) q = clip3(q, h);
      if (q.length >= 3) out.push([id, q]);
    }
    return out;
  };
}

// Wszystko, co rysuje podłoże strefy, i to samo w siatce kolizyjnej.
function buildGround(map, zoneOf, grounds, col, split) {
  const g = map.ground, kerbH = g.kerbH;
  const kerbById = new Map(g.kerbs.map((k) => [k.id, k]));
  const gAttr = [0], colGround = [SURF_RASTER, KIND.GROUND], kerbAttr = [1];
  // wielokąt z teksturą nawierzchni: do strefy (pocięty), w całości do kolizji
  const textured = (poly) => {
    for (let i = 1; i + 1 < poly.length; i++) col.tri(poly[0], poly[i], poly[i + 1], UP, colGround);
    for (const [id, q] of split(poly)) for (let i = 1; i + 1 < q.length; i++) grounds[id].tri(q[0], q[i], q[i + 1], UP, gAttr);
  };

  // jezdnia y = 0: prostokąty stref i części łączników poza nimi
  for (const zone of map.zones) {
    const [x0, z0, x1, z1] = zone.rect;
    textured([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]]);
  }
  for (const link of map.links || []) {
    const poly = linkGroundPoly(map, link), pts = [];
    for (let i = 0; i < poly.length; i += 2) pts.push([poly[i], 0, poly[i + 1]]);
    if (pts.length >= 3) textured(pts);
  }

  // wierzchy bloków
  for (const block of g.blocks) {
    const outer = kerbById.get(block.outer).pts;
    for (const t of triangulate(outer, block.holes.map((h) => kerbById.get(h).pts))) textured(t.map(([x, z]) => [x, kerbH, z]));
  }

  // lica krawężników (odcinki poza obniżeniami), skierowane do jezdni (lewa strona kierunku obiegu)
  for (const k of kerbObjects(g)) {
    const p = k.pts, n = p.length / 2, segs = k.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = ((i + 1) % n) * 2;
      const dx = p[b] - p[a], dz = p[b + 1] - p[a + 1];
      const want = [dz, 0, -dx];
      const q = [[p[a], 0, p[a + 1]], [p[b], 0, p[b + 1]], [p[b], kerbH, p[b + 1]], [p[a], kerbH, p[a + 1]]];
      grounds[zoneOf((p[a] + p[b]) / 2, (p[a + 1] + p[b + 1]) / 2)].quad(...q, want, kerbAttr);
      col.quad(...q, want, colGround);
    }
  }

  // kliny obniżeń 1:5 wsunięte w jezdnię
  for (const kerb of g.kerbs) {
    const ring = kerb.pts;
    if (ring.length < 4 || !kerb.drops?.length) continue;
    const cum = ringCum(ring), L = cum[ring.length / 2];
    for (const [s0, s1] of kerb.drops) {
      const e = s1 >= s0 ? s1 : s1 + L;
      const pts = ringArc(ring, cum, s0, e);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az);
        if (!(len > EPS)) continue;
        const lx = (bz - az) / len * DROP.run, lz = -(bx - ax) / len * DROP.run;
        textured([[ax, kerbH, az], [bx, kerbH, bz], [bx + lx, 0, bz + lz], [ax + lx, 0, az + lz]]);
        // boczne trójkąty klina tylko do rysowania
        const side = grounds[zoneOf(ax, az)];
        if (i === 0) side.tri([ax, kerbH, az], [ax, 0, az], [ax + lx, 0, az + lz], [-(bx - ax), 0, -(bz - az)], kerbAttr);
        if (i + 2 === pts.length) grounds[zoneOf(bx, bz)].tri([bx, kerbH, bz], [bx, 0, bz], [bx + lx, 0, bz + lz], [bx - ax, 0, bz - az], kerbAttr);
      }
    }
  }
}

function buildBuildings(map, zoneOf, bufs, col) {
  for (const b of map.buildings) {
    const id = zoneOf(...centroid(b.outer)), buf = bufs[id];
    const tint = PLASTER[((b.tint ?? 0) % PLASTER.length + PLASTER.length) % PLASTER.length];
    const flag = b.kind === 'retail' ? 2 : 1;
    const roof = ROOFS[((b.tint ?? 0) % ROOFS.length + ROOFS.length) % ROOFS.length];
    const rings = [[b.outer, 1], ...(b.holes || []).map((h) => [h, -1])];
    for (const [ring, dir] of rings) {
      const n = ring.length / 2;
      let area = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1]; }
      const sgn = Math.sign(area) * dir;
      let u = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (!(len > EPS)) continue;
        const want = [(bz - az) * sgn, 0, -(bx - ax) * sgn];
        const A = [ax, 0, az], B = [bx, 0, bz], Bt = [bx, b.h, bz], At = [ax, b.h, az];
        const va = (uu, vv) => [...tint, uu, vv, flag];
        buf.quad(A, B, Bt, At, want, va(u, 0), va(u + len, 0), va(u + len, b.h), va(u, b.h));
        col.quad(A, B, Bt, At, want, [SURF_RASTER, KIND.BUILDING]);
        u += len;
      }
    }
    for (const t of triangulate(b.outer, b.holes || [])) {
      const [p0, p1, p2] = t.map(([x, z]) => [x, b.h, z]);
      buf.tri(p0, p1, p2, UP, [...roof, 0, 0, 0]);
      col.tri(p0, p1, p2, UP, [SURF_RASTER, KIND.BUILDING]);
    }
  }
}

// --- jednostkowe geometrie instancji --------------------------------------------------------

function treeGeometry() {
  const buf = new Buf([['color', 3]]);
  const r = TREE_TRUNK, trunkTop = 0.45;
  addCylinder(buf, 0, 0, 0, r, r * 0.8, trunkTop, 3, COL.trunk, null);
  const eq = 0.62, lo = [0, 0.28, 0], hi = [0, 1, 0], segs = 3;
  const ring = Array.from({ length: segs }, (_, i) => { const a = 2 * Math.PI * i / segs + Math.PI / 4; return [Math.sin(a), eq, Math.cos(a)]; });
  for (let i = 0; i < segs; i++) {
    const a = ring[i], b = ring[(i + 1) % segs], mid = [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2];
    buf.tri(a, b, hi, [mid[0], 0.6, mid[2]], COL.crown);
    buf.tri(a, b, lo, [mid[0], -0.6, mid[2]], darken(COL.crown, 0.75));
  }
  return buf.geometry();
}

function lampGeometry() {
  const buf = new Buf([['color', 3]]);
  const r0 = LAMP_R, r1 = LAMP_R * 0.6, segs = 3;
  for (let i = 0; i < segs; i++) {
    const a0 = 2 * Math.PI * i / segs, a1 = 2 * Math.PI * (i + 1) / segs, am = (a0 + a1) / 2;
    const p = (r, y, a) => [r * Math.sin(a), y, r * Math.cos(a)];
    buf.quad(p(r0, 0, a0), p(r0, 0, a1), p(r1, 1, a1), p(r1, 1, a0), [Math.sin(am), 0, Math.cos(am)],
      COL.lampPost, COL.lampPost, COL.lampHead, COL.lampHead);
  }
  return buf.geometry();
}

function benchGeometry(backrest) {
  const buf = new Buf([['color', 3]]);
  for (const s of collisionShapesFor({ id: 'proto', cls: 'bench', p: [0, 0], y: 0, rot: 0, backrest })) {
    addBox(buf, s, COL.benchTop, COL.benchSide);
  }
  return buf.geometry();
}

// --- materiały ----------------------------------------------------------------------------

const GLSL_NOISE = `
float sesjaH21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float sesjaNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(sesjaH21(i), sesjaH21(i + vec2(1.0, 0.0)), u.x), mix(sesjaH21(i + vec2(0.0, 1.0)), sesjaH21(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Fuga siatki p (w komórkach); fw: rozmiar piksela w komórkach. Drobny wzór wygasa z odległością.
float sesjaSeam(vec2 p, float w, float fw) {
  vec2 f = fract(p); vec2 d = min(f, 1.0 - f);
  return (1.0 - smoothstep(0.0, w + fw, min(d.x, d.y))) * (1.0 - smoothstep(0.2, 0.5, fw));
}
float sesjaFade(float fw) { return 1.0 - smoothstep(0.3, 0.8, fw); }
`;

// Kolory w sRGB, zamieniane na liniowe na końcu.
const GLSL_GROUND = `
uniform sampler2D uSurf;
uniform vec2 uTexMin;
uniform vec2 uTexSize;
uniform float uCell;
varying vec2 vXZ;
varying float vKind;
${GLSL_NOISE}
${SURFACE_COLORS.map((c, i) => `const vec3 SURF_C${i} = ${glslVec3(c)};`).join('\n')}
int sesjaSurfAt(vec2 xz) {
  vec2 uv = (xz - uTexMin) / uTexSize;
  return int(texture2D(uSurf, uv).r * 255.0 + 0.5);
}
// mpp: metry na piksel (liczone poza rozgałęzieniami, fwidth wymaga jednolitego przepływu).
vec3 sesjaSurfColor(int s, vec2 xz, float mpp) {
  if (s == 0) return SURF_C0 * (0.9 + 0.14 * mix(0.5, sesjaNoise(xz * 5.0), sesjaFade(mpp * 5.0)) + 0.06 * sesjaNoise(xz * 0.4));
  if (s == 1) {
    vec2 p = xz / 0.6; float fw = mpp / 0.6;
    return SURF_C1 * (0.92 + 0.1 * mix(0.5, sesjaH21(floor(p)), sesjaFade(fw))) * (1.0 - 0.35 * sesjaSeam(p, 0.03, fw));
  }
  if (s == 2) {
    vec2 p = xz / vec2(0.2, 0.1); p.x += 0.5 * mod(floor(p.y), 2.0); float fw = mpp / 0.1;
    return SURF_C2 * (0.88 + 0.16 * mix(0.5, sesjaH21(floor(p)), sesjaFade(fw))) * (1.0 - 0.4 * sesjaSeam(p, 0.07, fw));
  }
  if (s == 3) {
    vec2 p = xz / 0.12; p.x += 0.5 * mod(floor(p.y), 2.0); float fw = mpp / 0.12;
    return SURF_C3 * (0.8 + 0.3 * mix(0.5, sesjaH21(floor(p)), sesjaFade(fw))) * (1.0 - 0.45 * sesjaSeam(p, 0.12, fw));
  }
  if (s == 4) {
    vec2 p = xz / 0.16; float d = length(fract(p) - 0.5); float k = sesjaFade(mpp / 0.16);
    return SURF_C4 * (0.8 + 0.3 * mix(0.5, sesjaH21(floor(p)), k)) * (1.0 - 0.6 * k * smoothstep(0.32, 0.5, d));
  }
  if (s == 5) return SURF_C5 * (0.9 + 0.12 * mix(0.5, sesjaNoise(xz * 3.0), sesjaFade(mpp * 3.0)) + 0.08 * mix(0.5, sesjaNoise(xz * 12.0), sesjaFade(mpp * 12.0)));
  if (s == 6) return SURF_C6 * (0.8 + 0.35 * sesjaNoise(xz * 2.0) + 0.1 * mix(0.5, sesjaNoise(xz * 9.0), sesjaFade(mpp * 9.0)));
  if (s == 7) return SURF_C7 * (1.0 - 0.3 * sesjaSeam(xz / 0.32, 0.04, mpp / 0.32));
  if (s == 8) return SURF_C8 * (0.9 + 0.15 * sesjaNoise(xz * 0.8));
  if (s == 9) {
    vec2 p = xz / vec2(1.25, 2.5);
    return SURF_C9 * (0.9 + 0.12 * mix(0.5, sesjaH21(floor(xz * 30.0)), sesjaFade(mpp * 30.0)) + 0.05 * sesjaH21(floor(p)))
      * (1.0 - 0.4 * sesjaSeam(p, 0.008, mpp / 1.25));
  }
  return vec3(0.4);
}
vec3 sesjaGround(vec2 xz, float kind) {
  vec3 c;
  float mpp = max(length(fwidth(xz)), 1e-4);
  if (kind > 1.5) c = vec3(0.42, 0.43, 0.45) * (0.85 + 0.2 * sesjaNoise(xz * 3.0));
  else if (kind > 0.5) c = vec3(0.74, 0.72, 0.68) * (0.9 + 0.12 * sesjaNoise(xz * 8.0));
  else {
    float h = 0.5 * uCell;
    int a = sesjaSurfAt(xz + vec2(-h, -h)), b = sesjaSurfAt(xz + vec2(h, -h));
    int d = sesjaSurfAt(xz + vec2(-h, h)), e = sesjaSurfAt(xz + vec2(h, h));
    c = sesjaSurfColor(a, xz, mpp);
    if (a != b || a != d || a != e) c = 0.25 * (c + sesjaSurfColor(b, xz, mpp) + sesjaSurfColor(d, xz, mpp) + sesjaSurfColor(e, xz, mpp));
  }
  return pow(c, vec3(2.2));
}
`;

function groundMaterial(tex, rect, cell) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.userData.surfaceTexture = tex;
  m.customProgramCacheKey = () => 'sesja-ground';
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uSurf = { value: tex };
    shader.uniforms.uTexMin = { value: new THREE.Vector2(rect[0], rect[1]) };
    shader.uniforms.uTexSize = { value: new THREE.Vector2(rect[2] - rect[0], rect[3] - rect[1]) };
    shader.uniforms.uCell = { value: cell };
    shader.vertexShader = 'attribute float aKind;\nvarying vec2 vXZ;\nvarying float vKind;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvXZ = (modelMatrix * vec4(transformed, 1.0)).xz;\nvKind = aKind;');
    shader.fragmentShader = GLSL_GROUND + shader.fragmentShader.replace(
      'vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * sesjaGround(vXZ, vKind), opacity );');
  };
  return m;
}

// Okna w shaderze: przęsło 2,6 m, kondygnacja 3,2 m, okno 1,2 × 1,5, cokół 0..0,5, witryny 0,6..2,8 (retail).
// Szyba: ciemny kolor rozproszony plus emisja = odbicie nieba (u dołu ciepły horyzont, u góry błękit);
// część okien (los na okno) świeci ciepło od środka. Emisja trafia do totalEmissiveRadiance.
const linVec3 = (h) => glslVec3(hexToRgb(h).map(srgbToLinear));
const GLSL_BUILDING = `
varying vec3 vBld;
vec3 sesjaEmit = vec3(0.0);
${GLSL_NOISE}
vec3 sesjaGlass(vec2 cell, float t) {
  float r = sesjaH21(cell);
  vec3 refl = mix(${linVec3(WINDOW.reflectLow)}, ${linVec3(WINDOW.reflectHigh)}, clamp(t * 0.8 + 0.4 * r - 0.1, 0.0, 1.0));
  sesjaEmit = refl * ${WINDOW.reflect.toFixed(3)} * (0.75 + 0.5 * sesjaH21(cell + 7.3));
  if (sesjaH21(cell + 19.1) < ${WINDOW.litShare.toFixed(3)}) sesjaEmit += ${linVec3(WINDOW.lit)} * ${WINDOW.litStrength.toFixed(3)} * (0.7 + 0.3 * r);
  return ${linVec3(WINDOW.glass)};
}
vec3 sesjaFacade(vec3 base, vec3 b) {
  if (b.z < 0.5) return base;
  float u = b.x, v = b.y;
  if (v < 0.5) return base * 0.62;
  float bay = fract(u / 2.6) * 2.6 - 1.3;
  vec2 cell = vec2(floor(u / 2.6), floor(v / 3.2));
  vec3 frame = base * 0.78;
  if (b.z > 1.5 && v >= 0.6 && v <= 2.8) {
    if (abs(bay) < 1.12) return sesjaGlass(cell + 101.0, (v - 0.6) / 2.2);
    return frame;
  }
  float st = mod(v, 3.2);
  if (abs(bay) < 0.6 && st >= 0.9 && st <= 2.4) return sesjaGlass(cell, (st - 0.9) / 1.5);
  if (abs(bay) < 0.68 && st >= 0.84 && st <= 2.46) return frame;
  return base * (0.95 + 0.08 * sesjaNoise(vec2(u, v) * 1.5));
}
`;

function buildingMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.customProgramCacheKey = () => 'sesja-building';
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec3 aBld;\nvarying vec3 vBld;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvBld = aBld;');
    shader.fragmentShader = GLSL_BUILDING + shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = sesjaFacade(diffuseColor.rgb, vBld);').replace(
      '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sesjaEmit;');
  };
  return m;
}

// Wycinek rastra nawierzchni dla prostokąta strefy (wyrównany do siatki rastra).
function surfaceTexture(map, ext) {
  const s = map.ground.surface, b = map.bounds;
  const c0 = Math.max(0, Math.floor((ext[0] - b[0]) / s.cell + 1e-6));
  const r0 = Math.max(0, Math.floor((ext[1] - b[1]) / s.cell + 1e-6));
  const c1 = Math.min(s.cols, Math.ceil((ext[2] - b[0]) / s.cell - 1e-6));
  const r1 = Math.min(s.rows, Math.ceil((ext[3] - b[1]) / s.cell - 1e-6));
  const w = c1 - c0, h = r1 - r0;
  const data = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) data.set(map.surfaceData.subarray((r0 + r) * s.cols + c0, (r0 + r) * s.cols + c1), r * w);
  const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false; tex.unpackAlignment = 1;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const rect = [b[0] + c0 * s.cell, b[1] + r0 * s.cell, b[0] + c1 * s.cell, b[1] + r1 * s.cell];
  return { tex, rect };
}

const trisOf = (mesh) => {
  const g = mesh.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3;
  return mesh.isInstancedMesh ? n * mesh.count : n;
};

// --- główna funkcja -----------------------------------------------------------------------

export function buildMapMeshes(map) {
  const zoneOf = makeZoneOf(map);
  const ids = map.zones.map((z) => z.id);
  const col = new Buf([['surf', 1], ['kind', 1]]);
  const grounds = {}, buildings = {}, groups = {}, trees = {};
  const regions = zoneRegions(map);
  for (const id of ids) {
    grounds[id] = new Buf([['aKind', 1]]);
    buildings[id] = new Buf([['color', 3], ['aBld', 3]]);
    groups[id] = { stone: new Buf([['color', 3]]), steel: new Buf([['color', 3]]), wood: new Buf([['color', 3]]) };
    trees[id] = [];
  }

  buildGround(map, zoneOf, grounds, col, makeSplitter(map, zoneOf, regions));
  buildBuildings(map, zoneOf, buildings, col);
  const benches = { true: [], false: [] };
  for (const obj of map.objects) {
    if (MOVABLE.includes(obj.cls)) {
      if (obj.cls === 'bench') benches[!!obj.backrest].push(obj);
      continue;
    }
    drawObject(obj, groups[zoneOf(...obj.p)]);
    collideObject(obj, col);
  }
  for (const t of map.tracks || []) drawTrack(t, grounds[zoneOf(t.pts[0], t.pts[1])]);
  for (const t of map.trees || []) trees[zoneOf(...t.p)].push(t);

  const group = new THREE.Group();
  group.name = 'mapa';
  const zoneMeshes = {};
  const stats = { drawCalls: 0, triangles: 0, zones: {}, shared: { drawCalls: 0, triangles: 0 } };
  const add = (mesh, zone, caster) => {
    mesh.userData.zone = zone;
    mesh.userData.caster = caster;
    mesh.castShadow = caster;
    mesh.receiveShadow = true;
    group.add(mesh);
    const tris = trisOf(mesh);
    stats.drawCalls++;
    stats.triangles += tris;
    const st = zone ? stats.zones[zone] : stats.shared;
    st.drawCalls++;
    st.triangles += tris;
    if (zone && caster) st.casters += tris;
    if (zone) zoneMeshes[zone].push(mesh);
  };

  const cell = map.ground.surface.cell;
  const lambert = new THREE.MeshLambertMaterial({ vertexColors: true });
  const bmat = buildingMaterial();
  const groupMats = {
    stone: lambert,
    steel: new THREE.MeshLambertMaterial({ vertexColors: true }),
    wood: new THREE.MeshLambertMaterial({ vertexColors: true }),
  };
  for (const id of ids) {
    stats.zones[id] = { drawCalls: 0, triangles: 0, casters: 0 };
    zoneMeshes[id] = [];
    if (grounds[id].count) {
      const { tex, rect } = surfaceTexture(map, regions[id]);
      const mesh = new THREE.Mesh(grounds[id].geometry(), groundMaterial(tex, rect, cell));
      mesh.name = `${id}/podloze`;
      add(mesh, id, false);
    }
    if (buildings[id].count) {
      const mesh = new THREE.Mesh(buildings[id].geometry(), bmat);
      mesh.name = `${id}/budynki`;
      add(mesh, id, true);
    }
    for (const name of ['stone', 'steel', 'wood']) {
      if (!groups[id][name].count) continue;
      const mesh = new THREE.Mesh(groups[id][name].geometry(), groupMats[name]);
      mesh.name = `${id}/${name}`;
      add(mesh, id, GROUP_CASTS[name]);
    }
    if (trees[id].length) {
      const list = trees[id];
      const mesh = new THREE.InstancedMesh(treeGeometry(), lambert, list.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
      list.forEach((t, i) => {
        const hsh = fnv1a(`tree:${t.p[0]}:${t.p[1]}`);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (hsh % 628) / 100);
        m4.compose(new THREE.Vector3(t.p[0], 0, t.p[1]), q, new THREE.Vector3(t.crownR, t.h, t.crownR));
        mesh.setMatrixAt(i, m4);
        const k = 0.85 + 0.3 * ((hsh >>> 10) % 1000) / 1000;
        mesh.setColorAt(i, c.setRGB(k, k, k));
      });
      mesh.computeBoundingSphere();
      mesh.name = `${id}/drzewa`;
      add(mesh, id, true);
    }
  }

  // wspólne: latarnie i ławki
  if (map.lamps?.length) {
    const mesh = new THREE.InstancedMesh(lampGeometry(), lambert, map.lamps.length);
    const m4 = new THREE.Matrix4();
    map.lamps.forEach((l, i) => mesh.setMatrixAt(i, m4.makeScale(1, l.h, 1).setPosition(l.p[0], 0, l.p[1])));
    mesh.frustumCulled = false;
    mesh.name = 'latarnie';
    add(mesh, null, false);
  }
  const benchSlot = new Map();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const white = new THREE.Color(0xffffff), bad = new THREE.Color(1, 0.22, 0.18);
  const place = (mesh, i, p, y, rot) => mesh.setMatrixAt(i, m4.compose(new THREE.Vector3(p[0], y, p[1]), q.setFromAxisAngle(up, rot), one));
  for (const backrest of [true, false]) {
    const list = benches[backrest];
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(benchGeometry(backrest), lambert, list.length);
    list.forEach((o, i) => {
      place(mesh, i, o.p, o.y || 0, o.rot || 0);
      mesh.setColorAt(i, white);
      benchSlot.set(o.id, { mesh, i });
    });
    mesh.userData.ids = list.map((o) => o.id);
    mesh.frustumCulled = false;
    mesh.name = backrest ? 'lawki/oparcie' : 'lawki';
    add(mesh, null, true);
  }

  // Widoczność liczona od obszaru, który strefa naprawdę rysuje (prostokąt i jej łączniki), więc strefa
  // pojawia się w odległości VIEW.show od swojej najbliższej siatki. Cień rzuca każda widoczna strefa:
  // zmiana rzucania cienia dzieje się wtedy tylko na granicy widoczności, daleko od ridera.
  const viewZones = map.zones.map((zone) => ({ id: zone.id, rect: regions[zone.id] }));
  let vis = null;
  function updateVisibility(x, z) {
    vis = zoneVisibility(viewZones, x, z, vis);
    for (const id of ids) {
      const on = vis.visible.includes(id);
      for (const mesh of zoneMeshes[id]) {
        mesh.visible = on;
        mesh.castShadow = on && mesh.userData.caster;
      }
    }
    return vis;
  }

  function setObjectTransform(id, p, y, rot) {
    const slot = benchSlot.get(id);
    if (!slot) return false;
    place(slot.mesh, slot.i, p, y, rot);
    slot.mesh.instanceMatrix.needsUpdate = true;
    return true;
  }

  function setObjectTint(id, tint) {
    const slot = benchSlot.get(id);
    if (!slot) return false;
    slot.mesh.setColorAt(slot.i, tint === 'bad' ? bad : white);
    slot.mesh.instanceColor.needsUpdate = true;
    return true;
  }

  const collision = col.geometry({ surf: Uint8Array, kind: Uint8Array });
  return { group, collision, stats, updateVisibility, setObjectTransform, setObjectTint };
}
