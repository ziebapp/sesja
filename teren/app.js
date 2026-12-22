// 66300sport — podgląd rzeźby terenu (roboczy, nie gra).
import * as THREE from 'three';
import { Orbita } from './sterowanie.js';

const $ = (s) => document.querySelector(s);
const pl = (v, d = 1) => v.toFixed(d).replace('.', ',');
const FOG = new THREE.Color(0xd7dbd0);
const SUN = new THREE.Vector3(-0.52, 0.40, -0.62).normalize();   // niskie, ciepłe światło z północnego zachodu (jak na mapach z cieniowaniem)
// tryby przewyższenia: wysokość = a · C (realna) + b · H (jak w grze)
const MODES = { 1: { a: 1, b: 0, step: 1, max: 9, label: '1×' }, 2: { a: 0, b: 1, step: 2, max: 15, label: '2×' }, 4: { a: 0, b: 2, step: 4, max: 30, label: '4×' } };
let mode = MODES[2];

const [meta, hbuf] = await Promise.all([
  fetch('dane/teren.json').then((r) => r.json()),
  fetch('dane/wysokosci.bin').then((r) => r.arrayBuffer()),
]);
const G = meta.grid, N = G.cols * G.rows;
const raw = new Uint16Array(hbuf);
const C = new Float32Array(N), H = new Float32Array(N);
for (let k = 0; k < N; k++) { C[k] = raw[k] / G.q - G.off; H[k] = raw[N + k] / G.q - G.off; }
const WX = (G.cols - 1) * G.cell, WZ = (G.rows - 1) * G.cell, X1 = G.x0 + WX, Z1 = G.z0 + WZ;

function sample(a, x, z) {
  const fx = Math.min(G.cols - 1, Math.max(0, (x - G.x0) / G.cell)), fz = Math.min(G.rows - 1, Math.max(0, (z - G.z0) / G.cell));
  const i = Math.min(G.cols - 2, Math.floor(fx)), j = Math.min(G.rows - 2, Math.floor(fz)), tx = fx - i, tz = fz - j, k = j * G.cols + i;
  const p = a[k] + (a[k + 1] - a[k]) * tx, q = a[k + G.cols] + (a[k + G.cols + 1] - a[k + G.cols]) * tx;
  return p + (q - p) * tz;
}
const ground = (x, z) => mode.a * sample(C, x, z) + mode.b * sample(H, x, z);

// ---------- scena ----------
const canvas = $('#widok');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setClearColor(FOG);
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG, 0.0006);
const camera = new THREE.PerspectiveCamera(42, 1, 2, 9000);
scene.add(new THREE.HemisphereLight(0xdfe8f2, 0x8a8674, 1.15));
const sun = new THREE.DirectionalLight(0xffe2b8, 2.3);
sun.position.copy(SUN); scene.add(sun);

// ---------- teren ----------
// tekstura wysokości: R = realna, G = jak w grze, B = rzeka (węzły leżące dokładnie na lustrze, 0 m)
const half = new Uint16Array(N * 4), ONE = THREE.DataUtils.toHalfFloat(1), RIVER = Math.round(G.off * G.q);
for (let k = 0; k < N; k++) { half[k * 4] = THREE.DataUtils.toHalfFloat(C[k]); half[k * 4 + 1] = THREE.DataUtils.toHalfFloat(H[k]); half[k * 4 + 2] = raw[N + k] === RIVER ? ONE : 0; half[k * 4 + 3] = ONE; }
const tH = new THREE.DataTexture(half, G.cols, G.rows, THREE.RGBAFormat, THREE.HalfFloatType);
tH.magFilter = tH.minFilter = THREE.LinearFilter; tH.needsUpdate = true;
const tCol = await new THREE.TextureLoader().loadAsync('dane/' + meta.texture.file);
tCol.flipY = false; tCol.colorSpace = THREE.SRGBColorSpace; tCol.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); tCol.needsUpdate = true;

const NX = 304, NZ = 170;      // 303 × 169 × 2 = 102 414 trójkątów
const tGeo = new THREE.BufferGeometry();
const tPos = new Float32Array(NX * NZ * 3), tUv = new Float32Array(NX * NZ * 2), tC = new Float32Array(NX * NZ), tHh = new Float32Array(NX * NZ);
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
  const k = j * NX + i, u = i / (NX - 1), v = j / (NZ - 1), x = G.x0 + u * WX, z = G.z0 + v * WZ;
  tPos[k * 3] = x; tPos[k * 3 + 2] = z; tUv[k * 2] = u; tUv[k * 2 + 1] = v;
  tC[k] = sample(C, x, z); tHh[k] = sample(H, x, z);
}
const tIdx = new Uint32Array((NX - 1) * (NZ - 1) * 6);
for (let j = 0, o = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
  const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
  tIdx[o++] = a; tIdx[o++] = c; tIdx[o++] = b; tIdx[o++] = b; tIdx[o++] = c; tIdx[o++] = d;
}
tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
tGeo.setAttribute('uv', new THREE.BufferAttribute(tUv, 2));
tGeo.setIndex(new THREE.BufferAttribute(tIdx, 1));
tGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3((G.x0 + X1) / 2, 0, (G.z0 + Z1) / 2), 1200);

const COMMON = /* glsl */`
  uniform vec3 uFog; uniform float uFogK; uniform vec2 uWorld;
  vec3 haze(vec3 col, vec2 uv, float dist) {
    float d = min(min(uv.x, 1.0 - uv.x) * uWorld.x, min(uv.y, 1.0 - uv.y) * uWorld.y);
    float edge = smoothstep(0.0, 110.0, d);
    float f = 1.0 - exp(-dist * dist * uFogK * uFogK);
    return mix(uFog, col, edge * (1.0 - f));
  }`;
const U = {
  tCol: { value: tCol }, tH: { value: tH }, uMix: { value: new THREE.Vector2(0, 1) }, uHSize: { value: new THREE.Vector2(G.cols, G.rows) },
  uWorld: { value: new THREE.Vector2(WX, WZ) }, uSun: { value: SUN }, uStep: { value: 2 }, uHMax: { value: 15 }, uHyp: { value: 0 },
  uFog: { value: FOG }, uFogK: { value: 0.0006 }, uCam: { value: new THREE.Vector3() }, uRelief: { value: 3.2 },
};
const tMat = new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: /* glsl */`
    varying vec2 vUv; varying float vDist; varying vec3 vW;
    void main() { vUv = uv; vW = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = length(mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tCol, tH; uniform vec2 uMix, uHSize; uniform vec3 uSun; uniform float uStep, uHMax, uHyp, uRelief; uniform vec3 uCam;
    varying vec2 vUv; varying float vDist; varying vec3 vW;
    ${COMMON}
    float hAt(vec2 uv) { return dot(texture2D(tH, uv * (uHSize - 1.0) / uHSize + 0.5 / uHSize).rg, uMix); }
    vec3 ramp(float t) {
      vec3 c = mix(vec3(0.247, 0.514, 0.569), vec3(0.451, 0.678, 0.424), smoothstep(0.0, 0.28, t));
      c = mix(c, vec3(0.886, 0.824, 0.486), smoothstep(0.28, 0.55, t));
      c = mix(c, vec3(0.847, 0.545, 0.294), smoothstep(0.55, 0.78, t));
      return mix(c, vec3(0.651, 0.263, 0.184), smoothstep(0.78, 1.0, t));
    }
    void main() {
      float e = 3.0;                                    // metry: szeroka różnica centralna = miękkie cieniowanie
      vec2 dx = vec2(e / uWorld.x, 0.0), dz = vec2(0.0, e / uWorld.y);
      float h = hAt(vUv);
      float sx = (hAt(vUv + dx) - hAt(vUv - dx)) / (2.0 * e), sz = (hAt(vUv + dz) - hAt(vUv - dz)) / (2.0 * e);
      float slope = length(vec2(sx, sz));
      vec3 n = normalize(vec3(-sx * uRelief, 1.0, -sz * uRelief));      // cieniowanie z podbitym nachyleniem (jak na mapach)
      float flat0 = uSun.y, lit = max(dot(n, uSun), 0.0);
      vec3 alb = texture2D(tCol, vUv).rgb;
      alb = mix(alb, pow(ramp(clamp(h / uHMax, 0.0, 1.0)), vec3(2.2)), uHyp * 0.86);
      float shade = 0.56 + 1.10 * lit / max(flat0, 0.05) * 0.44;          // płaski teren = 1,0
      
      vec3 warm = mix(vec3(0.80, 0.86, 1.02), vec3(1.07, 1.0, 0.90), smoothstep(0.6, 1.25, shade));   // cień chłodny, światło ciepłe
      vec3 col = alb * shade * warm * mix(vec3(0.66, 0.78, 0.86), vec3(1.08, 1.05, 0.98), smoothstep(0.0, uHMax * 0.85, h));   // dolina chłodniejsza i ciemniejsza, wzniesienia jasne
      col *= 1.0 - 0.30 * smoothstep(0.05, 0.40, slope);                     // skarpy ciemniejsze niezależnie od kierunku światła
      float f = h / uStep, w = fwidth(f);
      float line = 1.0 - smoothstep(0.9, 1.9, abs(fract(f - 0.5) - 0.5) / max(w, 1e-5));
      line *= 1.0 - smoothstep(0.18, 0.5, w);                               // daleko linie znikają, zamiast migotać
      line *= step(0.5, f);
      col = mix(col, col * vec3(0.36, 0.30, 0.26), line * 0.62);
      // rzeka: płaskie lustro na poziomie 0 (w siatce gry woda leży dokładnie na 0), z odbiciem nieba przy płaskim kącie
      float river = smoothstep(0.42, 0.58, texture2D(tH, vUv * (uHSize - 1.0) / uHSize + 0.5 / uHSize).b);
      float fres = pow(1.0 - max(normalize(uCam - vW).y, 0.0), 3.0);
      col = mix(col, mix(vec3(0.085, 0.24, 0.36), vec3(0.62, 0.72, 0.76), fres * 0.7), river * 0.9);
      gl_FragColor = vec4(haze(col, vUv, vDist), 1.0);
      #include <colorspace_fragment>
    }`,
});
const terrain = new THREE.Mesh(tGeo, tMat);
scene.add(terrain);

// ---------- budynki: jedna siatka, jedno wywołanie ----------
// Ściany od najniższego punktu obrysu (budynek „wkopany” w stok), okap na realnej wysokości nad
// poziomem odniesienia = najwyższy punkt obrysu (najwyżej 4 m nad najniższym). Dach dwuspadowy
// tam, gdzie mapa ma dane dachu (oś kalenicy i wzniesienie), inaczej płaski.
const bld = { pos: [], col: [], bc: [], bh: [], off: [] };
const WALLS = [[0.86, 0.82, 0.74], [0.80, 0.76, 0.69], [0.90, 0.87, 0.80], [0.76, 0.74, 0.70], [0.84, 0.77, 0.66], [0.72, 0.70, 0.66]];
const ROOFS = [[0.62, 0.25, 0.17], [0.68, 0.30, 0.20], [0.55, 0.22, 0.16], [0.60, 0.29, 0.21]];
const FLAT = [0.42, 0.42, 0.41], BRICK = [0.60, 0.33, 0.25];
function tri(b, p0, p1, p2, col) {     // p = [x, off, z]; y = baza(tryb) + off
  for (const p of [p0, p1, p2]) { bld.pos.push(p[0], 0, p[2]); bld.off.push(p[1]); bld.bc.push(b.c); bld.bh.push(b.h); bld.col.push(col[0], col[1], col[2]); }
}
function upTri(b, p0, p1, p2, col) {    // trójkąt zwrócony do góry
  const ax = p1[0] - p0[0], az = p1[2] - p0[2], bx = p2[0] - p0[0], bz = p2[2] - p0[2];
  if (az * bx - ax * bz >= 0) tri(b, p0, p1, p2, col); else tri(b, p0, p2, p1, col);
}
meta.buildings.forEach((B, bi) => {
  let ring = [];
  for (let i = 0; i < B.o.length; i += 2) ring.push([B.o[i], B.o[i + 1]]);
  if (ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  if (ring.length < 3) return;
  const b = { c: B.b[0], h: B.b[1] };
  const refC = Math.min(B.t[0] - B.b[0], 4), refH = Math.min(B.t[1] - B.b[1], 4);
  // odniesienie zależy od trybu, więc wchodzi jako część „bazy”: dwa komplety wierzchołków nie są potrzebne,
  // bo off górnych wierzchołków liczymy względem bazy górnej (bg), a dolnych względem dolnej (bd)
  const bd = b, bg = { c: B.b[0] + refC, h: B.b[1] + refH };
  const wall = B.k === 'church' && /Jana/.test(B.n || '') ? BRICK : WALLS[bi % WALLS.length];
  const eave = B.h;
  if (B.r && B.r[1] > 0.4) {
    const [a, rise] = B.r, ux = Math.sin(a), uz = Math.cos(a);
    const tOf = (p) => -p[0] * uz + p[1] * ux;
    let t0 = Infinity, t1 = -Infinity;
    for (const p of ring) { const t = tOf(p); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    const tm = (t0 + t1) / 2, hf = Math.max(1e-6, (t1 - t0) / 2);
    const rr = (x, z) => rise * (1 - Math.abs(-x * uz + z * ux - tm) / hf);
    // punkty przecięcia obrysu z linią kalenicy, żeby ściany szczytowe dochodziły do dachu
    const cut = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], dp = tOf(p) - tm, dq = tOf(q) - tm;
      cut.push(p);
      if (dp * dq < -1e-9) { const s = dp / (dp - dq); cut.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s]); }
    }
    const roofCol = ROOFS[bi % ROOFS.length];
    wallsAndRoof(cut, bd, bg, eave, (x, z) => eave + rr(x, z), wall, roofCol, (p, q, r, col) => {
      // trójkąt dachu dzielony linią kalenicy
      const pts = [p, q, r], side = pts.map((v) => tOf(v) - tm);
      const pos = [], neg = [];
      for (let i = 0; i < 3; i++) {
        const A = pts[i], Bn = pts[(i + 1) % 3], sa = side[i], sb = side[(i + 1) % 3];
        if (sa >= 0) pos.push(A); if (sa <= 0) neg.push(A);
        if ((sa > 1e-9 && sb < -1e-9) || (sa < -1e-9 && sb > 1e-9)) { const s = sa / (sa - sb), m = [A[0] + (Bn[0] - A[0]) * s, A[1] + (Bn[1] - A[1]) * s]; pos.push(m); neg.push(m); }
      }
      for (const poly of [pos, neg]) for (let i = 1; i + 1 < poly.length; i++) {
        const P = (v) => [v[0], eave + rr(v[0], v[1]), v[1]];
        upTri(bg, P(poly[0]), P(poly[i]), P(poly[i + 1]), col);
      }
    });
  } else {
    wallsAndRoof(ring, bd, bg, eave, () => eave, wall, FLAT, (p, q, r, col) => upTri(bg, [p[0], eave, p[1]], [q[0], eave, q[1]], [r[0], eave, r[1]], col));
  }
  if (B.w) {      // wieża: trzon + hełm
    const w = B.w, hx = w.s[0] / 2, hz = w.s[1] / 2, c = w.c;
    const sq = [[c[0] - hx, c[1] - hz], [c[0] + hx, c[1] - hz], [c[0] + hx, c[1] + hz], [c[0] - hx, c[1] + hz]];
    wallsAndRoof(sq, bd, bg, w.sh, () => w.sh, wall, ROOFS[2], () => {});
    for (let i = 0; i < 4; i++) upTri(bg, [sq[i][0], w.sh, sq[i][1]], [sq[(i + 1) % 4][0], w.sh, sq[(i + 1) % 4][1]], [c[0], w.top, c[1]], B.k === 'townhall' ? [0.30, 0.42, 0.36] : ROOFS[2]);
  }
});
function wallsAndRoof(ring, bd, bg, eave, top, wallCol, roofCol, roofFn) {
  let area = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; area += p[0] * q[1] - q[0] * p[1]; }
  if (area > 0) ring = ring.slice().reverse();
  const push = (b, x, off, z, col) => { bld.pos.push(x, 0, z); bld.off.push(off); bld.bc.push(b.c); bld.bh.push(b.h); bld.col.push(col[0], col[1], col[2]); };
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], tp = top(p[0], p[1]), tq = top(q[0], q[1]);
    // dół na bazie dolnej (off 0), góra na bazie odniesienia
    push(bd, p[0], 0, p[1], wallCol); push(bg, q[0], tq, q[1], wallCol); push(bd, q[0], 0, q[1], wallCol);
    push(bd, p[0], 0, p[1], wallCol); push(bg, p[0], tp, p[1], wallCol); push(bg, q[0], tq, q[1], wallCol);
  }
  const v2 = ring.map((p) => new THREE.Vector2(p[0], p[1]));
  for (const t of THREE.ShapeUtils.triangulateShape(v2, [])) roofFn(ring[t[0]], ring[t[1]], ring[t[2]], roofCol);
}
const bGeo = new THREE.BufferGeometry();
const bPos = new Float32Array(bld.pos), bBC = new Float32Array(bld.bc), bBH = new Float32Array(bld.bh), bOff = new Float32Array(bld.off);
bGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
bGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bld.col), 3));
const buildings = new THREE.Mesh(bGeo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
scene.add(buildings);

// ---------- drzewa (jedno wywołanie) ----------
const trees = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x4f7440, flatShading: true }), meta.trees.length);
scene.add(trees);

// ---------- most (NMT nie ma mostów) i linia przekroju ----------
const bridge = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0x9a9890 }));
scene.add(bridge);
const DECK = { 1: [3.6, 3.3], 2: [5.4, 4.8], 4: [10.8, 9.6] };      // końce płyty: w grze 5,4 i 4,8 m (projekt terenu, pkt 5.4)
const prof = (() => {      // punkty przekroju co 1 m
  const P = meta.profile.pts, out = [], marks = [];
  let d = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const len = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]), n = Math.max(1, Math.round(len));
    if (P[i][2]) marks.push({ d, name: P[i][2], x: P[i][0], z: P[i][1] });
    for (let s = 0; s < n; s++) out.push({ d: d + len * s / n, x: P[i][0] + (P[i + 1][0] - P[i][0]) * s / n, z: P[i][1] + (P[i + 1][1] - P[i][1]) * s / n });
    d += len;
  }
  const L = P[P.length - 1];
  out.push({ d, x: L[0], z: L[1] }); if (L[2]) marks.push({ d, name: L[2], x: L[0], z: L[1] });
  return { pts: out, marks, len: d };
})();
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(prof.pts.length * 2 * 3), pIdx = [];
for (let i = 0; i < prof.pts.length - 1; i++) pIdx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setIndex(pIdx);
const profLine = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ color: 0xffd36b, side: THREE.DoubleSide, fog: false }));
profLine.visible = false; profLine.frustumCulled = false; scene.add(profLine);

// ---------- przeliczenie wysokości dla trybu ----------
const M4 = new THREE.Matrix4(), Qn = new THREE.Quaternion(), V1 = new THREE.Vector3(), V2 = new THREE.Vector3();
function applyMode() {
  const { a, b } = mode;
  for (let k = 0; k < NX * NZ; k++) tPos[k * 3 + 1] = a * tC[k] + b * tHh[k];
  tGeo.attributes.position.needsUpdate = true;
  for (let k = 0; k < bOff.length; k++) bPos[k * 3 + 1] = a * bBC[k] + b * bBH[k] + bOff[k];
  bGeo.attributes.position.needsUpdate = true; bGeo.computeVertexNormals(); bGeo.computeBoundingSphere();
  meta.trees.forEach((t, i) => {
    V1.set(t[0], ground(t[0], t[1]) + t[2] * 0.62, t[1]); V2.set(t[3], t[2] * 0.42, t[3]);
    trees.setMatrixAt(i, M4.compose(V1, Qn.identity(), V2));
  });
  trees.instanceMatrix.needsUpdate = true; trees.computeBoundingSphere();
  const A = meta.bridge.axis, dk = DECK[mode === MODES[1] ? 1 : mode === MODES[2] ? 2 : 4];
  const len = Math.hypot(A[2] - A[0], A[3] - A[1]);
  bridge.position.set((A[0] + A[2]) / 2, (dk[0] + dk[1]) / 2 - 0.3, (A[1] + A[3]) / 2);
  bridge.scale.set(meta.bridge.width, 0.6, Math.hypot(len, dk[1] - dk[0]));
  bridge.lookAt(A[2], dk[1] - 0.3, A[3]);
  // wstęga przekroju: 1,4 m szerokości, 0,35 m nad terenem
  for (let i = 0; i < prof.pts.length; i++) {
    const p = prof.pts[i], q = prof.pts[Math.min(prof.pts.length - 1, i + 1)], r = prof.pts[Math.max(0, i - 1)];
    let nx = -(q.z - r.z), nz = q.x - r.x; const l = Math.hypot(nx, nz) || 1; nx *= 0.7 / l; nz *= 0.7 / l;
    const y = Math.max(ground(p.x, p.z), 0) + 0.35;
    pPos.set([p.x - nx, y, p.z - nz, p.x + nx, y, p.z + nz], i * 6);
  }
  pGeo.attributes.position.needsUpdate = true;
  U.uMix.value.set(a, b); U.uStep.value = mode.step; U.uHMax.value = mode.max;
  $('#leg1').textContent = pl(mode.max / 2, mode.max % 2 ? 1 : 0); $('#leg2').textContent = mode.max + ' m';
  $('#leg-poz').textContent = `poziomice co ${mode.step} m`;
  drawChart(); labelHeights(); orbit.apply();
}

// ---------- kamera ----------
let dirty = true, flight = null, activeView = null;
const orbit = new Orbita(camera, canvas, {
  bounds: [G.x0 + 100, G.z0 + 100, X1 - 100, Z1 - 100], ground,
  onChange: () => { dirty = true; },
  onUser: () => { flight = null; setActive(null); },
});
// widoki: cel (x, z), kierunek, z którego patrzy kamera (wektor x, z od celu), kąt nad horyzontem, odległość
const VIEWS = {
  rynek: { t: [140, -60], from: [0.75, -1], el: 24, dist: 300 },
  zjazd: { t: [172, -88], from: [0.15, -1], el: 24, dist: 170 },
  park: { t: [214, 12], from: [0.5, -1], el: 27, dist: 200 },
  rzeka: { t: [225, -120], from: [1, -0.05], el: 16, dist: 230 },
  stadion: { t: [856, -140], from: [0.3, 1], el: 26, dist: 420 },
  miasto: { t: [430, -80], from: [0, 1], el: 33, dist: 1500 },
};
function viewState(id) {
  const v = VIEWS[id]; let { dist, el } = v, from = v.from, t = v.t;
  const asp = camera.aspect;
  if (id === 'miasto' && asp < 1) { from = [-1, 0.3]; t = [330, -80]; dist = 1150; el = 30; }    // pion: patrzymy wzdłuż miasta, z zachodu
  else if (asp < 1) dist *= 1.18;
  return { x: t[0], z: t[1], az: Math.atan2(from[0], from[1]), el: el * Math.PI / 180, dist };
}
function setActive(id) {
  activeView = id;
  for (const b of document.querySelectorAll('#widoki button')) b.classList.toggle('on', b.dataset.widok === id);
}
function fly(id, instant = false) {
  const to = viewState(id); setActive(id);
  if (instant) { orbit.target.x = to.x; orbit.target.z = to.z; orbit.az = to.az; orbit.el = to.el; orbit.dist = to.dist; flight = null; orbit.apply(); return; }
  let daz = (to.az - orbit.az) % (2 * Math.PI); if (daz > Math.PI) daz -= 2 * Math.PI; if (daz < -Math.PI) daz += 2 * Math.PI;
  const from = { x: orbit.target.x, z: orbit.target.z, az: orbit.az, el: orbit.el, dist: orbit.dist };
  const travel = Math.hypot(to.x - from.x, to.z - from.z);
  flight = { from, to: { ...to, az: orbit.az + daz }, t0: performance.now(), dur: 900 + Math.min(1300, travel * 1.6), lift: Math.min(1.2, travel / 500) };
  dirty = true;
}
function stepFlight(now) {
  if (!flight) return;
  let t = Math.min(1, (now - flight.t0) / flight.dur);
  const e = t * t * (3 - 2 * t), { from: f, to } = flight, L = (k) => f[k] + (to[k] - f[k]) * e;
  orbit.target.x = L('x'); orbit.target.z = L('z'); orbit.az = L('az'); orbit.el = L('el');
  orbit.dist = Math.exp(Math.log(f.dist) + (Math.log(to.dist) - Math.log(f.dist)) * e) * (1 + flight.lift * Math.sin(Math.PI * e));   // w locie lekko w górę
  if (t >= 1) flight = null;
  orbit.apply();
}

// ---------- etykiety ----------
const labels = meta.labels.map((l) => {
  const el = document.createElement('div'); el.className = 'et';
  el.innerHTML = `${l.t}<small></small>`; $('#etykiety').appendChild(el);
  return { ...l, el, w: 0, h: 0, shown: false };
});
function labelHeights() {
  for (const l of labels) {
    const h = ground(l.p[0], l.p[1]);
    l.el.querySelector('small').textContent = l.id === 'most' ? '' : `${pl(h)} m`;
    l.w = l.el.offsetWidth; l.h = l.el.offsetHeight + 12;
  }
}
const PV = new THREE.Vector3();
function placeLabels() {
  const W = canvas.clientWidth, Hh = canvas.clientHeight, placed = [];
  const list = labels.map((l) => {
    PV.set(l.p[0], ground(l.p[0], l.p[1]) + Math.min(l.up, 8 + orbit.dist * 0.05), l.p[1]);
    const d = PV.distanceTo(camera.position); PV.project(camera);
    return { l, d, x: (PV.x * 0.5 + 0.5) * W, y: (-PV.y * 0.5 + 0.5) * Hh, ok: PV.z < 1 && PV.z > -1 };
  }).sort((a, b) => a.d - b.d);
  const top = $('.belka').offsetHeight, bottom = Hh - $('.dol').offsetHeight;
  for (const sel of ['#legenda', '#przekroj']) { const r = $(sel).getBoundingClientRect(); if (r.width) placed.push({ x0: r.left, x1: r.right, y0: r.top, y1: r.bottom }); }
  for (const it of list) {
    const { l } = it; let show = it.ok && it.x > 4 && it.x < W - 4 && it.y - l.h > top && it.y < bottom && it.d < Math.max(900, orbit.dist * 2.6);
    const r = { x0: it.x - l.w / 2 - 3, x1: it.x + l.w / 2 + 3, y0: it.y - l.h - 2, y1: it.y + 2 };
    if (show) for (const p of placed) if (r.x0 < p.x1 && p.x0 < r.x1 && r.y0 < p.y1 && p.y0 < r.y1) { show = false; break; }
    if (show) { placed.push(r); l.el.style.transform = `translate(-50%, -100%) translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px)`; }
    if (show !== l.shown) { l.el.style.visibility = show ? 'visible' : 'hidden'; l.shown = show; }
  }
}
for (const l of labels) l.el.style.visibility = 'hidden';

// ---------- przekrój ----------
const chart = $('#wykres');
function drawChart() {
  if ($('#przekroj').hidden) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = chart.clientWidth, Hh = chart.clientHeight;
  if (!W) return;
  chart.width = Math.round(W * dpr); chart.height = Math.round(Hh * dpr);
  const c = chart.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, Hh);
  const hs = prof.pts.map((p) => Math.max(0, ground(p.x, p.z))), real = prof.pts.map((p) => Math.max(0, sample(C, p.x, p.z)));
  const top = Math.max(...hs), yMax = Math.ceil(top / mode.step + 0.6) * mode.step;
  const L = 30, R = 8, T = 26, B = 20, pw = W - L - R, ph = Hh - T - B;
  const X = (d) => L + d / prof.len * pw, Y = (h) => T + ph - h / yMax * ph;
  c.font = '10.5px -apple-system, "Segoe UI", Roboto, sans-serif'; c.textBaseline = 'middle';
  for (let h = 0; h <= yMax + 1e-6; h += mode.step) {
    c.strokeStyle = h === 0 ? 'rgba(120,170,200,.9)' : 'rgba(255,255,255,.12)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(L, Math.round(Y(h)) + 0.5); c.lineTo(W - R, Math.round(Y(h)) + 0.5); c.stroke();
    c.fillStyle = '#a9aca3'; c.textAlign = 'right'; c.fillText(String(h), L - 5, Y(h));
  }
  c.textAlign = 'left'; c.fillStyle = '#a9aca3'; c.fillText('m', 4, T - 14);
  c.beginPath(); c.moveTo(X(0), Y(0));
  prof.pts.forEach((p, i) => c.lineTo(X(p.d), Y(hs[i]))); c.lineTo(X(prof.len), Y(0)); c.closePath();
  const g = c.createLinearGradient(0, T, 0, T + ph); g.addColorStop(0, 'rgba(255,211,107,.42)'); g.addColorStop(1, 'rgba(255,211,107,.06)');
  c.fillStyle = g; c.fill();
  c.beginPath(); prof.pts.forEach((p, i) => (i ? c.lineTo(X(p.d), Y(hs[i])) : c.moveTo(X(p.d), Y(hs[i]))));
  c.strokeStyle = '#ffd36b'; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
  if (mode !== MODES[1]) {      // realny teren dla porównania
    c.beginPath(); prof.pts.forEach((p, i) => (i ? c.lineTo(X(p.d), Y(real[i])) : c.moveTo(X(p.d), Y(real[i]))));
    c.setLineDash([3, 3]); c.strokeStyle = 'rgba(241,240,234,.6)'; c.lineWidth = 1; c.stroke(); c.setLineDash([]);
  }
  c.textBaseline = 'alphabetic';
  prof.marks.forEach((m, i) => {
    const h = Math.max(0, ground(m.x, m.z)), x = X(m.d);
    c.strokeStyle = 'rgba(255,255,255,.28)'; c.lineWidth = 1; c.beginPath(); c.moveTo(Math.round(x) + 0.5, Y(h)); c.lineTo(Math.round(x) + 0.5, T + ph); c.stroke();
    c.fillStyle = '#ffd36b'; c.beginPath(); c.arc(x, Y(h), 3, 0, 7); c.fill();
    const last = i === prof.marks.length - 1; c.textAlign = i === 0 ? 'left' : last ? 'right' : 'center';
    const tx = i === 0 ? L : last ? W - R : x, ty = i % 2 ? 22 : 10;
    c.fillStyle = '#f1f0ea'; c.fillText(`${m.name} ${pl(h)}`, tx, Math.min(ty, Y(h) - 7));
  });
  c.fillStyle = '#a9aca3'; c.textAlign = 'left'; c.fillText('0 m', L, Hh - 5); c.textAlign = 'right'; c.fillText(`${Math.round(prof.len)} m`, W - R, Hh - 5);
  let best = 0;      // największy spadek na 20 m
  for (let i = 0; i + 20 < hs.length; i++) best = Math.max(best, (hs[i] - hs[i + 20]) / (prof.pts[i + 20].d - prof.pts[i].d));
  $('#prz-opis').textContent = `Spadek ${pl(hs[0] - hs[hs.length - 1])} m na ${Math.round(prof.len)} m, najstromiej ${Math.round(best * 100)} %` + (mode !== MODES[1] ? '. Linia przerywana: realny teren.' : '.');
  $('#prz-nazwa').textContent = `${meta.profile.name} (${mode.label})`;
}

// ---------- interfejs ----------
for (const b of document.querySelectorAll('#widoki button')) b.addEventListener('click', () => fly(b.dataset.widok));
for (const b of document.querySelectorAll('[data-skala]')) b.addEventListener('click', () => {
  mode = MODES[b.dataset.skala];
  for (const o of document.querySelectorAll('[data-skala]')) o.classList.toggle('on', o === b);
  applyMode();
});
function setProfile(on) {
  $('#przekroj').hidden = !on; $('#btn-przekroj').setAttribute('aria-pressed', String(on)); profLine.visible = on;
  if (on) { drawChart(); if (activeView !== 'zjazd' && activeView !== 'rynek') fly('zjazd'); }
  dirty = true;
}
$('#btn-przekroj').addEventListener('click', () => setProfile($('#przekroj').hidden));
$('#prz-zamknij').addEventListener('click', () => setProfile(false));
$('#btn-kolory').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on)); U.uHyp.value = on ? 1 : 0; dirty = true;
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  labelHeights(); drawChart(); dirty = true;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));

function frame(now) {
  requestAnimationFrame(frame);
  stepFlight(now);
  if (!dirty) return;
  dirty = false;
  const k = 0.9 / (orbit.dist * 1.6 + 900);
  U.uFogK.value = k; scene.fog.density = k;
  U.uCam.value.copy(camera.position);
  renderer.render(scene, camera);
  placeLabels();
}

resize(); applyMode(); fly('rynek', true);
renderer.compile(scene, camera);
requestAnimationFrame(frame);
$('#laduje').classList.add('gotowe');
window.__teren = {
  ready: true, fly, views: Object.keys(VIEWS), ground, sample: (x, z) => ({ real: sample(C, x, z), gra: sample(H, x, z) }),
  flying: () => !!flight, info: () => ({ ...renderer.info.render, geometries: renderer.info.memory.geometries }),
  cam: () => ({ az: +orbit.az.toFixed(3), el: +orbit.el.toFixed(3), dist: Math.round(orbit.dist), x: Math.round(orbit.target.x), z: Math.round(orbit.target.z) }),
  setMode: (m) => document.querySelector(`[data-skala="${m}"]`).click(), profile: prof,
};
