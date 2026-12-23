// Model ridera (wzrost 1,78 m) i deski. Postać to siatka z pliku assets/postac/rider.glb (skin.js): wczytuje
// się w tle, a do tego czasu — i gdy pliku nie ma albo jest zły — rysowana jest postać budowana tutaj w kodzie
// (strój uliczny z niskiej siatki: bluza z kapturem, szerokie jeansy, płaskie buty, czapka; kolory
// w wierzchołkach). Ciało to zawsze jedna siatka ze szkieletem, deska druga.
// Pozę docelową liczy pose.js, ruch szkieletu (sprężyny, IK) motion.js; tu tylko nałożenie wyniku na kości.
// Cień kontaktowy: contact-shadow.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY, BOARD_SCALE } from './pose.js';
import { SKELETON, DIM, createMotion, stepMotion } from './motion.js';
import { CARRY } from '../vehicles/params.js';
import { createContactShadow } from './contact-shadow.js';
import { loadRiderSkin, setSkinOutfit } from './skin.js';
import { cleanOutfit, DEFAULT_OUTFIT } from './outfit.js';
import { createBoardLook, PART } from './board-look.js';
import { deckU, deckV, DEFAULT_SETUP } from './decks.js';
import { createTilt, applyTilt } from './ramp-tilt.js';   // [rampy] rider wzdłuż normalnej rampy
import { patchShade } from '../scene/sun-shade.js';

export const SKIN_COLOR = 0xd9b99b;
export const COLORS = {
  // bluza: czerń z chłodnym odcieniem (pomarańczowe słońce złotej godziny nie robi z niej brązu),
  // na tyle jasna, żeby fałdy było widać także w cieniu; materiał bez połysku
  hoodie: 0x1c222c, hoodieLight: 0x363f4f, string: 0xd8d2c4,
  denim: 0x4d72a6, denimLight: 0x86a6cb, denimDark: 0x304f7a,
  shoe: 0x202023, sole: 0xe9e3d4, cap: 0x2b2d33,
  grip: 0x151515, wood: 0xc9a26b, deckBottom: 0x7a2a22, truck: 0x8f9398, wheel: 0xece4cf, bearing: 0x6d6f73,
};

// Wymiary ciała nad biodrem (m) — razem z BODY dają 1,78 m od podeszwy do czubka głowy.
const SPINE_Y = DIM.spine, NECK_Y = DIM.neck, HEAD_Y = DIM.head, SHOULDER = [DIM.shoulderHalf, DIM.shoulderUp];
const UPPER_ARM = DIM.upperArm, FOREARM = DIM.forearm;
// Wysokości stawów w pozie spoczynkowej (układ ciała: początek na podłożu pod środkiem deski).
const Y_HIP = BODY.deckTop + BODY.ankle + BODY.shin + BODY.thigh;
const Y_KNEE = Y_HIP - BODY.thigh, Y_ANKLE = Y_KNEE - BODY.shin;
const Y_SPINE = Y_HIP + SPINE_Y, Y_NECK = Y_SPINE + NECK_Y, Y_HEAD = Y_NECK + HEAD_Y;
const Y_SHOULDER = Y_SPINE + SHOULDER[1], Y_ELBOW = Y_SHOULDER - UPPER_ARM, Y_WRIST = Y_ELBOW - FOREARM;

// Deska budowana jest w wymiarach wzorca i na końcu skalowana w całości o BOARD_SCALE (buildBoard).
const TRUCK_Z0 = BODY.truckZ / BOARD_SCALE;            // m: oś trucka we wzorcu
const DECK = { len: 0.80, width: 0.20, thick: 0.013, bottom: 0.085, flat: 0.27, kick: 20 * Math.PI / 180,
  rows: 24, cols: 4 };
const WHEEL = { r: 0.027, w: 0.032, x: 0.085, seg: 12 };
// Pokaz deski w panelu: m w bok od ridera i nad podłożem, kołysanie (rad) i jego tempo (rad/s).
// near: o tyle bliżej kamery niż rider (najwyżej 40% odległości); floor: najmniejsza jasność grafiki w pokazie.
const PRESENT = { side: 0.66, near: 1.3, height: 1.05, sway: 0.5, speed: 1.3, floor: 0.7 };
const BENCH_SEAT = 0.45;                               // m: wierzch siedziska ławki (furniture.js)
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);
const band = (v, a, b, c, d) => clamp01((v - a) / (b - a)) * clamp01((d - v) / (d - c));   // 0..1..1..0
// Stały pseudolosowy rozrzut z położenia: lekkie zróżnicowanie odcienia wierzchołków.
const jitter = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s) - 0.5; };

const C = Object.fromEntries(Object.entries({ ...COLORS, skin: SKIN_COLOR }).map(([k, v]) => [k, lin(v)]));

// Materiał stroju i deski: kolor z wierzchołków, a ziarno tkaniny (i papieru ściernego) z szumu
// w układzie spoczynkowym siatki, więc wzór trzyma się materiału przy zginaniu.
// Lambert, bez odbłysku: na prawie czarnej tkaninie połysk od pomarańczowego słońca dawał brąz.
// extra: dodatek do shadera ({ key, patch(shader) }) — deska dokłada grafikę blatu i kolory kółek i trucków (board-look.js).
function fabricMaterial(extra = null) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.customProgramCacheKey = () => (extra ? `sesja-fabric-${extra.key}` : 'sesja-fabric');
  mat.onBeforeCompile = (shader) => {
    // cień budynków z mapy światła także na riderze (na low nie ma map cieni; blisko ridera z mapą cieni
    // ta część sama się wyłącza, więc cień nie jest podwójny)
    patchShade(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGrain;\nvarying float vGrain;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrain = aGrain;\nvRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGrain;
        varying vec3 vRest;
        float fabHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float fabNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(fabHash(i), fabHash(i + vec3(1, 0, 0)), f.x), mix(fabHash(i + vec3(0, 1, 0)), fabHash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(fabHash(i + vec3(0, 0, 1)), fabHash(i + vec3(1, 0, 1)), f.x), mix(fabHash(i + vec3(0, 1, 1)), fabHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float weave = fabNoise(vRest * vec3(150.0, 60.0, 150.0)) - 0.5;   // nitki: drobno w poziomie
          float wear = fabNoise(vRest * 21.0) - 0.5;                          // przetarcia
          diffuseColor.rgb *= 1.0 + vGrain * (0.22 * weave + 0.20 * wear);
        }
        // sesja-fabric-end`);
    if (extra) extra.patch(shader);
  };
  return mat;
}

// Szkielet z tabeli SKELETON (motion.js): kości bez obrotu w pozie spoczynkowej.
function buildSkeleton() {
  const b = {};
  for (const [name, parent, x, y, z] of SKELETON) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    if (parent) b[parent].add(bone);
    b[name] = bone;
  }
  return b;
}

// --- geometria -------------------------------------------------------------------------------

// Rura z pierścieni (od góry do dołu) wokół osi y, bez szwu: gładkie normalne dookoła.
// Pierścień: { y, rx, rz, cx, cz, tilt (y rośnie ku +z), shade }. sq < 1 daje przekrój bliższy prostokątowi.
function tube(rings, seg, { capTop = true, capBottom = true, sq = 1 } = {}) {
  const pos = [], shade = [], idx = [];
  for (const r of rings) {
    for (let i = 0; i < seg; i++) {
      const a = i / seg * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
      const dx = r.rx * Math.sign(s) * Math.abs(s) ** sq, dz = (r.rz ?? r.rx) * Math.sign(c) * Math.abs(c) ** sq;
      pos.push((r.cx || 0) + dx, r.y + (r.tilt || 0) * dz, (r.cz || 0) + dz);
      shade.push(r.shade ?? 1);
    }
  }
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < seg; i++) {
      const t0 = j * seg + i, t1 = j * seg + (i + 1) % seg, b0 = t0 + seg, b1 = t1 + seg;
      idx.push(t0, b0, b1, t0, b1, t1);
    }
  }
  const cap = (r, first, top) => {
    const c = pos.length / 3;
    pos.push(r.cx || 0, r.y + (top ? 0.25 : -0.25) * Math.min(r.rx, r.rz ?? r.rx), r.cz || 0);
    shade.push(r.shade ?? 1);
    for (let i = 0; i < seg; i++) {
      const a = first + i, b = first + (i + 1) % seg;
      if (top) idx.push(c, a, b); else idx.push(c, b, a);
    }
  };
  if (capTop) cap(rings[0], 0, true);
  if (capBottom) cap(rings[rings.length - 1], (rings.length - 1) * seg, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(shade, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Łata na powierzchni rury (kieszeń): siatka kątów a0..a1 i wysokości, odsunięta o off od przekroju at(y).
// taper zwęża górę łaty, drop obniża środek dolnej krawędzi (szpic kieszeni).
function patch(at, yTop, yBottom, a0, a1, { off = 0.006, rows = 2, cols = 3, taper = 0, drop = 0 } = {}) {
  const pos = [], shade = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows, mid = (a0 + a1) / 2, half = (a1 - a0) / 2 * (1 - taper * (1 - v));
    for (let i = 0; i <= cols; i++) {
      const u = i / cols, a = mid + half * (u * 2 - 1);
      const y = yTop + (yBottom - yTop) * v - (j === rows ? drop * (1 - Math.abs(u * 2 - 1)) : 0);
      const r = at(y);
      pos.push((r.cx || 0) + (r.rx + off) * Math.sin(a), y + (r.tilt || 0) * r.rz * Math.cos(a), (r.cz || 0) + (r.rz + off) * Math.cos(a));
      shade.push(i === 0 || i === cols || j === 0 || j === rows ? 1 : 0);    // 1 = brzeg (szew)
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const t0 = j * (cols + 1) + i, t1 = t0 + 1, b0 = t0 + cols + 1, b1 = b0 + 1;
      idx.push(t0, b0, b1, t0, b1, t1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(shade, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Przekrój rury na wysokości y (liniowo między pierścieniami).
function ringAt(rings) {
  return (y) => {
    let a = rings[0], b = rings[rings.length - 1];
    for (let i = 0; i + 1 < rings.length; i++) if (y <= rings[i].y && y >= rings[i + 1].y) { a = rings[i]; b = rings[i + 1]; break; }
    const t = a.y === b.y ? 0 : clamp01((a.y - y) / (a.y - b.y));
    const l = (k, d = 0) => (a[k] ?? d) + ((b[k] ?? d) - (a[k] ?? d)) * t;
    return { rx: l('rx'), rz: (a.rz ?? a.rx) + ((b.rz ?? b.rx) - (a.rz ?? a.rx)) * t, cx: l('cx'), cz: l('cz'), tilt: l('tilt') };
  };
}

// Wagi z wysokości: stops = [[y, kość], …] od góry; między kolejnymi wysokościami płynne przejście.
function chain(stops) {
  return (x, y) => {
    if (y >= stops[0][0]) return [[stops[0][1], 1]];
    for (let i = 0; i + 1 < stops.length; i++) {
      const [ya, a] = stops[i], [yb, b] = stops[i + 1];
      if (y <= ya && y >= yb) {
        if (a === b) return [[a, 1]];
        const t = (ya - y) / (ya - yb);
        return [[a, 1 - t], [b, t]];
      }
    }
    return [[stops[stops.length - 1][1], 1]];
  };
}

function ellipsoid(r, sx, sy, sz, w = 12, h = 8) {
  const g = new THREE.SphereGeometry(r, w, h);
  g.scale(sx, sy, sz);
  return g;
}

// Części ciała: [geometria w układzie ciała (poza spoczynkowa), kolor, ziarno, wagi].
// kolor: stała albo funkcja (v) → [r, g, b] liniowo, v = { x, y, z, nx, ny, nz, shade }.
// wagi: nazwa kości albo funkcja (x, y, z) → [[kość, waga], …].
function bodyParts() {
  const parts = [];
  const add = (geo, color, grain, weights) => parts.push({ geo, color, grain, weights });
  // miękka tkanina: spody fałd ciemniejsze, drobny rozrzut odcienia
  const cloth = (base, light) => (v) => {
    const k = (0.66 + 0.34 * (v.ny * 0.5 + 0.5)) * (1 + 0.10 * jitter(v.x, v.y, v.z));
    const valley = Math.min(1, v.shade);            // doliny fałd wyraźnie ciemniejsze od grzbietów
    return mul3(mix3(base, light, clamp01((v.shade - 1) * 5)), k * valley * valley);
  };
  const hoodie = cloth(C.hoodie, C.hoodieLight);

  // --- jeansy: siedzenie i dwie szerokie nogawki z fałdami nad butem
  const seat = [
    { y: Y_HIP + 0.060, rx: 0.160, rz: 0.115 },
    { y: Y_HIP + 0.010, rx: 0.186, rz: 0.138, cz: -0.004 },
    { y: Y_HIP - 0.060, rx: 0.200, rz: 0.154, cz: -0.012 },
    { y: Y_HIP - 0.130, rx: 0.196, rz: 0.152, cz: -0.014 },
    { y: Y_HIP - 0.195, rx: 0.164, rz: 0.128, cz: -0.010, shade: 0.9 },      // nisko opuszczony krok, węższy od ud
    { y: Y_HIP - 0.240, rx: 0.110, rz: 0.090, cz: -0.004, shade: 0.7 },
  ];
  const denim = (v) => {
    // przetarcia: przód ud i kolana, siedzenie; ciemniej w szwach po bokach i w dolinach fałd
    const front = Math.max(0, v.nz) * band(v.y, Y_KNEE - 0.12, Y_KNEE + 0.02, Y_HIP - 0.16, Y_HIP - 0.04);
    const back = Math.max(0, -v.nz) * band(v.y, Y_HIP - 0.26, Y_HIP - 0.18, Y_HIP - 0.08, Y_HIP);
    const ridge = clamp01((v.shade - 1) * 5);
    const fade = clamp01(0.75 * front + 0.22 * back + 0.6 * ridge + 0.25 * jitter(v.x * 3, v.y * 3, v.z * 3));
    const seam = 1 - 0.16 * Math.abs(v.nx) ** 6;
    const k = (0.82 + 0.18 * (v.ny * 0.5 + 0.5)) * seam * Math.min(1, v.shade);
    return mul3(mix3(mix3(C.denim, C.denimDark, clamp01((1 - v.shade) * 1.6)), C.denimLight, fade), k);
  };
  add(tube(seat, 14, { sq: 0.85 }), denim, 1, 'pelvis');
  // kieszenie z tyłu: naszyta łata, jaśniejsza od przetarcia, ze szpicem na dole
  const seatAt = ringAt(seat);
  const pocket = (v) => mul3(mix3(C.denim, C.denimLight, 0.35 + 0.3 * v.shade), 0.98 + 0.1 * jitter(v.x, v.y, v.z));
  for (const side of [1, -1]) {
    const mid = Math.PI + side * 0.60;
    add(patch(seatAt, Y_HIP - 0.085, Y_HIP - 0.195, mid - 0.33, mid + 0.33, { drop: 0.026, off: 0.011, rows: 2, cols: 2 }), pocket, 1, 'pelvis');
  }
  for (const [side, k] of [[1, 'L'], [-1, 'R']]) {
    const cx = side * BODY.hipHalf;
    const leg = [
      { y: Y_HIP + 0.000, rx: 0.090, rz: 0.100 },
      { y: Y_HIP - 0.070, rx: 0.106, rz: 0.114 },
      { y: Y_HIP - 0.160, rx: 0.111, rz: 0.120 },
      { y: Y_HIP - 0.270, rx: 0.108, rz: 0.114 },
      { y: Y_KNEE + 0.090, rx: 0.104, rz: 0.110, shade: 0.94 },
      { y: Y_KNEE + 0.035, rx: 0.102, rz: 0.110, cz: 0.004 },
      { y: Y_KNEE, rx: 0.103, rz: 0.112, cz: 0.008, shade: 1.1 },
      { y: Y_KNEE - 0.045, rx: 0.101, rz: 0.108, cz: 0.004, shade: 0.9 },
      { y: Y_KNEE - 0.140, rx: 0.102, rz: 0.106 },
      { y: Y_KNEE - 0.240, rx: 0.106, rz: 0.110, cz: -0.004 },
      // spiętrzone fałdy nad butem: nierówne grzbiety i doliny, tył nogawki niżej niż przód
      { y: Y_ANKLE + 0.120, rx: 0.108, rz: 0.113, cz: -0.006, shade: 0.92 },
      { y: Y_ANKLE + 0.092, rx: 0.117, rz: 0.123, cz: -0.002, tilt: 0.16, shade: 1.14 },
      { y: Y_ANKLE + 0.066, rx: 0.106, rz: 0.111, cz: -0.010, tilt: 0.05, shade: 0.66 },
      { y: Y_ANKLE + 0.036, rx: 0.120, rz: 0.127, cz: -0.004, tilt: 0.22, shade: 1.16 },
      { y: Y_ANKLE + 0.016, rx: 0.110, rz: 0.116, cz: -0.012, tilt: 0.26, shade: 0.7 },
      { y: Y_ANKLE - 0.006, rx: 0.118, rz: 0.126, cz: -0.010, tilt: 0.30, shade: 1.1 },
      { y: Y_ANKLE - 0.006, rx: 0.070, rz: 0.080, cz: -0.006, tilt: 0.30, shade: 0.3 },       // wnętrze nogawki
    ].map(r => ({ ...r, cx }));
    add(tube(leg, 12), denim, 1, chain([[Y_HIP + 0.03, 'pelvis'], [Y_HIP - 0.13, 'thigh' + k],
      [Y_KNEE + 0.07, 'thigh' + k], [Y_KNEE - 0.07, 'shin' + k]]));
  }

  // --- bluza: korpus z opuszczonym dołem i ściągaczem, rękawy z mankietem, kaptur na plecach
  const torso = [
    { y: Y_NECK + 0.020, rx: 0.062, rz: 0.062, cz: -0.004 },
    { y: Y_NECK - 0.012, rx: 0.108, rz: 0.086, cz: -0.006 },
    { y: Y_SHOULDER + 0.036, rx: 0.170, rz: 0.102, cz: -0.008 },
    { y: Y_SHOULDER + 0.010, rx: 0.236, rz: 0.112, cz: -0.007 },      // karczek obejmuje wszycie rękawów
    { y: Y_SHOULDER - 0.040, rx: 0.218, rz: 0.130, cz: -0.006 },
    { y: Y_SHOULDER - 0.100, rx: 0.200, rz: 0.138, cz: -0.002 },
    { y: Y_SPINE + 0.180, rx: 0.202, rz: 0.146, shade: 0.95 },
    { y: Y_SPINE + 0.080, rx: 0.204, rz: 0.154, cz: 0.004, shade: 1.05 },
    { y: Y_SPINE - 0.010, rx: 0.210, rz: 0.162, cz: 0.008, shade: 0.92 },
    { y: Y_HIP + 0.010, rx: 0.218, rz: 0.170, cz: 0.006, tilt: 0.08, shade: 1.12 },     // bluza opada na biodra
    { y: Y_HIP - 0.030, rx: 0.218, rz: 0.170, cz: 0.002, tilt: 0.14, shade: 0.78 },
    { y: Y_HIP - 0.048, rx: 0.203, rz: 0.158, tilt: 0.16, shade: 1.08 },                // ściągacz, z tyłu niżej
    { y: Y_HIP - 0.080, rx: 0.201, rz: 0.156, tilt: 0.16 },
    { y: Y_HIP - 0.076, rx: 0.150, rz: 0.110, tilt: 0.16, shade: 0.4 },
  ];
  const torsoW = chain([[Y_SPINE + 0.12, 'spine'], [Y_HIP - 0.02, 'pelvis']]);
  add(tube(torso, 16, { sq: 0.9, capTop: false }), hoodie, 1, torsoW);
  // kieszeń-kangurka z przodu
  add(patch(ringAt(torso), Y_SPINE + 0.085, Y_HIP - 0.005, -0.72, 0.72, { taper: 0.35, off: 0.008, cols: 4 }),
    (v) => mul3(mix3(C.hoodie, C.hoodieLight, v.shade), 1.0), 1, torsoW);
  // sznurki kaptura
  for (const side of [1, -1]) {
    const s = new THREE.BoxGeometry(0.007, 0.13, 0.007);
    s.rotateZ(side * 0.06);
    s.translate(side * 0.032, Y_NECK - 0.105, 0.128);
    add(s, C.string, 0.3, 'spine');
  }
  // kaptur: wałek wokół szyi i miękka bryła opadająca na plecy
  const collar = new THREE.TorusGeometry(0.078, 0.034, 6, 12);
  collar.rotateX(Math.PI / 2);
  collar.scale(1.12, 1, 1.0);
  collar.rotateX(0.42);
  collar.translate(0, Y_NECK + 0.012, -0.022);
  add(collar, (v) => hoodie({ ...v, shade: 1.06 }), 1, 'spine');
  const hood = ellipsoid(0.1, 1.5, 1.45, 0.6, 12, 8);
  {
    // płaska klapa zwężająca się ku dołowi, a nie kula na karku
    const p = hood.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = clamp01(-p.getY(i) / 0.145);
      p.setX(i, p.getX(i) * (1 - 0.55 * t * t));
      p.setZ(i, p.getZ(i) * (1 - 0.35 * t));
    }
    hood.computeVertexNormals();
  }
  hood.rotateX(0.30);
  hood.translate(0, Y_NECK - 0.085, -0.135);
  add(hood, (v) => hoodie({ ...v, shade: v.ny < -0.2 ? 0.75 : (v.nz < -0.3 ? 1.1 : 1) }), 1, 'spine');

  for (const [side, k] of [[1, 'L'], [-1, 'R']]) {
    const cx = side * SHOULDER[0];
    const sleeve = [
      { y: Y_SHOULDER - 0.004, rx: 0.046 },
      { y: Y_SHOULDER - 0.045, rx: 0.075, rz: 0.084 },
      { y: Y_SHOULDER - 0.100, rx: 0.076, rz: 0.082 },
      { y: Y_ELBOW + 0.085, rx: 0.071, rz: 0.076, shade: 0.94 },
      { y: Y_ELBOW + 0.030, rx: 0.069, rz: 0.073 },
      { y: Y_ELBOW, rx: 0.070, rz: 0.074, shade: 1.08 },
      { y: Y_ELBOW - 0.040, rx: 0.067, rz: 0.070, shade: 0.9 },
      { y: Y_WRIST + 0.110, rx: 0.065, rz: 0.068 },
      { y: Y_WRIST + 0.060, rx: 0.073, rz: 0.076, shade: 1.12 },      // rękaw zbiera się nad mankietem
      { y: Y_WRIST + 0.036, rx: 0.060, rz: 0.062, shade: 0.7 },
      { y: Y_WRIST + 0.028, rx: 0.046, rz: 0.048, shade: 1.05 },      // mankiet
      { y: Y_WRIST - 0.004, rx: 0.045, rz: 0.047 },
      { y: Y_WRIST - 0.002, rx: 0.030, rz: 0.030, shade: 0.4 },
    ].map(r => ({ ...r, cx }));
    add(tube(sleeve, 10), hoodie, 1, chain([[Y_ELBOW + 0.06, 'upperArm' + k], [Y_ELBOW - 0.06, 'forearm' + k]]));
    // dłoń: płaska, bez palców
    const hand = ellipsoid(0.05, 0.42, 1.2, 0.8, 8, 6);
    hand.translate(cx, Y_WRIST - 0.062, 0.004);
    add(hand, C.skin, 0.12, 'hand' + k);
    // but: jasna podeszwa i ciemna cholewka, płaski, szeroki nosek
    for (const g of shoeGeometries()) {
      g.translate(side * BODY.hipHalf, Y_ANKLE, 0);
      add(g, null, 0.3, 'foot' + k);                    // kolory buta są już w geometrii
    }
  }

  // --- szyja, głowa bez twarzy, uszy, czapka z daszkiem
  const neck = new THREE.CylinderGeometry(0.052, 0.058, 0.13, 10, 1, true);
  neck.translate(0, Y_NECK + 0.045, 0);
  add(neck, C.skin, 0.12, 'neck');
  const head = ellipsoid(0.1, 0.96, 1.15, 1.04, 16, 12);
  head.translate(0, Y_HEAD + 0.10, 0);
  add(head, C.skin, 0.12, 'head');
  for (const side of [1, -1]) {
    const ear = ellipsoid(0.026, 0.5, 1.25, 0.9, 6, 4);
    ear.translate(side * 0.094, Y_HEAD + 0.085, -0.008);
    add(ear, mul3(C.skin, 0.94), 0.12, 'head');
  }
  const dome = new THREE.SphereGeometry(0.104, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1.0, 1.0, 1.10);
  dome.translate(0, Y_HEAD + 0.116, 0);
  const visor = new THREE.CylinderGeometry(0.092, 0.092, 0.009, 12, 1, false, -Math.PI / 2, Math.PI);
  visor.scale(1, 1, 1.35);
  {
    // daszek wygięty: boki opadają, żeby z przodu nie znikał w kreskę
    const p = visor.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - 1.6 * p.getX(i) * p.getX(i));
    visor.computeVertexNormals();
  }
  visor.rotateX(0.34);
  visor.translate(0, Y_HEAD + 0.124, 0.056);
  const capCol = (v) => mul3(C.cap, (0.86 + 0.14 * (v.ny * 0.5 + 0.5)) * (1 + 0.08 * jitter(v.x, v.y, v.z)));
  add(dome, capCol, 0.8, 'head');
  add(visor, capCol, 0.8, 'head');
  return parts;
}

// But w układzie kostki: podeszwa na y = −BODY.ankle, palce ku +z. Kolory w atrybucie (twarde krawędzie).
function shoeGeometries() {
  // 28,5 cm, środek blisko osi deski: pięta i palce wystają poza blat po kilka cm
  const Z0 = -0.135, Z1 = 0.150, zc = (Z0 + Z1) / 2, half = (Z1 - Z0) / 2;
  const round = (g, hw, k) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const az = Math.abs(p.getZ(i) - zc), straight = half - hw;
      if (az > straight) { const t = Math.min(1, (az - straight) / hw); p.setX(i, p.getX(i) * Math.sqrt(1 - k * t * t)); }
    }
  };
  const paint = (g, fn) => {
    const p = g.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) col.set(fn(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  };
  const SOLE = 0.032, y0 = -BODY.ankle;
  const sole = new THREE.BoxGeometry(0.116, SOLE, Z1 - Z0, 2, 1, 6);
  sole.translate(0, y0 + SOLE / 2, zc);
  round(sole, 0.058, 0.8);
  paint(sole, (x, y) => mul3(C.sole, y < y0 + 0.004 ? 0.55 : 1));
  const upper = new THREE.BoxGeometry(0.110, 1, Z1 - Z0 - 0.010, 2, 1, 6);
  upper.translate(0, 0.5, zc);
  round(upper, 0.055, 0.85);
  const top = (z) => (z < -0.04 ? 0.034 : z < 0.045 ? 0.034 - (z + 0.04) / 0.085 * 0.034 : 0.0 - (z - 0.045) / 0.105 * 0.010);
  const p = upper.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const isTop = p.getY(i) > 0.5;
    if (isTop) { p.setY(i, top(p.getZ(i))); p.setX(i, p.getX(i) * 0.82); } else p.setY(i, y0 + SOLE);
  }
  paint(upper, (x, y, z) => mul3(C.shoe, 1 + 0.25 * jitter(x, y, z)));
  return [sole, upper];
}

function buildBody(mat) {
  const bones = buildSkeleton();
  const list = Object.values(bones);
  const index = Object.fromEntries(list.map((b, i) => [b.name, i]));
  const geos = [];
  for (const { geo, color, grain, weights } of bodyParts()) {
    const g = geo;
    const pos = g.attributes.position, nor = g.attributes.normal, sh = g.attributes.aShade, n = pos.count;
    const col = g.attributes.color ? g.attributes.color.array : new Float32Array(n * 3);
    const gr = new Float32Array(n), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    const v = {};
    for (let i = 0; i < n; i++) {
      v.x = pos.getX(i); v.y = pos.getY(i); v.z = pos.getZ(i);
      v.nx = nor.getX(i); v.ny = nor.getY(i); v.nz = nor.getZ(i);
      v.shade = sh ? sh.getX(i) : 1;
      if (!g.attributes.color) col.set(typeof color === 'function' ? color(v) : color, i * 3);
      gr[i] = grain;
      const w = typeof weights === 'function' ? weights(v.x, v.y, v.z) : [[weights, 1]];
      w.forEach(([name, k], j) => { si[i * 4 + j] = index[name]; sw[i * 4 + j] = k; });
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', pos);
    out.setAttribute('normal', nor);
    out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    out.setAttribute('aGrain', new THREE.Float32BufferAttribute(gr, 1));
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    out.setIndex(g.index);
    geos.push(out);
  }
  const group = new THREE.Group();
  group.add(bones.root);
  const mesh = new THREE.SkinnedMesh(mergeGeometries(geos), mat);
  mesh.name = 'rider-body';
  mesh.frustumCulled = false;            // granice z pozy spoczynkowej nie obejmują ruchu
  group.add(mesh);
  group.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(list), mesh.matrixWorld);
  return { group, bones, meshes: [mesh] };
}

// --- deska -----------------------------------------------------------------------------------

// Kolor, ziarno i rodzaj części deski z funkcji (x, y, z, i) → [r, g, b, ziarno, część (PART)].
// uv: współrzędne grafiki blatu (nos tekstury na nosie deski); poza blatem bez znaczenia.
function paintBoard(g, fn) {
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3), gr = new Float32Array(p.count), part = new Float32Array(p.count), uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const c = fn(p.getX(i), p.getY(i), p.getZ(i), i);
    col.set([c[0], c[1], c[2]], i * 3);
    gr[i] = c[3] || 0;
    part[i] = c[4] || 0;
    uv[i * 2] = deckU(p.getX(i), DECK.width); uv[i * 2 + 1] = deckV(p.getZ(i), DECK.len);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aGrain', new THREE.Float32BufferAttribute(gr, 1));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// Blat: prostopadłościan podzielony wzdłuż, końce zaokrąglone, nos i ogon uniesione.
// Wierzch to czarny papier ścierny, bok pokazuje jasną sklejkę, spód jest barwiony.
function deckGeometry() {
  const { len, width, thick, bottom, flat, kick, rows, cols } = DECK;
  const g = new THREE.BoxGeometry(width, thick, len, cols, 1, rows);
  const pos = g.attributes.position, face = g.attributes.normal.clone();
  const hw = width / 2, straight = len / 2 - hw;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i), az = Math.abs(z);
    if (az > straight) {
      const t = Math.min(1, (az - straight) / hw);
      pos.setX(i, pos.getX(i) * Math.sqrt(1 - t * t));
    }
    const rise = az > flat ? (az - flat) * Math.tan(kick) : 0;
    pos.setY(i, pos.getY(i) + bottom + thick / 2 + rise);
  }
  g.computeVertexNormals();
  return paintBoard(g, (x, y, z, i) => {
    const ny = face.getY(i);
    if (ny > 0.5) return [...C.grip, 1.6];
    if (ny < -0.5) {
      // starty lakier na nosie i ogonie odsłania drewno
      const worn = clamp01((Math.abs(z) - flat) / (len / 2 - flat)) * 0.7;
      return [...mix3(C.deckBottom, C.wood, worn), 0.5, PART.deck];
    }
    return [...C.wood, 0.4];
  });
}

function truckGeometries() {
  const parts = [];
  for (const z of [-TRUCK_Z0, TRUCK_Z0]) {
    const dir = Math.sign(z);
    const base = new THREE.BoxGeometry(0.056, 0.010, 0.082);
    base.translate(0, DECK.bottom - 0.005, z);
    const pivot = new THREE.CylinderGeometry(0.013, 0.019, 0.034, 6);       // sworzeń z gumkami
    pivot.rotateX(-dir * 0.35);
    pivot.translate(0, DECK.bottom - 0.026, z + dir * 0.006);
    const hanger = new THREE.CylinderGeometry(0.011, 0.016, 0.105, 6);       // wieszak: grubszy przy sworzniu
    hanger.rotateZ(Math.PI / 2);
    hanger.scale(1, 1.1, 1.5);
    hanger.translate(0, WHEEL.r + 0.004, z);
    const axle = new THREE.CylinderGeometry(0.0045, 0.0045, 2 * WHEEL.x + WHEEL.w + 0.008, 6);
    axle.rotateZ(Math.PI / 2);
    axle.translate(0, WHEEL.r, z);
    // kolor trucków i kółek daje materiał (uTruck, uWheel): w wierzchołkach zostaje samo cieniowanie
    for (const g of [base, pivot, hanger]) parts.push(paintBoard(g, () => [1, 1, 1, 0.15, PART.truck]));
    parts.push(paintBoard(axle, () => [0.7, 0.7, 0.7, 0, PART.truck]));
  }
  return parts;
}

function wheelGeometries() {
  const parts = [];
  for (const z of [-TRUCK_Z0, TRUCK_Z0]) {
    for (const x of [-WHEEL.x, WHEEL.x]) {
      // profil koła: fazowane krawędzie bieżnika, w środku ciemne łożysko
      const r = WHEEL.r, h = WHEEL.w / 2;
      const w = new THREE.LatheGeometry([[0.008, -h * 0.9], [r * 0.62, -h], [r, -h * 0.55], [r, h * 0.55], [r * 0.62, h], [0.008, h * 0.9]]
        .map(([a, b]) => new THREE.Vector2(a, b)), WHEEL.seg);
      w.rotateZ(Math.PI / 2);
      w.translate(x, r, z);
      parts.push(paintBoard(w, (px, py, pz) => {
        const d = Math.hypot(py - r, pz - z);
        const k = d < r * 0.8 ? 0.9 : 1;
        return d < r * 0.3 ? [...C.bearing, 0] : [k, k, k, 0.25, PART.wheel];
      }));
    }
  }
  return parts;
}

function buildBoard(mat) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const parts = [deckGeometry(), ...truckGeometries(), ...wheelGeometries()].map(g => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(parts);
  merged.scale(BOARD_SCALE, BOARD_SCALE, BOARD_SCALE);   // blat, trucki i koła w tej samej proporcji; spód kół zostaje na y = 0
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'board';
  group.add(mesh);
  return group;
}

const wrapPi = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

// Katalog z plikiem postaci: względem tego modułu, więc działa także, gdy gra leży w podfolderze.
const SKIN_BASE = new URL('../../assets/postac/', import.meta.url);
const SHOW_AFTER = 2000;

// asset: false wyłącza wczytywanie siatki z pliku (zostaje postać z kodu); domyślnie plik jest wczytywany
// tylko w przeglądarce. model.ready: obietnica → true, gdy siatka z pliku jest już rysowana.
// gear: inny sprzęt niż deska (bike-rider.js): { group, motion, step(pose, rider, dt, group) → rig, place(rig, pose, group), dispose(), shadowLength }.
export function createRiderModel({ asset = typeof window !== 'undefined', forceAuto = false, gear = null } = {}) {
  const look = createBoardLook();
  const mats = { body: fabricMaterial(), board: fabricMaterial(look) };
  const group = new THREE.Group();          // pozycja i kierunek deski (yaw: nos na +z)
  group.name = 'rider';
  const tilt = new THREE.Group();           // obrót całości w grindzie (np. boardslide)
  const board = gear ? gear.group : buildBoard(mats.board);
  const body = buildBody(mats.body);        // kości w układzie ridera: bokiem do jazdy ustawia je motion.js
  tilt.add(board, body.group);
  group.add(tilt);

  const stats = { drawCalls: 0, triangles: 0 };
  function count() {
    stats.drawCalls = 0; stats.triangles = 0;
    group.traverse((o) => {
      if (!o.isMesh) return;
      // cień słońca rzuca tylko ciało: deskę przy ziemi osadza cień kontaktowy, a jej przebieg w mapie cienia
      // byłby piątym wywołaniem rysowania ridera (limit 4: ciało, deska, cień kontaktowy, ciało w mapie cienia)
      o.castShadow = o.name !== 'board';
      o.receiveShadow = true;
      stats.drawCalls++;
      const g = o.geometry;
      stats.triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    });
  }
  count();

  // Siatka z pliku zastępuje postać z kodu w chwili, gdy jest gotowa; błąd wczytania niczego nie zmienia.
  const api = { group, apply, stats, shadow: null, placeShadow, motion: null, skin: null, ready: null, useSkin, setOutfit, outfit: [...DEFAULT_OUTFIT],
    gear,     // gear: sprzęt inny niż deska (rower) albo null — ujęcia ustawiają nim części roweru z nagrania
    setSetup, setup: { ...DEFAULT_SETUP }, deckReady: Promise.resolve(false), boardLook: look, presentDeck };
  // Strój (outfit.js): kolory bluzy, spodni i czapki na siatce z pliku; postać z kodu zostaje w swoich kolorach.
  function setOutfit(outfit) {
    api.outfit = cleanOutfit(outfit);
    if (api.skin) setSkinOutfit(api.skin.mesh.material, api.outfit);
    return api.outfit;
  }
  // Sprzęt (decks.js): grafika blatu, kolor kółek i trucków. Kolory od razu, grafika po wczytaniu pliku;
  // model.deckReady: obietnica → true, gdy grafika jest na desce (false: deska bez grafiki albo brak pliku).
  function setSetup(setup) {
    api.deckReady = look.setSetup(setup);
    api.setup = look.setup;
    return api.setup;
  }
  // Pokaz deski przy wyborze w panelu: druga kopia siatki (ta sama geometria i materiał) stoi obok ridera
  // spodem do kamery i lekko się kołysze. camera = null chowa pokaz. Poza pokazem nie ma dodatkowego rysowania.
  let show3d = null, showT = 0;
  const pv = { c: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), p: new THREE.Vector3(),
    up: new THREE.Vector3(0, 1, 0), m: new THREE.Matrix4(), inv: new THREE.Matrix4() };
  function presentDeck(camera, dt = 0) {
    if (!camera) { if (show3d) show3d.visible = false; return false; }
    if (!show3d) {
      // osobny materiał na tych samych uniformach: grafika nie ciemniejsza niż SHOW_FLOOR jej koloru, także pod słońce
      mats.show = fabricMaterial({ key: 'board-show', patch(shader) {
        look.patch(shader);
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
          `outgoingLight = max(outgoingLight, diffuseColor.rgb * ${PRESENT.floor.toFixed(2)});\n#include <opaque_fragment>`);
      } });
      show3d = new THREE.Mesh(board.children[0].geometry, mats.show);
      show3d.name = 'board-show';
      show3d.matrixAutoUpdate = false;
      show3d.frustumCulled = false;
      show3d.castShadow = false;
      group.add(show3d);
    }
    showT += Number.isFinite(dt) ? dt : 0;
    group.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    // środek pokazu: obok ridera po prawej stronie kadru, trochę bliżej kamery
    pv.x.setFromMatrixColumn(camera.matrixWorld, 0); pv.x.y = 0; pv.x.normalize();
    pv.p.copy(group.position).addScaledVector(pv.x, PRESENT.side);
    pv.c.copy(camera.position).sub(group.position); pv.c.y = 0;
    const camDist = pv.c.length();
    if (camDist > 1e-3) pv.p.addScaledVector(pv.c, Math.min(PRESENT.near, camDist * 0.4) / camDist);
    pv.p.y += PRESENT.height;
    pv.c.copy(camera.position).sub(pv.p); pv.c.y *= 0.35; pv.c.normalize();
    pv.c.applyAxisAngle(pv.up, PRESENT.sway * Math.sin(showT * PRESENT.speed));   // kołysanie wokół pionu
    pv.y.copy(pv.c).negate();                                   // spód (−y deski) patrzy na kamerę
    pv.z.copy(pv.up).addScaledVector(pv.y, -pv.up.dot(pv.y)).normalize();   // nos do góry
    pv.x.crossVectors(pv.y, pv.z);
    pv.p.addScaledVector(pv.y, -(DECK.bottom + DECK.thick / 2));  // środek blatu, nie punkt pod kółkami
    pv.m.makeBasis(pv.x, pv.y, pv.z).setPosition(pv.p);
    show3d.matrix.copy(pv.inv.copy(group.matrixWorld).invert()).multiply(pv.m);
    show3d.visible = group.visible;
    return true;
  }
  function useSkin(skin) {
    if (api.skin) { tilt.remove(api.skin.group); disposeSkin(api.skin); }
    else {
      tilt.remove(body.group);
      for (const m of body.meshes) { m.geometry.dispose(); m.skeleton.dispose(); }
      mats.body.dispose();
    }
    tilt.add(skin.group);
    api.skin = skin;
    setSkinOutfit(skin.mesh.material, api.outfit);
    count();
    if (motion.init) skin.rig.apply(motion.rig);      // od razu w bieżącej pozie, bez ruszania sprężyn
    return true;
  }
  function disposeSkin(skin) {
    const mat = skin.mesh.material, map = mat.map || (mat.uniforms && mat.uniforms.map && mat.uniforms.map.value);
    if (map && map.dispose) map.dispose();
    skin.mesh.geometry.dispose(); mat.dispose();
    if (skin.mesh.skeleton) skin.mesh.skeleton.dispose();
  }
  api.dispose = () => {
    clearTimeout(showTimer);
    if (api.skin) disposeSkin(api.skin);
    else { for (const m of body.meshes) { m.geometry.dispose(); m.skeleton.dispose(); } mats.body.dispose(); }
    if (gear) gear.dispose(); else board.children[0].geometry.dispose();
    mats.board.dispose(); look.dispose();
    if (mats.show) mats.show.dispose();
    contact.mesh.geometry.dispose(); contact.mesh.material.dispose();
    if (contact.sun) { contact.sun.geometry.dispose(); contact.sun.material.dispose(); }
  };
  // Dopóki plik postaci się wczytuje, rider nie jest rysowany (bez podmiany figurki z kodu na postać w trakcie gry);
  // po SHOW_AFTER ms pokazuje się to, co jest (wolne łącze, brak pliku).
  let showTimer = 0;
  const show = () => { clearTimeout(showTimer); group.visible = true; };
  if (asset) { group.visible = false; showTimer = setTimeout(show, SHOW_AFTER); }
  api.ready = asset
    ? loadRiderSkin(SKIN_BASE, { forceAuto }).then(useSkin).catch((err) => { console.warn('rider: postać z kodu —', err && err.message ? err.message : err); return false; })
      .then((ok) => { show(); return ok; })
    : Promise.resolve(false);

  // Cień kontaktowy leży w świecie, nie w grupie ridera: scena dodaje model.shadow obok model.group.
  const contact = createContactShadow();
  const heading = { yaw: 0, grind: false, roll: 0, groupYaw: 0, tilt: 0 };
  const tiltState = createTilt();   // [rampy]

  const motion = gear ? gear.motion : createMotion();
  // kości w kolejności tabeli (rodzic przed dzieckiem) i ich obroty w układzie ridera
  const chain = SKELETON.map(([name, parent]) => ({ name, bone: body.bones[name], abs: new THREE.Quaternion(), parent }));
  const absOf = Object.fromEntries(chain.map(c => [c.name, c.abs]));
  const qInv = new THREE.Quaternion(), qCarry = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);

  // dt: czas klatki w s; bez niego poza jest od razu docelowa (bez wygładzania).
  function apply(pose, rider, prev, alpha, dt) {
    const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
    const p = prev || rider;
    group.position.set(p.x + (rider.x - p.x) * a, p.y + (rider.y - p.y) * a, p.z + (rider.z - p.z) * a);
    // rysowany kierunek deski = yaw fizyki + zanikające odchylenie po lądowaniu pod kątem (rider.landYaw);
    // prev.yaw z main.js jest już rysowanym kierunkiem poprzedniego kroku
    const yawNow = rider.yaw + (Number.isFinite(rider.landYaw) ? rider.landYaw : 0);
    const yawPrev = prev ? prev.yaw : yawNow;
    group.rotation.set(0, yawPrev + wrapPi(yawNow - yawPrev) * a, 0);   // [rampy] zeruje pochylenie z poprzedniej klatki
    const grind = rider.mode === 'grind';
    const rig = gear ? gear.step(pose, rider, dt, group) : stepMotion(motion, pose, rider, dt);

    tilt.rotation.y = rig.rootYaw;
    heading.yaw = group.rotation.y + rig.rootYaw;
    heading.grind = grind;
    heading.roll = rig.board.p[2];
    // przy niesieniu deska leży w poprzek na siedzisku ławki trzymanej przed riderem
    const k = Number.isFinite(pose.carry) ? Math.max(0, Math.min(1, pose.carry)) : 0;
    const bp = rig.board.p, bq = rig.board.q;
    if (gear) gear.place(rig, pose, group);
    else {
    board.quaternion.set(bq[0], bq[1], bq[2], bq[3]);
    if (k > 0) board.quaternion.slerp(qCarry, k);
    board.position.set(bp[0] * (1 - k), bp[1] + (CARRY.holdLift + BENCH_SEAT - bp[1]) * k, bp[2] + (CARRY.holdDist - bp[2]) * k);
    }

    // [rampy] na rampie analitycznej cały rider stoi wzdłuż normalnej powierzchni (yaw zostaje w heading.groupYaw)
    heading.groupYaw = group.rotation.y; api.yawDraw = heading.groupYaw;
    heading.tilt = applyTilt(tiltState, group, heading.groupYaw, rider.mode, dt);
    if (api.skin) { api.skin.rig.apply(rig); if (gear && gear.after) gear.after(rig, api.skin); return; }
    body.bones.pelvis.position.set(rig.pelvis[0], rig.pelvis[1], rig.pelvis[2]);
    for (const c of chain) {
      const q = rig.q[c.name];
      c.abs.set(q[0], q[1], q[2], q[3]);
      if (c.parent) c.bone.quaternion.copy(qInv.copy(absOf[c.parent]).invert()).multiply(c.abs);
      else c.bone.quaternion.copy(c.abs);
    }
  }

  // Po apply: elipsa cienia na podłożu pod narysowanym położeniem ridera, wzdłuż deski.
  // projected: bez map cieni (low) dochodzi rzutowany cień słońca (model.sunShadow).
  function placeShadow(world, projected = false) {
    if (!group.visible) { contact.mesh.visible = false; if (contact.sun) contact.sun.visible = false; return contact.state; }
    // gleba: cień zostaje pod deską, która odjeżdża (ciało ma cień słońca)
    const gy = heading.groupYaw ?? group.rotation.y;
    const d = heading.roll, sy = Math.sin(gy), cy = Math.cos(gy);
    const st = contact.place(world, group.position.x + sy * d, group.position.y, group.position.z + cy * d, heading.yaw, heading.grind, projected);
    if (heading.tilt > 0.6) { contact.mesh.visible = false; if (contact.sun) contact.sun.visible = false; }   // [rampy] na stromej ścianie bez plamy cienia
    if (gear && gear.shadowLength && contact.mesh.visible) { const e = contact.mesh.matrix.elements, kz = gear.shadowLength; e[8] *= kz; e[9] *= kz; e[10] *= kz; }   // dłuższy sprzęt: dłuższa plama
    return st;
  }

  api.shadow = contact.mesh;
  api.sunShadow = contact.sun;
  api.motion = motion;
  return api;
}
