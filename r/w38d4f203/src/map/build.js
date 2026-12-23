// Siatki mapy do rysowania i geometria kolizyjna. Siatki są dzielone na strefy (łącznik należy do strefy `from`):
// na strefę podłoże, budynki, mała architektura w trzech grupach (kamień, stal, drewno) i drzewa;
// wspólne dla mapy latarnie i ławki (obiekty ruchome, InstancedMesh).
import * as THREE from 'three';
import { collisionShapesFor, kerbObjects, kerbTopLine, ringCumLen, MOVABLE } from './furniture.js';
import { terrainOf, createSurfaceIndex, deckPoints, flattenSlivers } from './terrain.js';
import { drapeObject, buildingBase } from './drape.js';
import { improveTriangulation } from './tri-mesh.js';
import { zoneVisibility, distToRect, pointInPoly } from './zones.js';
import { TREE_TRUNK, LAMP_R } from './world.js';
import { Surface } from '../vehicles/params.js';
import { fnv1a } from '../core/rng.js';
import {
  SURFACE_COLORS, CONCRETE, WINDOW, FACADE, TREE, RAILING, PAINT, KERB, hexToRgb, srgbToLinear, glslVec3, sunDirection,
} from '../scene/palette.js';
import { bakeLightmap, LM } from '../scene/lightmap.js';
import { roadMarkings } from '../scene/markings.js';
import { gridAngle } from '../scene/joints.js';
import { GLSL_SHADE, shadeUniforms, patchShade, patchFog, setLightmap, setHeightTexture, setEdge } from '../scene/sun-shade.js';
import {
  LANDMARKS, KIND as LM_KIND, LOOK as LM_LOOK, GLSL_LANDMARKS, roofFrame, addPitchedRoof, addGables, addDormers, shadowExtras, roofPlanes, roofHeight, addRoofSurface, addRoofWalls, convexParts,
  addPeriodLamp, addFlagpole, pointInRing,
} from './landmarks.js';
import { TEX, TILING_M, facadeFamily, planWalls, familyColor, startOf, stripAttr, graffitiWalls } from './facade-tex.js';
import { ATLAS } from './facade-atlas.js';
import { TEXTURES } from '../scene/textures.js';

const EPS = 1e-9;
const PAINT_STEP = 5, PAINT_LIFT = 0.012;   // teren: pole farby i jej wysokość nad jezdnią
const DROP = { run: 0.6 };                    // klin obniżenia 1:5 wsunięty w jezdnię
const KIND = { GROUND: 0, BUILDING: 1, OBJECT: 2 };   // atrybut `kind` geometrii kolizyjnej
const SURF_RASTER = 255;                      // atrybut `surf`: nawierzchnia z rastra
const STAIRS = { rise: 0.15, tread: 0.32, handrailInset: 0.2, handrail: 0.90 };
const PLANTER = { w: 1.2, h: 0.5, roundR: 1.0 };
const LOOK = {
  roundSegs: 6, chimneySegs: 10, postR: 0.04, canopyPostR: 0.12, beam: 0.05, fencePost: 2.5, fenceBars: [0.12, 0.55, 0.95],
  canopyRoof: 0.12, gauge: 1.435, railStrip: 0.07, trackY: 0.02, coping: 0.02,
  paintY: 0.002,                 // farba tuż nad jezdnią; głębię przesuwa shader (bez migotania)
  panelGap: 0.06, handrailGap: 0.14,   // m: prześwit pod prętami balustrady
};

const hex = (h) => { const c = new THREE.Color().setHex(h); return [c.r, c.g, c.b]; };
const COL = {
  granite: hex(0x9c9a95), concrete: hex(0xaaa69d), steel: hex(0x5f656a), wood: hex(0x8a6a48),
  osb: hex(0xcaa56d), osbSide: hex(0x9a7849), soil: hex(0x4f4632), green: hex(0x5d7a3a),
  sheet: hex(0x858b90), rust: hex(0x8c4b2b), brick: hex(0x8e4f3c),
  canopyRoof: hex(0x6a7075), bankTop: hex(0x93908a), trunk: hex(0x5a4330), crown: hex(0x5e8540),
  lampPost: hex(0x34383c), lampHead: hex(0xffd59a), benchTop: hex(0x9a7043), benchSide: hex(0x5e4630),
  rail: hex(RAILING.color), trunkBark: hex(TREE.trunk),
};
const darken = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
// Tynk budynków według `tint` (0..7).
const PLASTER = FACADE.plaster.map(hex);
const BRICK = FACADE.brick.map(hex);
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
      // brakujące wartości (np. sam kolor w siatce z dodatkowym atrybutem) dostają wartość domyślną układu
      this.layout.forEach(([, size, dflt = 0], i) => { for (let k = 0; k < size; k++) this.attr[i].push(v[o++] ?? dflt); });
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
  // b.ax, b.az: spadki wierzchu i spodu wzdłuż osi bryły (obiekt na pochyłym terenie), ściany pionowe
  const kx = b.ax || 0, kz = b.az || 0;
  const at = (lx, ly, lz) => [b.cx + lx * c + lz * s, b.cy + ly + kx * lx + kz * lz, b.cz - lx * s + lz * c];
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

// Układ lokalny obiektu jak w furniture.js (ze spadkiem obj.sl i zagłębieniem obj.dn na terenie).
function frame(obj) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  const [px, pz] = obj.p, y = obj.y || 0;
  const kx = obj.sl ? obj.sl[0] : 0, kz = obj.sl ? obj.sl[1] : 0, dn = obj.dn || 0;
  return {
    pt: (lx, ly, lz) => [px + lx * c + lz * s, y + ly + kx * lx + kz * lz, pz - lx * s + lz * c],
    box: (lx, ly, lz, sx, sy, sz) => ({ cx: px + lx * c + lz * s, cy: y + kx * lx + kz * lz + ly + sy / 2, cz: pz - lx * s + lz * c, sx, sy, sz, rot: obj.rot || 0, ax: kx, az: kz }),
    dn,
  };
}

// --- mała architektura: rysowanie ---------------------------------------------------------

function drawObject(obj, G) {
  const shapes = collisionShapesFor(obj);
  const f = frame(obj), y0 = obj.y || 0, dn = f.dn;
  const baseY = obj.base ?? y0;          // dół ścian pochylni (na terenie: pod najniższym punktem podłoża)
  const shared = sharedRampEdges(shapes);
  const matOf = (def) => obj.mat ?? def;
  switch (obj.cls) {
    case 'ledge': {
      const m = matOf(1);
      for (const s of shapes) addBox(G[MAT_GROUP[m]], s, MAT_COLOR[m]);
      break;
    }
    case 'rail': {
      // czarna balustrada: górna rura (krawędź grindu bez zmian), słupki na końcach i panel prętów
      const b = LOOK.beam, z0 = -obj.len / 2, z1 = obj.len / 2;
      addBeam(G.steel, f.pt(0, obj.h, z0), f.pt(0, obj.h, z1), b, COL.rail);
      for (const lz of [z0 + b, z1 - b]) { const q = f.pt(0, -dn, lz); addPost(G.steel, q, obj.h + dn, LOOK.postR, COL.rail); }
      addPanel(G.steel, f.pt(0, obj.h, z0), f.pt(0, obj.h, z1), obj.h - LOOK.panelGap, obj.len);
      break;
    }
    case 'stairs': {
      const m = matOf(3), col = MAT_COLOR[m], g = G[MAT_GROUP[m]];
      const H = obj.n * STAIRS.rise, w = obj.w / 2;
      addBox(g, shapes[0], col);
      for (let k = 1; k <= obj.n; k++) {
        const z0 = (k - 1) * STAIRS.tread, z1 = k * STAIRS.tread;
        const yTop = H - (k - 1) * STAIRS.rise, yLow = H - k * STAIRS.rise;
        g.quad(f.pt(-w, k === obj.n ? yLow - dn : yLow, z0), f.pt(w, k === obj.n ? yLow - dn : yLow, z0), f.pt(w, yTop, z0), f.pt(-w, yTop, z0), [Math.sin(obj.rot || 0), 0, Math.cos(obj.rot || 0)], col);
        if (k === obj.n) continue;
        g.quad(f.pt(-w, yLow, z0), f.pt(w, yLow, z0), f.pt(w, yLow, z1), f.pt(-w, yLow, z1), UP, col);
        for (const sx of [-w, w]) {
          const out = sub(f.pt(Math.sign(sx), 0, 0), f.pt(0, 0, 0));
          g.quad(f.pt(sx, -dn, z0), f.pt(sx, -dn, z1), f.pt(sx, yLow, z1), f.pt(sx, yLow, z0), out, col);
        }
      }
      for (const s of shapes.slice(2)) {
        if (s.kind === 'ramp') addRamp(g, g, s, baseY, shared, col);
        else addBox(G.steel, s, COL.rail);
      }
      if (obj.handrail) {
        const lx = obj.w / 2 - STAIRS.handrailInset, run = obj.n * STAIRS.tread;
        const a = f.pt(lx, H + STAIRS.handrail, 0), b = f.pt(lx, STAIRS.handrail, run);
        addBeam(G.steel, a, b, LOOK.beam, COL.rail);
        addPanel(G.steel, a, b, STAIRS.handrail - LOOK.handrailGap, run);
      }
      break;
    }
    case 'bank':
      for (const s of shapes) addRamp(G.stone, G.stone, s, baseY, shared, COL.bankTop, COL.concrete);
      break;
    case 'planter': {
      const h = obj.h ?? PLANTER.h, m = matOf(3);
      const g = G[MAT_GROUP[m]];
      if (obj.round) addCylinder(g, obj.p[0], y0 - dn, obj.p[1], PLANTER.roundR, PLANTER.roundR, h + dn, LOOK.roundSegs, MAT_COLOR[m], COL.green);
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
          addRamp(G.steel, G.wood, s, baseY, shared, vert, darken(COL.osbSide, 0.7));
        } else addBox(G.wood, s, darken(COL.osb, 0.75), darken(COL.osbSide, 0.7));
      }
      addCoping(obj, f, G);
      break;
    }
    case 'quarter':
    case 'kicker':
    case 'funbox':
      for (const s of shapes) {
        if (s.kind === 'ramp') addRamp(G.wood, G.wood, s, baseY, shared, COL.osb, COL.osbSide);
        else addBox(G.wood, s, COL.osb, COL.osbSide);
      }
      if (obj.cls === 'quarter') addCoping(obj, f, G);
      break;
    case 'picnic':
      for (const s of shapes) addBox(G.wood, s, COL.benchTop, COL.benchSide);
      break;
    case 'fence': {
      const p = obj.pts;
      const yAt = (i, t) => { const a = obj.ys ? obj.ys[i / 2] : y0, b = obj.ys ? obj.ys[i / 2 + 1] : y0; return a + (b - a) * t; };
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], L = Math.hypot(bx - ax, bz - az);
        if (!(L > EPS)) continue;
        const n = Math.max(1, Math.ceil(L / LOOK.fencePost - EPS));
        for (let k = 0; k <= n; k++) {
          if (k === 0 && i > 0) continue;
          const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          addPost(G.steel, [x, yAt(i, t) - dn, z], obj.h + dn, LOOK.postR, COL.steel);
        }
        for (const hh of LOOK.fenceBars) addBeam(G.steel, [ax, yAt(i, 0) + obj.h * hh, az], [bx, yAt(i, 1) + obj.h * hh, bz], LOOK.beam * 0.6, COL.steel);
      }
      break;
    }
    case 'canopy':
      for (const s of shapes) addPost(G.steel, [s.cx, s.cy - s.sy / 2, s.cz], s.sy, LOOK.canopyPostR, COL.steel);
      addBox(G.steel, f.box(0, obj.h - LOOK.canopyRoof, 0, obj.w, LOOK.canopyRoof, obj.len), COL.canopyRoof, darken(COL.canopyRoof, 0.8));
      break;
    case 'chimney':
      addCylinder(G.stone, obj.p[0], y0 - dn, obj.p[1], obj.r, obj.r * 0.7, obj.h + dn, LOOK.chimneySegs, COL.brick, darken(COL.brick, 0.4));
      break;
    default:
      for (const s of shapes) {
        if (s.kind === 'ramp') addRamp(G.stone, G.stone, s, baseY, shared, COL.concrete);
        else addBox(G.stone, s, COL.concrete);
      }
  }
}

// Panel pionowych prętów pod poręczą a→b: dwa czworokąty (obie strony) o wysokości `drop` w dół od poręczy.
// aPanel = (m wzdłuż w poziomie, m od góry, wysokość panelu); pręty i dolną listwę wycina shader stali.
function addPanel(buf, a, b, drop, run) {
  if (!(drop > 0.1)) return;
  const a0 = [a[0], a[1] - drop, a[2]], b0 = [b[0], b[1] - drop, b[2]];
  const n = [b[2] - a[2], 0, -(b[0] - a[0])];
  const v = (u, t) => [...COL.rail, u, t, drop];
  for (const side of [1, -1]) {
    buf.quad(a, b, b0, a0, n.map((x) => x * side), v(0, 0), v(run, 0), v(run, drop), v(0, drop));
  }
}

// Rura copingu nad szczytem łuku (jak krawędź `rail` z grindEdgesFor).
function addCoping(obj, f, G) {
  const top = 48 * Math.PI / 180, R = obj.h / (1 - Math.cos(top)), run = R * Math.sin(top);
  const zs = obj.cls === 'miniramp' ? [-(obj.flat / 2 + run), obj.flat / 2 + run] : [-(run + obj.deck) / 2 + run];
  for (const zc of zs) addBeam(G.steel, f.pt(-obj.w / 2, obj.h + LOOK.coping, zc), f.pt(obj.w / 2, obj.h + LOOK.coping, zc), LOOK.beam, COL.steel);
}

// Tory: dwie stalowe taśmy na y = 0,02, rysowane w siatce podłoża (aKind 2), bez kolizji.
// yAt(x, z): wysokość podłoża na terenie (odcinki dzielone co ok. 3 m), null na mapie płaskiej.
function drawTrack(t, buf, yAt = null) {
  const p = t.pts, h = LOOK.gauge / 2, w = LOOK.railStrip / 2;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const L = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    if (!(L > EPS)) continue;
    const nx = -(p[i + 3] - p[i + 1]) / L, nz = (p[i + 2] - p[i]) / L;
    const n = yAt ? Math.max(1, Math.ceil(L / 12)) : 1;
    for (let k = 0; k < n; k++) {
      const ax = p[i] + (p[i + 2] - p[i]) * k / n, az = p[i + 1] + (p[i + 3] - p[i + 1]) * k / n;
      const bx = p[i] + (p[i + 2] - p[i]) * (k + 1) / n, bz = p[i + 1] + (p[i + 3] - p[i + 1]) * (k + 1) / n;
      for (const side of [-h, h]) {
        const q = (x, z, o) => { const qx = x + nx * (side + o), qz = z + nz * (side + o); return [qx, (yAt ? yAt(qx, qz) + 0.02 : 0) + LOOK.trackY, qz]; };
        buf.quad(q(ax, az, -w), q(bx, bz, -w), q(bx, bz, w), q(ax, az, w), UP, [2, 0, 0, 0, 1, 0]);
      }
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
    else if (s.kind === 'ramp') addRamp(col, col, s, obj.base ?? (obj.y || 0), shared, attr(s.surface ?? SURF_RASTER), attr(SURF_RASTER));
  }
}

// --- podłoże ------------------------------------------------------------------------------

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
function linkGroundPoly(map, link, overlap = 0) {
  let poly = link.poly.slice();
  const rect = (id) => map.zones.find((z) => z.id === id)?.rect;
  const a = link.axis;
  for (const [id, x, z] of [[link.from, a[0], a[1]], [link.to, a[2], a[3]]]) {
    const r = rect(id), f = r && outsideSide(r, x, z);
    if (f) poly = clipPoly(poly, (px, pz) => f(px, pz) + overlap);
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

// Poziom podłoża pod punktem: wierzch bloku (kerbH) albo jezdnia (0).
function blockLevel(map, p) {
  const g = map.ground, byId = new Map((g?.kerbs || []).map((k) => [k.id, k.pts]));
  for (const b of g?.blocks || []) {
    if (pointInPoly(byId.get(b.outer), p[0], p[1]) && !b.holes.some((h) => pointInPoly(byId.get(h), p[0], p[1]))) return g.kerbH;
  }
  return 0;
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

// Teren: triangulacja wielokąta z dziurami poprawiona do Delaunaya, z punktami wewnętrznymi `steiner`
// (te z nich, które leżą w wielokącie). Brzeg bez zmian. Zwraca trójkąty [[x,z],[x,z],[x,z]].
function triangulateFine(outer, holes, steiner) {
  const contour = v2(outer), hs = holes.map(v2);
  const pts = [...contour, ...hs.flat()].map((q) => [q.x, q.y]);
  const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < outer.length; i += 2) { x0 = Math.min(x0, outer[i]); x1 = Math.max(x1, outer[i]); z0 = Math.min(z0, outer[i + 1]); z1 = Math.max(z1, outer[i + 1]); }
  const own = steiner.filter(([x, z]) => x > x0 && x < x1 && z > z0 && z < z1 && pointInPoly(outer, x, z) && !holes.some((h) => pointInPoly(h, x, z)));
  const m = improveTriangulation(pts, tris, own);
  return m.tris.map((t) => [m.pts[t[0]], m.pts[t[1]], m.pts[t[2]]]);
}

// Teren: wierzchołki siatki w dnie wody (węzły wody co GRID.water metrów; w wąskich ciekach gęściej), żeby
// siatka — rzadka przy brzegach — schodziła pod taflę w każdym cieku, a nie spinała brzegów nad wodą.
function waterPoints(T) {
  if (!T.water) return [];
  const { cols, rows, cell, x0, z0 } = T.height, W = T.water, out = [], taken = new Map();
  const key = (i, j) => i * 65536 + j;
  const free = (i, j, r) => {
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) if (taken.has(key(i + di, j + dj))) return false;
    return true;
  };
  for (const deepPass of [true, false]) {
    for (let j = 1; j < rows - 1; j++) for (let i = 1; i < cols - 1; i++) {
      if (!W[j * cols + i]) continue;
      let deep = true;
      for (let dj = -1; dj <= 1 && deep; dj++) for (let di = -1; di <= 1; di++) if (!W[(j + dj) * cols + i + di]) { deep = false; break; }
      if (deep !== deepPass) continue;
      const r = Math.round((deep ? GRID.water : GRID.ditch) / cell) - 1;
      if (!free(i, j, r)) continue;
      taken.set(key(i, j), 1);
      out.push([x0 + i * cell, z0 + j * cell]);
    }
  }
  return out;
}

// Punkty na obrysie odsuniętym o d na zewnątrz wielokąta [x, z, …], co najwyżej co `step` metrów.
function ringAround(ring, d, step) {
  const n = ring.length / 2, out = [], sgn = ringArea2(ring) > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    const L = Math.hypot(bx - ax, bz - az);
    if (!(L > 0.5)) continue;
    const nx = (bz - az) / L * sgn, nz = -(bx - ax) / L * sgn, k = Math.max(1, Math.ceil(L / step));
    for (let q = 0; q < k; q++) { const t = (q + 0.5) / k; out.push([ax + (bx - ax) * t + nx * d, az + (bz - az) * t + nz * d]); }
  }
  return out;
}

// Teren: punkty wewnętrzne siatki podłoża — siatka trójkątna o boku `step`, nie bliżej niż `clear` od krawężnika,
// i punkty `extra` (przy ścianach budynków charakterystycznych), też nie bliżej niż `clear` od krawężnika:
// punkt tuż przy krawężniku dałby wąski trójkąt o innej wysokości niż krawędź bloku.
// `tight` (węzły przy pomostach przepraw) trzymają tylko odstęp GRID.deckClear.
function steinerPoints(map, step, clear, extra = [], tight = []) {
  const clearAll = clear;
  const cell = 8, grid = new Map(), segs = [];
  const key = (i, j) => (i + 32768) * 65536 + (j + 32768);
  for (const k of map.ground.kerbs) {
    const r = k.pts, n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, id = segs.length / 4;
      segs.push(r[i * 2], r[i * 2 + 1], r[j * 2], r[j * 2 + 1]);
      const i0 = Math.floor((Math.min(r[i * 2], r[j * 2]) - clear) / cell), i1 = Math.floor((Math.max(r[i * 2], r[j * 2]) + clear) / cell);
      const j0 = Math.floor((Math.min(r[i * 2 + 1], r[j * 2 + 1]) - clear) / cell), j1 = Math.floor((Math.max(r[i * 2 + 1], r[j * 2 + 1]) + clear) / cell);
      for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) {
        const kk = key(a, b);
        if (!grid.has(kk)) grid.set(kk, []);
        grid.get(kk).push(id);
      }
    }
  }
  const nearKerb = (x, z, clear = clearAll) => {
    const list = grid.get(key(Math.floor(x / cell), Math.floor(z / cell)));
    if (!list) return false;
    for (const id of list) {
      const o = id * 4, ax = segs[o], az = segs[o + 1], ex = segs[o + 2] - ax, ez = segs[o + 3] - az, l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
      if (Math.hypot(x - ax - ex * t, z - az - ez * t) < clear) return true;
    }
    return false;
  };
  const b = map.bounds, out = [], rowH = step * Math.sqrt(3) / 2;
  for (let j = 0, z = b[1] + rowH / 2; z < b[3]; j++, z += rowH) {
    for (let x = b[0] + (j % 2 ? step * 0.75 : step * 0.25); x < b[2]; x += step) if (!nearKerb(x, z)) out.push([x, z]);
  }
  // punkty dodatkowe mają pierwszeństwo: punkt siatki bliżej niż `clear` od nich odpada
  const keep = extra.filter(([x, z]) => !nearKerb(x, z));
  if (tight.length) {
    const have = new Set(keep.map(([x, z]) => `${x},${z}`));
    for (const q of tight) if (!have.has(`${q[0]},${q[1]}`) && !nearKerb(q[0], q[1], GRID.deckClear)) keep.push(q);
  }
  if (keep.length) {
    const eg = new Map(), ek = (x, z) => `${Math.floor(x / clear)},${Math.floor(z / clear)}`;
    for (const q of keep) { const k = ek(q[0], q[1]); if (!eg.has(k)) eg.set(k, []); eg.get(k).push(q); }
    const close = (x, z) => {
      for (let a = -1; a <= 1; a++) for (let b2 = -1; b2 <= 1; b2++) for (const q of eg.get(`${Math.floor(x / clear) + a},${Math.floor(z / clear) + b2}`) || []) if (Math.hypot(q[0] - x, q[1] - z) < clear) return true;
      return false;
    };
    return [...out.filter(([x, z]) => !close(x, z)), ...keep];
  }
  return out;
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

const WATER_ATTR = [5, 0, 0, 0, 1, 0];
const WATER = { reach: 8, under: 0.02, deep: 0.35 };   // tafla: ile oczek poza wodę sięga, ile nad podłożem musi leżeć i jak głęboko pod nią może być grunt oczka bez węzła wody
const SINK = { wedge: 0.005 };   // m: stopa klina obniżenia tuż pod jezdnią
const GRID = { step: 16, clear: 3, wall: 1.5, wallStep: 5, water: 10, ditch: 6, deckClear: 0.4 };   // m: punkty wewnętrzne siatki terenu i ich odstęp od krawężnika
const ROAD_MARGIN = 4;           // m: prostokąt jezdni terenu wystaje tyle poza mapę (bloki nie dotykają jego brzegu)

const ringArea2 = (r) => { let a = 0; for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return a; };

// Jezdnia jako dopełnienie bloków: prostokąt mapy z dziurami = obrysy bloków najwyższego poziomu, a każda
// dziura bloku (dziedziniec, jezdnia w środku) minus bloki leżące w niej. Te same pierścienie co wierzchy
// bloków, więc jezdnia i wierzch mają wzdłuż krawężnika te same wierzchołki. Zwraca [{ outer, holes }].
function roadPolygons(map, kerbById) {
  const b = map.bounds, m = ROAD_MARGIN;
  const top = { outer: [b[0] - m, b[1] - m, b[2] + m, b[1] - m, b[2] + m, b[3] + m, b[0] - m, b[3] + m], holes: [] };
  const holes = [];
  for (const block of map.ground.blocks) for (const h of block.holes) {
    const pts = kerbById.get(h).pts;
    holes.push({ outer: pts, holes: [], area: Math.abs(ringArea2(pts)) });
  }
  for (const block of map.ground.blocks) {
    const pts = kerbById.get(block.outer).pts;
    let best = null;
    for (const h of holes) if ((!best || h.area < best.area) && pointInPoly(h.outer, pts[0], pts[1]) && h.area > Math.abs(ringArea2(pts))) best = h;
    (best || top).holes.push(pts);
  }
  return [top, ...holes];
}

// Wszystko, co rysuje podłoże strefy, i to samo w siatce kolizyjnej. Na terenie (T.flat === false) jezdnia
// i wierzchy bloków to jedna warstwa trójkątów zagęszczonych regułą terrain.js i podniesionych na pole
// wysokości; surf zbiera trójkąty do indeksu wysokości (sadzanie obiektów, farba, tory).
function buildGround(map, T, zoneOf, grounds, col, split, surf) {
  const g = map.ground, kerbH = g.kerbH;
  const kerbById = new Map(g.kerbs.map((k) => [k.id, k]));
  const colGround = [SURF_RASTER, KIND.GROUND];
  const hilly = !T.flat;
  const nrm = [0, 1, 0];
  const normal = (x, z) => (hilly ? T.normalAt(x, z, nrm) : nrm);
  const rects = map.zones.map((z) => [z.id, z.rect]);
  const zoneIn = (v) => { for (const [id, r] of rects) if (v[0] >= r[0] && v[0] <= r[2] && v[2] >= r[1] && v[2] <= r[3]) return id; return null; };
  const va = (attr, v) => { const n = normal(v[0], v[2]); return [attr[0], attr[1], attr[2], n[0], n[1], n[2]]; };
  // wielokąt z teksturą nawierzchni: do strefy (pocięty), w całości do kolizji
  // attr: aKind = (0, kąt siatki dylatacji betonu, poziom: 0 jezdnia, 1 wierzch bloku); jezdnia i kliny mają kąt 0
  const textured = (poly, attr) => {
    for (let i = 1; i + 1 < poly.length; i++) col.tri(poly[0], poly[i], poly[i + 1], UP, colGround);
    for (const [id, q] of split(poly)) for (let i = 1; i + 1 < q.length; i++) grounds[id].tri(q[0], q[i], q[i + 1], UP, va(attr, q[0]), va(attr, q[i]), va(attr, q[i + 1]));
  };
  // teren: trójkąt przycięty do stref trafia do rysowania, kolizji i indeksu wysokości (to samo w każdym z nich)
  const piece = (id, a, b, c, attr, layer) => {
    grounds[id].tri(a, b, c, UP, va(attr, a), va(attr, b), va(attr, c));
    col.tri(a, b, c, UP, colGround);
    surf.add(a, b, c, layer);
  };
  // raster wody (dno, brzeg): tam strome trójkąty to prawdziwy brzeg, nie drzazgi
  const SR = g.surface, wetAt = (x, z) => {
    const c = Math.floor((x - map.bounds[0]) / SR.cell), r = Math.floor((z - map.bounds[1]) / SR.cell);
    return c < 0 || r < 0 || c >= SR.cols || r >= SR.rows || map.surfaceData[r * SR.cols + c] === Surface.WATER;
  };
  const lift = (p, dy) => [p[0], T.vertexY(p[0], p[1]) + dy, p[1]];
  // trójkąt płaski [x, z] × 3 → zagęszczony; trójkąty czekają w `plan`, aż drzazgi dostaną poprawki wysokości
  const plan = [];
  const draped = (a, b, c, dy, attr, layer) => T.refine(a, b, c, (p, q, r) => plan.push([p, q, r, dy, attr, layer]));
  // … i na wysokości terenu + dy trafiają do stref, kolizji i indeksu
  const drape = () => {
    T.adjust.clear();
    flattenSlivers(T, plan, wetAt);
    for (const [p, q, r, dy, attr, layer] of plan) {
      const A = lift(p, dy), B = lift(q, dy), C = lift(r, dy);
      const id = zoneIn(A);
      if (id && zoneIn(B) === id && zoneIn(C) === id) { piece(id, A, B, C, attr, layer); continue; }
      for (const [zid, poly] of split([A, B, C])) for (let i = 1; i + 1 < poly.length; i++) piece(zid, poly[0], poly[i], poly[i + 1], attr, layer);
    }
  };

  const gRoad = [0, 0, 0];
  // budynek charakterystyczny stoi na padzie: wierzchołki siatki przy jego ścianach trzymają poziom pada na
  // obrysie (bez nich trójkąt sięgający daleko poza pad pochyliłby podłoże pod ścianą)
  const walls = hilly ? map.buildings.filter((b) => b.lm).flatMap((b) => ringAround(b.outer, GRID.wall, GRID.wallStep)) : [];
  const steiner = hilly ? steinerPoints(map, GRID.step, GRID.clear, [...walls, ...waterPoints(T)], deckPoints(T.height, T.water)) : null;
  if (hilly) {
    for (const rp of roadPolygons(map, kerbById)) for (const t of triangulateFine(rp.outer, rp.holes, steiner)) draped(t[0], t[1], t[2], 0, gRoad, 0);
  } else {
    // jezdnia y = 0: prostokąty stref i części łączników poza nimi
    for (const zone of map.zones) {
      const [x0, z0, x1, z1] = zone.rect;
      textured([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], gRoad);
    }
    for (const link of map.links || []) {
      const poly = linkGroundPoly(map, link), pts = [];
      for (let i = 0; i < poly.length; i += 2) pts.push([poly[i], 0, poly[i + 1]]);
      if (pts.length >= 3) textured(pts, gRoad);
    }
  }

  // wierzchy bloków
  for (const block of g.blocks) {
    const outer = kerbById.get(block.outer).pts;
    // siatka dylatacji bloku leży równo z większością jego krawężników
    const attr = [0, gridAngle(outer), 1];
    const holes = block.holes.map((h) => kerbById.get(h).pts);
    if (hilly) for (const t of triangulateFine(outer, holes, steiner)) draped(t[0], t[1], t[2], kerbH, attr, 1);
    else for (const t of triangulate(outer, holes)) textured(t.map(([x, z]) => [x, kerbH, z]), attr);
  }
  if (hilly) drape();
  const roadY = (x, z) => { const y = surf ? surf.yAt(x, z, true) : NaN; return Number.isFinite(y) ? y : T.heightAt(x, z); };

  // lica krawężników (odcinki poza obniżeniami), skierowane do jezdni (lewa strona kierunku obiegu);
  // na terenie góra lica to krawędź wierzchu bloku, dół to krawędź jezdni (te same punkty, kerbH niżej)
  for (const k of kerbObjects(g, T)) {
    const p = k.pts, n = p.length / 2, segs = k.closed ? n : n - 1;
    let u = 0;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = ((i + 1) % n) * 2;
      const dx = p[b] - p[a], dz = p[b + 1] - p[a + 1], len = Math.hypot(dx, dz);
      const want = [dz, 0, -dx];
      const ta = k.ys ? k.ys[i] : kerbH, tb = k.ys ? k.ys[(i + 1) % n] : kerbH;
      const q = [[p[a], ta - kerbH, p[a + 1]], [p[b], tb - kerbH, p[b + 1]], [p[b], tb, p[b + 1]], [p[a], ta, p[a + 1]]];
      const wl = Math.hypot(want[0], want[2]) || 1, fn = [want[0] / wl, 0, want[2] / wl];
      // aKind = (1, m wzdłuż krawężnika, 0 u dołu … 1 u góry lica)
      grounds[zoneOf((p[a] + p[b]) / 2, (p[a + 1] + p[b + 1]) / 2)].quad(...q, want, [1, u, 0, ...fn], [1, u + len, 0, ...fn], [1, u + len, 1, ...fn], [1, u, 1, ...fn]);
      col.quad(...q, want, colGround);
      u += len;
    }
  }

  // tafla wody (teren): płaskie czworokąty na poziomie wody. Pole wysokości ma pod wodą dno, a siatka terenu
  // przy wodzie jest rzadka, więc tafla leży wszędzie tam, gdzie siatka jest poniżej poziomu wody: nad oczkami
  // z węzłem wody i dalej, do WATER.reach oczek, dopóki podłoże jest pod wodą. Linia brzegu to przecięcie
  // tafli z terenem — pozioma bez względu na gęstość siatki. Tylko rysowanie (aKind 5).
  if (hilly && T.water && surf) {
    const H = T.height, { cols, rows, cell, x0, z0 } = H, W = T.water;
    const emit = (i0, j0, i1, j1, y) => {
      const xa = x0 + i0 * cell, xb = x0 + i1 * cell, za = z0 + j0 * cell, zb = z0 + j1 * cell;
      for (const [id, q] of split([[xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb]])) for (let k = 1; k + 1 < q.length; k++) grounds[id].tri(q[0], q[k], q[k + 1], UP, WATER_ATTR);
    };
    const cw = cols - 1, ch = rows - 1, level = new Float32Array(cw * ch).fill(NaN);
    // oczko pod wodą: siatka podłoża w rogu albo w środku leży poniżej poziomu
    const wet = (i, j, y) => {
      for (const [u, v] of [[0.5, 0.5], [0, 0], [1, 0], [1, 1], [0, 1]]) {
        const g = surf.yAt(x0 + (i + u * 0.998 + 0.001) * cell, z0 + (j + v * 0.998 + 0.001) * cell);
        if (g < y + WATER.under) return true;
      }
      return false;
    };
    const deep = (i, j, y) => {
      for (const [u, v] of [[0.5, 0.5], [0, 0], [1, 0], [1, 1], [0, 1]]) {
        if (surf.yAt(x0 + (i + u * 0.998 + 0.001) * cell, z0 + (j + v * 0.998 + 0.001) * cell) < y - WATER.deep) return true;
      }
      return false;
    };
    let front = [];
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      let y = -Infinity;
      for (const k of [j * cols + i, j * cols + i + 1, (j + 1) * cols + i, (j + 1) * cols + i + 1]) if (W[k]) y = Math.max(y, H.node(k % cols, (k - k % cols) / cols) + H.bed);
      if (y > -Infinity && wet(i, j, y)) { level[j * cw + i] = y; front.push(j * cw + i); }
    }
    for (let ring = 0; ring < WATER.reach && front.length; ring++) {
      const next = [], cand = new Map();
      for (const c of front) {
        const ci = c % cw, cj = (c - ci) / cw;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const i = ci + di, j = cj + dj;
          if (i < 0 || j < 0 || i >= cw || j >= ch || level[j * cw + i] === level[j * cw + i]) continue;
          // basen nie rozlewa się na brzeg niższej wody (kaskada): grunt oczka najwyżej WATER.deep pod taflą,
          // a gdy sięgają do niego dwa poziomy, wygrywa niższy
          const k = j * cw + i, y = level[c];
          if (cand.has(k) && cand.get(k) <= y) continue;
          if (wet(i, j, y) && !deep(i, j, y)) cand.set(k, y);
        }
      }
      for (const [k, y] of cand) { level[k] = y; next.push(k); }
      front = next;
    }
    // zachłanne prostokąty: oczko rośnie w prawo, potem w dół, dopóki cały pas ma ten sam poziom
    const done = new Uint8Array(cw * ch);
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      const y = level[j * cw + i];
      if (done[j * cw + i] || y !== y) continue;
      let i1 = i + 1;
      while (i1 < cw && !done[j * cw + i1] && level[j * cw + i1] === y) i1++;
      let j1 = j + 1;
      for (; j1 < ch; j1++) {
        let ok = true;
        for (let q = i; q < i1 && ok; q++) ok = !done[j1 * cw + q] && level[j1 * cw + q] === y;
        if (!ok) break;
      }
      for (let b2 = j; b2 < j1; b2++) for (let a2 = i; a2 < i1; a2++) done[b2 * cw + a2] = 1;
      emit(i, j, i1, j1, y);
    }
  }

  // kliny obniżeń 1:5 wsunięte w jezdnię
  const gWedge = [0, 0, 1];
  for (const kerb of g.kerbs) {
    const ring = kerb.pts;
    if (ring.length < 4 || !kerb.drops?.length) continue;
    const cum = ringCumLen(ring), L = cum[ring.length / 2];
    for (const [s0, s1] of kerb.drops) {
      const e = s1 >= s0 ? s1 : s1 + L;
      const line = kerbTopLine(ring, cum, s0, e, T, kerbH);
      const pts = [];
      for (let i = 0; i < line.ys.length; i++) pts.push([line.pts[i * 2], line.ys[i], line.pts[i * 2 + 1]]);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay, az] = pts[i], [bx, by, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az);
        if (!(len > EPS)) continue;
        const lx = (bz - az) / len * DROP.run, lz = -(bx - ax) / len * DROP.run;
        const fa = hilly ? roadY(ax + lx, az + lz) - SINK.wedge : 0, fb = hilly ? roadY(bx + lx, bz + lz) - SINK.wedge : 0;
        const quad = [[ax, ay, az], [bx, by, bz], [bx + lx, fb, bz + lz], [ax + lx, fa, az + lz]];
        if (hilly) {
          col.quad(...quad, UP, colGround);
          grounds[zoneOf((ax + bx) / 2, (az + bz) / 2)].quad(...quad, UP, ...quad.map((v) => va(gWedge, v)));
        } else textured(quad, gWedge);
        // boczne trójkąty klina tylko do rysowania
        const side = grounds[zoneOf(ax, az)];
        if (i === 0) side.tri([ax, ay, az], [ax, ay - kerbH, az], [ax + lx, fa, az + lz], [-(bx - ax), 0, -(bz - az)], [1, 0.5, 1, 0, 1, 0], [1, 0.5, 0, 0, 1, 0], [1, 0.5, 0, 0, 1, 0]);
        if (i + 2 === pts.length) grounds[zoneOf(bx, bz)].tri([bx, by, bz], [bx, by - kerbH, bz], [bx + lx, fb, bz + lz], [bx - ax, 0, bz - az], [1, 0.5, 1, 0, 1, 0], [1, 0.5, 0, 0, 1, 0], [1, 0.5, 0, 0, 1, 0]);
      }
    }
  }
}

// Rodzaje budynków bez okien (ściany gospodarcze) i takie, które zawsze są z cegły.
const UTILITY = new Set(['garage', 'shed', 'outbuilding', 'barn', 'warehouse', 'industrial', 'service', 'ruins', 'water_tower', 'transportation']);
const ALWAYS_BRICK = new Set(['church', 'presbytery', 'industrial', 'warehouse', 'water_tower', 'ruins']);
// Dach płaski: ciemnoszara papa.
const ROOF_FLAT = [0x3f3f41, 0x47474a, 0x3a3b3d].map(hex);

// Wygląd budynku ze stałego hasha jego id: materiał ściany, parter z witrynami, kolor ściany i dachu.
export function facadeStyle(b) {
  const hsh = fnv1a(`fasada:${b.id}`) >>> 0;
  const r = (shift) => ((hsh >>> shift) % 1024) / 1024;
  const t = ((b.tint ?? 0) % 48 + 48) % 48;
  const brick = ALWAYS_BRICK.has(b.kind) || (!UTILITY.has(b.kind) && r(0) < FACADE.brickShare);
  const kind = UTILITY.has(b.kind) ? 3 : (b.kind === 'retail' || (b.h >= 7 && r(10) < 0.3)) ? 2 : 1;
  const wall = brick ? BRICK[t % BRICK.length] : PLASTER[t % PLASTER.length];
  const tone = 0.88 + 0.24 * r(20);
  const roof = ROOF_FLAT[t % ROOF_FLAT.length].map((c) => c * tone);
  return { brick, kind, wall, roof, seed: r(5) };
}

// Dachówka dachów spadzistych według `tint`.
const TILES = LM_LOOK.tile.map(hex);

// Czy punkt leży w innym budynku niż `self` (ściana przyklejona do sąsiada nie dostaje fasady). Siatka 32 m.
function makeOccluder(buildings) {
  const CELL = 32, grid = new Map();
  for (const b of buildings) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < b.outer.length; i += 2) { x0 = Math.min(x0, b.outer[i]); x1 = Math.max(x1, b.outer[i]); z0 = Math.min(z0, b.outer[i + 1]); z1 = Math.max(z1, b.outer[i + 1]); }
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      const k = `${cx},${cz}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(b);
    }
  }
  const at = (x, z, self) => (grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) || []).find((b) => b !== self && pointInRing(b.outer, x, z));
  const occluded = (x, z, self) => !!at(x, z, self);
  occluded.at = at;
  return occluded;
}

const tinted = (c, k) => c.map((v) => Math.min(1, v * k));

// Ściany i dach każdego budynku. Kolizja zawsze taka sama: ściany na obrysie do wysokości h i płaski wierzch.
// Rysowanie: budynek charakterystyczny (b.lm) buduje landmarks.js, budynek z `roof` dostaje dach dwuspadowy
// zamiast płaskiego (pierzeja `front` także lukarny). Ściany dostają pasy atlasu fasad według rodzaju i wysokości
// budynku (facade-tex.js); bez wczytanych tekstur shader rysuje fasady jak dotąd (atrybuty aBld, aBld2 bez zmian).
// Bufor przesunięty w pionie: budynek buduje się od y = 0, a trafia na wysokość swojej podstawy.
function lifted(buf, dy) {
  if (!dy) return buf;
  const up = (p) => [p[0], p[1] + dy, p[2]];
  return {
    tri: (a, b, c, ...rest) => buf.tri(up(a), up(b), up(c), ...rest),
    quad: (a, b, c, d, ...rest) => buf.quad(up(a), up(b), up(c), up(d), ...rest),
  };
}
const WALL_SINK = 0.3;      // m: ściany budynku sięgają tyle pod najniższy punkt terenu przy obrysie

// groundY: wysokość podłoża pod punktem na terenie (null na mapie płaskiej).
function buildBuildings(map, zoneOf, bufs, details, col, groundY = null) {
  const occluded = makeOccluder(map.buildings);
  // Teren: podstawa budynku na najniższym punkcie obrysu, ściany wyższe o różnicę terenu (rise), okap poziomo.
  // Budynek charakterystyczny zachowuje wysokość i stoi na najwyższym punkcie.
  const info = new Map();
  for (const b of map.buildings) {
    if (!groundY) { info.set(b, { base: 0, rise: 0, H: b.h }); continue; }
    const bb = buildingBase(b, groundY);
    // budynek charakterystyczny stoi na najwyższym punkcie (wejścia i detale nie są zakopane), a od strony
    // spadku dostaje gładki cokół do ziemi
    if (b.lm) info.set(b, { base: bb.base + bb.rise, rise: bb.rise + WALL_SINK, H: b.h });
    else info.set(b, { base: bb.base - WALL_SINK, rise: bb.rise + WALL_SINK, H: b.h + bb.rise + WALL_SINK });
  }
  const topOf = (b) => info.get(b).base + info.get(b).H;
  const hidden = (b, ring, i) => {
    const j = (i + 1) % (ring.length / 2);
    const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az) || 1, nx = (bz - az) / len * 0.8, nz = -(bx - ax) / len * 0.8;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    return occluded(mx + nx, mz + nz, b) || occluded(mx - nx, mz - nz, b);
  };
  // Ściana wspólna z sąsiadem co najmniej tak samo wysokim (do okapu) jest w całości zakryta: nie rysujemy jej
  // (kolizja zostaje). Sąsiad musi przylegać w trzech punktach ściany, po jej zewnętrznej stronie.
  const covered = (b, ax, az, bx, bz, want) => {
    const l = Math.hypot(want[0], want[2]) || 1, nx = want[0] / l * 0.6, nz = want[2] / l * 0.6;
    return [0.15, 0.5, 0.85].every((f) => {
      const o = occluded.at(ax + (bx - ax) * f + nx, az + (bz - az) * f + nz, b);
      return o && !o.lm && topOf(o) >= topOf(b) - 0.02;
    });
  };
  // Wierzch bryły budynku w punkcie (x, z): okap i dach spadzisty nad nim (budynki charakterystyczne: sam okap).
  const roofs = new Map();
  const roofOf = (b) => {
    if (!roofs.has(b)) { const fr = roofFrame(b.outer, b.roof.a); roofs.set(b, { fr, planes: roofPlanes(fr, b.roof) }); }
    return roofs.get(b);
  };
  const topAt = (b, x, z) => {
    if (!b.roof || b.lm) return topOf(b);
    const r = roofOf(b);
    return topOf(b) + Math.max(0, roofHeight(r.fr, r.planes, x, z));
  };
  // Ściana pod połacią (szczyt, uskok) zakryta dachem albo ścianą sąsiada: w trzech punktach boku sąsiad
  // sięga co najmniej tak wysoko jak ten dach.
  const roofWallCovered = (b, ring, i, sgn) => {
    const j = (i + 1) % (ring.length / 2);
    const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az) || 1, nx = (bz - az) / len * sgn, nz = -(bx - ax) / len * sgn;
    return [0.15, 0.5, 0.85].every((f) => {
      const x = ax + (bx - ax) * f, z = az + (bz - az) * f;
      const o = occluded.at(x + nx * 0.6, z + nz * 0.6, b);
      return o && !o.lm && topAt(o, x + nx * 0.6, z + nz * 0.6) >= topAt(b, x, z) - 0.25;
    });
  };
  const graffiti = new Map(graffitiWalls(map, (b, i) => !hidden(b, b.outer, i)).map((g) => [`${g.id}:${g.edge}`, g]));
  for (const b of map.buildings) {
    const id = zoneOf(...centroid(b.outer)), inf = info.get(b), H = inf.H, rise = inf.rise;
    const buf = lifted(bufs[id], inf.base), det = lifted(details[id], inf.base), colB = lifted(col, inf.base);
    const landmark = b.lm && LANDMARKS[b.lm.type];
    const st = facadeStyle(b), mat = st.brick ? 1 : 0;
    const kind = b.front ? LM_KIND.FRONT : st.kind, wallCol = b.front ? [1, 1, 1] : st.wall, wmat = b.front ? 0 : mat;
    const family = landmark ? null : facadeFamily(b), start = startOf(b.id);
    const fr = b.roof ? roofFrame(b.outer, b.roof.a) : null;
    const rings = [[b.outer, 1], ...(b.holes || []).map((h) => [h, -1])];
    const sgns = [];
    rings.forEach(([ring, dir], ri) => {
      const n = ring.length / 2;
      let area = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1]; }
      const sgn = Math.sign(area) * dir;
      sgns.push(sgn);
      // fasada tylko na ścianach obrysu zewnętrznego: nie na zasłoniętych sąsiadem i nie na szczytowych pod dachem spadzistym
      const plan = landmark ? null : planWalls(b, ring, family, (i) => {
        if (ri > 0 || hidden(b, ring, i)) return true;
        if (!fr || b.roof.k) return false;                 // dach kopertowy i jednospadowy: fasada na każdej ścianie
        const j = (i + 1) % n, dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1];
        return Math.abs(dx * fr.ux + dz * fr.uz) < 0.6 * Math.hypot(dx, dz);
      }, start);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (!(len > EPS)) continue;
        const want = [(bz - az) * sgn, 0, -(bx - ax) * sgn];
        const y0 = landmark && groundY ? -rise : 0;       // budynek charakterystyczny: cokół poniżej jego poziomu
        const A = [ax, y0, az], B = [bx, y0, bz], Bt = [bx, H, bz], At = [ax, H, az];
        colB.quad(A, B, Bt, At, want, [SURF_RASTER, KIND.BUILDING]);
        if (y0 < 0 && ri === 0) {
          const fa = (u, v) => [1, 1, 1, u, v, len, b.h, 3, 0, st.seed, ...TEX.PLAIN];
          buf.quad(A, B, [bx, 0, bz], [ax, 0, az], want, fa(0, y0), fa(len, y0), fa(len, 0), fa(0, 0));
        }
        if (landmark || covered(b, ax, az, bx, bz, want)) continue;
        const w = plan[i];
        const c = w.color ? tinted(w.color, 1.15) : wallCol, k = w.plain ? 3 : kind, m = w.plain ? 0 : wmat;
        // aBld = (m wzdłuż tej ściany, m nad ziemią, długość ściany, wysokość budynku); aBld2 = (rodzaj, cegła, los)
        // na terenie „ziemia” fasady to najwyższy punkt terenu przy obrysie: niżej (v < 0) ściana jest cokołem
        const va = (uu, vv, tex = w.tex, u0 = 0, l = len) => [...c, uu - u0, vv, l, b.h, k, m, st.seed, ...tex];
        const g = ri === 0 && graffiti.get(`${b.id}:${i}`);
        if (!g) { buf.quad(A, B, Bt, At, want, va(0, -rise), va(len, -rise), va(len, b.h), va(0, b.h)); continue; }
        // graffiti: środkowy czworokąt ściany z jednym pasem atlasu, boki bez zmian
        const u0 = (len - g.width) / 2, cuts = [0, u0, u0 + g.width, len];
        const at = (u, v) => [ax + (bx - ax) * u / len, v + rise, az + (bz - az) * u / len];
        for (let q = 0; q < 3; q++) {
          const s = cuts[q], e = cuts[q + 1];
          if (e - s < 0.01) continue;
          const args = q === 1 ? [stripAttr('graffiti', 0, 1, 1), s, e - s] : [w.tex, 0, len];
          buf.quad(at(s, -rise), at(e, -rise), at(e, b.h), at(s, b.h), want, va(s, -rise, ...args), va(e, -rise, ...args), va(e, b.h, ...args), va(s, b.h, ...args));
        }
      }
    });
    const tris = triangulate(b.outer, b.holes || []);
    for (const t of tris) {
      const [p0, p1, p2] = t.map(([x, z]) => [x, H, z]);
      colB.tri(p0, p1, p2, UP, [SURF_RASTER, KIND.BUILDING]);
      if (!landmark && !b.roof) buf.tri(p0, p1, p2, UP, [...st.roof, 0, 0, 0, b.h, 0, mat, st.seed]);
    }
    if (landmark) { landmark(b, { main: buf, detail: det, triangulate }); continue; }
    if (!b.roof) continue;
    const tone = 0.9 + 0.2 * st.seed;
    const tile = TILES[((b.tint ?? 0) % TILES.length + TILES.length) % TILES.length].map((c) => c * tone);
    // szczyt: gładki tynk w kolorze fasady (v ponad H)
    const gcol = family ? tinted(familyColor(family, start), 1.15) : wallCol;
    const gattr = (u, v, len) => [...gcol, u, b.h + v + 0.02, len, b.h, family ? 3 : kind, family ? 0 : wmat, st.seed, ...(family ? TEX.PLAIN : TEX.BRICK)];
    // ściany pod połaciami: bez niższych niż 0,2 m (obrys odchylony od osi dachu) i bez zakrytych sąsiadem
    const parts = convexParts(tris);
    const wallOpts = { minH: 0.2, skip: (i, ri) => roofWallCovered(b, rings[ri][0], i, sgns[ri]) };
    if (b.roof.k) {
      // dach wielospadowy albo jednospadowy z płaszczyzn; ściany pod połaciami tam, gdzie obrys nie sięga okapu
      const planes = roofPlanes(fr, b.roof);
      addRoofSurface(buf, { tris: parts, fr, planes, eave: H, rise: b.roof.rise, color: tile, seed: st.seed });
      addRoofWalls(buf, { rings: rings.map(([r]) => r), fr, planes, eave: H, attr: gattr, ...wallOpts });
      continue;
    }
    addPitchedRoof(buf, { tris: parts, fr, eave: H, rise: b.roof.rise, color: tile, seed: st.seed });
    addGables(buf, { rings: rings.map(([r]) => r), fr, eave: H, rise: b.roof.rise, attr: gattr, ...wallOpts });
    if (b.front) addDormers(det, { ring: b.outer, fr, eave: H, rise: b.roof.rise, roofColor: tile, seed: st.seed });
  }
}

// --- jednostkowe geometrie instancji --------------------------------------------------------

// Drzewo jednostkowe (skalowane instancją: crownR, h, crownR): pień i korona z trzech nieregularnych brył.
// Normalne gładkie (od środka bryły), kolor: jaśniej u góry, ciemniej od spodu. 44 trójkąty.
export const TREE_GEO = { triangles: 44 };
function treeGeometry() {
  // aLeaf: 1 na koronie (bierze kolor instancji i plamy liści), 0 na pniu
  const buf = new Buf([['color', 3], ['normal', 3], ['aLeaf', 1]]);
  const r = TREE_TRUNK, trunkTop = 0.5, segs = 4;
  for (let i = 0; i < segs; i++) {
    const a0 = 2 * Math.PI * i / segs, a1 = 2 * Math.PI * (i + 1) / segs;
    const p = (rr, y, a) => [rr * Math.sin(a), y, rr * Math.cos(a)];
    const n0 = [Math.sin(a0), 0, Math.cos(a0)], n1 = [Math.sin(a1), 0, Math.cos(a1)];
    const v = (n, k) => [...darken(COL.trunkBark, k), ...n];
    buf.quad(p(r, 0, a0), p(r, 0, a1), p(r * 0.6, trunkTop, a1), p(r * 0.6, trunkTop, a0),
      [Math.sin((a0 + a1) / 2), 0, Math.cos((a0 + a1) / 2)], v(n0, 0.8), v(n1, 0.8), v(n1, 1.1), v(n0, 1.1));
  }
  const white = [1, 1, 1];
  // bryła: wierzchołki na elipsoidzie (c, rad) poruszone stałym szumem
  const blob = (c, rad, verts, faces, salt) => {
    const P = verts.map((d, i) => {
      const l = Math.hypot(...d), k = 0.82 + 0.36 * ((fnv1a(`korona:${salt}:${i}`) >>> 0) % 1000) / 1000;
      return [c[0] + d[0] / l * rad[0] * k, c[1] + d[1] / l * rad[1] * k, c[2] + d[2] / l * rad[2] * k];
    });
    const attr = (q) => {
      const n = [(q[0] - c[0]) / rad[0], (q[1] - c[1]) / rad[1] * 0.8 + 0.15, (q[2] - c[2]) / rad[2]];
      const l = Math.hypot(...n) || 1, t = (q[1] - c[1]) / rad[1];
      return [...darken(white, 0.78 + 0.3 * Math.max(-1, Math.min(1, t))), n[0] / l, n[1] / l, n[2] / l, 1];
    };
    for (const [i, j, k] of faces) {
      const m = [(P[i][0] + P[j][0] + P[k][0]) / 3 - c[0], (P[i][1] + P[j][1] + P[k][1]) / 3 - c[1], (P[i][2] + P[j][2] + P[k][2]) / 3 - c[2]];
      buf.tri(P[i], P[j], P[k], m, attr(P[i]), attr(P[j]), attr(P[k]));
    }
  };
  const t = (1 + Math.sqrt(5)) / 2;
  const ICO = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const OCT = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const OCT_F = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [0, 4, 3], [4, 1, 3], [1, 5, 3], [5, 0, 3]];
  blob([0, 0.68, 0], [0.92, 0.33, 0.92], ICO, ICO_F, 'a');
  blob([0.5, 0.5, 0.22], [0.58, 0.2, 0.58], OCT, OCT_F, 'b');
  blob([-0.42, 0.55, -0.38], [0.55, 0.19, 0.55], OCT, OCT_F, 'c');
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

// dn: o ile bryły ławki sięgają pod jej poziom (teren: ławka stoi poziomo na pochyłym podłożu).
function benchGeometry(backrest, dn = 0) {
  const buf = new Buf([['color', 3]]);
  for (const s of collisionShapesFor({ id: 'proto', cls: 'bench', p: [0, 0], y: 0, rot: 0, backrest, dn })) {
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

const sv3 = (rgb) => glslVec3(rgb);
// Kolory w sRGB, zamieniane na liniowe na końcu.
const GLSL_GROUND = `
uniform sampler2D uSurf;
uniform vec2 uTexMin;
uniform vec2 uTexSize;
uniform float uCell;
uniform float uBed;
varying vec3 vSesjaW;
varying vec3 vKind;
float sesjaSun = 1.0;
${GLSL_NOISE}
${GLSL_SHADE}
${SURFACE_COLORS.map((c, i) => `const vec3 SURF_C${i} = ${glslVec3(c)};`).join('\n')}
int sesjaSurfAt(vec2 xz) {
  vec2 uv = (xz - uTexMin) / uTexSize;
  return int(texture2D(uSurf, uv).r * 255.0 + 0.5);
}
// Nawierzchnia z czterech sąsiednich komórek rastra: wygrywa ta o największej wadze dwuliniowej,
// więc skośna granica idzie gładko zamiast schodkami komórek.
int sesjaSurfSmooth(vec2 xz) {
  vec2 g = (xz - uTexMin) / uCell - 0.5; vec2 f = fract(g);
  vec2 b = uTexMin + (floor(g) + 0.5) * uCell;
  int s00 = sesjaSurfAt(b), s10 = sesjaSurfAt(b + vec2(uCell, 0.0)), s01 = sesjaSurfAt(b + vec2(0.0, uCell)), s11 = sesjaSurfAt(b + vec2(uCell));
  if (s00 == s10 && s00 == s01 && s00 == s11) return s00;
  float w00 = (1.0 - f.x) * (1.0 - f.y), w10 = f.x * (1.0 - f.y), w01 = (1.0 - f.x) * f.y, w11 = f.x * f.y;
  float a00 = w00 + (s10 == s00 ? w10 : 0.0) + (s01 == s00 ? w01 : 0.0) + (s11 == s00 ? w11 : 0.0);
  float a10 = w10 + (s00 == s10 ? w00 : 0.0) + (s01 == s10 ? w01 : 0.0) + (s11 == s10 ? w11 : 0.0);
  float a01 = w01 + (s00 == s01 ? w00 : 0.0) + (s10 == s01 ? w10 : 0.0) + (s11 == s01 ? w11 : 0.0);
  float a11 = w11 + (s00 == s11 ? w00 : 0.0) + (s10 == s11 ? w10 : 0.0) + (s01 == s11 ? w01 : 0.0);
  int s = s00; float a = a00;
  if (a10 > a) { a = a10; s = s10; }
  if (a01 > a) { a = a01; s = s01; }
  if (a11 > a) { s = s11; }
  return s;
}
// Gładki beton lany (wszystkie twarde nawierzchnie): łagodne plamy, smugi zacierania, drobne pory.
// road = 1: jezdnia, o ton ciemniejsza.
const vec3 CONC_WALK = ${glslVec3(CONCRETE.walk)};
const vec3 CONC_ROAD = ${glslVec3(CONCRETE.road)};
vec3 sesjaConcrete(vec2 xz, float mpp, float road) {
  float cloud = 0.6 * sesjaNoise(xz * 0.21) + 0.4 * sesjaNoise(xz * 0.83 + 7.0);
  float sweep = mix(0.5, sesjaNoise(vec2(xz.x * 0.35 + 1.5 * sesjaNoise(xz * 0.4), xz.y * 3.1) + 13.0), sesjaFade(mpp * 3.1));
  float pore = mix(0.5, sesjaNoise(xz * 19.0), sesjaFade(mpp * 19.0));
  float fine = mix(0.5, sesjaH21(floor(xz * 80.0)), sesjaFade(mpp * 80.0));
  return mix(CONC_WALK, CONC_ROAD, road) * (0.865 + 0.12 * cloud + 0.07 * sweep + 0.04 * pore + 0.04 * fine);
}
// Nacięcie piłą: pokrycie piksela przez linię o połowie szerokości hw w odległości d (m), filtr pudełkowy.
// Z daleka linia trzyma co najmniej 0,16 piksela (ciemna szczelina czyta się dalej niż jej szerokość),
// a zanim pola zbliżą się do kilku pikseli, wygasa do zera: bez mory.
float sesjaCut(float d, float hw, float mpp) {
  float w = max(hw, 0.16 * mpp);
  float cov = clamp((min(d + 0.5 * mpp, w) - max(d - 0.5 * mpp, -w)) / mpp, 0.0, 1.0);
  return cov * (1.0 - smoothstep(0.3, 0.9, mpp));
}
// Beton bloku (chodnik, plac, podwórko): pola ${CONCRETE.grid.toFixed(1)} m w układzie obróconym o kąt bloku, ton na pole,
// nacięcia na siatce i lekki brud wzdłuż nich.
vec3 sesjaSlab(vec2 xz, float mpp, float ang) {
  float ca = cos(ang), sa = sin(ang);
  vec2 g = vec2(ca * xz.x + sa * xz.y, ca * xz.y - sa * xz.x) / ${CONCRETE.grid.toFixed(1)};
  vec2 f = fract(g); vec2 dd = min(f, 1.0 - f) * ${CONCRETE.grid.toFixed(1)};
  float d = min(dd.x, dd.y);
  float tone = (sesjaH21(floor(g) + 0.37) - 0.5) * (1.0 - smoothstep(0.15, 0.6, mpp));
  vec3 c = sesjaConcrete(xz, mpp, 0.0) * (1.0 + 0.03 * tone);
  c *= 1.0 - 0.05 * (1.0 - smoothstep(0.0, 0.10, d)) * (1.0 - smoothstep(0.03, 0.12, mpp));
  return c * (1.0 - ${CONCRETE.cutDark.toFixed(2)} * sesjaCut(d, ${CONCRETE.cut.toFixed(4)}, mpp));
}
// Beton jezdni: brud przy krawężniku (kd: m od krawężnika) i żeliwne studzienki.
vec3 sesjaRoad(vec2 xz, float mpp, float kd) {
  vec3 c = sesjaConcrete(xz, mpp, 1.0);
  c *= 1.0 - 0.14 * (1.0 - smoothstep(0.0, 0.5, kd)) * (0.6 + 0.4 * sesjaNoise(xz * 1.7));
  float near = 1.0 - smoothstep(0.03, 0.12, mpp);
  // studzienki: żeliwny krąg w co którejś komórce 19 m
  vec2 mc = floor(xz / 19.0); float mh = sesjaH21(mc + 77.7);
  if (mh < 0.3 && kd > 1.6) {
    vec2 mo = (mc + 0.25 + 0.5 * vec2(sesjaH21(mc + 12.3), sesjaH21(mc + 45.6))) * 19.0;
    float r = distance(xz, mo);
    float cover = 1.0 - smoothstep(0.31, 0.33 + mpp, r);
    float ring = smoothstep(0.26, 0.28, r) + 0.5 * step(0.5, fract(r * 14.0)) * near;
    c = mix(c, vec3(0.2, 0.2, 0.21) * (0.8 + 0.3 * ring), cover);
  }
  return c;
}
// mpp: metry na piksel (liczone poza rozgałęzieniami, fwidth wymaga jednolitego przepływu).
// Twarde nawierzchnie z rastra (0..5: asphalt, slabs, pavers, sett, cobbles, yard) to jeden gładki beton:
// dawny asfalt na poziomie jezdni rysuje się jako jezdnia, reszta jako pola bloku.
vec3 sesjaSurfColor(int s, vec2 xz, float mpp, float kd, float road, float ang) {
  if (s <= 5) return s == 0 && road > 0.5 ? sesjaRoad(xz, mpp, kd) : sesjaSlab(xz, mpp, ang);
  if (s == 6) {
    float tuft = mix(0.5, sesjaH21(floor(xz * 28.0)), sesjaFade(mpp * 28.0));
    vec3 g = mix(SURF_C6, SURF_C6 * vec3(1.22, 1.08, 0.8), smoothstep(0.4, 0.9, sesjaNoise(xz * 0.35 + 5.0)));
    return g * (0.72 + 0.3 * sesjaNoise(xz * 1.6) + 0.22 * tuft);
  }
  if (s == 7) return SURF_C7 * (0.94 + 0.08 * sesjaNoise(xz * 9.0)) * (1.0 - 0.3 * sesjaSeam(xz / 0.32, 0.04, mpp / 0.32));
  // teren: woda to osobna tafla; raster wody na siatce terenu to dno i muł przy brzegu
  if (s == 8) return uBed > 0.5 ? vec3(0.34, 0.33, 0.24) * (0.8 + 0.3 * sesjaNoise(xz * 1.1)) : SURF_C8 * (0.9 + 0.15 * sesjaNoise(xz * 0.8));
  if (s == 9) {
    vec2 p = xz / vec2(1.25, 2.5);
    return SURF_C9 * (0.9 + 0.12 * mix(0.5, sesjaH21(floor(xz * 30.0)), sesjaFade(mpp * 30.0)) + 0.05 * sesjaH21(floor(p)))
      * (1.0 - 0.4 * sesjaSeam(p, 0.008, mpp / 1.25));
  }
  return vec3(0.4);
}
vec3 sesjaGround(vec3 wp, vec3 kindUv) {
  vec2 xz = wp.xz;
  float kind = kindUv.x;
  vec3 c;
  float mpp = max(length(fwidth(xz)), 1e-4);
  vec4 lm = sesjaLm(xz);
  float kd = lm.a * ${(2 * LM.kerbRange).toFixed(1)} - ${LM.kerbRange.toFixed(1)};
  float road = step(kindUv.z, 0.5);
  sesjaSun = sesjaSunGround(lm, xz, mpp);
  if (kind > 4.5) {
    // tafla wody nad dnem (teren)
    c = SURF_C8 * (0.9 + 0.15 * sesjaNoise(xz * 0.8));
  } else if (kind > 3.5) {
    // nacięcie dylatacyjne jezdni: czworokąt w kolorze jezdni, linia w połowie jego długości (kindUv.y w m)
    c = sesjaRoad(xz, mpp, kd) * (1.0 - ${CONCRETE.cutDark.toFixed(2)} * sesjaCut(abs(kindUv.y - ${(CONCRETE.roadQuad / 2).toFixed(3)}), ${CONCRETE.cut.toFixed(4)}, mpp));
  } else if (kind > 2.5) {
    // farba: biała, starta ziarnem betonu i plamami, miękka krawędź
    vec3 a = sesjaConcrete(xz, mpp, 1.0);
    float wear = smoothstep(0.2, 0.55, 0.65 * sesjaNoise(xz * 2.3) + 0.35 * mix(0.5, sesjaH21(floor(xz * 45.0)), sesjaFade(mpp * 45.0)));
    float edge = smoothstep(0.0, 0.12, kindUv.z) * smoothstep(0.0, 0.12, 1.0 - kindUv.z);
    c = mix(a, ${sv3(PAINT)} * (0.9 + 0.1 * sesjaNoise(xz * 5.0)), (0.5 + 0.45 * wear) * edge);
  } else if (kind > 1.5) c = vec3(0.42, 0.43, 0.45) * (0.85 + 0.2 * sesjaNoise(xz * 3.0));
  else if (kind > 0.5) {
    // lico krawężnika: elementy co 1 m, ciemniejsza górna krawędź i brud u dołu
    float u = kindUv.y, v = kindUv.z;
    float joint = 1.0 - smoothstep(0.006, 0.012 + mpp, abs(fract(u) - 0.5) - 0.488 + 0.012);
    c = ${sv3(KERB.face)} * (0.9 + 0.12 * sesjaNoise(vec2(u * 6.0, v * 5.0)) + 0.06 * sesjaH21(vec2(floor(u), 3.0)));
    c *= 1.0 - 0.3 * joint * sesjaFade(mpp * 4.0);
    c *= 1.0 - 0.28 * smoothstep(0.78, 0.96, v) - 0.2 * (1.0 - smoothstep(0.0, 0.3, v));
  } else {
    int s = sesjaSurfSmooth(xz);
    // przy krawężniku granica nawierzchni trzyma się krawężnika: jezdnia szuka asfaltu, blok — nie-asfaltu
    if (abs(kd) < 0.5 && (road > 0.5) != (s == 0)) {
      for (int i = 0; i < 4; i++) {
        vec2 o = vec2(i == 0 || i == 3 ? -0.3 : 0.3, i < 2 ? -0.3 : 0.3);
        int t = sesjaSurfAt(xz + o);
        if ((road > 0.5) == (t == 0)) { s = t; break; }
      }
    }
    c = sesjaSurfColor(s, xz, mpp, kd, road, kindUv.y);
    if (road < 0.5 && s != 6 && s != 9) {
      // wierzch krawężnika: pas betonu ${KERB.width} m od krawędzi bloku, z fugą od strony chodnika
      float k = smoothstep(-${KERB.width.toFixed(2)} - mpp * 0.5, -${KERB.width.toFixed(2)} + mpp * 0.5, kd);
      vec3 top = ${sv3(KERB.top)} * (0.92 + 0.1 * sesjaNoise(xz * 9.0));
      c = mix(c, top, k);
      c *= 1.0 - 0.3 * sesjaFade(mpp * 5.0) * (1.0 - smoothstep(0.008, 0.02 + mpp, abs(kd + ${KERB.width.toFixed(2)})));
    }
  }
  return pow(c, vec3(2.2));
}
`;

// bed: 1 na mapie z terenem (raster wody rysowany jako dno, woda jest taflą)
function groundMaterial(tex, rect, cell, bed = 0) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.userData.surfaceTexture = tex;
  m.customProgramCacheKey = () => 'sesja-ground-beton';
  m.onBeforeCompile = (shader) => {
    shadeUniforms(shader);
    shader.uniforms.uSurf = { value: tex };
    shader.uniforms.uTexMin = { value: new THREE.Vector2(rect[0], rect[1]) };
    shader.uniforms.uTexSize = { value: new THREE.Vector2(rect[2] - rect[0], rect[3] - rect[1]) };
    shader.uniforms.uCell = { value: cell };
    shader.uniforms.uBed = { value: bed };
    // farba i tory (kind ≥ 2) leżą tuż nad jezdnią: głębia jak 4 cm bliżej kamery, bez migotania z asfaltem
    shader.vertexShader = 'attribute vec3 aKind;\nvarying vec3 vSesjaW;\nvarying vec3 vKind;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>
      vSesjaW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vKind = aKind;
      if (aKind.x > 1.5 && aKind.x < 4.5) {
        vec4 sesjaNearer = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + 0.04, 1.0);
        gl_Position.z = sesjaNearer.z * gl_Position.w / sesjaNearer.w;
      }`);
    shader.fragmentShader = GLSL_GROUND + shader.fragmentShader.replace(
      'vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * sesjaGround(vSesjaW, vKind), opacity );').replace(
      '#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= sesjaSun;');
    patchFog(shader);
  };
  return m;
}

// Fasady w shaderze, bez modelowania okien. Ściana zna swoją długość, więc przęsła dzielą ją równo
// (okno nigdy nie jest przecięte narożnikiem). Materiał z hasha id budynku: cegła wozówkowa z fugą albo tynk.
// Parter: cokół, witryny z szyldem (kind 2) albo okna i drzwi; wyżej okna z ramą, parapetem i szprosami,
// gzyms międzypiętrowy i wieńczący. Szyba: ciemny kolor rozproszony plus emisja = odbicie nieba;
// część okien świeci ciepło od środka. Kolory stałych w przestrzeni liniowej.
const linVec3 = (h) => glslVec3(hexToRgb(h).map(srgbToLinear));
const GLSL_BUILDING = `
varying vec4 vBld;
varying vec3 vBld2;
varying vec4 vTex;
varying vec3 vSesjaW;
uniform sampler2D uFacade;
uniform sampler2D uTile;
uniform sampler2D uPlaster;
uniform sampler2D uBrick;
uniform vec4 uTexOn;
vec3 sesjaEmit = vec3(0.0);
${GLSL_NOISE}
// Atlas fasad: prostokąty pasów (u0, v0, du, dv). Pas ściany: t = (pierwszy + 64 · liczba, początkowy, pasów na ścianie, część wysokości).
const vec4 T_RECT[${ATLAS.rects.length}] = vec4[${ATLAS.rects.length}](${ATLAS.rects.map((r) => `vec4(${r.map((v) => v.toFixed(5)).join(', ')})`).join(',\n  ')});
const vec3 T_TILE_AVG = ${glslVec3(ATLAS.tiling.dachowka.avg)};
const vec3 T_PLASTER_AVG = ${glslVec3(ATLAS.tiling.tynk.avg)};
vec3 sesjaStrip(vec4 b, vec4 t, vec2 gx, vec2 gy) {
  float count = floor((t.x + 0.5) / 64.0), first = floor(t.x + 0.5 - count * 64.0);
  float sw = b.z / max(t.z, 1.0);
  float i = clamp(floor(b.x / sw), 0.0, t.z - 1.0);
  vec4 r = T_RECT[int(first + mod(floor(t.y + 0.5) + i, max(count, 1.0)) + 0.5)];
  vec2 f = vec2(clamp(b.x / sw - i, 0.0, 1.0), clamp(b.y / b.w, 0.0, 1.0) * t.w);
  vec2 sc = vec2(r.z / sw, r.w * t.w / b.w);
  gx *= sc; gy *= sc;
  // ślad próbki najwyżej 8 tekseli atlasu: głębsze mipmapy mieszałyby sąsiednie wycinki (margines 8 px)
  float m = max(length(gx), length(gy)), lim = ${(ATLAS.pad / ATLAS.size).toFixed(6)};
  if (m > lim) { gx *= lim / m; gy *= lim / m; }
  return textureGrad(uFacade, r.xy + f * r.zw, gx, gy).rgb;
}
${GLSL_SHADE}
const vec3 F_TRIM = ${linVec3(FACADE.trim)};
const vec3 F_DARK = ${linVec3(FACADE.frameDark)};
const vec3 F_MORTAR = ${linVec3(FACADE.mortar)};
const vec3 F_PLINTH = ${linVec3(FACADE.plinth)};
const vec3 F_DOOR = ${linVec3(FACADE.door)};
vec3 sesjaFascia(float h) {
  ${FACADE.fascia.map((c, i) => `if (h < ${((i + 1) / FACADE.fascia.length).toFixed(3)}) return ${linVec3(c)};`).join('\n  ')}
  return F_DARK;
}
// Szyba okna: cell = los okna, t = 0 u dołu … 1 u góry, shade = 1 w cieniu wnęki (bez odbicia).
vec3 sesjaGlass(vec2 cell, float t, float shade) {
  float r = sesjaH21(cell);
  vec3 refl = mix(${linVec3(WINDOW.reflectLow)}, ${linVec3(WINDOW.reflectHigh)}, clamp(t * 0.9 + 0.3 * r - 0.05, 0.0, 1.0));
  sesjaEmit = refl * ${WINDOW.reflect.toFixed(3)} * (0.7 + 0.5 * sesjaH21(cell + 7.3)) * (1.0 - 0.75 * shade);
  if (sesjaH21(cell + 19.1) < ${WINDOW.litShare.toFixed(3)}) sesjaEmit += ${linVec3(WINDOW.lit)} * ${WINDOW.litStrength.toFixed(3)} * (0.7 + 0.3 * r) * (1.0 - 0.5 * shade);
  return ${linVec3(WINDOW.glass)};
}
// Okno w przęśle: x od osi przęsła, y od dołu otworu; hw, hh: pół szerokości i wysokość otworu.
// Zwraca true i kolor, gdy punkt leży w ramie, na parapecie albo na szybie.
bool sesjaWindow(float x, float y, float hw, float hh, vec2 cell, bool darkFrame, out vec3 col) {
  float ax = abs(x);
  if (y > -0.1 && y < 0.0 && ax < hw + 0.12) { col = F_TRIM * (y > -0.03 ? 0.78 : 1.0); return true; }   // parapet
  if (ax > hw || y < 0.0 || y > hh) return false;
  vec3 frame = darkFrame ? F_DARK : F_TRIM;
  float fr = 0.06;
  if (ax > hw - fr || y < fr || y > hh - fr) { col = frame; return true; }
  if (ax < 0.022 || abs(y - hh * 0.68) < 0.022) { col = frame * 0.92; return true; }                    // szprosy
  // cień wnęki: pasek pod nadprożem i przy jednej krawędzi
  float shade = max(1.0 - smoothstep(0.0, 0.14, hh - fr - y), 1.0 - smoothstep(0.0, 0.09, x + hw - fr));
  float blind = sesjaH21(cell + 3.7);
  if (blind < 0.16 && y > hh * (0.35 + 0.4 * sesjaH21(cell + 5.1))) { col = F_TRIM * (0.8 - 0.35 * shade); return true; }  // roleta
  col = sesjaGlass(cell, y / hh, shade);
  return true;
}
vec3 sesjaWall(vec3 base, float u, float v, float seed, bool brick, float mpp) {
  if (brick) {
    vec2 p = vec2(u / 0.26, v / 0.085); p.x += 0.5 * mod(floor(p.y), 2.0);
    float k = sesjaFade(mpp / 0.085);
    vec2 d = min(fract(p), 1.0 - fract(p)) * vec2(0.26, 0.085);
    float seam = (1.0 - smoothstep(0.004, 0.007 + mpp, min(d.x, d.y))) * (1.0 - smoothstep(0.012, 0.04, mpp));
    float tone = mix(0.5, sesjaH21(floor(p) + seed * 31.0), k);
    vec3 c = base * (0.74 + 0.5 * tone) * (0.92 + 0.14 * sesjaNoise(vec2(u, v) * 0.6 + seed * 9.0));
    return mix(c, F_MORTAR, max(0.8 * seam, 0.12 * smoothstep(0.012, 0.04, mpp)));
  }
  float stain = sesjaNoise(vec2(u * 2.2 + seed * 13.0, v * 0.22));
  return base * (0.93 + 0.08 * sesjaNoise(vec2(u, v) * 1.4 + seed * 17.0)) * (1.0 - 0.1 * smoothstep(0.55, 0.9, stain));
}
${GLSL_LANDMARKS}
vec3 sesjaFacade(vec3 base, vec4 b, vec3 k, vec3 wp) {
  float kind = k.x, seed = k.z; bool brick = k.y > 0.5;
  float mpp = max(length(fwidth(b.xy)), 1e-4);                          // przed rozgałęzieniami
  vec2 gx = dFdx(b.xy), gy = dFdy(b.xy);
  vec4 t = vTex;
  // teren: ściana poniżej poziomu parteru (od strony spadku) to cokół z ciosów, nie rozciągnięta fasada
  if (b.y < 0.0 && kind > 0.5 && (kind < 3.5 || (kind > 10.5 && kind < 11.5))) {
    float pj = 1.0 - smoothstep(0.008, 0.016 + mpp, abs(fract(b.x / 0.9 + 0.5 * floor(b.y / 0.45)) - 0.5) * 0.9);
    float pr = 1.0 - smoothstep(0.008, 0.016 + mpp, abs(fract(b.y / 0.45) - 0.5) * 0.45);
    return F_PLINTH * 0.9 * (0.88 + 0.14 * sesjaNoise(vec2(b.x * 3.0, b.y * 9.0))) * (1.0 - 0.22 * max(pj, pr) * sesjaFade(mpp * 4.0));
  }
  // fasada z atlasu: zastępuje rysunek shaderem; jasność budynku z jego losu
  if (t.x > 0.5 && uTexOn.x > 0.5) {
    // z bliska drobne ziarno tynku przykrywa rozmycie powiększonej tekstury
    float grain = (sesjaNoise(b.xy * 46.0) - 0.5) * sesjaFade(mpp / 0.012);
    return sesjaStrip(b, t, gx, gy) * (0.93 + 0.12 * seed) * (1.0 + 0.09 * grain);
  }
  if (t.x < -0.5) {
    if (t.x > -1.5) {
      if (uTexOn.y > 0.5) {
        // dachówka: rzędy poziomo (b.y rośnie w górę połaci), odcień budynku, gąsior na kalenicy
        float tm = ${TILING_M.dachowka.toFixed(2)};
        vec3 c = textureGrad(uTile, b.xy / tm, gx / tm, gy / tm).rgb * mix(vec3(1.0), base / T_TILE_AVG, 0.5);
        c *= 0.9 + 0.18 * sesjaNoise(wp.xz * 0.45 + seed * 5.0);
        return b.y > b.z - 0.22 ? c * 0.66 : c;
      }
    } else if (t.x > -2.5) {
      float tm = ${TILING_M.tynk.toFixed(2)};
      if (uTexOn.z > 0.5 && !brick) base *= textureGrad(uPlaster, b.xy / tm, gx / tm, gy / tm).rgb / T_PLASTER_AVG;
      if (t.y > 0.5) {
        // ściana boczna: sam tynk z zabrudzeniem przy ziemi i cokołem
        vec3 w = sesjaWall(base, b.x, b.y, seed, false, mpp);
        if (b.y > b.w + 0.01) return w;
        w *= 1.0 - 0.16 * (1.0 - smoothstep(0.3, 2.4, b.y));
        return b.y < 0.5 ? mix(w * 0.62, F_PLINTH, 0.35) * (b.y > 0.46 ? 0.8 : 1.0) : w;
      }
    } else if (uTexOn.w > 0.5) {
      float tm = ${TILING_M.mur.toFixed(2)};
      base = textureGrad(uBrick, b.xy / tm, gx / tm, gy / tm).rgb * (0.82 + 0.3 * seed);
      brick = false;
    }
  }
  if (kind > 3.5 && (kind < 10.5 || kind > 11.5)) return sesjaLandmark(base, b, k, wp, mpp);
  if (kind < 0.5) {
    // dach: pasy pokrycia i zacieki
    float row = 1.0 - smoothstep(0.02, 0.06, abs(fract((wp.x * 0.8 + wp.z * 0.6) / 0.9) - 0.5) * 0.9);
    return base * (0.9 + 0.14 * sesjaNoise(wp.xz * 0.7 + seed * 5.0)) * (1.0 - 0.12 * row);
  }
  float u = b.x, v = b.y, L = b.z, H = b.w;
  float gate = 0.0;
  if (kind > 10.5) sesjaFront(base, u, L, seed, kind, gate);            // pierzeja: jedna kamienica z długiej ściany
  vec3 wall = sesjaWall(base, u, v, seed, brick, mpp);
  if (v > H + 0.01) return wall;                                        // szczyt pod dachem spadzistym
  wall *= 1.0 - 0.14 * (1.0 - smoothstep(0.3, 2.2, v));                 // brud przy ziemi
  if (gate > 0.5) { vec3 gc; if (sesjaGate(u, v, L, wall, gc)) return gc; }
  // cokół
  if (v < 0.5) {
    float j = 1.0 - smoothstep(0.008, 0.016 + mpp, abs(fract(u / 0.9) - 0.5) * 0.9);
    return F_PLINTH * (brick ? 1.0 : 0.85) * (0.88 + 0.14 * sesjaNoise(vec2(u * 3.0, v * 9.0))) * (1.0 - 0.25 * j * sesjaFade(mpp * 4.0))
      * (v > 0.46 ? 0.7 : 1.0);
  }
  // gzyms wieńczący z cieniem pod spodem
  if (v > H - 0.34) return F_TRIM * (brick ? 0.82 : 0.95) * (v > H - 0.08 ? 0.8 : 1.0);
  if (v > H - 0.44) return wall * 0.6;
  float g0 = kind > 1.5 && kind < 2.5 ? 3.7 : 3.2;                      // wysokość parteru
  bool upper = H > g0 + 2.9;
  // gzyms nad parterem
  if (upper && v > g0 - 0.16 && v < g0) return F_TRIM * (brick ? 0.8 : 0.93) * (v < g0 - 0.12 ? 0.7 : 1.0);
  float nb = max(1.0, floor(L / 2.7 + 0.25));
  float bw = L / nb;
  if (bw < 1.9 || kind > 2.5) {
    // ściana gospodarcza albo za wąska: bez okien; brama w części szerokich ścian
    if (kind > 2.5 && L > 3.4 && v < 2.5 && sesjaH21(vec2(floor(L * 7.0), seed * 91.0)) < 0.45 && abs(u - L * 0.5) < 1.25) {
      if (abs(u - L * 0.5) > 1.17 || v > 2.42) return F_DARK;
      return vec3(0.33, 0.35, 0.36) * (0.85 + 0.15 * step(0.5, fract(v / 0.22)));
    }
    return wall;
  }
  float bi = floor(u / bw);
  float x = u - (bi + 0.5) * bw;
  vec3 col;
  if (v < g0) {
    if (kind > 1.5) {
      // witryna: filary między przęsłami, cokolik, szkło z ciemną ramą, szyld nad nią
      float hw = bw * 0.5 - 0.2;
      if (v > 2.95 && v < 3.5 && abs(x) < bw * 0.5 - 0.06) {
        vec3 f = sesjaFascia(sesjaH21(vec2(floor(bi * 0.5 + seed * 7.0), seed * 53.0)));
        return f * (v > 3.44 || v < 3.0 ? 0.6 : 1.0);
      }
      if (abs(x) < hw && v < 2.9) {
        bool door = sesjaH21(vec2(bi, seed * 71.0)) < 0.3;
        float sill = door ? 0.0 : 0.72;
        if (v < sill) return F_DARK * 1.6;
        if (abs(x) > hw - 0.07 || v > 2.83 || v < sill + 0.06) return F_DARK;
        if (door ? (abs(abs(x) - 0.48) < 0.03 || abs(v - 2.2) < 0.03) : abs(fract(x / 1.3 + 0.5) - 0.5) * 1.3 < 0.025) return F_DARK;
        float shade = 1.0 - smoothstep(0.0, 0.22, 2.83 - v);
        return sesjaGlass(vec2(bi, 101.0 + seed * 40.0), (v - sill) / 2.2, shade);
      }
      return wall;
    }
    // parter mieszkalny: drzwi w części przęseł, w pozostałych okno
    if (sesjaH21(vec2(bi, seed * 37.0)) < 0.2) {
      if (abs(x) < 0.62 && v < 2.5) {
        if (abs(x) > 0.52 || v > 2.4) return F_TRIM * 0.9;
        if (v > 2.05) return sesjaGlass(vec2(bi, 55.0), 0.8, 0.5);
        float panel = step(0.08, abs(fract(v / 0.68) - 0.5)) * step(0.1, abs(abs(x) - 0.26));
        return F_DOOR * (0.75 + 0.3 * panel) * (0.8 + 0.4 * sesjaH21(vec2(bi + 3.0, seed)));
      }
      return wall;
    }
    if (sesjaWindow(x, v - 1.15, 0.55, 1.45, vec2(bi, -1.0) + seed * 23.0, sesjaH21(vec2(seed, 9.0)) < 0.35, col)) return col;
    return wall;
  }
  // piętra
  float fl = floor((v - g0) / 3.0);
  float st = v - g0 - fl * 3.0;
  if (g0 + (fl + 1.0) * 3.0 > H - 0.2) return wall;                      // niepełna kondygnacja: attyka
  vec2 cell = vec2(bi, fl) + seed * 23.0;
  if (brick && st > 2.4 && st < 2.58 && abs(x) < 0.66) {
    // nadproże z cegieł na sztorc
    return mix(base * (0.62 + 0.25 * sesjaH21(vec2(floor(u / 0.085), fl))), F_MORTAR, 0.25 * step(0.86, fract(u / 0.085)) * sesjaFade(mpp / 0.085));
  }
  if (!brick && abs(x) < 0.68 && st > 0.8 && st < 2.55 && !(abs(x) < 0.55 && st > 0.95 && st < 2.4)) {
    if (sesjaH21(vec2(seed, 4.0)) < 0.6) return st < 0.95 ? F_TRIM * (st > 0.92 ? 0.78 : 1.0) : F_TRIM * 0.97;   // opaska wokół okna
  }
  if (sesjaWindow(x, st - 0.95, 0.55, 1.45, cell, sesjaH21(vec2(seed, 9.0)) < 0.35, col)) return col;
  return wall;
}
`;

function buildingMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.customProgramCacheKey = () => 'sesja-building';
  m.onBeforeCompile = (shader) => {
    shadeUniforms(shader);
    Object.assign(shader.uniforms, TEXTURES);
    shader.vertexShader = 'attribute vec4 aBld;\nattribute vec3 aBld2;\nattribute vec4 aTex;\nvarying vec4 vBld;\nvarying vec3 vBld2;\nvarying vec4 vTex;\nvarying vec3 vSesjaW;\n'
      + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvBld = aBld;\nvBld2 = aBld2;\nvTex = aTex;\nvSesjaW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    // cień z bryły cienia innych budynków: próbka 0,75 m przed ścianą (normalna z pochodnych położenia)
    shader.fragmentShader = GLSL_BUILDING + shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = sesjaFacade(diffuseColor.rgb, vBld, vBld2, vSesjaW);').replace(
      '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sesjaEmit;').replace(
      '#include <lights_fragment_end>', `#include <lights_fragment_end>
      vec3 sesjaWn = normalize(cross(dFdx(vSesjaW), dFdy(vSesjaW)));
      reflectedLight.directDiffuse *= sesjaSunAt(vSesjaW + vec3(sesjaWn.x, 0.0, sesjaWn.z) * 0.75);`);
    patchFog(shader);
  };
  return m;
}

// Stal: kolory wierzchołków; czworokąty balustrad (aPanel.z > 0) wycinane w pionowe pręty i dolną listwę.
// Z daleka pręty zlewają się w półprzezroczystą siatkę (alphaToCoverage), bez migotania.
const GLSL_PANEL = `
varying vec3 vPanel;
float sesjaPanel(vec3 p, float fw) {
  if (p.z <= 0.0) return 1.0;
  float pitch = ${RAILING.pitch.toFixed(3)}, hb = ${(RAILING.bar / 2).toFixed(4)};
  float f = abs(fract(p.x / pitch) - 0.5) * pitch;
  float bar = 1.0 - smoothstep(hb, hb + fw, f);
  float low = 1.0 - smoothstep(0.012, 0.012 + fw, abs(p.y - (p.z - 0.02)));
  float cover = 2.0 * hb / pitch;
  return max(mix(max(bar, low), cover, smoothstep(0.03, 0.09, fw)), 0.0);
}
`;
function steelMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, alphaToCoverage: true });
  m.customProgramCacheKey = () => 'sesja-steel';
  m.onBeforeCompile = (shader) => {
    patchShade(shader);
    shader.vertexShader = 'attribute vec3 aPanel;\nvarying vec3 vPanel;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvPanel = aPanel;');
    shader.fragmentShader = GLSL_PANEL + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float sesjaA = sesjaPanel(vPanel, max(fwidth(vPanel.x), 1e-4));
      if (sesjaA < 0.04) discard;
      diffuseColor.a *= sesjaA;`);
  };
  return m;
}
// Cień balustrady: te same pręty (trochę grubsze, żeby mapa cieni je złapała), nie pełna ściana.
function steelDepthMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.customProgramCacheKey = () => 'sesja-steel-depth';
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec3 aPanel;\nvarying vec3 vPanel;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvPanel = aPanel;');
    shader.fragmentShader = 'varying vec3 vPanel;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (vPanel.z > 0.0) {
        float sesjaF = abs(fract(vPanel.x / ${RAILING.pitch.toFixed(3)}) - 0.5) * ${RAILING.pitch.toFixed(3)};
        if (sesjaF > ${(RAILING.bar * 1.1).toFixed(4)} && abs(vPanel.y - (vPanel.z - 0.02)) > 0.02) discard;
      }`);
  };
  return m;
}

// Kamień, drewno, latarnie, ławki: Lambert z kolorami wierzchołków i cieniem budynków z mapy światła.
function shadedLambert(key) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.customProgramCacheKey = () => `sesja-${key}`;
  m.onBeforeCompile = patchShade;
  return m;
}

// Drzewa: gładkie normalne brył korony, plamy liści z szumu w świecie; pień nie bierze koloru instancji.
function treeMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.customProgramCacheKey = () => 'sesja-tree';
  m.onBeforeCompile = (shader) => {
    patchShade(shader);
    shader.vertexShader = 'attribute float aLeaf;\nvarying float vLeaf;\n' + shader.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
      vLeaf = aLeaf;
      #ifdef USE_INSTANCING_COLOR
        if (vLeaf < 0.5) vColor.rgb = color.rgb;
      #endif`);
    shader.fragmentShader = 'varying float vLeaf;\n' + GLSL_NOISE + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 lp = vSesjaW.xz * 2.6 + vSesjaW.y * vec2(1.7, -1.3);
        float clump = sesjaNoise(lp * 0.5);
        float leaf = sesjaNoise(lp * 3.0);
        float k = mix(1.0, 0.5 + 0.62 * clump + 0.4 * leaf, vLeaf);
        diffuseColor.rgb *= k;
        // przebłyski ochry na plamach liści
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.08, 0.55), vLeaf * smoothstep(0.62, 0.9, clump) * 0.6);
      }`);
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

// Uwaga: na mapie z terenem buildMapMeshes sadza obiekty na podłożu i podmienia map.objects na kopie
// z wysokością (y, sl, dn, base; patrz drape.js) — createWorld wywołane potem z tą samą mapą widzi je na miejscu.
const BENCH_DN = 0.6;   // m: o tyle bryły ławki w siatce sięgają pod jej poziom (ławka z mapy bywa na stoku do 28 %)
export function buildMapMeshes(map) {
  const T = terrainOf(map), hilly = !T.flat;
  const surfIndex = hilly ? createSurfaceIndex() : null;
  const zoneOf = makeZoneOf(map);
  const ids = map.zones.map((z) => z.id);
  const col = new Buf([['surf', 1], ['kind', 1]]);
  const grounds = {}, buildings = {}, details = {}, groups = {}, trees = {};
  const regions = zoneRegions(map);
  for (const id of ids) {
    grounds[id] = new Buf([['aKind', 3], ['normal', 3]]);
    // aTex: pasy atlasu fasad albo tekstura powtarzalna (facade-tex.js); 0 = rysunek shaderem
    buildings[id] = new Buf([['color', 3], ['aBld', 4], ['aBld2', 3], ['aTex', 4]]);
    details[id] = new Buf([['color', 3], ['aBld', 4], ['aBld2', 3], ['aTex', 4]]);
    // stal: aPanel = (m wzdłuż, m od góry, wysokość panelu balustrady); zwykła geometria ma 0
    groups[id] = { stone: new Buf([['color', 3]]), steel: new Buf([['color', 3], ['aPanel', 3]]), wood: new Buf([['color', 3]]) };
    trees[id] = [];
  }

  buildGround(map, T, zoneOf, grounds, col, makeSplitter(map, zoneOf, regions), surfIndex);
  // wysokość podłoża pod punktem: najwyższy trójkąt siatki (wierzch bloku nad jezdnią), poza siatką pole wysokości
  const groundY = hilly ? (x, z) => { const y = surfIndex.yAt(x, z); return Number.isFinite(y) ? y : T.heightAt(x, z); } : null;
  const roadY = hilly ? (x, z) => { const y = surfIndex.yAt(x, z, true); return Number.isFinite(y) ? y : T.heightAt(x, z); } : null;
  if (hilly) map.objects = map.objects.map((o) => drapeObject(o, groundY));
  buildBuildings(map, zoneOf, buildings, details, col, groundY);
  // latarnie stylizowane (style 1) i maszty flagowe (style 2) placu: geometria w siatce detali strefy
  const plainLamps = [];
  for (const l of map.lamps || []) {
    if (!l.style) { plainLamps.push(l); continue; }
    const y = hilly ? groundY(...l.p) : blockLevel(map, l.p);
    if (l.style === 2) addFlagpole(details[zoneOf(...l.p)], l.p, l.h, y);
    else addPeriodLamp(details[zoneOf(...l.p)], l.p, l.h, y);
  }
  const benches = { true: [], false: [] };
  for (const obj of map.objects) {
    if (MOVABLE.includes(obj.cls)) {
      if (obj.cls === 'bench') benches[!!obj.backrest].push(obj);
      continue;
    }
    drawObject(obj, groups[zoneOf(...obj.p)]);
    collideObject(obj, col);
  }
  for (const t of map.tracks || []) drawTrack(t, grounds[zoneOf(t.pts[0], t.pts[1])], groundY);

  // Mapa światła (cienie budynków, obiektów i drzew, odległość od krawężnika) i oznakowanie jezdni z niej.
  // dachy spadziste i wieże dokładają bryły cienia (pasy wokół kalenicy, słupy wież)
  // mapa światła liczy cienie na płasko: bryły obiektów na wysokości z pliku mapy (nad jezdnią)
  const flatShapes = hilly ? (o) => collisionShapesFor({ ...o, y: o.y0 ?? 0, sl: undefined, dn: 0, ys: undefined, base: undefined }) : collisionShapesFor;
  const lightmap = bakeLightmap({ ...map, buildings: [...map.buildings, ...shadowExtras(map)] }, sunDirection(), flatShapes);
  setHeightTexture(T.height);
  setEdge(map);
  const lightmapTexture = setLightmap(lightmap);
  const surf = map.ground.surface, sdata = map.surfaceData, mb = map.bounds;
  const surfaceAt = (x, z) => {
    const c = Math.floor((x - mb[0]) / surf.cell), r = Math.floor((z - mb[1]) / surf.cell);
    return !sdata || c < 0 || r < 0 || c >= surf.cols || r >= surf.rows ? -1 : sdata[r * surf.cols + c];
  };
  const marks = roadMarkings(map.ground, lightmap, surfaceAt, { jointQuad: CONCRETE.roadQuad, jointInset: CONCRETE.roadInset });
  // farba (aKind 3) i nacięcia dylatacyjne jezdni (aKind 4) leżą na tej samej wysokości i nigdy się nie nakładają
  for (const [kind, list] of [[3, marks.quads], [4, marks.joints]]) for (const q of list) {
    const cx = (q.pts[0][0] + q.pts[2][0]) / 2, cz = (q.pts[0][1] + q.pts[2][1]) / 2;
    const buf = grounds[zoneOf(cx, cz)];
    if (!hilly) {
      const v = q.pts.map(([x, z]) => [x, LOOK.paintY, z]);
      buf.quad(...v, UP, ...q.uv.map(([u, w]) => [kind, u, w, 0, 1, 0]));
      continue;
    }
    // teren: czworokąt dzielony na pola ≤ PAINT_STEP, każdy wierzchołek na jezdni
    const [p0, p1, p2, p3] = q.pts, [u0, u1, u2, u3] = q.uv;
    const n = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / PAINT_STEP)), m = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / PAINT_STEP));
    const mix = (a, b, c, d, s, t) => [0, 1].map((k) => (a[k] * (1 - s) + b[k] * s) * (1 - t) + (d[k] * (1 - s) + c[k] * s) * t);
    const vert = (s, t) => { const [x, z] = mix(p0, p1, p2, p3, s, t); return [x, roadY(x, z) + PAINT_LIFT, z]; };
    const attr = (s, t) => { const [u, w] = mix(u0, u1, u2, u3, s, t); return [kind, u, w, 0, 1, 0]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const s0 = i / n, s1 = (i + 1) / n, t0 = j / m, t1 = (j + 1) / m;
      buf.quad(vert(s0, t0), vert(s1, t0), vert(s1, t1), vert(s0, t1), UP, attr(s0, t0), attr(s1, t0), attr(s1, t1), attr(s0, t1));
    }
  }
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
  const lambert = shadedLambert('lambert');
  const bmat = buildingMaterial();
  const groupMats = { stone: lambert, steel: steelMaterial(), wood: shadedLambert('wood') };
  const steelDepth = steelDepthMaterial();
  const tmat = treeMaterial();
  const crownColors = TREE.crown.map((h) => new THREE.Color().setHex(h));
  for (const id of ids) {
    stats.zones[id] = { drawCalls: 0, triangles: 0, casters: 0 };
    zoneMeshes[id] = [];
    if (grounds[id].count) {
      const { tex, rect } = surfaceTexture(map, regions[id]);
      const mesh = new THREE.Mesh(grounds[id].geometry(), groundMaterial(tex, rect, cell, hilly ? 1 : 0));
      mesh.name = `${id}/podloze`;
      add(mesh, id, false);
    }
    if (buildings[id].count) {
      const mesh = new THREE.Mesh(buildings[id].geometry(), bmat);
      mesh.name = `${id}/budynki`;
      add(mesh, id, true);
    }
    if (details[id].count) {
      // detale budynków (pilastry, gzymsy, lukarny, latarnie placu): ten sam materiał, bez rzucania cienia
      const mesh = new THREE.Mesh(details[id].geometry(), bmat);
      mesh.name = `${id}/detale`;
      add(mesh, id, false);
    }
    for (const name of ['stone', 'steel', 'wood']) {
      if (!groups[id][name].count) continue;
      const mesh = new THREE.Mesh(groups[id][name].geometry(), groupMats[name]);
      mesh.name = `${id}/${name}`;
      if (name === 'steel') mesh.customDepthMaterial = steelDepth;
      add(mesh, id, GROUP_CASTS[name]);
    }
    if (trees[id].length) {
      const list = trees[id];
      const mesh = new THREE.InstancedMesh(treeGeometry(), tmat, list.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
      list.forEach((t, i) => {
        const hsh = fnv1a(`tree:${t.p[0]}:${t.p[1]}`);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (hsh % 628) / 100);
        m4.compose(new THREE.Vector3(t.p[0], hilly ? groundY(...t.p) - 0.1 : 0, t.p[1]), q, new THREE.Vector3(t.crownR, t.h, t.crownR));
        mesh.setMatrixAt(i, m4);
        // korona: ciepła zieleń … ochra (los na drzewo) i jasność
        const k = 0.85 + 0.3 * ((hsh >>> 10) % 1000) / 1000;
        mesh.setColorAt(i, c.copy(crownColors[(hsh >>> 4) % crownColors.length]).multiplyScalar(k));
      });
      mesh.computeBoundingSphere();
      mesh.name = `${id}/drzewa`;
      // cień drzew jest w mapie światła (miękka plama korony), więc drzewa nie idą do mapy cieni
      add(mesh, id, false);
    }
  }

  // wspólne: latarnie i ławki
  if (plainLamps.length) {
    const mesh = new THREE.InstancedMesh(lampGeometry(), lambert, plainLamps.length);
    const m4 = new THREE.Matrix4();
    plainLamps.forEach((l, i) => mesh.setMatrixAt(i, m4.makeScale(1, l.h, 1).setPosition(l.p[0], hilly ? groundY(...l.p) - 0.05 : 0, l.p[1])));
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
    const mesh = new THREE.InstancedMesh(benchGeometry(backrest, hilly ? BENCH_DN : 0), lambert, list.length);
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
  return { group, collision, stats, updateVisibility, setObjectTransform, setObjectTint, lightmap, lightmapTexture, markings: marks, terrain: T, groundY };
}
