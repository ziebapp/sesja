// Podgląd mapy: geometria miasta z wypieczonej mapy (three.js, bez DOM).
// Wszystko scalone w kilkanaście siatek, żeby cała mapa mieściła się w ok. 20 wywołaniach rysowania.
import * as THREE from 'three';
import { collisionShapesFor, grindEdgesFor } from '../src/map/furniture.js';
import { Surface } from '../src/vehicles/params.js';

// ---------------------------------------------------------------- kolory

const SURFACE_RGB = {
  [Surface.ASPHALT]: '#4b4a4b', [Surface.SLABS]: '#b8b0a4', [Surface.PAVERS]: '#a69a8b', [Surface.SETT]: '#86735f',
  [Surface.COBBLES]: '#7a6552', [Surface.YARD]: '#a39b8e', [Surface.GRASS]: '#5e7d39', [Surface.STAIRS]: '#aaa49a',
  [Surface.WATER]: '#3d6c8c', [Surface.OSB]: '#c99d5f',
};
const PLASTER = ['#e3d3bb', '#d9c3a5', '#cfae8c', '#c9b7a3', '#e8dcc8', '#b99a7d', '#d6c7a1', '#c4a58c'];
const BRICK_KINDS = new Set(['church', 'ruins', 'barn', 'water_tower', 'industrial', 'warehouse', 'presbytery']);
const NO_WINDOWS = new Set(['garage', 'ruins', 'barn', 'water_tower', 'service', 'outbuilding', 'transportation']);
const C = {
  granite: 0x8e8d8a, concrete: 0xa9a49b, steel: 0x2f3337, wood: 0x8a5a36, osb: 0xc8a066, brick: 0x8a4a3a,
  bush: 0x5a7a37, soil: 0x4a3a2a, kerb: 0xb3aea6, roof: 0x9c4a36, trunk: 0x5a4332, crown: 0x56743a,
  lampPole: 0x2b2e31, lampHead: 0xffd9a0, fence: 0x3b4044, canopy: 0x6b6f72, track: 0x3a3532,
};

const col = new THREE.Color();
function rgb(hex) { col.set(hex); return [col.r, col.g, col.b]; }       // liniowe (ColorManagement)

// ---------------------------------------------------------------- budowniczy siatek

// Niezindeksowane trójkąty z płaską normalną; kolejność wierzchołków dopasowana do żądanej normalnej.
class Builder {
  constructor(extra = 0) { this.p = []; this.n = []; this.c = []; this.e = extra ? [] : null; this.extra = extra; }
  get tris() { return this.p.length / 9; }
  tri(a, b, c, color, want = null, ex = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const L = Math.hypot(nx, ny, nz);
    if (!(L > 1e-12)) return;
    nx /= L; ny /= L; nz /= L;
    if (want && nx * want[0] + ny * want[1] + nz * want[2] < 0) {
      [b, c] = [c, b]; nx = -nx; ny = -ny; nz = -nz;
      if (ex) ex = [ex[0], ex[2], ex[1]];
    }
    this.p.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) { this.n.push(nx, ny, nz); this.c.push(...color); }
    if (this.e) for (let i = 0; i < 3; i++) this.e.push(...ex[i]);
  }
  quad(a, b, c, d, color, want, ex = null) {
    this.tri(a, b, c, color, want, ex && [ex[0], ex[1], ex[2]]);
    this.tri(a, c, d, color, want, ex && [ex[0], ex[2], ex[3]]);
  }
  // Prostopadłościan: środek, wymiary, obrót wokół +y (jak Object3D.rotation.y).
  box(cx, cy, cz, sx, sy, sz, rot, color, bottom = false) {
    const c = Math.cos(rot || 0), s = Math.sin(rot || 0), hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (lx, ly, lz) => [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
    const v = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz),
               P(-hx, hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), P(-hx, hy, hz)];
    const ctr = [cx, cy, cz];
    const faces = [[4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];   // spód tylko na życzenie
    if (bottom) faces.push([0, 1, 2, 3]);
    for (const f of faces) this.quad(v[f[0]], v[f[1]], v[f[2]], v[f[3]], color, outward(v, f, ctr));
  }
  // Bryła z czworokątnym wierzchem (corners [x,y,z]×4) i pionowymi bokami do podstawy.
  ramp(corners, base, color) {
    const top = corners, bot = corners.map(p => [p[0], base, p[2]]);
    this.quad(top[0], top[1], top[2], top[3], color, [0, 1, 0]);
    const cx = corners.reduce((a, p) => a + p[0], 0) / 4, cz = corners.reduce((a, p) => a + p[2], 0) / 4;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      if (top[i][1] - base < 1e-4 && top[j][1] - base < 1e-4) continue;
      const mx = (top[i][0] + top[j][0]) / 2 - cx, mz = (top[i][2] + top[j][2]) / 2 - cz;
      this.quad(bot[i], bot[j], top[j], top[i], color, [mx, 0, mz]);
    }
  }
  // Rura między punktami a i b.
  tube(a, b, r, color, sides = 6) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
    if (!(L > 1e-6)) return;
    const w = d.map(q => q / L);
    const h = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let u = [w[1] * h[2] - w[2] * h[1], w[2] * h[0] - w[0] * h[2], w[0] * h[1] - w[1] * h[0]];
    const ul = Math.hypot(...u); u = u.map(q => q / ul);
    const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    const ring = (p, k) => { const t = 2 * Math.PI * k / sides, cs = Math.cos(t) * r, sn = Math.sin(t) * r;
      return [p[0] + u[0] * cs + v[0] * sn, p[1] + u[1] * cs + v[1] * sn, p[2] + u[2] * cs + v[2] * sn]; };
    for (let k = 0; k < sides; k++) {
      const t = 2 * Math.PI * (k + 0.5) / sides;
      const n = [u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)];
      this.quad(ring(a, k), ring(b, k), ring(b, k + 1), ring(a, k + 1), color, n);
    }
  }
  // Wielościan z gotowych trójkątów (np. ikosaedr krzaka), przeskalowany i przesunięty.
  blob(tris, cx, cy, cz, sx, sy, sz, color) {
    for (let i = 0; i < tris.length; i += 9) {
      const a = [cx + tris[i] * sx, cy + tris[i + 1] * sy, cz + tris[i + 2] * sz];
      const b = [cx + tris[i + 3] * sx, cy + tris[i + 4] * sy, cz + tris[i + 5] * sz];
      const c = [cx + tris[i + 6] * sx, cy + tris[i + 7] * sy, cz + tris[i + 8] * sz];
      this.tri(a, b, c, color, [(a[0] + b[0] + c[0]) / 3 - cx, (a[1] + b[1] + c[1]) / 3 - cy, (a[2] + b[2] + c[2]) / 3 - cz]);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.e) g.setAttribute('aWall', new THREE.Float32BufferAttribute(this.e, this.extra));
    g.computeBoundingSphere();
    return g;
  }
}

function outward(v, f, ctr) {
  const m = [0, 0, 0];
  for (const i of f) { m[0] += v[i][0] / 4; m[1] += v[i][1] / 4; m[2] += v[i][2] / 4; }
  return [m[0] - ctr[0], m[1] - ctr[1], m[2] - ctr[2]];
}

const ICO = (() => {
  const g = new THREE.IcosahedronGeometry(1, 0);
  return Array.from(g.attributes.position.array);
})();

function ringArea(r) {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1]; }
  return a / 2;
}
const toV2 = r => { const o = []; for (let i = 0; i < r.length; i += 2) o.push(new THREE.Vector2(r[i], r[i + 1])); return o; };

// ---------------------------------------------------------------- tekstura nawierzchni

// Raster 0,25 m → tekstura RGBA w kroku `step` komórek (pełna rozdzielczość, gdy minStep = 1 i GPU pozwala).
export function surfaceTexture(map, raster, maxSize = 4096, minStep = 2) {
  const s = map.ground?.surface || {};
  const cols = s.cols || 1, rows = s.rows || 1;
  let step = Math.max(1, minStep);
  while (Math.ceil(cols / step) > maxSize || Math.ceil(rows / step) > maxSize) step *= 2;
  const w = Math.ceil(cols / step), h = Math.ceil(rows / step);
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    col.set(SURFACE_RGB[i] ?? '#777777');
    const srgb = col.clone().convertLinearToSRGB();
    lut[i * 3] = Math.round(srgb.r * 255); lut[i * 3 + 1] = Math.round(srgb.g * 255); lut[i * 3 + 2] = Math.round(srgb.b * 255);
  }
  const data = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) {
    const rr = Math.min(rows - 1, r * step);
    for (let c = 0; c < w; c++) {
      // próbka ze środka kroku, żeby tekstura nie była przesunięta względem krawężników
      const v = raster ? raster[Math.min(rows - 1, rr + (step >> 1)) * cols + Math.min(cols - 1, c * step + (step >> 1))] : 0;
      const o = (r * w + c) * 4;
      data[o] = lut[v * 3]; data[o + 1] = lut[v * 3 + 1]; data[o + 2] = lut[v * 3 + 2]; data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.needsUpdate = true;
  return { tex, width: w * step * (s.cell || 0.25), depth: h * step * (s.cell || 0.25) };
}

// Ziarno faktury w materiale nawierzchni: szum z pozycji w świecie, bez dodatkowych tekstur.
function addGrain(material, smooth = true) {
  if (smooth) material.defines = { ...(material.defines || {}), SURF_SMOOTH: 1 };
  material.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWp;
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <map_fragment>', `#ifdef USE_MAP
  // Raster nawierzchni to kategorie (asfalt, kostka, trawa…). Z bliska zamiast schodków po teksach:
  // kandydatami są kolory 4 najbliższych teksów, każdy dostaje sumę wag sześciennego B-splajnu z 4×4 teksów;
  // wygrywa najcięższy, a granica (izolinia wygładzonego pola) wychodzi gładka zamiast schodków co 0,25 m.
  // Z daleka (teks mniejszy od piksela) zwykłe próbkowanie z mipmapami.
  vec4 sampledDiffuseColor;
  {
    ivec2 tsz = textureSize(map, 0);
    vec2 tp = vMapUv * vec2(tsz) - 0.5;
    vec2 fw = fwidth(tp);
    float px = max(fw.x, fw.y);
    #ifdef SURF_SMOOTH
    if (px < 0.75) {
      ivec2 i0 = ivec2(floor(tp)), mx = tsz - 1;
      vec2 f = tp - floor(tp), f2 = f * f, f3 = f2 * f;
      vec2 wa[4];
      wa[0] = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
      wa[1] = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
      wa[2] = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
      wa[3] = f3 / 6.0;
      vec4 t[16]; float w[16];
      for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
        t[y * 4 + x] = texelFetch(map, clamp(i0 + ivec2(x - 1, y - 1), ivec2(0), mx), 0);
        w[y * 4 + x] = wa[x].x * wa[y].y;
      }
      vec4 cand[4]; cand[0] = t[5]; cand[1] = t[6]; cand[2] = t[9]; cand[3] = t[10];
      float sc[4];
      for (int k = 0; k < 4; k++) {
        float sk = 0.0;
        for (int j = 0; j < 16; j++) { vec4 d = t[j] - cand[k]; sk += dot(d, d) < 1e-6 ? w[j] : 0.0; }
        sc[k] = sk;
      }
      int b = 0;
      for (int k = 1; k < 4; k++) if (sc[k] > sc[b]) b = k;
      int o = -1; float so = -1.0;
      for (int k = 0; k < 4; k++) { vec4 d = cand[k] - cand[b]; if (dot(d, d) >= 1e-6 && sc[k] > so) { so = sc[k]; o = k; } }
      sampledDiffuseColor = cand[b];
      if (o >= 0) {
        // przejście szerokości ~1 piksela ekranu (w jednostkach wag)
        float e = max(px * 0.8, 0.01);
        sampledDiffuseColor = mix(cand[o], cand[b], 0.5 + 0.5 * smoothstep(0.0, e, sc[b] - so));
      }
    } else
    #endif
    sampledDiffuseColor = texture2D(map, vMapUv);
  }
  diffuseColor *= sampledDiffuseColor;
#endif
{
  float g = hh(floor(vWp.xz * 10.0)) * 0.07;
  diffuseColor.rgb *= 0.95 + g;
}`);
  };
  return material;
}

// Okna, cokół i gzyms w materiale ścian (aWall: x wzdłuż ściany, y wysokość, z wysokość budynku lub 0 bez okien).
function addFacade(material) {
  material.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aWall;\nvarying vec3 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWall;
float hw(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float along = vWall.x, y = vWall.y, H = abs(vWall.z);
  vec3 c = diffuseColor.rgb;
  if (y < 0.65) c *= 0.58;
  else if (y > H - 0.35) c *= 0.82;
  if (vWall.z > 0.0 && y > 1.0 && y < H - 0.8) {
    float fy = mod(y - 1.0, 3.2), fx = mod(along, 2.8);
    if (fy > 0.75 && fy < 2.35 && fx > 0.85 && fx < 1.95) {
      float k = hw(vec2(floor(along / 2.8), floor((y - 1.0) / 3.2)));
      c = mix(vec3(0.05, 0.06, 0.07), vec3(0.42, 0.30, 0.18), step(0.86, k) * 0.8) + 0.05 * k;
    } else if (fy > 0.62 && fy < 0.75 && fx > 0.75 && fx < 2.05) c *= 0.8;
  }
  diffuseColor.rgb = c;
}`);
  };
  return material;
}

// ---------------------------------------------------------------- scena miasta

/**
 * Buduje siatki miasta. Zwraca { groups, meshes, stats, labels }.
 * groups.blocksTop — wierzchy bloków (w trybie jazdy spłaszczane), groups.onBlocks — obiekty na blokach (obniżane).
 */
export function buildTown(map, raster, { maxTextureSize = 4096, anisotropy = 1, surfaceStep = 2, smoothSurface = true } = {}) {
  const kerbH = map.ground?.kerbH ?? 0.12;
  const [minX, minZ, maxX, maxZ] = map.bounds;
  const root = new THREE.Group();
  const meshes = {};
  const stats = {};

  // --- nawierzchnia: płaszczyzna mapy + wierzchy bloków, jedna tekstura z rastra
  const { tex, width, depth } = surfaceTexture(map, raster, maxTextureSize, surfaceStep);
  tex.anisotropy = anisotropy;
  const groundMat = addGrain(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 }), smoothSurface);
  const uvOf = (x, z) => [(x - minX) / width, (z - minZ) / depth];
  {
    const g = new THREE.BufferGeometry();
    const p = [minX, 0, minZ, maxX, 0, minZ, maxX, 0, maxZ, minX, 0, maxZ];
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([...uvOf(minX, minZ), ...uvOf(maxX, minZ), ...uvOf(maxX, maxZ), ...uvOf(minX, maxZ)], 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    const m = new THREE.Mesh(g, groundMat);
    m.receiveShadow = true;
    m.name = 'nawierzchnia';
    root.add(m); meshes.ground = m;
  }
  // otoczenie poza mapą: pola
  {
    const S = 6000;
    // 0,3 m pod nawierzchnią + przesunięcie głębi: bez migotania (z-fighting) przy przelocie z wysoka
    const m = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshStandardMaterial({
      color: 0x6f7a47, roughness: 1, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4,
    }));
    m.rotation.x = -Math.PI / 2;
    m.position.set((minX + maxX) / 2, -0.3, (minZ + maxZ) / 2);
    m.name = 'okolica';
    root.add(m); meshes.fields = m;
  }

  const kerbs = new Map((map.ground?.kerbs || []).map(k => [k.id, k]));
  {
    const p = [], uv = [], kb = new Builder();
    const kc = rgb(C.kerb);
    let tris = 0;
    for (const b of map.ground?.blocks || []) {
      const outer = kerbs.get(b.outer);
      if (!outer || outer.pts.length < 6) continue;
      const holes = (b.holes || []).map(id => kerbs.get(id)).filter(k => k && k.pts.length >= 6);
      const contour = toV2(outer.pts), hv = holes.map(h => toV2(h.pts));
      let faces;
      try { faces = THREE.ShapeUtils.triangulateShape(contour, hv); } catch { continue; }
      const all = [...contour, ...hv.flat()];
      for (const f of faces) {
        let [a, bb, c] = f.map(i => all[i]);
        // wierzch w górę: (b − a) × (c − a) w (x, z) ma mieć składową y > 0
        const cross = (bb.x - a.x) * (c.y - a.y) - (bb.y - a.y) * (c.x - a.x);
        if (cross > 0) [bb, c] = [c, bb];
        for (const v of [a, bb, c]) { p.push(v.x, kerbH, v.y); uv.push(...uvOf(v.x, v.y)); }
        tris++;
      }
    }
    // lica krawężników: jezdnia po lewej stronie kierunku obiegu
    for (const k of kerbs.values()) {
      const r = k.pts, n = r.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = r[i * 2], az = r[i * 2 + 1], bx = r[j * 2], bz = r[j * 2 + 1];
        const dx = bx - ax, dz = bz - az;
        kb.quad([ax, 0, az], [bx, 0, bz], [bx, kerbH, bz], [ax, kerbH, az], kc, [dz, 0, -dx]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(p.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, groundMat);
    m.receiveShadow = true;
    m.name = 'bloki';
    root.add(m); meshes.blocks = m;
    const km = new THREE.Mesh(kb.geometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
    km.receiveShadow = true;
    km.name = 'krawezniki';
    root.add(km); meshes.kerbs = km;
    stats.blockTris = tris; stats.kerbTris = kb.tris;
  }

  // --- budynki
  {
    const walls = new Builder(3), roofs = new Builder();
    for (const b of map.buildings || []) {
      if (!Array.isArray(b.outer) || b.outer.length < 6) continue;
      const h = Number.isFinite(b.h) ? b.h : 8;
      const tint = BRICK_KINDS.has(b.kind) ? '#a2614a' : PLASTER[((b.tint ?? 0) % 8 + 8) % 8];
      const wc = rgb(tint);
      const win = NO_WINDOWS.has(b.kind) ? -h : h;
      const rings = [b.outer, ...(b.holes || []).filter(r => Array.isArray(r) && r.length >= 6)];
      rings.forEach((r, ri) => {
        const n = r.length / 2, sg = Math.sign(ringArea(r)) * (ri === 0 ? 1 : -1);
        let along = 0;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const ax = r[i * 2], az = r[i * 2 + 1], bx = r[j * 2], bz = r[j * 2 + 1];
          const L = Math.hypot(bx - ax, bz - az);
          if (L < 1e-4) continue;
          const ex = (bx - ax) / L, ez = (bz - az) / L;
          walls.quad([ax, 0, az], [bx, 0, bz], [bx, h, bz], [ax, h, az], wc, [sg * ez, 0, -sg * ex],
            [[along, 0, win], [along + L, 0, win], [along + L, h, win], [along, h, win]]);
          along += L;
        }
      });
      // dach płaski
      const contour = toV2(b.outer), hv = (b.holes || []).filter(r => Array.isArray(r) && r.length >= 6).map(toV2);
      let faces = [];
      try { faces = THREE.ShapeUtils.triangulateShape(contour, hv); } catch { faces = []; }
      const all = [...contour, ...hv.flat()];
      const shade = 0.85 + ((b.tint ?? 0) % 8) * 0.03;
      const rc = rgb(C.roof).map(v => v * shade);
      for (const f of faces) {
        const [a, bb, c] = f.map(i => all[i]);
        roofs.tri([a.x, h, a.y], [bb.x, h, bb.y], [c.x, h, c.y], rc, [0, 1, 0]);
      }
    }
    const wm = new THREE.Mesh(walls.geometry(), addFacade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })));
    wm.castShadow = true; wm.receiveShadow = true; wm.name = 'sciany';
    const rm = new THREE.Mesh(roofs.geometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    rm.castShadow = true; rm.receiveShadow = true; rm.name = 'dachy';
    root.add(wm, rm); meshes.walls = wm; meshes.roofs = rm;
    stats.wallTris = walls.tris; stats.roofTris = roofs.tris;
  }

  // --- mała architektura: grupy materiałów × (na jezdni, na bloku)
  const GROUPS = ['stone', 'steel', 'wood', 'osb'];
  const B = { road: {}, block: {} };
  for (const lvl of ['road', 'block']) for (const g of GROUPS) B[lvl][g] = new Builder();
  const canopyRoofs = { road: new Builder(), block: new Builder() };                                      // dachy wiat osobno: w przelocie półprzezroczyste
  const STAIRS = { rise: 0.15, tread: 0.32 };
  const matGroup = m => (m === 0 ? 'steel' : m === 2 ? 'wood' : 'stone');
  const matColor = m => rgb(m === 0 ? C.steel : m === 2 ? C.wood : m === 1 ? C.granite : C.concrete);
  const RAMPY = new Set(['miniramp', 'quarter', 'kicker', 'funbox']);
  let objCount = 0;
  for (const obj of map.objects || []) {
    if (!obj || !Array.isArray(obj.p)) continue;
    const lvl = (obj.y ?? 0) > 0.01 ? 'block' : 'road';
    const G = B[lvl];
    let shapes;
    try { shapes = collisionShapesFor(obj); } catch { continue; }
    objCount++;
    const steelC = rgb(C.steel);
    for (const sh of shapes) {
      const thin = sh.kind === 'box' && sh.sx <= 0.06 && sh.sz <= 0.06;
      let g, color;
      if (obj.cls === 'rail' && sh.kind === 'box') continue;               // poręcz jako rura
      if (obj.cls === 'stairs' && sh.kind === 'ramp' && sh.surface === Surface.STAIRS) continue;   // stopnie osobno
      if (thin) { g = 'steel'; color = steelC; }
      else if (obj.cls === 'bench' || obj.cls === 'picnic') { g = 'wood'; color = rgb(C.wood); }
      else if (obj.cls === 'canopy') { g = 'steel'; color = rgb(C.canopy); }
      else if (obj.cls === 'fence') { g = 'steel'; color = rgb(C.fence); }
      else if (obj.cls === 'chimney') { g = 'stone'; color = rgb(C.brick); }
      else if (obj.cls === 'funbox' && sh.kind === 'box' && Math.abs(sh.sy - (obj.h + (obj.ledgeH || 0))) < 1e-6 && obj.ledgeH) {
        g = matGroup(obj.mat ?? 2); color = matColor(obj.mat ?? 2);
      } else if (RAMPY.has(obj.cls) || (sh.kind === 'ramp' && sh.surface === Surface.OSB)) { g = 'osb'; color = rgb(C.osb); }
      else { g = matGroup(obj.mat ?? 3); color = matColor(obj.mat ?? 3); }
      if (sh.kind === 'box') G[g].box(sh.cx, sh.cy, sh.cz, sh.sx, sh.sy, sh.sz, sh.rot, color);
      else G[g].ramp(sh.corners, obj.y ?? 0, color);
    }
    const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
    const W = (lx, lz) => [obj.p[0] + lx * c + lz * s, obj.p[1] - lx * s + lz * c];
    const y0 = obj.y ?? 0;
    if (obj.cls === 'stairs' && obj.n > 0) {                               // stopnie zamiast pochylni
      const H = obj.n * STAIRS.rise, mcol = matColor(obj.mat ?? 3), mg = matGroup(obj.mat ?? 3);
      for (let k = 1; k < obj.n; k++) {
        const [x, z] = W(0, (k - 0.5) * STAIRS.tread);
        const hh = H - k * STAIRS.rise;
        G[mg].box(x, y0 + hh / 2, z, obj.w, hh, STAIRS.tread, obj.rot, mcol);
      }
    }
    if (obj.cls === 'canopy') {                                            // dach wiaty (bez kolizji)
      canopyRoofs[lvl].box(obj.p[0], y0 + obj.h + 0.08, obj.p[1], obj.w, 0.16, obj.len, obj.rot, rgb(C.canopy), true);
    }
    if (obj.cls === 'planter') {                                           // ziemia i krzak
      const h = obj.h ?? 0.5;
      const r = obj.round ? 0.9 : Math.min((obj.w ?? 1.2), obj.len ?? 2) / 2 * 0.85;
      const sx = obj.round ? r : (obj.w ?? 1.2) / 2 * 0.8, sz = obj.round ? r : (obj.len ?? 2) / 2 * 0.8;
      G.stone.box(obj.p[0], y0 + h + 0.005, obj.p[1], sx * 2, 0.01, sz * 2, obj.rot, rgb(C.soil));
      G.stone.blob(ICO, obj.p[0], y0 + h + 0.45, obj.p[1], sx * 0.95, 0.55, sz * 0.95, rgb(C.bush));
    }
    // rury: poręcze, coping, poręcze schodów
    try {
      for (const e of grindEdgesFor(obj)) {
        if (e.type !== 'rail') continue;
        const pts = [];
        for (let i = 0; i < e.pts.length; i += 3) pts.push([e.pts[i], e.pts[i + 1], e.pts[i + 2]]);
        for (let i = 0; i + 1 < pts.length; i++) G.steel.tube(pts[i], pts[i + 1], 0.024, steelC);
        if (obj.cls === 'rail') {
          const a = pts[0], b = pts[pts.length - 1];
          const n = Math.max(2, Math.ceil(e.len / 2.2) + 1);
          for (let i = 0; i < n; i++) {
            const t = i / (n - 1), q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
            G.steel.tube([q[0], y0, q[2]], q, 0.02, steelC, 5);
          }
        }
      }
    } catch { /* nieznana klasa */ }
  }
  // tory: dwie szyny wzdłuż łamanej
  for (const t of map.tracks || []) {
    const p = t.pts;
    if (!Array.isArray(p)) continue;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], L = Math.hypot(dx, dz);
      if (L < 1e-3) continue;
      const nx = dz / L * 0.72, nz = -dx / L * 0.72;
      for (const sgn of [1, -1]) {
        B.road.steel.box((p[i] + p[i + 2]) / 2 + nx * sgn, 0.06, (p[i + 1] + p[i + 3]) / 2 + nz * sgn, 0.07, 0.12, L, Math.atan2(dx, dz), rgb(C.track));
      }
    }
  }
  const furnMat = {
    stone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, flatShading: false }),
    steel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.6 }),
    wood: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
    osb: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }),
  };
  const onBlocks = new THREE.Group(); onBlocks.name = 'na-blokach';
  const onRoad = new THREE.Group(); onRoad.name = 'na-jezdni';
  stats.furnitureTris = 0;
  for (const [lvl, grp] of [['road', onRoad], ['block', onBlocks]]) {
    for (const g of GROUPS) {
      const b = B[lvl][g];
      if (!b.tris) continue;
      const m = new THREE.Mesh(b.geometry(), furnMat[g]);
      m.castShadow = true; m.receiveShadow = true; m.name = `obiekty-${g}-${lvl}`;
      grp.add(m);
      stats.furnitureTris += b.tris;
    }
  }
  root.add(onRoad, onBlocks);
  const canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
  meshes.canopyRoofs = [];
  for (const [lvl, grp] of [['road', onRoad], ['block', onBlocks]]) {
    const b = canopyRoofs[lvl];
    if (!b.tris) continue;
    const m = new THREE.Mesh(b.geometry(), canopyMat);
    m.castShadow = true; m.receiveShadow = true; m.name = `dachy-wiat-${lvl}`;
    grp.add(m); meshes.canopyRoofs.push(m);
    stats.furnitureTris += b.tris;
  }
  meshes.canopyMat = canopyMat;
  stats.objects = objCount;

  // --- drzewa i latarnie: instancje
  const dummy = new THREE.Object3D();
  {
    const trees = (map.trees || []).filter(t => Array.isArray(t.p));
    const trunkG = new THREE.CylinderGeometry(0.16, 0.22, 1, 6); trunkG.translate(0, 0.5, 0);
    const crownG = new THREE.IcosahedronGeometry(1, 1);
    const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: C.trunk, roughness: 0.9 }), Math.max(1, trees.length));
    const crowns = new THREE.InstancedMesh(crownG, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), Math.max(1, trees.length));
    trees.forEach((t, i) => {
      const h = t.h ?? 8, cr = t.crownR ?? 2.5;
      const trunkH = Math.max(1.5, h - cr * 1.4);
      dummy.position.set(t.p[0], 0, t.p[1]); dummy.rotation.set(0, i * 1.7, 0); dummy.scale.set(1, trunkH, 1); dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(t.p[0], h - cr, t.p[1]); dummy.scale.set(cr, cr * 1.1, cr); dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      const k = ((i * 2654435761) >>> 0) / 4294967296;
      crowns.setColorAt(i, new THREE.Color(C.crown).multiplyScalar(0.8 + k * 0.4));
    });
    trunks.count = crowns.count = trees.length;
    trunks.castShadow = crowns.castShadow = true;
    trunks.name = 'pnie'; crowns.name = 'korony';
    root.add(trunks, crowns); meshes.trunks = trunks; meshes.crowns = crowns;
    stats.treeTris = trees.length * (trunkG.index ? trunkG.index.count / 3 : 0) + trees.length * crownG.attributes.position.count / 3;
  }
  {
    const lamps = (map.lamps || []).filter(l => Array.isArray(l.p));
    const poleG = new THREE.CylinderGeometry(0.05, 0.08, 1, 5); poleG.translate(0, 0.5, 0);
    const headG = new THREE.BoxGeometry(0.28, 0.16, 0.5);
    const poles = new THREE.InstancedMesh(poleG, new THREE.MeshStandardMaterial({ color: C.lampPole, roughness: 0.5, metalness: 0.5 }), Math.max(1, lamps.length));
    const heads = new THREE.InstancedMesh(headG, new THREE.MeshStandardMaterial({ color: 0x3a3c3e, emissive: C.lampHead, emissiveIntensity: 0.35 }), Math.max(1, lamps.length));
    lamps.forEach((l, i) => {
      const h = l.h ?? 6;
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(l.p[0], 0, l.p[1]); dummy.scale.set(1, h, 1); dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(l.p[0], h, l.p[1]); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);
    });
    poles.count = heads.count = lamps.length;
    poles.castShadow = true;
    poles.name = 'latarnie'; heads.name = 'oprawy';
    root.add(poles, heads); meshes.poles = poles; meshes.heads = heads;
  }

  // --- etykiety: strefy, start i skupiska obiektów z ręcznych spotów
  const labels = [];
  for (const zn of map.zones || []) {
    if (!Array.isArray(zn.rect)) continue;
    const name = zn.id === 'centrum' ? 'Centrum' : zn.id === 'stadion' ? 'Stadion' : zn.id;
    labels.push({ text: name, x: (zn.rect[0] + zn.rect[2]) / 2, y: 45, z: (zn.rect[1] + zn.rect[3]) / 2, cls: 'zone' });
  }
  if (map.spawn?.p) labels.push({ text: 'Start (Rynek)', x: map.spawn.p[0], y: 6, z: map.spawn.p[1], cls: 'spawn' });
  {
    const hand = (map.objects || []).filter(o => o.src === 'hand' && o.cls !== 'fence' && Array.isArray(o.p));
    const clusters = [];
    for (const o of hand) {
      let c = clusters.find(k => Math.hypot(k.x / k.n - o.p[0], k.z / k.n - o.p[1]) < 30);
      if (!c) clusters.push(c = { x: 0, z: 0, n: 0 });
      c.x += o.p[0]; c.z += o.p[1]; c.n++;
    }
    for (const c of clusters) labels.push({ text: 'Spot', x: c.x / c.n, y: 5, z: c.z / c.n, cls: 'spot' });
  }

  return { root, meshes, onBlocks, onRoad, stats, labels, kerbH };
}

// Trójkąty i wywołania rysowania sceny (bez cieni), liczone z geometrii.
export function countScene(root) {
  let calls = 0, tris = 0;
  root.traverse(o => {
    if (!o.isMesh || !o.visible) return;
    const g = o.geometry;
    const t = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    if (o.isInstancedMesh) { if (o.count > 0) { calls++; tris += t * o.count; } }
    else { calls++; tris += t; }
  });
  return { calls, tris: Math.round(tris) };
}
