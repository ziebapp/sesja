// Siatki mapy do rysowania i geometria kolizyjna. Siatki są dzielone na strefy (łącznik należy do strefy `from`):
// na strefę podłoże, budynki, mała architektura w trzech grupach (kamień, stal, drewno) i drzewa;
// wspólne dla mapy latarnie i ławki (obiekty ruchome, InstancedMesh).
import * as THREE from 'three';
import { collisionShapesFor, kerbObjects, kerbTopLine, ringCumLen, MOVABLE, BRIDGE, bridgeWalk } from './furniture.js';
import { terrainOf, createSurfaceIndex, deckPoints, flattenSlivers } from './terrain.js';
import { drapeObject, buildingBase, doorOnStairs } from './drape.js';
import { improveTriangulation } from './tri-mesh.js';
import { zoneVisibility, distToRect, pointInPoly } from './zones.js';
import { TREE_TRUNK, LAMP_R } from './world.js';
import { Surface } from '../vehicles/params.js';
import { fnv1a } from '../core/rng.js';
import {
  SURFACE_COLORS, CONCRETE, WINDOW, FACADE, TREE, RAILING, PAINT, KERB, hexToRgb, srgbToLinear, glslVec3, sunDirection,
  ASPHALT, PAVING, WATER_LOOK, SHORE_LOOK,
} from '../scene/palette.js';
import { SHORE, BLV, detailOf } from './shore.js';
import { bakeLightmap, LM } from '../scene/lightmap.js';
import { roadMarkings } from '../scene/markings.js';
import { gridAngle } from '../scene/joints.js';
import { GLSL_SHADE, shadeUniforms, patchShade, patchFog, setLightmap, setHeightTexture, setEdge } from '../scene/sun-shade.js';
import {
  LANDMARKS, KIND as LM_KIND, LOOK as LM_LOOK, GLSL_LANDMARKS, roofFrame, addPitchedRoof, addGables, addDormers, shadowExtras, roofPlanes, roofHeight, addRoofSurface, addRoofWalls, convexParts,
  addPeriodLamp, addFlagpole, pointInRing, lmLathe,
} from './landmarks.js';
import { TEX, TILING_M, facadeFamily, planWalls, familyColor, startOf, stripAttr, graffitiWalls } from './facade-tex.js';
import { ATLAS } from './facade-atlas.js';
import { TEXTURES } from '../scene/textures.js';
// wygląd z fotografii właściciela: stadion, trybuny, murek z kamienia polnego, ławka z żeliwnymi bokami
import { GLSL_STADIUM, STADIUM, stadiumGround, stadiumGoals, drawTerrace } from './stadium.js';
import { drawFieldstoneLedge } from './object-looks.js';
import { benchBackQuads, benchTexturePixels } from './bench-look.js';
import { TERRACE } from './furniture.js';
import { drawPipe, drawTennisWall, drawBench90 } from './ramp-look.js';   // [rampy] stara rampa stadionu, ścianka tenisowa, ławka z lat 90.
// [miejsca] park przy ratuszu, skrzyżowania, most: instancje, farba, nawierzchnie
import { treeInstances, crownBlobs, blobGeometry, dressPlan, placesStatic, placesMeshes, RAIL_LOOKS, PLACE_LOOK } from './places.js';
import { GLSL_PLACES_GROUND } from './places-glsl.js';

const EPS = 1e-9;
const RIBBON_LIFT = 0.012;                   // m: wstęgi bulwaru nad podłożem
const PAINT_STEP = 5, PAINT_LIFT = 0.012;   // teren: pole farby i jej wysokość nad jezdnią
const DROP = { run: 0.6 };                    // klin obniżenia 1:5 wsunięty w jezdnię
// atrybut `kind` geometrii kolizyjnej; UNDER: spód pomostu — zasłania od dołu, nigdy nie jest podłożem
const KIND = { GROUND: 0, BUILDING: 1, OBJECT: 2, UNDER: 3 };
const SURF_RASTER = 255;                      // atrybut `surf`: nawierzchnia z rastra
const STAIRS = { rise: 0.15, tread: 0.32, handrailInset: 0.2, handrail: 0.90 };
const PLANTER = { w: 1.2, h: 0.5, roundR: 1.0 };
const LOOK = {
  lowRail: 0.6, roundSegs: 6, chimneySegs: 10, postR: 0.04, canopyPostR: 0.12, beam: 0.05, fencePost: 2.5, fenceBars: [0.12, 0.55, 0.95],
  canopyRoof: 0.12, gauge: 1.435, railStrip: 0.07, trackY: 0.02, coping: 0.02,
  paintY: 0.002,                 // farba tuż nad jezdnią; głębię przesuwa shader (bez migotania)
  panelGap: 0.06, handrailGap: 0.14,   // m: prześwit pod prętami balustrady
  // pomosty: kolory balustrady mostu drogowego (górna rura, pręty) i pasa dźwigara to parametry wyglądu
  bridge: { rail: 0xf2f2ee, bars: 0x2f5fa8, girder: 0x2f5fa8, concrete: 0xb4b0a6, under: 0x6f6c66, asphalt: 0x565759, walk: 0xa9a59c,
    wood: 0x7a5636, woodRail: 0x6e3b2a, postEvery: 12.5, pierMin: 18, pierW: 1.3, abut: 1.0, girderH: 0.28,
    cobbles: 0x837c74, sett: 0x858587, pavers: 0xa8a6a1, ballast: 0x6d675e, steel: 0x4a4e52, bigLen: 30 },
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
// open: bez dolnej ściany (niska poręcz: spodu rury 5 cm na wysokości kolan nie widać z żadnej kamery).
function addBeam(buf, a, b, size, col, open = false) {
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
    if (open && i === 2) continue;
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

// ground (tylko pomost): bufor podłoża strefy — wierzch pomostu rysuje shader nawierzchni (aKind 14), nie płaski kolor;
// walkSurf: nawierzchnia chodników pomostu (z dojazdu).
function drawObject(obj, G, ground = null, walkSurf = Surface.PAVERS) {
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
      addBeam(G.steel, f.pt(0, obj.h, z0), f.pt(0, obj.h, z1), b, COL.rail, obj.h <= LOOK.lowRail);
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
    case 'bridge': {
      // płyta (wierzch w kolorze nawierzchni, boki betonowe z pasem dźwigara), spód, chodniki, balustrady,
      // filar w nurcie i przyczółki. Kolizja: wierzchy i balustrady (collisionShapesFor).
      const B = LOOK.bridge, L = obj.len / 2, W = obj.w / 2, t = obj.t || 0.3, wood = obj.surf === Surface.OSB;
      // niebieski dźwigar i biało-niebieska balustrada to most główny (długi, drogowy); mostki nad ciekami są betonowe
      // z ciemną stalową balustradą, most kolejowy ma stalowe boki i tłuczeń
      const big = obj.kind === 'road' && obj.len >= B.bigLen;
      const top = wood ? B.wood : obj.kind === 'rail' ? B.ballast : obj.kind !== 'road' ? B.walk : obj.surf === Surface.COBBLES ? B.cobbles : obj.surf === Surface.SETT ? B.sett : obj.surf === Surface.PAVERS ? B.pavers : B.asphalt;
      const cTop = hex(top), cSide = hex(wood ? B.wood : obj.kind === 'rail' ? B.steel : B.concrete), cUnder = hex(B.under);
      const walk = bridgeWalk(obj), up = walk > 0 ? BRIDGE.kerb : 0;
      const deck = shapes[0].corners;
      // wierzch w shaderze podłoża: pomosty z nawierzchnią uliczną (asfalt, płyty, kostka); deski, tłuczeń i reszta płaskim kolorem
      const shaded = ground && !wood && obj.kind !== 'rail' && [Surface.ASPHALT, Surface.SLABS, Surface.PAVERS, Surface.SETT, Surface.COBBLES].includes(obj.surf ?? Surface.SLABS);
      const deckAng = Math.PI / 2 - (obj.rot || 0);     // kąt osi pomostu jak w polu kierunków: atan2(dz, dx)
      const onGround = (k, surf) => ground.quad(k[0], k[1], k[2], k[3], UP, [14, surf, deckAng, 0, 1, 0]);
      if (shaded) onGround(deck, obj.surf ?? Surface.SLABS); else G.stone.quad(deck[0], deck[1], deck[2], deck[3], UP, cTop);
      const low = (p) => [p[0], p[1] - t, p[2]];
      G.stone.quad(low(deck[0]), low(deck[1]), low(deck[2]), low(deck[3]), [0, -1, 0], cUnder);
      for (const [a, b, n] of [[deck[1], deck[2], [1, 0]], [deck[3], deck[0], [-1, 0]]]) {
        const out = [Math.cos(obj.rot || 0) * n[0], 0, -Math.sin(obj.rot || 0) * n[0]];
        G.stone.quad(a, b, low(b), low(a), out, big ? hex(B.girder) : cSide);
      }
      // czoła płyty (próg dojazdu nie odsłania tego, co pod mostem)
      for (const [a, b, sg] of [[deck[0], deck[1], -1], [deck[2], deck[3], 1]]) G.stone.quad(a, b, low(b), low(a), [Math.sin(obj.rot || 0) * sg, 0, Math.cos(obj.rot || 0) * sg], cTop);
      for (const sh of shapes.slice(1)) {
        if (sh.kind !== 'ramp') continue;
        const k = sh.corners, inner = Math.abs(f.pt(0, 0, 0)[0] - (k[0][0] + k[3][0]) / 2) + Math.abs(f.pt(0, 0, 0)[2] - (k[0][2] + k[3][2]) / 2)
          < Math.abs(f.pt(0, 0, 0)[0] - (k[1][0] + k[2][0]) / 2) + Math.abs(f.pt(0, 0, 0)[2] - (k[1][2] + k[2][2]) / 2) ? [k[3], k[0]] : [k[1], k[2]];
        if (shaded) onGround(k, walkSurf); else G.stone.quad(k[0], k[1], k[2], k[3], UP, hex(B.walk));
        const dn2 = (q) => [q[0], q[1] - BRIDGE.kerb, q[2]];
        G.stone.quad(inner[0], inner[1], dn2(inner[1]), dn2(inner[0]), [obj.p[0] - inner[0][0], 0, obj.p[1] - inner[0][2]], hex(B.concrete));
      }
      if (obj.kind !== 'rail') {
        const x = W - BRIDGE.railIn, h = BRIDGE.rail + up, road = obj.kind === 'road';
        const cRail = wood ? hex(B.woodRail) : big ? hex(B.rail) : COL.rail, cBars = wood ? hex(B.woodRail) : big ? hex(B.bars) : COL.rail;
        const n = Math.max(1, Math.round(obj.len / B.postEvery));
        for (const sd of [-1, 1]) {
          addBeam(G.steel, f.pt(sd * x, h, -L), f.pt(sd * x, h, L), wood ? 0.1 : 0.06, cRail);
          addPanel(G.steel, f.pt(sd * x, h, -L), f.pt(sd * x, h, L), BRIDGE.rail - LOOK.panelGap, obj.len, cBars);
          for (let i = 0; i <= n; i++) addPost(G.steel, f.pt(sd * x, up, -L + obj.len * i / n), BRIDGE.rail, wood ? 0.07 : 0.045, cRail);
        }
      }
      // filar: jeden masywny w połowie długiego mostu; długa kładka stoi na dwóch
      const bed = (obj.lvl ?? 0) - 0.6, cPier = hex(wood ? B.wood : B.concrete);
      for (const box of bridgePiers(obj, f)) {
        if (!box.wall) { addBox(G.stone, box, cPier); continue; }
        drawWallPier(G.stone, obj, f, box);
      }
      for (const sd of [-1, 1]) {
        const lz = sd * (L - B.abut / 2), topY = f.pt(0, -t, lz)[1], c = f.pt(0, 0, lz);
        addBox(G.stone, { cx: c[0], cy: (topY + bed) / 2, cz: c[2], sx: obj.w, sy: topY - bed, sz: B.abut, rot: obj.rot || 0 }, obj.kind === 'road' && !wood ? hex(PIER.color) : cPier);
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
function addPanel(buf, a, b, drop, run, color = COL.rail) {
  if (!(drop > 0.1)) return;
  const a0 = [a[0], a[1] - drop, a[2]], b0 = [b[0], b[1] - drop, b[2]];
  const n = [b[2] - a[2], 0, -(b[0] - a[0])];
  const v = (u, t) => [...color, u, t, drop];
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

// Filary pomostu w nurcie (bryły od dna do spodu płyty): rysowane i w kolizji — foil opływa filar, nie przenika go.
// Most drogowy stoi na filarze-ścianie z szarego betonu: trzon dużo węższy od pomostu (PIER.wall jego szerokości) z ostrogami od strony
// nurtu, na nim szerszy oczep. Kolizja: jedna bryła trzonu z ostrogami (`wall`), oczep jest wysoko nad taflą.
export const PIER = { wall: 0.36, thick: 0.9, nose: 0.8, capH: 0.65, capT: 1.5, capIn: 0.9, wet: 0.7, color: 0x858a8c, cap: 0x777c7e, stain: 0x5c6263 };
// Połowa długości trzonu filara mostu drogowego w poprzek pomostu (z ostrogami).
export const pierHalf = (obj) => obj.w * PIER.wall / 2 + PIER.nose;
function bridgePiers(obj, f) {
  const B = LOOK.bridge, t = obj.t || 0.3, bed = (obj.lvl ?? 0) - 0.6;
  const at = obj.len >= 2 * B.pierMin && obj.kind !== 'road' ? [-obj.len / 6, obj.len / 6] : obj.len >= B.pierMin ? [0] : [];
  return at.map((lz) => {
    const topY = f.pt(0, -t, lz)[1], c = f.pt(0, 0, lz);
    if (obj.kind === 'road') return { cx: c[0], cy: (topY + bed) / 2, cz: c[2], sx: 2 * pierHalf(obj), sy: topY - bed, sz: PIER.thick, rot: obj.rot || 0, wall: true, lz };
    return { cx: c[0], cy: (topY + bed) / 2, cz: c[2], sx: obj.w * 0.7, sy: topY - bed, sz: 0.4, rot: obj.rot || 0 };
  });
}
// Filar-ściana: trzon z trójkątnymi ostrogami (ciemniejszy pas przy wodzie), oczep pod płytą.
function drawWallPier(buf, obj, f, box) {
  const lz = box.lz, half = box.sx / 2, body = half - PIER.nose, th = PIER.thick / 2;
  const top = box.cy + box.sy / 2, bot = box.cy - box.sy / 2, lvl = obj.lvl ?? bot;
  const capH = Math.min(PIER.capH, Math.max(0, (top - lvl) / 4)), yCap = top - capH;
  const at = (lx, y, dz) => { const p = f.pt(lx, 0, lz + dz); return [p[0], y, p[2]]; };
  // obrys trzonu w planie: sześciokąt (prostokąt z ostrogami)
  const ring = [[-body, -th], [body, -th], [half, 0], [body, th], [-body, th], [-half, 0]];
  const wet = Math.min(yCap, lvl + PIER.wet);
  for (const [ya, yb, colr] of [[bot, wet, hex(PIER.stain)], [wet, yCap, hex(PIER.color)]]) {
    if (!(yb > ya)) continue;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], m = at((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2), c = at(0, 0, 0);
      buf.quad(at(a[0], ya, a[1]), at(b[0], ya, b[1]), at(b[0], yb, b[1]), at(a[0], yb, a[1]), [m[0] - c[0], 0, m[2] - c[2]], colr);
    }
  }
  if (capH > 0.05) {
    const c = f.pt(0, 0, lz);
    addBox(buf, { cx: c[0], cy: yCap + capH / 2, cz: c[2], sx: obj.w - 2 * PIER.capIn, sy: capH, sz: PIER.capT, rot: obj.rot || 0 }, hex(PIER.cap));
    // spód oczepu wystającego poza trzon
    const x = obj.w / 2 - PIER.capIn, z = PIER.capT / 2;
    buf.quad(at(-x, yCap, -z), at(x, yCap, -z), at(x, yCap, z), at(-x, yCap, z), [0, -1, 0], darken(hex(PIER.cap), 0.7));
  }
}

// Nawierzchnia chodników mostu drogowego: ta, która leży na chodniku dojazdu tuż za końcem pomostu (płyty, kostka);
// gdy dojazd jej nie ma, kostka betonowa.
function deckWalkSurface(obj, surfaceAt) {
  const walk = bridgeWalk(obj);
  if (!(walk > 0)) return Surface.PAVERS;
  const ux = Math.sin(obj.rot || 0), uz = Math.cos(obj.rot || 0), votes = new Map();
  for (const sgn of [-1, 1]) for (const sd of [-1, 1]) for (const d of [1.5, 2.5, 3.5]) {
    const s = sgn * (obj.len / 2 + d), t = sd * (obj.w / 2 - walk / 2);
    const v = surfaceAt(obj.p[0] + ux * s + uz * t, obj.p[1] + uz * s - ux * t);
    if (v === Surface.SLABS || v === Surface.PAVERS || v === Surface.SETT || v === Surface.YARD) votes.set(v, (votes.get(v) || 0) + 1);
  }
  let best = Surface.PAVERS, n = 0;
  for (const [v, c] of [...votes].sort((a, b) => a[0] - b[0])) if (c > n) { best = v; n = c; }
  return best;
}

// Koniec chodnika mostu drogowego naprzeciw jezdni dojazdu (pomost to prostokąt, ulica dochodzi do niego lekko z boku
// albo łukiem): czoło chodnika wysokości krawężnika stałoby w poprzek jezdni i zatrzymywało jadącego. Tam, gdzie
// podłoże tuż za końcem pomostu leży niżej niż wierzch chodnika, powstaje klin 1:DECK_RAMP.slope z chodnika na jezdnię.
// Liczy się też wąski kawałek (most główny: 0,4 m czoła w jezdni po jednej stronie każdego końca), więc próbki co 0,1 m.
export const DECK_RAMP = { slope: 5, min: 0.05, step: 0.1, probe: 0.3 };
export function deckEndRampSpans(obj, groundY) {
  const walk = bridgeWalk(obj), out = [];
  if (!(walk > 0)) return out;
  const f = frame(obj), L = obj.len / 2, W = obj.w / 2;
  for (const sgn of [-1, 1]) for (const sd of [-1, 1]) {
    const n = Math.round(walk / DECK_RAMP.step);
    let run = null;
    for (let i = 0; i <= n; i++) {
      const lx = sd * (W - walk + walk * i / n);
      const top = f.pt(lx, BRIDGE.kerb, sgn * L), q = f.pt(lx, 0, sgn * (L + DECK_RAMP.probe));
      const low = i < n && top[1] - groundY(q[0], q[2]) > DECK_RAMP.min;
      if (low) { run ??= { sgn, sd, a: lx, b: lx }; run.b = lx; } else if (run) { out.push(run); run = null; }
    }
    if (run) out.push(run);
  }
  return out;
}
function deckEndRamps(map, groundY, roadY, grounds, zoneOf, col) {
  for (const obj of map.bridges || []) {
    const f = frame(obj), L = obj.len / 2;
    for (const sp of deckEndRampSpans(obj, groundY)) {
      const a = Math.min(sp.a, sp.b) - DECK_RAMP.step / 2, b = Math.max(sp.a, sp.b) + DECK_RAMP.step / 2;
      const len = BRIDGE.kerb * DECK_RAMP.slope + 0.1;
      const ta = f.pt(a, BRIDGE.kerb, sp.sgn * L), tb = f.pt(b, BRIDGE.kerb, sp.sgn * L);
      const fa = f.pt(a, 0, sp.sgn * (L + len)), fb = f.pt(b, 0, sp.sgn * (L + len));
      // stopa klina na podłożu (albo tuż pod nim), ale nie wyżej niż wierzch chodnika
      for (const [foot, top] of [[fa, ta], [fb, tb]]) foot[1] = Math.min(top[1], groundY(foot[0], foot[2])) - SINK.wedge;
      const buf = grounds[zoneOf((ta[0] + tb[0]) / 2, (ta[2] + tb[2]) / 2)];
      const attr = [14, Surface.PAVERS, Math.PI / 2 - (obj.rot || 0), 0, 1, 0];
      buf.quad(ta, tb, fb, fa, UP, attr);
      col.quad(ta, tb, fb, fa, UP, [Surface.PAVERS, KIND.GROUND]);
      // boki klina (rysowanie): trójkąt od wierzchu chodnika do podłoża
      for (const [top, foot] of [[ta, fa], [tb, fb]]) {
        const base = [top[0], Math.min(top[1], groundY(top[0], top[2])) - SINK.wedge, top[2]];
        buf.tri(top, base, foot, null, [1, 0.5, 1, 0, 1, 0], [1, 0.5, 0, 0, 1, 0], [1, 0.5, 0, 0, 1, 0]);
        buf.tri(top, foot, base, null, [1, 0.5, 1, 0, 1, 0], [1, 0.5, 0, 0, 1, 0], [1, 0.5, 0, 0, 1, 0]);
      }
    }
  }
}

// --- kolizja obiektów ----------------------------------------------------------------------

function collideObject(obj, col) {
  const shapes = collisionShapesFor(obj);
  if (obj.cls === 'bridge') {
    // pomost: wierzchy z własną nawierzchnią, spód płyty i balustrady; bez ścian do ziemi
    for (const s of shapes) {
      if (s.kind === 'box') { addBox(col, s, [SURF_RASTER, KIND.OBJECT]); continue; }
      // wierzch pomostu to podłoże (start, powrót po glebie i sondy podłoża widzą most, nie dno pod nim)
      const k = s.corners, t = obj.t || 0.3, at = [s.surface, KIND.GROUND];
      col.quad(k[0], k[1], k[2], k[3], UP, at);
      // spód płyty: sufit dla tego, co pod mostem (prześwit dla foila, kamera); sondy podłoża go pomijają (world.js)
      if (s === shapes[0]) col.quad([k[0][0], k[0][1] - t, k[0][2]], [k[1][0], k[1][1] - t, k[1][2]], [k[2][0], k[2][1] - t, k[2][2]], [k[3][0], k[3][1] - t, k[3][2]], [0, -1, 0], [SURF_RASTER, KIND.UNDER]);
      for (let i = 0; i < 4; i++) { const a = k[i], b = k[(i + 1) % 4]; col.quad(a, b, [b[0], b[1] - t, b[2]], [a[0], a[1] - t, a[2]], [(a[0] + b[0]) / 2 - obj.p[0], 0, (a[2] + b[2]) / 2 - obj.p[1]], [SURF_RASTER, KIND.OBJECT]); }
    }
    for (const box of bridgePiers(obj, frame(obj))) addBox(col, box, [SURF_RASTER, KIND.OBJECT]);
    return;
  }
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

// Wstęgi bulwaru: wiersze punktów w poprzek osi, [{ kind, rows: [[[x, z, m wzdłuż osi, m od osi]…]…] }].
function ribbonRows(map) {
  const out = [];
  for (const rb of map.ground.ribbons || []) {
    const p = rb.pts, n = p.length / 2, cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]));
    const across = rb.w > 3 ? [-rb.w / 2, 0, rb.w / 2] : [-rb.w / 2, rb.w / 2], rows = [];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 2, b = Math.min(n - 1, i + 1) * 2, l = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1]) || 1;
      const tx = (p[b] - p[a]) / l, tz = (p[b + 1] - p[a + 1]) / l;
      rows.push(across.map((t) => [p[i * 2] - tz * t, p[i * 2 + 1] + tx * t, cum[i], t]));
    }
    out.push({ kind: 5 + rb.pattern, rows });
  }
  return out;
}

// Teren: wierzchołki na koronie skarpy — punkty SHOULDER.at m od linii brzegowej, nie gęściej niż co SHOULDER.step.
// Siatka przy wodzie jest rzadka; bez nich trójkąt od linii brzegowej w głąb lądu ścinałby koronę skarpy
// i ścieżka przy wodzie leżałaby niżej niż w polu wysokości.
const SHOULDER = { at: 1.9, band: 0.3, step: 8 };
function shoulderPoints(map) {
  const D = detailOf(map);
  if (D.none) return [];
  const { x0, z0, cols, rows, cell } = D.header, st = Math.max(1, Math.round(1 / cell)), out = [], grid = new Map();
  const key = (x, z) => Math.floor(x / SHOULDER.step) * 65536 + Math.floor(z / SHOULDER.step);
  for (let j = 0; j < rows; j += st) for (let i = 0; i < cols; i += st) {
    const x = x0 + i * cell, z = z0 + j * cell;
    if (Math.abs(D.shoreAt(x, z) - SHOULDER.at) > SHOULDER.band) continue;
    let free = true;
    for (let a = -1; a <= 1 && free; a++) for (let b = -1; b <= 1 && free; b++) for (const q of grid.get(key(x + a * SHOULDER.step, z + b * SHOULDER.step)) || []) if (Math.hypot(q[0] - x, q[1] - z) < SHOULDER.step) { free = false; break; }
    if (!free) continue;
    const k = key(x, z);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, z]); out.push([x, z]);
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
const DECK = { lip: 0.012, inside: 1.0, approach: 4, side: 1, step: 3 };   // m: dojazd do pomostu (patrz buildGround)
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
    // woda (dno): brzeg jest stromy naprawdę, a poprawka drzazg podnosiłaby wierzchołki linii brzegowej razem z dnem
    // po drugiej stronie. Mapa z polem brzegu: wierzchołki pasa brzegu trzyma profil skarpy (terrain.js), więc
    // drzazgi na suchej skarpie dostają poprawki jak wszędzie (inaczej stoją na zjeździe do wody jak mur).
    const Dsh = detailOf(map), MB = map.bounds;
    const bankAt = Dsh.none ? wetAt : (x, z) => x < MB[0] || z < MB[1] || x >= MB[2] || z >= MB[3] || Dsh.shoreAt(x, z) < 0;
    flattenSlivers(T, plan, bankAt);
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
  // dojazdy do pomostów: podłoże od DECK.inside przed końcem pomostu do DECK.approach za nim leży DECK.lip pod
  // wierzchem pomostu (wjazd bez progu); rzędy wierzchołków na linii końca i na końcu dojazdu
  const deckPts = [];
  if (hilly) {
    T.plateaus.length = 0;
    for (const b of map.bridges || []) {
      const ux = Math.sin(b.rot || 0), uz = Math.cos(b.rot || 0), hw = b.w / 2 + DECK.side, slope = b.sl ? b.sl[1] : 0;
      for (const sgn of [-1, 1]) {
        const y = b.y + sgn * slope * b.len / 2 - DECK.lip - (b.up ? b.up[sgn < 0 ? 0 : 1] : 0);
        const sm = b.len / 2 + (DECK.approach - DECK.inside) / 2;
        T.plateaus.push({ cx: b.p[0], cz: b.p[1], ux: ux * sgn, uz: uz * sgn, s0: b.len / 2 - DECK.inside, s1: b.len / 2 + DECK.approach, hw, y, edge: b.len / 2, k: slope * sgn,
          mx: b.p[0] + ux * sgn * sm, mz: b.p[1] + uz * sgn * sm, rad: Math.hypot((DECK.approach + DECK.inside) / 2, hw) });
        const n = Math.max(1, Math.ceil(2 * hw / DECK.step));
        // rząd pod pomostem (podłoże opada dopiero za nim, schowane pod płytą) i rząd na końcu dojazdu
        // (pochylona płyta: jeszcze rząd na samej linii końca, tam podłoże załamuje się z pochyłego na poziome)
        const rowsAt = [b.len / 2 - DECK.inside + 0.05, ...(Math.abs(slope) > 0.005 ? [b.len / 2 + 0.03] : []), b.len / 2 + DECK.approach - 0.05];
        for (const sd of rowsAt) for (let q = 0; q <= n; q++) {
          const t = -hw + 0.05 + (2 * hw - 0.1) * q / n;
          deckPts.push([b.p[0] + sgn * ux * sd - uz * t, b.p[1] + sgn * uz * sd + ux * t]);
        }
      }
    }
  }
  const steiner = hilly ? steinerPoints(map, GRID.step, GRID.clear, [...walls, ...waterPoints(T)], [...deckPoints(T.height, T.water), ...deckPts, ...ribbonRows(map).flatMap((rb) => rb.rows.flat().map((q) => [q[0], q[1]])), ...shoulderPoints(map)]) : null;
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
  if (hilly && T.water && T.water.level && surf) {
    // Mapa z polem brzegu: tafla to duże prostokąty nad wodą z zapasem; linię brzegową wycina shader z pola
    // odległości (gładka krzywa), więc tafla nie musi trzymać się oczek siatki. Bloki BLOCK × BLOCK oczek o jednym
    // poziomie łączą się w prostokąty; blok z dwoma poziomami (stopień kaskady) idzie oczkami.
    const H = T.height, { cols, rows, cell, x0, z0 } = H, W = T.water, LV = W.level, BLOCK = 4;
    const emit = (xa, za, xb, zb, y) => {
      for (const [id, q] of split([[xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb]])) for (let k = 1; k + 1 < q.length; k++) grounds[id].tri(q[0], q[k], q[k + 1], UP, WATER_ATTR);
    };
    const cw = cols - 1, ch = rows - 1, own = new Float32Array(cw * ch).fill(NaN), level = new Float32Array(cw * ch).fill(NaN);
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      let y = -Infinity;
      for (const k of [j * cols + i, j * cols + i + 1, (j + 1) * cols + i, (j + 1) * cols + i + 1]) if (W[k] && LV[k] > y) y = LV[k];
      if (y > -Infinity) own[j * cw + i] = y;
    }
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      let y = own[j * cw + i];
      if (y !== y) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= cw || jj >= ch) continue;
        const v = own[jj * cw + ii];
        if (v === v && !(v <= y)) y = v;
      }
      level[j * cw + i] = y;
    }
    // kaskada cieku: oczko, którego węzły mają różne poziomy, to pochyły czworokąt o poziomach z węzłów — tafla
    // schodzi po cieku w sposób ciągły, bez stopni na oczkach siatki (te same poziomy węzłów trzyma linia
    // brzegowa siatki podłoża: T.waterFill)
    const casc = new Uint8Array(cw * ch);
    {
      const LF = T.waterFill;
      if (LF) for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const y = level[j * cw + i];
        if (y !== y) continue;
        const c = [LF[j * cols + i], LF[j * cols + i + 1], LF[(j + 1) * cols + i + 1], LF[(j + 1) * cols + i]].map((v) => (v === v ? v : y));
        if (c[0] === y && c[1] === y && c[2] === y && c[3] === y) continue;
        level[j * cw + i] = NaN; casc[j * cw + i] = 1;
        const xa = x0 + i * cell, xb = xa + cell, za = z0 + j * cell, zb = za + cell;
        for (const [id, q] of split([[xa, c[0], za], [xb, c[1], za], [xb, c[2], zb], [xa, c[3], zb]])) for (let k = 1; k + 1 < q.length; k++) grounds[id].tri(q[0], q[k], q[k + 1], UP, WATER_ATTR);
      }
    }
    const bw = Math.ceil(cw / BLOCK), bh = Math.ceil(ch / BLOCK), blk = new Float32Array(bw * bh).fill(NaN);
    const rest = new Float32Array(cw * ch).fill(NaN);
    for (let bj = 0; bj < bh; bj++) for (let bi = 0; bi < bw; bi++) {
      let y = NaN, mixed = false;
      for (let j = bj * BLOCK; j < Math.min(ch, (bj + 1) * BLOCK); j++) for (let i = bi * BLOCK; i < Math.min(cw, (bi + 1) * BLOCK); i++) {
        const v = level[j * cw + i];
        // blok z oczkiem kaskady idzie oczkami: płaski prostokąt bloku nie przykrywa pochyłej tafli kaskady
        if (casc[j * cw + i]) mixed = true;
        if (v !== v) continue;
        if (y !== y) y = v; else if (v !== y) mixed = true;
      }
      if (mixed) {
        for (let j = bj * BLOCK; j < Math.min(ch, (bj + 1) * BLOCK); j++) for (let i = bi * BLOCK; i < Math.min(cw, (bi + 1) * BLOCK); i++) rest[j * cw + i] = level[j * cw + i];
      } else blk[bj * bw + bi] = y;
    }
    // oczka bloków mieszanych: zachłanne prostokąty o jednym poziomie
    {
      const used = new Uint8Array(cw * ch);
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const y = rest[j * cw + i];
        if (used[j * cw + i] || y !== y) continue;
        let i1 = i + 1;
        while (i1 < cw && !used[j * cw + i1] && rest[j * cw + i1] === y) i1++;
        let j1 = j + 1;
        for (; j1 < ch; j1++) {
          let ok = true;
          for (let q = i; q < i1 && ok; q++) ok = !used[j1 * cw + q] && rest[j1 * cw + q] === y;
          if (!ok) break;
        }
        for (let b2 = j; b2 < j1; b2++) for (let a2 = i; a2 < i1; a2++) used[b2 * cw + a2] = 1;
        emit(x0 + i * cell, z0 + j * cell, x0 + i1 * cell, z0 + j1 * cell, y);
      }
    }
    const done = new Uint8Array(bw * bh), X = (bi) => x0 + Math.min(cw, bi * BLOCK) * cell, Z = (bj) => z0 + Math.min(ch, bj * BLOCK) * cell;
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const y = blk[j * bw + i];
      if (done[j * bw + i] || y !== y) continue;
      let i1 = i + 1;
      while (i1 < bw && !done[j * bw + i1] && blk[j * bw + i1] === y) i1++;
      let j1 = j + 1;
      for (; j1 < bh; j1++) {
        let ok = true;
        for (let q = i; q < i1 && ok; q++) ok = !done[j1 * bw + q] && blk[j1 * bw + q] === y;
        if (!ok) break;
      }
      for (let b2 = j; b2 < j1; b2++) for (let a2 = i; a2 < i1; a2++) done[b2 * bw + a2] = 1;
      emit(X(i), Z(j), X(i1), Z(j1), y);
    }
  } else if (hilly && T.water && surf) {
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
    const family = landmark ? null : facadeFamily(b), start = b.dress && b.dress.strip != null ? b.dress.strip : startOf(b.id);   // [miejsca] pas atlasu kamienicy narożnej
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
      const plan0 = landmark ? null : planWalls(b, ring, family, (i) => {
        if (ri > 0 || hidden(b, ring, i)) return true;
        if (!fr || b.roof.k) return false;                 // dach kopertowy i jednospadowy: fasada na każdej ścianie
        const j = (i + 1) % n, dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1];
        return Math.abs(dx * fr.ux + dz * fr.uz) < 0.6 * Math.hypot(dx, dz);
      }, start);
      const plan = plan0 && b.dress ? dressPlan(plan0, family, b.dress.strip) : plan0;   // [miejsca]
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
  if (backrest) {
    // ławka z oparciem: listwy i żeliwne boki z tekstury (bench-look.js), czworokąty widoczne z obu stron
    const buf = new Buf([['color', 3], ['uv', 2]]);
    for (const q of benchBackQuads(dn)) buf.quad(...q.p, q.n, ...q.uv.map((uv) => [1, 1, 1, ...uv]));
    return buf.geometry();
  }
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
uniform sampler2D uDetail;
uniform vec4 uDetRect;
uniform vec2 uDetDim;
uniform float uDetOn;
uniform sampler2D uAsphalt;
uniform sampler2D uSlab;
uniform sampler2D uGrass;
uniform vec4 uGroundOn;
varying vec3 vSesjaW;
varying vec3 vKind;
float sesjaSun = 1.0;
float sesjaShadowK = 1.0;   // ile cienia z mapy cieni bierze piksel (tafla wody: WATER_LOOK.shade)
float sesjaWet = 0.0;
vec2 sesjaGx = vec2(0.0);
vec2 sesjaGy = vec2(0.0);
vec4 sesjaDetLin(vec2 xz) { return texture2D(uDetail, (xz - uDetRect.xy) / uDetRect.zw); }
vec4 sesjaDetNear(vec2 xz) { vec2 t = (xz - uDetRect.xy) / uDetRect.zw * uDetDim; return texture2D(uDetail, (floor(t) + 0.5) / uDetDim); }
${GLSL_NOISE}
${GLSL_SHADE}
${SURFACE_COLORS.map((c, i) => `const vec3 SURF_C${i} = ${glslVec3(c)};`).join('\n')}
${GLSL_PLACES_GROUND}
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
// --- nawierzchnie -----------------------------------------------------------------------------
// Tekstura powtarzalna (2 m) jako odchyłka od własnej średniej: z daleka gaśnie sama (mipmapy), nie zmienia tonu.
vec3 sesjaDetailTex(sampler2D t, vec2 uv, vec2 gx, vec2 gy, float on) {
  if (on < 0.5) return vec3(1.0);
  vec3 a = pow(max(textureGrad(t, uv, gx, gy).rgb, vec3(1e-4)), vec3(0.4545));
  vec3 m = pow(max(textureLod(t, vec2(0.5), 12.0).rgb, vec3(1e-4)), vec3(0.4545));
  return clamp(a / m, 0.4, 1.9);
}
// Układ wzdłuż osi (x wzdłuż, y w poprzek) dla kąta osi a.
vec2 sesjaAlong(vec2 xz, float a) { float c = cos(a), s = sin(a); return vec2(c * xz.x + s * xz.y, c * xz.y - s * xz.x); }
// Asfalt jezdni: ciemny, ziarnisty, z łatami; kd: m od krawężnika (brud), road = 1 na poziomie jezdni.
const vec3 ASPHALT_ROAD = ${glslVec3(ASPHALT.road)};
const vec3 ASPHALT_WALK = ${glslVec3(ASPHALT.walk)};
// Plamy asfaltu: trzy warstwy szumu w układach obróconych względem siebie i względem osi świata — żadna nie rysuje
// kratki pól wzdłuż ulic (dawne „łaty” w siatce osi świata dawały szachownicę na każdej ulicy).
vec3 sesjaAsphalt(vec2 xz, float mpp, float road) {
  vec2 a = vec2(0.8 * xz.x - 0.6 * xz.y, 0.6 * xz.x + 0.8 * xz.y), b = vec2(0.28 * xz.x + 0.96 * xz.y, -0.96 * xz.x + 0.28 * xz.y);
  float cloud = 0.4 * sesjaNoise(a * 0.17 + 3.1) + 0.35 * sesjaNoise(b * 0.39 + 11.7) + 0.25 * sesjaNoise(a.yx * 0.93 + 7.0);
  float grain = mix(0.5, sesjaH21(floor(xz * 70.0)), sesjaFade(mpp * 70.0));
  vec3 c = mix(ASPHALT_WALK, ASPHALT_ROAD, road) * (0.86 + 0.13 * cloud + 0.09 * grain);
  return c * sesjaDetailTex(uAsphalt, xz * 0.5, sesjaGx * 0.5, sesjaGy * 0.5, uGroundOn.x);
}
vec3 sesjaRoad(vec2 xz, float mpp, float kd) {
  vec3 c = sesjaAsphalt(xz, mpp, 1.0);
  c *= 1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.5, kd)) * (0.6 + 0.4 * sesjaNoise(xz * 1.7));
  float near = 1.0 - smoothstep(0.03, 0.12, mpp);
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
// Kostka w cegiełkę: p w układzie osi (m), size = (wzdłuż, w poprzek) jednej kostki; rzędy w poprzek osi
// przesunięte o pół kostki. tone: rozrzut tonu kostek, seam: przyciemnienie fugi.
vec3 sesjaBricks(vec2 p, vec2 size, vec3 base, float mpp, float tone, float seam, float hw) {
  vec2 g = p / size;
  g.y += 0.5 * mod(floor(g.x), 2.0);
  vec2 f = fract(g); vec2 dd = min(f, 1.0 - f) * size;
  float d = min(dd.x, dd.y);
  float t = (sesjaH21(floor(g) + 0.37) - 0.5) * (1.0 - smoothstep(0.02, 0.12, mpp));
  float cloud = 0.6 * sesjaNoise(p * 0.3) + 0.4 * sesjaNoise(p * 1.1 + 5.0);
  vec3 c = base * (0.9 + 0.14 * cloud + tone * t);
  return c * (1.0 - seam * sesjaCut(d, hw, mpp));
}
// Kocie łby: nieregularne kamienie z przesuniętej siatki.
vec3 sesjaCobbles(vec2 p, float mpp) {
  vec2 g = p / 0.15; vec2 ci = floor(g);
  vec2 o = ci + 0.5 + 0.34 * (vec2(sesjaH21(ci + 1.3), sesjaH21(ci + 8.1)) - 0.5);
  float r = distance(g, o), h = sesjaH21(ci + 4.4);
  float gap = smoothstep(0.42, 0.56, r) * (1.0 - smoothstep(0.03, 0.14, mpp));
  vec3 c = mix(vec3(0.47, 0.45, 0.43), vec3(0.56, 0.53, 0.50), h) * (0.88 + 0.14 * sesjaNoise(p * 0.5));
  return c * (1.0 - 0.3 * gap) * (1.0 + 0.08 * (0.4 - r) * (1.0 - smoothstep(0.03, 0.14, mpp)));
}
// Płyty chodnikowe 50 × 50 cm wzdłuż osi (z teksturą płyt, gdy wczytana).
vec3 sesjaSlabs(vec2 p, float mpp, float ang) {
  vec2 g = p / 0.5; vec2 f = fract(g); vec2 dd = min(f, 1.0 - f) * 0.5;
  float t = (sesjaH21(floor(g) + 0.37) - 0.5) * (1.0 - smoothstep(0.1, 0.5, mpp));
  vec3 c = SURF_C1 * (0.9 + 0.1 * sesjaNoise(p * 0.3) + 0.06 * t);
  c *= 1.0 - 0.4 * sesjaCut(min(dd.x, dd.y), 0.005, mpp);
  float ca = cos(ang), sa = sin(ang);
  vec2 gx = vec2(ca * sesjaGx.x + sa * sesjaGx.y, ca * sesjaGx.y - sa * sesjaGx.x), gy = vec2(ca * sesjaGy.x + sa * sesjaGy.y, ca * sesjaGy.y - sa * sesjaGy.x);
  return c * mix(vec3(1.0), sesjaDetailTex(uSlab, p * 0.5, gx * 0.5, gy * 0.5, uGroundOn.y), 0.6);
}
vec3 sesjaGrass(vec2 xz, float mpp) {
  float tuft = mix(0.5, sesjaH21(floor(xz * 28.0)), sesjaFade(mpp * 28.0));
  vec3 g = mix(SURF_C6, SURF_C6 * vec3(1.22, 1.08, 0.8), smoothstep(0.4, 0.9, sesjaNoise(xz * 0.35 + 5.0)));
  g *= 0.72 + 0.3 * sesjaNoise(xz * 1.6) + 0.22 * tuft;
  return g * mix(vec3(1.0), sesjaDetailTex(uGrass, xz * 0.5, sesjaGx * 0.5, sesjaGy * 0.5, uGroundOn.z), 0.7);
}
// Tafla: spokojna, ciemna, zielonkawa; ciemniejsza przy brzegu, przy płaskim spojrzeniu odbija niebo.
vec3 sesjaWater(vec3 wp, float ds) {
  vec2 xz = wp.xz;
  float rip = 0.6 * sesjaNoise(xz * 0.7 + 3.0) + 0.4 * sesjaNoise(xz * vec2(2.1, 1.3) + 9.0);
  vec3 c = mix(${glslVec3(WATER_LOOK.deep)}, ${glslVec3(WATER_LOOK.shallow)}, 0.35 * sesjaNoise(xz * 0.12) + 0.3 * rip);
  c *= 1.0 - ${WATER_LOOK.edgeDark.toFixed(2)} * (1.0 - smoothstep(0.0, ${WATER_LOOK.edge.toFixed(1)}, -ds));
  vec3 v = normalize(cameraPosition - wp);
  float fr = pow(1.0 - clamp(v.y, 0.0, 1.0), 4.0);
  return mix(c, ${glslVec3(WATER_LOOK.sky)} * (0.92 + 0.1 * rip), ${WATER_LOOK.reflect.toFixed(2)} * fr);
}
// mpp: metry na piksel (liczone poza rozgałęzieniami, fwidth wymaga jednolitego przepływu).
// Nawierzchnie tam, gdzie leżą naprawdę: asfalt jezdni, płyty, kostka betonowa chodników, kostka granitowa,
// kocie łby, beton podwórek. Wzór idzie wzdłuż osi ulicy (ang z pola kierunków albo kąt bloku).
vec3 sesjaSurfColor(int s, vec2 xz, float mpp, float kd, float road, float ang) {
  if (s == 0) return road > 0.5 ? sesjaRoad(xz, mpp, kd) : sesjaAsphalt(xz, mpp, 0.0);
  if (s == 1) return sesjaSlabs(sesjaAlong(xz, ang), mpp, ang);
  if (s == 2) return sesjaBricks(sesjaAlong(xz, ang), vec2(0.1, 0.2), ${glslVec3(PAVING.pavers)}, mpp, 0.10, 0.30, 0.004);
  if (s == 3) return sesjaBricks(sesjaAlong(xz, ang), vec2(0.11, 0.11), ${glslVec3(PAVING.sett)}, mpp, 0.22, 0.42, 0.007);
  if (s == 4) return sesjaSett(xz, mpp);                    // [miejsca] kostka granitowa w łuki (alejki parku)
  // podwórka i reszta bloku: ta sama kostka co chodnik (bez widocznej granicy pasa chodnika)
  if (s == 5) return sesjaBricks(sesjaAlong(xz, ang), vec2(0.1, 0.2), ${glslVec3(PAVING.pavers)}, mpp, 0.10, 0.30, 0.004);
  if (s == 6) return sesjaLawn(sesjaGrass(xz, mpp), xz, mpp);   // [miejsca] trawnik parku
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
// Skarpa przy wodzie (trawa do ${SHORE_LOOK.reach.toFixed(1)} m od linii brzegowej): mokry pas, kamienie, kępy trzcin.
vec3 sesjaBank(vec3 c, vec2 xz, float ds, float mpp) {
  float wet = 1.0 - smoothstep(0.0, ${SHORE_LOOK.wet.toFixed(1)}, ds);
  c = mix(c, ${glslVec3(SHORE_LOOK.mud)} * (0.85 + 0.3 * sesjaNoise(xz * 2.3)), 0.8 * wet);
  float reed = smoothstep(0.5, 0.72, sesjaNoise(xz * 0.17 + 21.0)) * (1.0 - smoothstep(0.4, ${SHORE_LOOK.reed.toFixed(1)}, ds));
  c = mix(c, ${glslVec3(SHORE_LOOK.reedCol)} * (0.75 + 0.5 * sesjaNoise(xz * vec2(9.0, 7.0))), 0.65 * reed);
  vec2 q = xz / 0.55; vec2 ci = floor(q); float h = sesjaH21(ci + 3.7);
  vec2 o = ci + 0.5 + 0.3 * (vec2(sesjaH21(ci + 1.3), sesjaH21(ci + 8.1)) - 0.5);
  float r = distance(q, o), rad = 0.22 + 0.2 * h;
  float band = smoothstep(-0.2, 0.05, ds) * (1.0 - smoothstep(0.45, 0.95, ds + 0.4 * sesjaNoise(xz * 0.4)));
  float stone = (1.0 - smoothstep(rad - 0.08, rad, r)) * step(0.55, h) * band * (1.0 - smoothstep(0.08, 0.3, mpp));
  return mix(c, ${glslVec3(SHORE_LOOK.stone)} * (0.7 + 0.35 * h) * (1.0 - 0.35 * smoothstep(0.0, rad, r)), stone);
}
${GLSL_STADIUM}
vec3 sesjaGround(vec3 wp, vec3 kindUv) {
  vec2 xz = wp.xz;
  float kind = kindUv.x;
  vec3 c;
  float mpp = max(length(fwidth(xz)), 1e-4);
  sesjaGx = dFdx(xz); sesjaGy = dFdy(xz);
  vec4 lm = sesjaLm(xz);
  float kd = lm.a * ${(2 * LM.kerbRange).toFixed(1)} - ${LM.kerbRange.toFixed(1)};
  float road = step(kindUv.z, 0.5);
  sesjaSun = sesjaSunGround(lm, xz, mpp);
  // pole szczegółów: ds — m od linii brzegowej (woda < 0), dh — m od granicy twarde | miękkie (twarde < 0)
  float ds = 4.0, dh = -1.0, da = 0.0;
  if (uDetOn > 0.5) {
    vec4 dl = sesjaDetLin(xz), dn = sesjaDetNear(xz);
    ds = (dl.r * 255.0 - 128.0) / 127.0 * ${SHORE.range.toFixed(1)};
    dh = (dl.g * 255.0 - 128.0) / 127.0 * ${SHORE.hardRange.toFixed(1)};
    da = dn.a * 255.0;
    // krawężnik z pola odległości (dokładniejsze niż mapa światła): kd > 0 na jezdni, < 0 na bloku
    kd = -(dl.b * 255.0 - 128.0) / 127.0 * ${SHORE.hardRange.toFixed(1)};
  }
  // linia brzegowa: przejście woda → brzeg na szerokości piksela (tafla kończy się tuż przed nią)
  float shoreMix = clamp(0.5 - ds / (1.5 * mpp), 0.0, 1.0);
  if (kind > 13.5) {
    // wierzch pomostu (14): nawierzchnia kindUv.y z kątem osi pomostu kindUv.z — ten sam asfalt i ta sama kostka co na
    // dojeździe, więc jezdnia i chodnik przechodzą z ulicy na most bez szwu
    int sd = int(kindUv.y + 0.5);
    c = sesjaSurfColor(sd, xz, mpp, 2.0, sd == 0 ? 1.0 : 0.0, kindUv.z);
  } else if (kind > 11.5) c = kind > 12.5 ? sesjaSlab(xz, mpp, kindUv.y) : sesjaSett(xz, mpp);   // [miejsca] pasy alejek parku: kostka (12), beton (13)
  else if (kind > 7.5) c = sesjaStadium(kind, kindUv, xz, mpp);     // boisko, bieżnia, murawa i rozbieg stadionu (stadium.js)
  else if (kind > 6.5) {
    // bulwar, ścieżka czerwona: klinkier w cegiełkę, ciemne obrzeże (kindUv: m wzdłuż osi, m od osi)
    vec2 p = kindUv.yz;
    c = sesjaBricks(p, vec2(0.2, 0.1), ${glslVec3(PAVING.clinker)}, mpp, 0.22, 0.34, 0.004);
    c = mix(c, ${glslVec3(PAVING.edging)} * (0.9 + 0.15 * sesjaNoise(xz * 6.0)), smoothstep(${(BLV.red / 2 - 0.1).toFixed(2)} - mpp, ${(BLV.red / 2 - 0.1).toFixed(2)} + mpp, abs(p.y)));
  } else if (kind > 5.5) {
    // bulwar, ścieżka szara: drobna kostka betonowa, co ${BLV.slabs.period} m para jasnych płyt w poprzek osi, obrzeże
    vec2 p = kindUv.yz;
    c = sesjaBricks(p, vec2(0.1, 0.2), ${glslVec3(PAVING.blvGrey)}, mpp, 0.12, 0.30, 0.004);
    float sa = abs(mod(p.x, ${BLV.slabs.period.toFixed(2)}) - ${(BLV.slabs.period / 2).toFixed(2)}) - ${(BLV.slabs.w / 2).toFixed(3)};
    float sb = abs(abs(p.y) - ${(BLV.slabs.gap / 2 + BLV.slabs.len / 2).toFixed(3)}) - ${(BLV.slabs.len / 2).toFixed(3)};
    float sd = max(sa, sb);
    vec3 slab = ${glslVec3(PAVING.blvSlab)} * (0.93 + 0.1 * sesjaNoise(xz * 1.3) + 0.05 * mix(0.5, sesjaH21(floor(xz * 40.0)), sesjaFade(mpp * 40.0)));
    c = mix(c, slab, 1.0 - smoothstep(-mpp, mpp, sd));
    c *= 1.0 - 0.35 * sesjaCut(abs(sd), 0.006, mpp);
    c = mix(c, ${glslVec3(PAVING.edging)} * (0.9 + 0.15 * sesjaNoise(xz * 6.0)), smoothstep(${(BLV.grey / 2 - 0.1).toFixed(2)} - mpp, ${(BLV.grey / 2 - 0.1).toFixed(2)} + mpp, abs(p.y)));
  } else if (kind > 4.5) {
    // tafla wody nad dnem (teren); poza linią brzegową nie istnieje
    if (uDetOn > 0.5 && shoreMix < 0.999) discard;
    c = sesjaWater(wp, ds);
    sesjaSun = mix(1.0, sesjaSun, ${WATER_LOOK.shade.toFixed(2)});
    sesjaShadowK = ${WATER_LOOK.shade.toFixed(2)};
  } else if (kind > 3.5) {
    // nacięcie dylatacyjne (jezdnie betonowe): czworokąt w kolorze jezdni, linia w połowie jego długości (kindUv.y w m)
    c = sesjaRoad(xz, mpp, kd) * (1.0 - ${CONCRETE.cutDark.toFixed(2)} * sesjaCut(abs(kindUv.y - ${(CONCRETE.roadQuad / 2).toFixed(3)}), ${CONCRETE.cut.toFixed(4)}, mpp));
  } else if (kind > 2.5) {
    // farba: biała, starta ziarnem asfaltu i plamami, miękka krawędź
    vec3 a = sesjaAsphalt(xz, mpp, 1.0);
    // ziarno starcia: szum gładki (kratka hasha 2 cm rysowała z bliska „piksele” na kreskach)
    float wear = smoothstep(0.2, 0.55, 0.65 * sesjaNoise(xz * 2.3) + 0.35 * mix(0.5, sesjaNoise(xz * 45.0), sesjaFade(mpp * 45.0)));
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
    // przy krawężniku granica nawierzchni trzyma się krawężnika (krawędzi siatki), nie komórek rastra:
    // jezdnia bierze nawierzchnię z głębi jezdni, blok z głębi bloku (próbka o największej odległości od krawężnika)
    if (uDetOn > 0.5) {
      if (abs(kd) < 0.45) {
        float best = (road > 0.5 ? kd : -kd) + 0.1;
        for (int i = 0; i < 4; i++) {
          vec2 o = vec2(i == 0 || i == 3 ? -0.45 : 0.45, i < 2 ? -0.45 : 0.45);
          float k2 = -(sesjaDetLin(xz + o).b * 255.0 - 128.0) / 127.0 * ${SHORE.hardRange.toFixed(1)};
          float q = road > 0.5 ? k2 : -k2;
          if (q > best) { best = q; s = sesjaSurfAt(xz + o); }
        }
      }
    } else if (abs(kd) < 0.5 && (road > 0.5) != (s == 0)) {
      for (int i = 0; i < 4; i++) {
        vec2 o = vec2(i == 0 || i == 3 ? -0.3 : 0.3, i < 2 ? -0.3 : 0.3);
        int t = sesjaSurfAt(xz + o);
        if ((road > 0.5) == (t == 0)) { s = t; break; }
      }
    }
    float ang = da > 0.5 ? (da - 1.0) / 254.0 * 3.14159265 : kindUv.y;
    float soft = s == 6 || s == 8 ? 1.0 : 0.0;
    if (uDetOn > 0.5 && s != 7 && s != 9) {
      // granica twarde | miękkie z pola odległości: gładka linia zamiast schodków rastra
      int hardS = s <= 5 ? s : (road > 0.5 ? 0 : 2);
      float e = clamp(dh / (1.5 * mpp) + 0.5, 0.0, 1.0);
      soft = e;
      if (e <= 0.0) c = sesjaSurfColor(hardS, xz, mpp, kd, road, ang);
      else if (e >= 1.0) c = sesjaGrass(xz, mpp);
      else c = mix(sesjaSurfColor(hardS, xz, mpp, kd, road, ang), sesjaGrass(xz, mpp), e);
      s = e > 0.5 ? 6 : hardS;
    } else c = sesjaSurfColor(s, xz, mpp, kd, road, ang);
    if (road < 0.5 && s != 6 && s != 9) {
      // wierzch krawężnika: pas betonu ${KERB.width} m od krawędzi bloku, z fugą od strony chodnika
      float k = smoothstep(-${KERB.width.toFixed(2)} - mpp * 0.5, -${KERB.width.toFixed(2)} + mpp * 0.5, kd);
      vec3 top = ${sv3(KERB.top)} * (0.92 + 0.1 * sesjaNoise(xz * 9.0));
      c = mix(c, top, k);
      c *= 1.0 - 0.3 * sesjaFade(mpp * 5.0) * (1.0 - smoothstep(0.008, 0.02 + mpp, abs(kd + ${KERB.width.toFixed(2)})));
    }
    if (uDetOn > 0.5 && ds < ${SHORE_LOOK.reach.toFixed(1)}) {
      if (soft > 0.5) c = sesjaBank(c, xz, ds, mpp);
      if (shoreMix > 0.0) { c = mix(c, sesjaWater(wp, min(ds, 0.0)), shoreMix); sesjaWet = shoreMix; sesjaSun = mix(sesjaSun, mix(1.0, sesjaSun, ${WATER_LOOK.shade.toFixed(2)}), shoreMix); sesjaShadowK = mix(1.0, ${WATER_LOOK.shade.toFixed(2)}, shoreMix); }
    }
  }
  return pow(c, vec3(2.2));
}
`;

// bed: 1 na mapie z terenem (raster wody rysowany jako dno, woda jest taflą)
// lawn: prostokąt trawnika parku [minX, minZ, maxX, maxZ] albo null
function groundMaterial(tex, rect, cell, bed = 0, detail = null, lawn = null) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.userData.surfaceTexture = tex;
  m.customProgramCacheKey = () => 'sesja-ground-nawierzchnie-miejsca-pomosty-tafla';
  m.onBeforeCompile = (shader) => {
    shadeUniforms(shader);
    shader.uniforms.uSurf = { value: tex };
    shader.uniforms.uTexMin = { value: new THREE.Vector2(rect[0], rect[1]) };
    shader.uniforms.uTexSize = { value: new THREE.Vector2(rect[2] - rect[0], rect[3] - rect[1]) };
    shader.uniforms.uCell = { value: cell };
    shader.uniforms.uBed = { value: bed };
    shader.uniforms.uDetail = { value: detail ? detail.tex : EMPTY_DETAIL() };
    shader.uniforms.uDetRect = { value: detail ? new THREE.Vector4(...detail.rect) : new THREE.Vector4(0, 0, 1, 1) };
    shader.uniforms.uDetDim = { value: detail ? new THREE.Vector2(...detail.dim) : new THREE.Vector2(1, 1) };
    shader.uniforms.uDetOn = { value: detail ? 1 : 0 };
    shader.uniforms.uAsphalt = TEXTURES.uAsphalt; shader.uniforms.uSlab = TEXTURES.uSlab; shader.uniforms.uGrass = TEXTURES.uGrass;
    shader.uniforms.uGroundOn = TEXTURES.uGroundOn;
    shader.uniforms.uLawn = { value: new THREE.Vector4(...(lawn || [0, 0, 0, 0])) };   // [miejsca]
    // farba i tory (kind ≥ 2) leżą tuż nad jezdnią: głębia jak 4 cm bliżej kamery, bez migotania z asfaltem
    shader.vertexShader = 'attribute vec3 aKind;\nvarying vec3 vSesjaW;\nvarying vec3 vKind;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>
      vSesjaW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vKind = aKind;
      // [miejsca] pasy alejek (12, 13): przesunięcie głębi liniowe w przestrzeni przycinania (bezpieczne także,
      // gdy wierzchołek jest za kamerą), reszta jak dotąd
      if (aKind.x > 13.5) {}   // wierzch pomostu: zwykła głębia
      else if (aKind.x > 11.5) gl_Position.z -= 3.0e-6 * gl_Position.w;
      else if ((aKind.x > 1.5 && aKind.x < 4.5) || aKind.x > 5.5) {
        // tartan i beton stadionu (8, 9, 11) leżą na murawie (10): o krok bliżej niż ona
        vec4 sesjaNearer = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + (aKind.x > 7.5 && abs(aKind.x - 10.0) > 0.5 ? 0.08 : 0.04), 1.0);
        gl_Position.z = sesjaNearer.z * gl_Position.w / sesjaNearer.w;
      }`);
    // cień z mapy cieni (budynki blisko kamery) na tafli też osłabiony: wstawka świateł z mnożnikiem sesjaShadowK
    const lightsBegin = THREE.ShaderChunk.lights_fragment_begin.replace(/getShadow\( directionalShadowMap\[ i \],([^;]*?)\) : 1\.0;/,
      'mix( 1.0, getShadow( directionalShadowMap[ i ],$1), sesjaShadowK ) : 1.0;');
    shader.fragmentShader = GLSL_GROUND + shader.fragmentShader.replace('#include <lights_fragment_begin>', lightsBegin).replace(
      'vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * sesjaGround(vSesjaW, vKind), opacity );').replace(
      '#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= sesjaSun;').replace(
      // woda namalowana na brzegu świeci jak płaska tafla, nie jak skarpa
      '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), sesjaWet));');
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

// Ławki z oparciem: tekstura listew i żeliwnych boków z wyciętym tłem, obie strony czworokątów.
function benchMaterial() {
  const px = benchTexturePixels();
  const tex = new THREE.DataTexture(px.data, px.width, px.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, map: tex, alphaTest: 0.45, side: THREE.DoubleSide });
  m.customProgramCacheKey = () => 'sesja-lawka';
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
let emptyDetail = null;
const EMPTY_DETAIL = () => {
  if (!emptyDetail) { emptyDetail = new THREE.DataTexture(new Uint8Array([255, 0, 2, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType); emptyDetail.needsUpdate = true; }
  return emptyDetail;
};
// Tekstura szczegółów podłoża (shore.js): cztery płaszczyzny pliku przeplecione w RGBA, filtr liniowy
// (kierunek i klasę shader czyta w środku teksela). Jedna na mapę.
function detailTexture(map) {
  const D = detailOf(map);
  if (D.none) return null;
  const { cols, rows, cell, x0, z0 } = D.header, N = cols * rows, src = D.data, data = new Uint8Array(4 * N);
  for (let k = 0; k < N; k++) { data[4 * k] = src[k]; data[4 * k + 1] = src[N + k]; data[4 * k + 2] = src[2 * N + k]; data[4 * k + 3] = src[3 * N + k]; }
  const tex = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { tex, rect: [x0 - cell / 2, z0 - cell / 2, cols * cell, rows * cell], dim: [cols, rows] };
}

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

// Pole leżące tuż nad podłożem terenu (stadion, alejki parku, farba miejsc): każdy wierzchołek na podłożu yAt + lift;
// trójkąt dzieli się na cztery tam, gdzie podłoże pod środkami boków albo pod środkiem odstaje od niego o więcej
// niż tol (na poziomym padzie nie dzieli się wcale, na stoku i na krawężnikach tak).
// pts: [[x, z] × 3–4], attrs: [[rodzaj, u, v] × 3–4].
const DECAL_FIT = { lift: 0.012, tol: 0.008, min: 2, depth: 5 };
function fitDecal(buf, pts, attrs, yAt, F = DECAL_FIT) {
  const mid = (a, b) => a.map((v, k) => (v + b[k]) / 2);
  // wierzchołek: [x, z, y, ...atrybuty]
  const emit = (a, b, c, depth) => {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    const off = (m) => Math.abs(yAt(m[0], m[1]) + F.lift - m[2]);
    const size = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]), Math.hypot(a[0] - c[0], a[1] - c[1]));
    const g = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (depth < F.depth && size > F.min && Math.max(off(ab), off(bc), off(ca), off(g)) > F.tol) {
      for (const m of [ab, bc, ca]) m[2] = yAt(m[0], m[1]) + F.lift;
      emit(a, ab, ca, depth + 1); emit(ab, b, bc, depth + 1); emit(ca, bc, c, depth + 1); emit(ab, bc, ca, depth + 1);
      return;
    }
    buf.tri(...[a, b, c].map((v) => [v[0], v[2], v[1]]), UP, ...[a, b, c].map((v) => [...v.slice(3), 0, 1, 0]));
  };
  const V = pts.map(([x, z], k) => [x, z, yAt(x, z) + F.lift, ...attrs[k]]);
  emit(V[0], V[1], V[2], 0);
  if (V.length === 4) emit(V[0], V[2], V[3], 0);
}

// Stadion: boisko do ręcznej, bieżnia, murawa i rozbieg tuż nad podłożem (siatka podłoża), bramki w detalach.
// Na terenie pola leżą na podłożu (fitDecal; pad stadionu jest poziomą płaszczyzną, więc dzielą się tylko na jego skraju).
function drawStadium(map, groundY, grounds, details, zoneOf) {
  for (const q of stadiumGround(map.stadium)) {
    const cx = q.p.reduce((a, v) => a + v[0], 0) / q.p.length, cz = q.p.reduce((a, v) => a + v[1], 0) / q.p.length;
    const buf = grounds[zoneOf(cx, cz)];
    if (groundY) { fitDecal(buf, q.p, q.a, groundY); continue; }
    const y = blockLevel(map, [cx, cz]) + STADIUM.lift;
    const P = q.p.map(([x, z]) => [x, y, z]), A = q.a.map((a) => [...a, 0, 1, 0]);
    if (P.length === 4) buf.quad(...P, UP, ...A); else buf.tri(...P, UP, ...A);
  }
  const pc = centroid(map.stadium.pitch || map.stadium.track);
  const lvl = (p) => (groundY ? groundY(p[0], p[1]) : blockLevel(map, p));
  stadiumGoals(map.stadium, details[zoneOf(...pc)], lvl(pc), map.stadium.court ? lvl(map.stadium.court.c) : 0);
}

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
  // próg portalu budynku charakterystycznego na wysokości podestu jego schodów (budynek stoi na najwyższym punkcie obrysu)
  if (hilly) map.buildings = map.buildings.map((b) => { if (!b.lm || !b.lm.door) return b; const bb = buildingBase(b, groundY); return doorOnStairs(b, map.objects, bb.base + bb.rise, STAIRS.rise); });
  // [miejsca] poziom podłoża pod punktem (teren: siatka podłoża; płasko: wierzch bloku albo jezdnia), podstawa pnia drzewa
  // i pole tuż nad podłożem: flatY na mapie płaskiej, na terenie położone na jezdni (onRoad) albo na wierzchu podłoża
  const levelOf = hilly ? (m, p) => groundY(p[0], p[1]) : blockLevel;
  const treeY = hilly ? (p) => groundY(p[0], p[1]) - 0.1 : () => 0;
  const placeQuad = (pts, attrs, flatY, onRoad = false, fit = DECAL_FIT) => {
    const cx = (pts[0][0] + pts[2][0]) / 2, cz = (pts[0][1] + pts[2][1]) / 2, buf = grounds[zoneOf(cx, cz)];
    if (hilly) fitDecal(buf, pts, attrs, onRoad ? roadY : groundY, fit);
    else buf.quad(...pts.map(([x, z]) => [x, flatY ?? blockLevel(map, [cx, cz]) + LOOK.paintY * 2, z]), UP, ...attrs.map((a) => [...a, 0, 1, 0]));
  };
  // raster nawierzchni pod punktem (−1 poza mapą)
  const surfaceAtRaw = (x, z) => {
    const S = map.ground.surface, c = Math.floor((x - map.bounds[0]) / S.cell), r = Math.floor((z - map.bounds[1]) / S.cell);
    return !map.surfaceData || c < 0 || r < 0 || c >= S.cols || r >= S.rows ? -1 : map.surfaceData[r * S.cols + c];
  };
  // wierzchy pomostów w indeksie wysokości (warstwa jezdni): latarnie, tory i farba leżą na moście, nie na dnie
  for (const o of map.bridges || []) {
    const k = collisionShapesFor(o)[0].corners;
    if (hilly) { surfIndex.add(k[0], k[1], k[2], 0); surfIndex.add(k[0], k[2], k[3], 0); }
    drawObject(o, groups[zoneOf(...o.p)], grounds[zoneOf(...o.p)], deckWalkSurface(o, surfaceAtRaw));
    collideObject(o, col);
  }
  if (hilly) deckEndRamps(map, groundY, roadY, grounds, zoneOf, col);
  buildBuildings(map, zoneOf, buildings, details, col, groundY);
  // latarnie stylizowane (style 1) i maszty flagowe (style 2) placu: geometria w siatce detali strefy
  const plainLamps = [], periodLamps = [], lookRails = [];
  for (const l of map.lamps || []) {
    if (!l.style) { plainLamps.push(l); continue; }
    const y = hilly ? groundY(...l.p) : blockLevel(map, l.p);
    if (l.style === 2) addFlagpole(details[zoneOf(...l.p)], l.p, l.h, y);
    else if (l.style === 1) periodLamps.push(l);     // [miejsca] latarnie stylizowane jako instancje (places.js)
  }
  const benches = { true: [], false: [] };
  for (const obj of map.objects) {
    if (MOVABLE.includes(obj.cls)) {
      if (obj.cls === 'bench') benches[!!obj.backrest].push(obj);
      continue;
    }
    // trybuny stadionu i murki z kamienia polnego rysuje shader budynków (siatka detali strefy)
    if (obj.cls === 'terrace') drawTerrace(obj, details[zoneOf(...obj.p)], TERRACE);
    else if (obj.cls === 'ledge' && obj.look === 'fieldstone') drawFieldstoneLedge(obj, details[zoneOf(...obj.p)], collisionShapesFor(obj));
    else if (obj.cls === 'miniramp' && obj.r > 0) drawPipe(obj, details[zoneOf(...obj.p)]);            // [rampy]
    else if (obj.look === 'tenniswall') drawTennisWall(obj, details[zoneOf(...obj.p)]);                 // [rampy]
    else if (obj.cls === 'bench90') drawBench90(obj, details[zoneOf(...obj.p)]);                        // [rampy]
    else if (obj.cls === 'rail' && RAIL_LOOKS.includes(obj.look)) lookRails.push(obj);   // [miejsca] barierki: instancje sekcji
    else drawObject(obj, groups[zoneOf(...obj.p)]);
    collideObject(obj, col);
  }
  if (map.stadium) drawStadium(map, hilly ? groundY : null, grounds, details, zoneOf);
  for (const t of map.tracks || []) drawTrack(t, grounds[zoneOf(t.pts[0], t.pts[1])], groundY);
  placesStatic(map, { groups, zoneOf, addBox, quad: placeQuad, paintY: LOOK.paintY, smoothEdges: hilly && !detailOf(map).none });   // [miejsca] farba skrzyżowań, pasy alejek, wysepki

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
  // bulwar: wstęgi ścieżek na podłożu (aKind 6 szara, 7 czerwona; kindUv = m wzdłuż osi, m od osi); ich wierzchołki
  // są też wierzchołkami siatki terenu (ribbonRows w buildGround), więc wstęga leży na podłożu bez prześwitów
  for (const rb of ribbonRows(map)) {
    const baseY = (q) => (hilly ? groundY(q[0], q[1]) : blockLevel(map, q)) + RIBBON_LIFT;
    const Y = rb.rows.map((row) => row.map(baseY));
    // przekątna czworokąta taka sama jak w siatce terenu pod spodem (ta, której środek leży na podłożu): na
    // zwichrowanym polu druga odstawałaby od podłoża. Gdzie siatka terenu ma w polu jeszcze inny wierzchołek
    // i podłoże wystaje, rogi pola idą w górę o tę różnicę.
    const flip = rb.rows.map((row) => row.map(() => false));
    if (hilly) for (let i = 1; i < rb.rows.length; i++) for (let q = 0; q + 1 < rb.rows[i].length; q++) {
      const c = [[i - 1, q], [i, q], [i, q + 1], [i - 1, q + 1]], P = c.map(([a, b2]) => rb.rows[a][b2]), y = c.map(([a, b2]) => Y[a][b2]);
      const mx = (P[0][0] + P[2][0]) / 2, mz = (P[0][1] + P[2][1]) / 2, g = groundY(mx, mz) + RIBBON_LIFT;
      flip[i][q] = Math.abs(g - (y[1] + y[3]) / 2) < Math.abs(g - (y[0] + y[2]) / 2);
      let over = Math.max(0, g - (flip[i][q] ? (y[1] + y[3]) / 2 : (y[0] + y[2]) / 2));
      for (let e = 0; e < 4; e++) { const f = (e + 1) % 4; over = Math.max(over, groundY((P[e][0] + P[f][0]) / 2, (P[e][1] + P[f][1]) / 2) + RIBBON_LIFT - (y[e] + y[f]) / 2); }
      if (over > 1e-4) for (const [a, b2] of c) rb.rows[a][b2].up = Math.max(rb.rows[a][b2].up || 0, over);
    }
    for (let i = 1; i < rb.rows.length; i++) {
      const buf = grounds[zoneOf(rb.rows[i][0][0], rb.rows[i][0][1])];
      for (let q = 0; q + 1 < rb.rows[i].length; q++) {
        let c = [[i - 1, q], [i, q], [i, q + 1], [i - 1, q + 1]];
        if (flip[i][q]) c = [c[1], c[2], c[3], c[0]];
        const V = c.map(([a, b2]) => { const v = rb.rows[a][b2]; return [v[0], Y[a][b2] + (v.up || 0), v[1]]; });
        buf.quad(V[0], V[1], V[2], V[3], UP, ...c.map(([a, b2]) => { const v = rb.rows[a][b2]; return [rb.kind, v[2], v[3], 0, 1, 0]; }));
      }
    }
  }
  for (const t of map.trees || []) trees[zoneOf(...t.p)].push(t);
  const detailTex = detailTexture(map);
  const shrubs = {};                                         // [miejsca] krzewy klombów: instancje siatki drzewa
  for (const sh of map.shrubs || []) (shrubs[zoneOf(...sh.p)] ??= []).push(sh);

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
  // macierze i kolory instancji koron (drzewa, konary, krzewy)
  const fillCrowns = (mesh, list) => {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), yAxis = new THREE.Vector3(0, 1, 0);
    list.forEach((t, i) => {
      const hsh = t.hsh;
      q.setFromAxisAngle(yAxis, t.yaw);
      m4.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(t.sx, t.sy, t.sz));
      mesh.setMatrixAt(i, m4);
      // korona: ciepła zieleń … ochra (los na drzewo) i jasność; drzewa i krzewy miejsc mają odcień z danych
      const k = 0.85 + 0.3 * ((hsh >>> 10) % 1000) / 1000;
      if (t.tint) mesh.setColorAt(i, c.setHex(PLACE_LOOK.tints[t.tint]).multiplyScalar(k));
      else mesh.setColorAt(i, c.copy(crownColors[(hsh >>> 4) % crownColors.length]).multiplyScalar(k));
    });
  };
  for (const id of ids) {
    stats.zones[id] = { drawCalls: 0, triangles: 0, casters: 0 };
    zoneMeshes[id] = [];
    if (grounds[id].count) {
      const { tex, rect } = surfaceTexture(map, regions[id]);
      const mesh = new THREE.Mesh(grounds[id].geometry(), groundMaterial(tex, rect, cell, hilly ? 1 : 0, detailTex, map.places && map.places.lawn));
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
    // [miejsca] konary drzew parku i krzewy klombów: instancje małej bryły korony
    const blobs = crownBlobs(trees[id], shrubs[id] || [], (p) => levelOf(map, p), treeY);
    if (blobs.length) {
      const mesh = new THREE.InstancedMesh(blobGeometry(Buf), tmat, blobs.length);
      fillCrowns(mesh, blobs);
      mesh.computeBoundingSphere();
      mesh.name = `${id}/korony`;
      add(mesh, id, false);
    }
    if (trees[id].length) {
      // [miejsca] instancje z places.js: drzewo parku ma węższą koronę główną i odcień z danych
      const list = treeInstances(trees[id], treeY);
      const mesh = new THREE.InstancedMesh(treeGeometry(), tmat, list.length);
      fillCrowns(mesh, list);
      mesh.computeBoundingSphere();
      mesh.name = `${id}/drzewa`;
      // cień drzew jest w mapie światła (miękka plama korony), więc drzewa nie idą do mapy cieni
      add(mesh, id, false);
    }
  }

  // [miejsca] siatki instancji: barierki i balustrada mostu, sygnalizatory, latarnie stylizowane
  for (const m of placesMeshes(map, { Buf, addBeam, addPost, addBox, addCylinder, lathe: lmLathe, zoneOf, blockLevel: levelOf, steel: groupMats.steel, steelDepth, lambert,
    beam: LOOK.beam, postR: LOOK.postR, panelGap: LOOK.panelGap }, { rails: lookRails, periodLamps })) add(m.mesh, m.zone, m.caster);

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
    const mesh = new THREE.InstancedMesh(benchGeometry(backrest, hilly ? BENCH_DN : 0), backrest ? benchMaterial() : lambert, list.length);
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
