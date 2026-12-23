// Model BMX 20" do streetu, budowany w kodzie (geometria: bike-geometry.js). Jedna siatka ze sztywnym
// szkieletem — rama, przód (widelec + mostek + kierownica), dwa koła, korby, dwa pedały — czyli jedno
// wywołanie rysowania (drugie w mapie cieni). Kolory w wierzchołkach, połysk lakieru i metalu z atrybutu aGloss.
// Szprychy to dwa stożki na koło z wzorem liczonym w shaderze (z daleka zlewają się w mgiełkę zamiast migotać).
// Bez hamulców, cztery pegi. Pozę roweru (rig.board, rig.bike) liczy motion-bike.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchShade } from '../scene/sun-shade.js';
import { BIKE as B, GEO } from './bike-geometry.js';

// Kolory domyślne: surowa stal pod bezbarwnym lakierem, czarny osprzęt, opony z jasnym bokiem.
// frame: 'raw' albo kolor; fork: null = jak rama.
export const BIKE_COLORS = {
  frame: 'raw', fork: 0x17181b, bars: 0x17181b, stem: 0x17181b, rim: 0x1d1e21, hub: 0x8d9197, spoke: 0xa9adb2,
  tyre: 0x131314, wall: 0x8a7250, crank: 0x1a1b1e, sprocket: 0x1a1b1e, chain: 0x3b3e42, pedal: 0x1b1b1d,
  peg: 0x7d8186, grip: 0x141414, seat: 0x18181a, raw: 0x7f848b,
};
export const BONES = ['frame', 'front', 'wheelR', 'wheelF', 'crank', 'pedalL', 'pedalR'];
const BONE = Object.fromEntries(BONES.map((n, i) => [n, i]));

// szprychy: 9 par na stronę piasty, zaplot styczny (kąt między otworem piasty a obręczy), pół grubości w m
const SPOKE = { pairs: 9, cross: 0.78, half: 0.0011, veil: 0.2, hubR: 0.031, rimR: B.rimIn + 0.002, flange: 0.034, seg: 24 };
const SOLID = 100;       // aSpoke.x ≥ SOLID: zwykła ściana, nie stożek szprych
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const f = (v) => v.toFixed(5);

function bikeMaterial() {
  const mat = new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x7a7a7a, shininess: 60, alphaToCoverage: true });
  mat.name = 'bike';
  mat.customProgramCacheKey = () => 'sesja-bike';
  mat.onBeforeCompile = (shader) => {
    patchShade(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGloss;\nattribute vec3 aSpoke;\nvarying float vGloss;\nvarying vec2 vSpoke;\nvarying float vSpokeTurn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGloss = aGloss;\nvSpoke = aSpoke.xy;\nvSpokeTurn = aSpoke.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGloss;
        varying vec2 vSpoke;
        varying float vSpokeTurn;
        // Szprychy jako odcinki w płaszczyźnie koła (p: położenie względem osi, m). Zwraca pokrycie piksela.
        float bikeSeg(vec2 p, vec2 a, vec2 b) {
          vec2 ab = b - a, ap = p - a;
          return length(ap - ab * clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0));
        }
        float bikeSpokes(vec2 p, float turn) {
          float sector = ${f(2 * Math.PI / SPOKE.pairs)};
          float base = floor(atan(p.y, p.x) / sector) * sector + turn;
          float d = 1e3;
          for (int k = -3; k <= 3; k++) {
            float a = base + float(k) * sector, b = a + 0.5 * sector;
            d = min(d, bikeSeg(p, ${f(SPOKE.hubR)} * vec2(cos(a), sin(a)), ${f(SPOKE.rimR)} * vec2(cos(a + ${f(SPOKE.cross)}), sin(a + ${f(SPOKE.cross)}))));
            d = min(d, bikeSeg(p, ${f(SPOKE.hubR)} * vec2(cos(b), sin(b)), ${f(SPOKE.rimR)} * vec2(cos(b - ${f(SPOKE.cross)}), sin(b - ${f(SPOKE.cross)}))));
          }
          float w = max(length(fwidth(p)) * 0.7071, 1e-5), hw = ${f(SPOKE.half)};
          float line = clamp((min(d + 0.5 * w, hw) - max(d - 0.5 * w, -hw)) / w, 0.0, 1.0);
          // z daleka szprychy są cieńsze niż piksel: zostaje równa mgiełka zamiast pustego koła
          return max(line, ${f(SPOKE.veil)} * smoothstep(hw * 1.2, hw * 4.0, w));
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vSpoke.x < ${f(SOLID - 1)}) {
          float bikeA = bikeSpokes(vSpoke, vSpokeTurn);
          // bez wielopróbkowania: rozproszenie zamiast pokrycia
          float bikeN = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (bikeA < mix(max(bikeN, 0.04), 0.04, uMsaa)) discard;
          diffuseColor.a *= bikeA;
        }`)
      .replace('#include <specularmap_fragment>', '#include <specularmap_fragment>\nspecularStrength = vGloss;')
      .replace('reflectedLight.directDiffuse *= sesjaSunAt(vSesjaW);',
        'float bikeSun = sesjaSunAt(vSesjaW);\nreflectedLight.directDiffuse *= bikeSun;\nreflectedLight.directSpecular *= bikeSun;');
  };
  return mat;
}

// Mapa cieni: stożki szprych nie rzucają pełnej tarczy.
let depthMat = null;
function bikeDepthMaterial() {
  if (depthMat) return depthMat;
  depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depthMat.customProgramCacheKey = () => 'sesja-bike-depth';
  depthMat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec3 aSpoke;\nvarying float vSpoke;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvSpoke = aSpoke.x;');
    shader.fragmentShader = 'varying float vSpoke;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>\nif (vSpoke < ${f(SOLID - 1)}) discard;`);
  };
  return depthMat;
}

// --- geometria -------------------------------------------------------------------------------

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion();

// Rura między punktami a i b; r2: promień przy b.
function tube(a, b, r, seg = 8, r2 = r, open = false) {
  const A = V(a), Bv = V(b), d = Bv.clone().sub(A), len = d.length();
  const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, open);
  q4.setFromUnitVectors(Y, d.normalize());
  g.applyMatrix4(m4.compose(A.add(Bv).multiplyScalar(0.5), q4, new THREE.Vector3(1, 1, 1)));
  return g;
}
// Walec wzdłuż x ze środkiem w c.
function axle(c, r, len, seg = 10) {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  g.translate(c[0], c[1], c[2]);
  return g;
}
// Rura po łamanej z zaokrąglonymi zgięciami.
function bent(points, r, segs, seg = 8) {
  const curve = new THREE.CatmullRomCurve3(points.map(V), false, 'catmullrom', 0.12);
  return new THREE.TubeGeometry(curve, segs, r, seg, false);
}

// Opona i obręcz: przekroje obrócone wokół osi koła (x), środek w początku układu.
function wheelParts(C, at) {
  const lathe = (pts) => {
    const g = new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(r, x)), 32);
    g.rotateZ(-Math.PI / 2);
    return g;
  };
  const w = B.tyreW / 2, R = B.wheelR, rr = B.rimR;
  const tyre = lathe([[rr, -0.017], [rr + 0.012, -w * 0.93], [R - 0.022, -w], [R - 0.008, -w * 0.72], [R, -w * 0.3],
    [R, w * 0.3], [R - 0.008, w * 0.72], [R - 0.022, w], [rr + 0.012, w * 0.93], [rr, 0.017]]);
  const rim = lathe([[rr + 0.002, 0.018], [rr - 0.004, 0.019], [B.rimIn, 0.013], [B.rimIn - 0.002, 0],
    [B.rimIn, -0.013], [rr - 0.004, -0.019], [rr + 0.002, -0.018]]);
  const tread = R - 0.030;
  return [
    [tyre, (x, y, z) => (Math.hypot(y - at[1], z - at[2]) > tread ? C.tyre : C.wall), 0.06],
    [rim, C.rim, 0.55],
  ];
}

// Stożek szprych po jednej stronie piasty (obie strony ścian: przez koło widać też stożek z drugiej strony).
function spokeCone(side) {
  const { seg, hubR, rimR, flange } = SPOKE;
  const pos = [], sp = [], idx = [], turn = side > 0 ? 0 : Math.PI / SPOKE.pairs / 2;
  for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, s = Math.sin(a), c = Math.cos(a), r0 = hubR * 0.92, r1 = rimR * 1.01;
    pos.push(side * flange, r0 * c, r0 * s, side * 0.005, r1 * c, r1 * s);
    sp.push(r0 * c, r0 * s, turn, r1 * c, r1 * s, turn);
  }
  const n = pos.length / 3;
  for (let k = 0; k < n; k++) { pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); sp.push(sp[k * 3], sp[k * 3 + 1], sp[k * 3 + 2]); }
  for (let i = 0; i < seg; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, d, a, d, c, n + a, n + d, n + b, n + a, n + c, n + d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSpoke', new THREE.Float32BufferAttribute(sp, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function seatGeometry() {
  // grube siodło streetowe: elipsoida z szerokim tyłem, wąskim nosem i płaskim spodem
  const L = 0.250, W = 0.142, H = 0.056;
  const g = new THREE.SphereGeometry(0.5, 12, 8);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = z + 0.5;   // t: 0 tył … 1 nos
    const wide = 0.46 + 0.54 * Math.min(1, (1 - t) * 1.5) ** 0.8;
    p.setXYZ(i, x * W * wide, (y > 0 ? y : y * 0.35) * H * (1.15 - 0.4 * t), z * L);
  }
  g.computeVertexNormals();
  g.rotateX(-0.20);                                                  // nos w górę
  g.translate(GEO.seat[0], GEO.seat[1] - H * 0.5, GEO.seat[2]);
  return g;
}

// Części roweru: [geometria, kość, kolor (stały albo funkcja położenia), połysk].
function bikeParts(C) {
  const parts = [];
  const add = (g, bone, color, gloss) => parts.push([g, BONE[bone], color, gloss]);
  const { rear, front, bb, axisAt, clamp, barHalf, barPoint, seatTubeTop } = GEO;

  // --- rama
  const FR = 0.9;
  add(tube(axisAt(B.headBottom), axisAt(B.headTop), 0.0225, 10), 'frame', C.frame, FR);
  add(tube(GEO.topTube[0], GEO.topTube[1], 0.0165, 8), 'frame', C.frame, FR);
  add(tube(bb, axisAt(0.338), 0.0185, 8), 'frame', C.frame, FR);
  add(tube(bb, seatTubeTop, 0.0158, 8), 'frame', C.frame, FR);
  add(axle(bb, 0.0225, 0.072), 'frame', C.frame, FR);
  for (const s of [1, -1]) {
    const drop = [s * (B.hubRear / 2 + 0.004), rear[1], rear[2] + 0.004];
    add(tube([s * 0.031, bb[1] + 0.002, bb[2] - 0.018], drop, 0.0098, 6, 0.0085), 'frame', C.frame, FR);
    add(tube([s * 0.019, seatTubeTop[1] - 0.028, seatTubeTop[2] - 0.010], drop, 0.0082, 6, 0.0075), 'frame', C.frame, FR);
    const plate = new THREE.BoxGeometry(0.006, 0.045, 0.062);
    plate.translate(drop[0], rear[1], rear[2] - 0.004);
    add(plate, 'frame', C.frame, 0.4);
  }
  // siodło wsunięte do końca, krótka sztyca
  add(tube(seatTubeTop, [0, GEO.seat[1] - 0.03, GEO.seat[2] + 0.02], 0.0127, 6), 'frame', C.crank, 0.4);
  add(seatGeometry(), 'frame', C.seat, 0.12);
  // napęd: zębatka tylna i łańcuch (dwa pasy), oś i pegi tylne
  add(axle([B.chainX, rear[1], rear[2]], B.cogR, 0.008, 10), 'frame', C.chain, 0.6);
  for (const up of [1, -1]) {
    const a = [B.chainX, bb[1] + up * B.sprocketR, bb[2]], b = [B.chainX, rear[1] + up * B.cogR, rear[2]];
    const len = Math.hypot(b[1] - a[1], b[2] - a[2]);
    const g = new THREE.BoxGeometry(0.0055, 0.0085, len);
    g.rotateX(Math.atan2(a[1] - b[1], a[2] - b[2]) * -1);
    g.translate(B.chainX, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    add(g, 'frame', C.chain, 0.5);
  }
  const pegs = (axleAt, bone, hub) => {
    add(axle(axleAt, 0.0072, hub + 0.02, 6), bone, C.hub, 0.8);
    for (const s of [1, -1]) {
      const c = [s * (B.pegEnd - B.pegLen / 2), axleAt[1], axleAt[2]];
      add(axle(c, B.pegR, B.pegLen, 12), bone, (x) => (Math.abs(x) > B.pegEnd - 0.004 ? C.pegEnd : C.peg), 0.75);
    }
  };
  pegs(rear, 'frame', B.hubRear);

  // --- przód: widelec, mostek, kierownica, chwyty
  add(tube(axisAt(B.crown), axisAt(B.steererTop + 0.012), 0.0150, 8), 'front', C.stem, 0.7);
  add(axle(axisAt(B.crown), 0.0175, 0.128, 8), 'front', C.fork, FR);
  for (const s of [1, -1]) {
    const top = axisAt(B.crown), end = [s * (B.hubFront / 2 + 0.004), front[1], front[2]];
    add(tube([s * 0.055, top[1], top[2]], end, 0.0150, 8, 0.0105), 'front', C.fork, FR);
    const plate = new THREE.BoxGeometry(0.006, 0.040, 0.034);
    plate.translate(end[0], front[1] - 0.002, front[2]);
    add(plate, 'front', C.fork, 0.4);
  }
  // mostek top-load: korpus na rurze sterowej i jarzmo z zaciskiem kierownicy
  add(tube(axisAt(B.steererTop - 0.024), axisAt(B.steererTop + 0.014), 0.0215, 8), 'front', C.stem, 0.7);
  {
    const a = axisAt(B.steererTop - 0.004), body = new THREE.BoxGeometry(0.050, 0.036, B.stemReach + 0.030);
    body.lookAt(new THREE.Vector3(0, clamp[1] - a[1], clamp[2] - a[2]));
    body.translate(0, (a[1] + clamp[1]) / 2, (a[2] + clamp[2]) / 2);
    add(body, 'front', C.stem, 0.3);
  }
  add(axle(clamp, 0.0200, 0.052, 10), 'front', C.stem, 0.7);
  for (const s of [1, -1]) {
    const pts = barHalf.map(([x, y, z]) => barPoint([s * x, y, z]));
    add(bent(pts, B.barR, 18), 'front', C.bars, 0.85);
    // chwyt z kołnierzem i zaślepką
    const end = pts[pts.length - 1], prev = pts[pts.length - 2];
    const d = V(end).sub(V(prev)).normalize(), e = V(end);
    const g0 = e.clone().addScaledVector(d, -B.grip).toArray(), g1 = e.clone().addScaledVector(d, 0.004).toArray();
    add(tube(g0, g1, B.gripR, 10), 'front', C.grip, 0.08);
    add(tube(g0, e.clone().addScaledVector(d, -B.grip + 0.008).toArray(), B.gripR + 0.009, 10), 'front', C.grip, 0.08);
    add(tube(g1, e.clone().addScaledVector(d, 0.010).toArray(), B.gripR + 0.002, 10), 'front', C.barEnd, 0.5);
  }
  {
    // poprzeczka między ramionami kierownicy
    const a = barHalf[2], b = barHalf[3], t = (GEO.crossbar - a[1]) / (b[1] - a[1]), x = a[0] + (b[0] - a[0]) * t;
    add(tube(barPoint([-x, GEO.crossbar, 0]), barPoint([x, GEO.crossbar, 0]), 0.0085, 6, 0.0085, true), 'front', C.bars, 0.85);
  }
  pegs(front, 'front', B.hubFront);

  // --- koła
  for (const [bone, at, hub] of [['wheelR', rear, B.hubRear], ['wheelF', front, B.hubFront]]) {
    for (const [g, color, gloss] of wheelParts(C, at)) { g.translate(at[0], at[1], at[2]); add(g, bone, color, gloss); }
    add(axle(at, bone === 'wheelR' ? 0.0245 : 0.0185, hub - 0.030, 10), bone, C.hub, 1);
    for (const s of [1, -1]) {
      add(axle([s * SPOKE.flange, at[1], at[2]], SPOKE.hubR + 0.002, 0.004, 12), bone, C.hub, 1);
      const cone = spokeCone(s);
      cone.translate(at[0], at[1], at[2]);
      add(cone, bone, C.spoke, 0.8);
    }
  }

  // --- korby (lewa w przód), zębatka, pedały
  add(axle(bb, 0.0110, 2 * B.crankX + 0.012, 8), 'crank', C.crank, 0.7);
  for (const s of [1, -1]) {
    const a = [s * B.crankX, bb[1], bb[2]], b = [s * B.crankX, bb[1], bb[2] + s * B.crank];
    const arm = tube(a, b, 0.0135, 8, 0.0115);
    arm.translate(-a[0], 0, 0); arm.scale(0.72, 1, 1); arm.translate(a[0], 0, 0);     // ramię spłaszczone
    add(arm, 'crank', C.crank, 0.7);
    add(axle([s * (B.crankX + 0.012), b[1], b[2]], 0.0065, 0.024, 6), 'crank', C.hub, 0.8);
    // pedał platformowy z tworzywa: korpus z wybraniem pośrodku
    const pc = [s * B.pedalX, b[1], b[2]];
    const body = new THREE.BoxGeometry(B.pedalSize - 0.008, B.pedalThick, B.pedalSize, 2, 1, 2);
    const p = body.attributes.position;
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 1e-6 && Math.abs(p.getZ(i)) < 1e-6) p.setY(i, p.getY(i) * 0.55);
    body.computeVertexNormals();
    body.translate(pc[0], pc[1], pc[2]);
    add(body, s > 0 ? 'pedalL' : 'pedalR', C.pedal, 0.25);
  }
  {
    const disc = new THREE.CylinderGeometry(B.sprocketR, B.sprocketR, 0.004, 22);
    disc.rotateZ(Math.PI / 2);
    disc.translate(B.chainX, bb[1], bb[2]);
    add(disc, 'crank', C.sprocket, 0.22);
    const teeth = new THREE.CylinderGeometry(B.sprocketR + 0.003, B.sprocketR + 0.003, 0.0055, 22, 1, true);
    teeth.rotateZ(Math.PI / 2);
    teeth.translate(B.chainX, bb[1], bb[2]);
    add(teeth, 'crank', C.chain, 0.4);
  }
  return parts;
}

function buildGeometry(C) {
  const geos = [];
  for (const [g, bone, color, gloss] of bikeParts(C)) {
    g.deleteAttribute('uv');
    const pos = g.attributes.position, n = pos.count;
    const col = new Float32Array(n * 3), gl = new Float32Array(n).fill(gloss);
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      col.set(typeof color === 'function' ? color(pos.getX(i), pos.getY(i), pos.getZ(i)) : color, i * 3);
      si[i * 4] = bone; sw[i * 4] = 1;
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aGloss', new THREE.Float32BufferAttribute(gl, 1));
    if (!g.attributes.aSpoke) {
      g.setAttribute('aSpoke', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(SOLID), 3));
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    geos.push(g);
  }
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  return merged;
}

function palette(colors) {
  const c = { ...BIKE_COLORS, ...colors };
  if (c.frame === 'raw' || c.frame == null) c.frame = c.raw;
  if (c.fork == null) c.fork = c.frame;
  const C = {};
  for (const [k, v] of Object.entries(c)) if (typeof v === 'number') C[k] = lin(v);
  C.pegEnd = C.peg.map(v => v * 0.45);
  C.barEnd = C.bars;
  return C;
}

// colors: nadpisania BIKE_COLORS, np. { frame: 0x101113, fork: 0xc8372d }.
// Zwraca { group, mesh, bones, pose(rig), dispose, triangles }.
export function createBikeModel({ colors } = {}) {
  const group = new THREE.Group();
  group.name = 'bike';
  const { rear, front, bb, axis } = GEO;
  const bones = {};
  const bone = (name, parent, at, from = [0, 0, 0]) => {
    const b = new THREE.Bone();
    b.name = 'bike-' + name;
    b.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
    if (parent) bones[parent].add(b);
    bones[name] = b;
  };
  bone('frame', null, [0, 0, 0]);
  bone('front', 'frame', axis.p);
  bone('wheelR', 'frame', rear);
  bone('wheelF', 'front', front, axis.p);
  bone('crank', 'frame', bb);
  bone('pedalL', 'crank', [B.pedalX, bb[1], bb[2] + B.crank], bb);
  bone('pedalR', 'crank', [-B.pedalX, bb[1], bb[2] - B.crank], bb);

  const mesh = new THREE.SkinnedMesh(buildGeometry(palette(colors)), bikeMaterial());
  mesh.name = 'bike';
  mesh.frustumCulled = false;
  mesh.customDepthMaterial = bikeDepthMaterial();
  group.add(bones.frame, mesh);
  group.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(BONES.map(n => bones[n])), mesh.matrixWorld);

  const U = new THREE.Vector3(axis.u[0], axis.u[1], axis.u[2]);
  // rig: wynik stepBikeMotion — rig.board (rower w układzie ridera), rig.bike (kąty części).
  function pose(rig) {
    const p = rig.board.p, q = rig.board.q, b = rig.bike;
    group.position.set(p[0], p[1], p[2]);
    group.quaternion.set(q[0], q[1], q[2], q[3]);
    bones.front.quaternion.setFromAxisAngle(U, b.steer + b.bars);
    bones.wheelR.quaternion.setFromAxisAngle(X, b.wheel);
    bones.wheelF.quaternion.setFromAxisAngle(X, b.wheel);
    bones.crank.quaternion.setFromAxisAngle(X, b.crank);
    bones.pedalL.quaternion.setFromAxisAngle(X, b.pedal[0] - b.crank);
    bones.pedalR.quaternion.setFromAxisAngle(X, b.pedal[1] - b.crank);
  }
  function dispose() {
    mesh.geometry.dispose(); mesh.material.dispose(); mesh.skeleton.dispose();
  }
  const g = mesh.geometry;
  return { group, mesh, bones, pose, dispose, triangles: g.index.count / 3 };
}
