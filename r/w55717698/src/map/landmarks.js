// Budynki charakterystyczne (ratusz, kościół), dachy spadziste pierzei i wystrój placu: geometria do siatek
// budynków. Bez three.js: funkcje dokładają trójkąty do bufora z metodami tri/quad (build.js) o układzie
// atrybutów [kolor ×3, aBld ×4, aBld2 ×3]. Ściany zostają na obrysie budynku (kolizja bez zmian);
// dachy, wieże, pilastry, lukarny, latarnie i maszty są tylko rysowane.
//   main   — siatka budynków strefy (rzuca cień): ściany, połacie dachów, trzony wież, hełmy;
//   detail — siatka detali strefy (nie rzuca cienia): pilastry, gzymsy, lukarny, zegary, latarnie, maszty.
import { hexToRgb, srgbToLinear, glslVec3 } from '../scene/palette.js';
import { fnv1a } from '../core/rng.js';
import { TEX, stripAttr, wallStrips } from './facade-tex.js';
// bryły z fotografii (wieże, budynek bramny) i ich rysunek w shaderze: lm-models.js (import w obie strony: tam
// wartości z tego pliku są używane dopiero w wywołaniach funkcji)
import { townhallModel, churchModel, watertowerModel, gatehouseModel, noModel } from './lm-models.js';
import { firestationModel } from './lm-remiza.js';   // [miejsca] dawna remiza strażacka
import { GLSL_EXTRA } from './lm-glsl.js';

const lin = (h) => hexToRgb(h).map(srgbToLinear);
const UP = [0, 1, 0];

// Rodzaj powierzchni w aBld2.x (0–3 to dach płaski i fasady z build.js).
export const KIND = { ROOF: 4, PLAIN: 5, WINDOW: 6, TOWNHALL: 7, CHURCH: 8, BELFRY: 9, CLOCK: 10, FRONT: 11, GABLE: 12, EXTRA: 13 };
// aBld2.y dla PLAIN: tynk, blacha/łupek z zaciekami, szkło świecące, gładki (bez szumu).
export const MAT = { PLASTER: 0, METAL: 1, GLOW: 2, FLAT: 3 };

export const LOOK = {
  tile: [0xa9513a, 0x9d4a35, 0xb25a3e, 0x94462f],   // dachówka ceramiczna
  pastel: [0xeeeae0, 0xeadfc0, 0xe6cf8a, 0xd6a85c, 0xdfb3a4, 0xbdbab2],   // biel, krem, żółć, ochra, róż, szarość
  trim: 0xf2ede2, plinth: 0x8b8882,
  townhall: { wall: 0xecd0c3, slate: 0x363c42, lantern: 0xd9d2c2, door: 0x3b2c22 },
  church: { wall: 0xcb9850, trim: 0xead9b2, patina: 0x6fa08a, door: 0x2f5a44, dark: 0x1d1b19, brick: 0x7a4234 },
  watertower: { brick: 0x74402f, head: 0xcbc3b2, roof: 0x4a4f55, band: 0xe4ddcd },
  lamp: { post: 0x17181a, glass: 0xffd9a0 },
  flag: { pole: 0xb9bcc0, white: 0xf4f2ee, red: 0xc8202c },
  dormer: { w: 1.25, wall: 1.15, gable: 0.45, step: 4.4, inset: 1.1 },
  pilaster: { w: 0.62, d: 0.22 }, cornice: { out: 0.38, h: 0.55 }, overhang: 0.45,
};

const C = {
  tile: LOOK.tile.map(lin), trim: lin(LOOK.trim), plinth: lin(LOOK.plinth),
  thWall: lin(LOOK.townhall.wall), slate: lin(LOOK.townhall.slate), lantern: lin(LOOK.townhall.lantern),
  chBrick: lin(LOOK.church.brick), wtBrick: lin(LOOK.watertower.brick), wtHead: lin(LOOK.watertower.head), wtRoof: lin(LOOK.watertower.roof),
  wtBand: lin(LOOK.watertower.band),
  chWall: lin(LOOK.church.wall), chTrim: lin(LOOK.church.trim), patina: lin(LOOK.church.patina),
  post: lin(LOOK.lamp.post), glass: lin(LOOK.lamp.glass),
  pole: lin(LOOK.flag.pole), white: lin(LOOK.flag.white), red: lin(LOOK.flag.red),
};
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
// Atrybuty wierzchołka: kolor, aBld, aBld2 i aTex (pasy atlasu fasad albo tekstura powtarzalna, facade-tex.js).
const V = (col, kind, a = [0, 0, 0, 0], mat = 0, seed = 0, tex = TEX.NONE) => [...col, ...a, kind, mat, seed, ...tex];

// --- geometria na płaszczyźnie -------------------------------------------------------------

const ringArea = (r) => {
  let a = 0;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
};

export function pointInRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], zi = ring[i + 1], xj = ring[j], zj = ring[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Obrys bez wierzchołków leżących na prostej między sąsiadami (załamanie mniejsze niż tolDeg).
export function simplifyRing(ring, tolDeg = 4) {
  const n = ring.length / 2, out = [], cosTol = Math.cos(tolDeg * Math.PI / 180);
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const ax = ring[i * 2] - ring[p * 2], az = ring[i * 2 + 1] - ring[p * 2 + 1];
    const bx = ring[q * 2] - ring[i * 2], bz = ring[q * 2 + 1] - ring[i * 2 + 1];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1e-6) continue;
    if (lb > 1e-6 && (ax * bx + az * bz) / (la * lb) > cosTol) continue;
    out.push(ring[i * 2], ring[i * 2 + 1]);
  }
  return out.length >= 6 ? out : ring.slice();
}

// Obrys odsunięty na zewnątrz o d (połączenia na ostro).
export function offsetRing(ring, d) {
  const n = ring.length / 2, sgn = Math.sign(ringArea(ring)) || 1, out = [];
  const normal = (i, j) => {
    const dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1], l = Math.hypot(dx, dz) || 1;
    return [dz / l * sgn, -dx / l * sgn];
  };
  for (let i = 0; i < n; i++) {
    const a = normal((i + n - 1) % n, i), b = normal(i, (i + 1) % n);
    const k = 1 + a[0] * b[0] + a[1] * b[1];
    const m = k > 0.2 ? d / k : d;
    out.push(ring[i * 2] + (a[0] + b[0]) * m, ring[i * 2 + 1] + (a[1] + b[1]) * m);
  }
  return out;
}

// Układ dachu: s wzdłuż kalenicy (kąt a: kierunek (sin a, cos a)), t w poprzek; kalenica w środku rozpiętości.
export function roofFrame(ring, a) {
  const ux = Math.sin(a), uz = Math.cos(a);
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const s = ring[i] * ux + ring[i + 1] * uz, t = -ring[i] * uz + ring[i + 1] * ux;
    s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
  }
  const tm = (t0 + t1) / 2, half = Math.max(1e-6, (t1 - t0) / 2);
  return {
    ux, uz, s0, s1, t0, t1, tm, half,
    st: (x, z) => [x * ux + z * uz, -x * uz + z * ux],
    xz: (s, t) => [s * ux - t * uz, s * uz + t * ux],
  };
}

// Wysokość połaci nad okapem w punkcie (x, z); poza obrysem (okap wysunięty) wychodzi poniżej zera.
export const roofRise = (fr, rise, x, z) => rise * (1 - Math.abs(-x * fr.uz + z * fr.ux - fr.tm) / fr.half);

// Wypukły wielokąt [[x, z], …] przycięty do półpłaszczyzny sign · (t − tm) ≥ 0.
function clipSide(poly, fr, sign) {
  const f = (p) => sign * (-p[0] * fr.uz + p[1] * fr.ux - fr.tm);
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp > 0 && fq < 0) || (fp < 0 && fq > 0)) { const k = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
  }
  return out;
}

// Dach dwuspadowy na dowolnym obrysie: prosta kalenica w osi prostokąta opisanego, połacie przycięte
// do obrysu. tris: trójkąty obrysu [[x,z]×3] (z dziurami); fr z obrysu ścian (okap może być wysunięty).
// Zwraca liczbę trójkątów.
export function addPitchedRoof(buf, { tris, fr, eave, rise, color, seed = 0 }) {
  const k = Math.hypot(1, rise / fr.half), slope = fr.half * k;
  let n = 0;
  for (const tri of tris) {
    for (const sign of [1, -1]) {
      const poly = clipSide(tri, fr, sign);
      if (poly.length < 3) continue;
      const P = poly.map(([x, z]) => [x, eave + roofRise(fr, rise, x, z), z]);
      const A = poly.map(([x, z]) => {
        const [s, t] = fr.st(x, z);
        return V(color, KIND.ROOF, [s - fr.s0, (fr.half - Math.abs(t - fr.tm)) * k, slope, sign], 0, seed, TEX.TILE);
      });
      for (let i = 1; i + 1 < P.length; i++) { buf.tri(P[0], P[i], P[i + 1], UP, A[0], A[i], A[i + 1]); n++; }
    }
  }
  return n;
}

// Ściany szczytowe między okapem a połacią na każdym boku obrysu. attr(u, v, len, edge) → atrybuty wierzchołka
// (u: m wzdłuż boku, v: m nad okapem). minH: ściana niższa jest pomijana; skip(bok, obrys) → true: bok bez ściany
// (zakryty sąsiadem). Zwraca liczbę trójkątów.
export function addGables(buf, { rings, fr, eave, rise, attr, minH = 0.02, skip = null }) {
  let count = 0;
  rings.forEach((ring, ri) => {
    const n = ring.length / 2, sgn = (Math.sign(ringArea(ring)) || 1) * (ri === 0 ? 1 : -1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (!(len > 1e-6)) continue;
      const ha = Math.max(0, roofRise(fr, rise, ax, az)), hb = Math.max(0, roofRise(fr, rise, bx, bz));
      const ta = fr.st(ax, az)[1] - fr.tm, tb = fr.st(bx, bz)[1] - fr.tm;
      const pts = [[0, 0], [len, 0], [len, hb]];
      if (ta * tb < -1e-9) pts.push([len * ta / (ta - tb), rise]);
      pts.push([0, ha]);
      if (Math.max(ha, hb, pts.length === 5 ? rise : 0) < minH || (skip && skip(i, ri))) continue;
      const want = [(bz - az) * sgn, 0, -(bx - ax) * sgn];
      const P = pts.map(([u, v]) => [ax + (bx - ax) * u / len, eave + v, az + (bz - az) * u / len]);
      const A = pts.map(([u, v]) => attr(u, v, len, i));
      for (let q = 1; q + 1 < P.length; q++) { buf.tri(P[0], P[q], P[q + 1], want, A[0], A[q], A[q + 1]); count++; }
    }
  });
  return count;
}

// Trójkąty obrysu [[x, z] × 3] sklejone w większe wielokąty wypukłe (zachłannie, po wspólnym boku): połacie
// cięte z wielokątów wypukłych mają mniej trójkątów niż cięte z każdego trójkąta osobno. Pole bez zmian.
export function convexParts(tris) {
  const area2 = (p) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a; };
  const parts = tris.filter((t) => Math.abs(area2(t)) > 1e-9).map((t) => (area2(t) < 0 ? t.slice().reverse() : t.slice()));
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
  const convex = (p) => {
    for (let i = 0, n = p.length; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n], c = p[(i + 2) % n];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-7) return false;
    }
    return true;
  };
  const join = (P, Q) => {
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      for (let j = 0; j < Q.length; j++) {
        if (!same(Q[j], b) || !same(Q[(j + 1) % Q.length], a)) continue;
        const out = [];
        for (let k = 0; k < P.length; k++) out.push(P[(i + 1 + k) % P.length]);          // b … a
        for (let k = 2; k < Q.length; k++) out.push(Q[(j + k) % Q.length]);              // wnętrze Q między a i b
        return convex(out) ? out : null;
      }
    }
    return null;
  };
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < parts.length && !merged; i++) for (let j = i + 1; j < parts.length && !merged; j++) {
      const m = join(parts[i], parts[j]);
      if (m) { parts[i] = m; parts.splice(j, 1); merged = true; }
    }
  }
  return parts;
}

// --- dachy z płaszczyzn: dwuspadowy, wielospadowy (kopertowy), jednospadowy ------------------

// Płaszczyzny dachu w układzie fr: wysokość nad okapem h = h0 + hs · s + ht · t; dach to najniższa z nich.
//   brak k: dwuspadowy (kalenica w osi), 'hip': cztery połacie o tym samym spadku (na kwadracie ostrosłup),
//   z `cut` [[x, z, nx, nz], …] dodatkowa połać nad każdym ściętym narożem,
//   'shed': jedna połać, wyższy okap po stronie t o znaku `up`.
export function roofPlanes(fr, roof) {
  const g = roof.rise / fr.half;
  if (roof.k === 'shed') {
    const up = roof.up < 0 ? -1 : 1;
    return [{ hs: 0, ht: up * g / 2, h0: roof.rise / 2 - up * g / 2 * fr.tm }];
  }
  const out = [{ hs: 0, ht: -g, h0: roof.rise + g * fr.tm }, { hs: 0, ht: g, h0: roof.rise - g * fr.tm }];
  if (roof.k === 'hip') {
    const ge = roof.rise / Math.max(1e-6, Math.min(fr.half, (fr.s1 - fr.s0) / 2));
    out.push({ hs: ge, ht: 0, h0: -ge * fr.s0 }, { hs: -ge, ht: 0, h0: ge * fr.s1 });
    // [miejsca] ścięte naroże: połać od okapu boku (x, z) w głąb budynku (nx, nz), spadek jak połaci głównych
    for (const [x, z, nx, nz] of roof.cut || []) {
      out.push({ hs: g * (nx * fr.ux + nz * fr.uz), ht: g * (-nx * fr.uz + nz * fr.ux), h0: -g * (x * nx + z * nz) });
    }
  }
  return out;
}

const planeAt = (fr, pl, x, z) => pl.h0 + pl.hs * (x * fr.ux + z * fr.uz) + pl.ht * (-x * fr.uz + z * fr.ux);

// Wysokość dachu nad okapem w punkcie (x, z).
export const roofHeight = (fr, planes, x, z) => planes.reduce((m, pl) => Math.min(m, planeAt(fr, pl, x, z)), Infinity);

// Wypukły wielokąt [[x, z], …] przycięty do f(p) ≥ 0 (f liniowe).
function clipPoly(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp > 0 && fq < 0) || (fp < 0 && fq > 0)) { const k = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
  }
  return out;
}

// Połacie dachu z płaszczyzn na dowolnym obrysie: każdy trójkąt obrysu pocięty na części, w których dana
// płaszczyzna jest najniższa. Atrybuty jak w addPitchedRoof (m wzdłuż okapu, m w górę połaci, długość połaci).
// Zwraca liczbę trójkątów.
export function addRoofSurface(buf, { tris, fr, planes, eave, rise, color, seed = 0 }) {
  let n = 0;
  planes.forEach((pl, pi) => {
    const g = Math.hypot(pl.hs, pl.ht);
    if (!(g > 1e-9)) return;
    const k = Math.hypot(1, g) / g, slope = rise * k;
    const es = -pl.ht / g, et = pl.hs / g;                    // kierunek okapu tej połaci w (s, t)
    for (const tri of tris) {
      let poly = tri;
      for (let j = 0; j < planes.length && poly.length >= 3; j++) {
        if (j === pi) continue;
        const o = planes[j];
        poly = clipPoly(poly, (p) => planeAt(fr, o, p[0], p[1]) - planeAt(fr, pl, p[0], p[1]));
      }
      if (poly.length < 3) continue;
      const P = poly.map(([x, z]) => [x, eave + planeAt(fr, pl, x, z), z]);
      const A = poly.map(([x, z]) => {
        const [s, t] = fr.st(x, z);
        return V(color, KIND.ROOF, [(s - fr.s0) * es + (t - fr.t0) * et + 200, planeAt(fr, pl, x, z) * k, slope, 1], 0, seed, TEX.TILE);
      });
      for (let i = 1; i + 1 < P.length; i++) {
        const ax = P[i][0] - P[0][0], az = P[i][2] - P[0][2], bx = P[i + 1][0] - P[0][0], bz = P[i + 1][2] - P[0][2];
        if (Math.abs(ax * bz - az * bx) < 1e-6) continue;
        buf.tri(P[0], P[i], P[i + 1], UP, A[0], A[i], A[i + 1]); n++;
      }
    }
  });
  return n;
}

// Ściany między okapem a dachem z płaszczyzn na każdym boku obrysu (szczyty, boki dachu jednospadowego,
// uskoki obrysu pod dachem kopertowym). attr(u, v, len, edge), minH i skip jak w addGables. Zwraca liczbę trójkątów.
export function addRoofWalls(buf, { rings, fr, planes, eave, attr, minH = 0.02, skip = null }) {
  let count = 0;
  rings.forEach((ring, ri) => {
    const n = ring.length / 2, sgn = (Math.sign(ringArea(ring)) || 1) * (ri === 0 ? 1 : -1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (!(len > 1e-6)) continue;
      // wzdłuż boku każda płaszczyzna jest liniowa: załamania tam, gdzie zmienia się najniższa
      const along = planes.map((pl) => { const a = planeAt(fr, pl, ax, az); return [a, (planeAt(fr, pl, bx, bz) - a) / len]; });
      const cuts = [0, len];
      for (let p = 0; p < along.length; p++) for (let q = p + 1; q < along.length; q++) {
        const d = along[p][1] - along[q][1];
        if (Math.abs(d) < 1e-9) continue;
        const u = (along[q][0] - along[p][0]) / d;
        if (u > 1e-4 && u < len - 1e-4) cuts.push(u);
      }
      cuts.sort((a, b) => a - b);
      const h = (u) => Math.max(0, along.reduce((m, [a, b]) => Math.min(m, a + b * u), Infinity));
      const top = cuts.map((u) => [u, h(u)]);
      if (Math.max(...top.map((p) => p[1])) < minH || (skip && skip(i, ri))) continue;
      const pts = [[0, 0], [len, 0]];
      for (let q = top.length - 1; q >= 0; q--) {
        const [u, v] = top[q];
        if (q > 0 && q < top.length - 1) {
          // punkt na prostej między sąsiadami nie jest załamaniem
          const [u0, v0] = top[q - 1], [u1, v1] = top[q + 1];
          if (Math.abs(v - (v0 + (v1 - v0) * (u - u0) / (u1 - u0))) < 1e-4) continue;
        }
        if (v > 1e-6 || (u > 1e-6 && u < len - 1e-6)) pts.push([u, v]);
      }
      if (pts.length < 3) continue;
      const want = [(bz - az) * sgn, 0, -(bx - ax) * sgn];
      const P = pts.map(([u, v]) => [ax + (bx - ax) * u / len, eave + v, az + (bz - az) * u / len]);
      const A = pts.map(([u, v]) => attr(u, v, len, i));
      for (let q = 1; q + 1 < P.length; q++) {
        const [u0, v0] = pts[0], [u1, v1] = pts[q], [u2, v2] = pts[q + 1];
        if (Math.abs((u1 - u0) * (v2 - v0) - (v1 - v0) * (u2 - u0)) < 1e-6) continue;
        buf.tri(P[0], P[q], P[q + 1], want, A[0], A[q], A[q + 1]); count++;
      }
    }
  });
  return count;
}

// Lukarny na obu połaciach: co LOOK.dormer.step wzdłuż kalenicy, lico LOOK.dormer.inset od okapu,
// tylko tam, gdzie cała lukarna mieści się w obrysie. Zwraca liczbę lukarn.
export function addDormers(buf, { ring, fr, eave, rise, roofColor, seed = 0 }) {
  const D = LOOK.dormer, top = D.wall + D.gable;
  const run = fr.half / rise;                       // m w poziomie na 1 m wzniosu
  const front = fr.half - D.inset;                  // odległość lica od kalenicy
  const backWall = front - D.wall * run, backTop = front - top * run;
  if (!(rise >= 2.4) || backTop < 0.25 || fr.half < 3) return 0;
  const len = fr.s1 - fr.s0, n = Math.floor((len - 1.6) / D.step);
  if (n < 1) return 0;
  const y0 = eave + rise * (1 - front / fr.half);
  const wallCol = mul(C.trim, 0.94), cheek = mul(C.trim, 0.7), cap = mul(roofColor, 0.92);
  let made = 0;
  for (const sign of [1, -1]) {
    for (let i = 0; i < n; i++) {
      const s = fr.s0 + len / 2 + (i - (n - 1) / 2) * D.step + sign * 0.6;
      const at = (ds, d, y) => { const [x, z] = fr.xz(s + ds, fr.tm + sign * d); return [x, y, z]; };
      const hw = D.w / 2;
      const probe = [[-hw - 0.2, front + 0.15], [hw + 0.2, front + 0.15], [-hw - 0.2, backTop], [hw + 0.2, backTop]];
      if (!probe.every(([ds, d]) => { const [x, z] = fr.xz(s + ds, fr.tm + sign * d); return pointInRing(ring, x, z); })) continue;
      const want = [-fr.uz * sign, 0, fr.ux * sign];          // na zewnątrz połaci (w stronę okapu)
      const along = [fr.ux, 0, fr.uz];
      const cell = (fnv1a(`lukarna:${seed}:${sign}:${i}`) % 997) / 997;
      const w = (x, y) => V(wallCol, KIND.WINDOW, [x, y - 0.32, hw - 0.2, D.wall - 0.42], 0, cell);
      buf.quad(at(-hw, front, y0), at(hw, front, y0), at(hw, front, y0 + D.wall), at(-hw, front, y0 + D.wall), want,
        w(-hw, 0), w(hw, 0), w(hw, D.wall), w(-hw, D.wall));
      buf.tri(at(-hw, front, y0 + D.wall), at(hw, front, y0 + D.wall), at(0, front, y0 + top), want, V(wallCol, KIND.PLAIN, undefined, MAT.FLAT));
      for (const side of [-1, 1]) {
        const sw = along.map((v) => v * side);
        buf.tri(at(side * hw, front, y0), at(side * hw, front, y0 + D.wall), at(side * hw, backWall, y0 + D.wall), sw, V(cheek, KIND.PLAIN, undefined, MAT.FLAT));
        const up = [sw[0] * 0.6, 0.8, sw[2] * 0.6];
        const e = side * (hw + 0.12), f = front + 0.14;
        buf.quad(at(e, f, y0 + D.wall - 0.06), at(0, f, y0 + top), at(0, backTop, y0 + top), at(e, backWall, y0 + D.wall - 0.06), up,
          V(cap, KIND.PLAIN, undefined, MAT.FLAT));
      }
      made++;
    }
  }
  return made;
}

// Bryły cienia dla mapy światła: dach dwuspadowy jako trzy zwężające się pasy wokół kalenicy, wieże jako słupy.
export function shadowExtras(map) {
  const out = [];
  for (const b of map.buildings || []) {
    if (!b.roof) continue;
    if (b.lm?.type === 'none') continue;
    if (b.lm?.shadow) {
      // bryła opisana wprost: słupy [promień, wysokość] wokół środka obrysu
      const { cx, cz } = towerCircle(b.outer);
      for (const [rr, hh] of b.lm.shadow) out.push({ outer: Array.from({ length: 8 }, (_, i) => [cx + rr * Math.sin(Math.PI * i / 4), cz + rr * Math.cos(Math.PI * i / 4)]).flat(), holes: [], h: hh });
      continue;
    }
    if (b.lm?.type === 'watertower') {
      // głowica jako ośmiokątny słup do 90% wysokości
      const { cx, cz, r } = towerCircle(b.outer), rh = b.lm.head > 0 ? b.lm.head / 2 : r * 1.04;
      const ring = Array.from({ length: 8 }, (_, i) => [cx + rh * Math.sin(Math.PI * i / 4), cz + rh * Math.cos(Math.PI * i / 4)]).flat();
      out.push({ outer: ring, holes: [], h: (b.h + b.roof.rise) * 0.9 });
      continue;
    }
    const fr = roofFrame(b.outer, b.roof.a);
    if (b.roof.k) {
      // dach kopertowy albo jednospadowy: trzy warstwy obrysu przyciętego do części dachu powyżej danej wysokości
      const planes = roofPlanes(fr, b.roof);
      for (const f of [0.33, 0.66, 0.94]) {
        let poly = [];
        for (let i = 0; i < b.outer.length; i += 2) poly.push([b.outer[i], b.outer[i + 1]]);
        for (const pl of planes) poly = clipPoly(poly, (p) => planeAt(fr, pl, p[0], p[1]) - f * b.roof.rise);
        if (poly.length >= 3) out.push({ outer: poly.flat(), holes: [], h: b.h + b.roof.rise * f });
      }
      if (b.lm?.tower) towerShadow(out, b, fr);
      continue;
    }
    for (const [w, h] of [[0.66, 0.33], [0.33, 0.66], [0.06, 0.97]]) {
      let poly = [];
      for (let i = 0; i < b.outer.length; i += 2) poly.push([b.outer[i], b.outer[i + 1]]);
      for (const sign of [1, -1]) {
        const lim = { ...fr, tm: fr.tm - sign * w * fr.half };
        poly = clipSide(poly, lim, sign);
      }
      if (poly.length >= 3) out.push({ outer: poly.flat(), holes: [], h: b.h + b.roof.rise * h });
    }
    if (b.lm?.tower) towerShadow(out, b, fr);
  }
  return out;
}

// Wieża budynku jako trzy słupy cienia: trzon i dwa zwężenia hełmu.
function towerShadow(out, b, fr) {
  const tw = b.lm.tower, box = towerBox(b, fr);
  const rect = (k) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, c]) => fr.xz(box.sc + a * box.hs * k, box.tc + c * box.ht * k));
  out.push({ outer: rect(1), holes: [], h: tw.shaft });
  out.push({ outer: rect(0.6), holes: [], h: tw.shaft + (tw.top - tw.shaft) * 0.3 });
  out.push({ outer: rect(0.2), holes: [], h: tw.shaft + (tw.top - tw.shaft) * 0.7 });
}

// Prostokąt wieży w układzie dachu: środek (sc, tc), pół wymiarów (hs, ht). Wieża przy ścianie budynku
// wychodzi 0,15 m przed jej lico (bez migotania dwóch płaszczyzn).
export function towerBox(b, fr) {
  const tw = b.lm.tower;
  const alongX = Math.abs(fr.ux) > Math.abs(fr.uz);
  const hs = (alongX ? tw.size[0] : tw.size[1]) / 2, ht = (alongX ? tw.size[1] : tw.size[0]) / 2;
  let [sc, tc] = fr.st(tw.c[0], tw.c[1]);
  const snap = (c, h, lo, hi) => (c + h > hi - 1.2 ? hi + 0.15 - h : c - h < lo + 1.2 ? lo - 0.15 + h : c);
  sc = snap(sc, hs, fr.s0, fr.s1);
  tc = snap(tc, ht, fr.t0, fr.t1);
  return { sc, tc, hs, ht };
}

// --- bryły pomocnicze -----------------------------------------------------------------------

// Ściana: czworokąt od y0 do y1 między punktami (x, z) a i b. attr(u, v) z u w m od a, v w m od y0.
function wall(buf, a, b, y0, y1, want, attr) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  buf.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], want,
    attr(0, 0, len), attr(len, 0, len), attr(len, y1 - y0, len), attr(0, y1 - y0, len));
}

// Prostopadłościan w układzie dachu: [sA, sB] × [tA, tB] × [y0, y1]. side(face, u, v, len) → atrybuty ściany
// (face: 0 = −t, 1 = +s, 2 = +t, 3 = −s), top → atrybuty wierzchu (null: bez wierzchu), bottom jak top.
function frameBox(buf, fr, sA, sB, tA, tB, y0, y1, side, top = null, bottom = null) {
  const c = [fr.xz(sA, tA), fr.xz(sB, tA), fr.xz(sB, tB), fr.xz(sA, tB)];
  const mid = fr.xz((sA + sB) / 2, (tA + tB) / 2);
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    const want = [(a[0] + b[0]) / 2 - mid[0], 0, (a[1] + b[1]) / 2 - mid[1]];
    const at = side(i);
    if (at) wall(buf, a, b, y0, y1, want, typeof at === 'function' ? at : () => at);
  }
  const cap = (y, w, at) => buf.quad([c[0][0], y, c[0][1]], [c[1][0], y, c[1][1]], [c[2][0], y, c[2][1]], [c[3][0], y, c[3][1]], w, at);
  if (top) cap(y1, UP, top);
  if (bottom) cap(y0, [0, -1, 0], bottom);
}

// Bryła obrotowa o przekroju wielokąta (segs boków) z profilu [[y, r], …]; rot: obrót wielokąta.
function lathe(buf, cx, cz, rot, profile, segs, attr) {
  const ring = (y, r) => Array.from({ length: segs }, (_, i) => {
    const a = rot + 2 * Math.PI * (i + 0.5) / segs;
    return [cx + r * Math.sin(a), y, cz + r * Math.cos(a)];
  });
  for (let k = 0; k + 1 < profile.length; k++) {
    const lo = ring(...profile[k]), hi = ring(...profile[k + 1]);
    const dy = profile[k + 1][0] - profile[k][0], dr = profile[k][1] - profile[k + 1][1];
    if (!attr(k, 0, 0)) continue;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs, a = rot + 2 * Math.PI * (i + 1) / segs;
      const want = [Math.sin(a) * dy, dr, Math.cos(a) * dy];
      buf.quad(lo[i], lo[j], hi[j], hi[i], Math.hypot(...want) > 1e-9 ? want : UP, attr(k, 0, 0), attr(k, 1, 0), attr(k, 1, 1), attr(k, 0, 1));
    }
  }
}

// Gzyms: pas wysunięty o `out` wokół obrysu, od y0 do y1 (lico, spód i wierzch).
function corniceBand(buf, ring, out, y0, y1, col) {
  const outer = offsetRing(ring, out), n = ring.length / 2, sgn = Math.sign(ringArea(ring)) || 1;
  const at = V(col, KIND.PLAIN, undefined, MAT.FLAT), low = V(mul(col, 0.62), KIND.PLAIN, undefined, MAT.FLAT);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = [outer[i * 2], outer[i * 2 + 1]], b = [outer[j * 2], outer[j * 2 + 1]];
    const a0 = [ring[i * 2], ring[i * 2 + 1]], b0 = [ring[j * 2], ring[j * 2 + 1]];
    const want = [(b0[1] - a0[1]) * sgn, 0, -(b0[0] - a0[0]) * sgn];
    wall(buf, a, b, y0, y1, want, () => at);
    buf.quad([a0[0], y0, a0[1]], [b0[0], y0, b0[1]], [b[0], y0, b[1]], [a[0], y0, a[1]], [0, -1, 0], low);
    buf.quad([a0[0], y1, a0[1]], [b0[0], y1, b0[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], UP, at);
  }
}

const edgesOf = (ring) => {
  const n = ring.length / 2, sgn = Math.sign(ringArea(ring)) || 1, out = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = [ring[i * 2], ring[i * 2 + 1]], b = [ring[j * 2], ring[j * 2 + 1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > 1e-6) out.push({ a, b, len, n: [(b[1] - a[1]) / len * sgn, -(b[0] - a[0]) / len * sgn] });
  }
  return out;
};

// Bok obrysu najmocniej zwrócony w kierunku dir.
const facingEdge = (edges, dir) => edges.reduce((best, e) => {
  const d = (e.n[0] * dir[0] + e.n[1] * dir[1]) * Math.sqrt(e.len);
  return !best || d > best.d ? { e, d } : best;
}, null).e;

const toTris = (ring, triangulate) => triangulate(ring, []);

// --- ratusz -----------------------------------------------------------------------------------

// Liczba pól między pilastrami na ścianie długości len; ściana z drzwiami ma nieparzystą (drzwi w osi).
export const townhallBays = (len, door) => {
  let n = Math.max(1, Math.round(len / 3.1));
  if (door && n % 2 === 0) n = Math.max(1, n - 1);
  return n;
};

// Obraz ściany ratusza: długa (wzdłuż kalenicy) od 12 m, szczytowa od 9 m; krótsze ściany rysuje shader.
export const townhallFamily = (len, along) => (along ? (len >= 12 ? 'ratuszDluga' : null) : (len >= 9 ? 'ratuszSzczyt' : null));

function townhall(b, { main, detail, triangulate }) {
  const ring = simplifyRing(b.outer), H = b.h, rise = b.roof.rise, lm = b.lm;
  const fr = roofFrame(ring, b.roof.a);
  const edges = edgesOf(ring), front = facingEdge(edges, lm.front || [0, 1]);
  const P = LOOK.pilaster, seed = 0.37;
  for (const e of edges) {
    const door = e === front, nb = townhallBays(e.len, door);
    const want = [e.n[0], 0, e.n[1]];
    const dx = (e.b[0] - e.a[0]) / e.len, dz = (e.b[1] - e.a[1]) / e.len;
    // tekstura: ściana długa (wzdłuż kalenicy) w całości jednym obrazem, szczytowa obrazem ściany pod tympanonem
    const family = townhallFamily(e.len, Math.abs(dx * fr.ux + dz * fr.uz) > 0.7);
    const tex = family ? stripAttr(family, 0, 1, 1) : TEX.PLASTER;
    wall(main, e.a, e.b, 0, H, want, (u, v, len) => V(C.thWall, KIND.TOWNHALL, [u, v, len, H], door ? -nb : nb, seed, tex));
    if (family) continue;                                   // pilastry i okna są w obrazie
    // ściana bez tekstury: pilastry wielkiego porządku od cokołu do fryzu, w osiach podziału pól
    for (let k = 0; k <= nb; k++) {
      const u = Math.min(e.len - P.w / 2, Math.max(P.w / 2, k * e.len / nb));
      const p = (du, out) => [e.a[0] + dx * (u + du) + e.n[0] * out, e.a[1] + dz * (u + du) + e.n[1] * out];
      const shaft = V(C.trim, KIND.PLAIN, undefined, MAT.FLAT), sideCol = V(mul(C.trim, 0.8), KIND.PLAIN, undefined, MAT.FLAT);
      const part = (hw, d, y0, y1) => {
        wall(detail, p(-hw, d), p(hw, d), y0, y1, want, () => shaft);
        wall(detail, p(-hw, 0), p(-hw, d), y0, y1, [-dx, 0, -dz], () => sideCol);
        wall(detail, p(hw, d), p(hw, 0), y0, y1, [dx, 0, dz], () => sideCol);
      };
      part(P.w / 2, P.d, 1.25, H - 1.5);
      part(P.w / 2 + 0.1, P.d + 0.1, 0.9, 1.25);            // baza
      part(P.w / 2 + 0.1, P.d + 0.1, H - 1.5, H - 0.95);    // głowica
    }
  }
  corniceBand(detail, ring, LOOK.cornice.out, H - LOOK.cornice.h, H, C.trim);

  // dach z okapem wysuniętym przed gzyms i tympanony na krótkich ścianach
  const tile = C.tile[0];
  addPitchedRoof(main, { tris: toTris(offsetRing(ring, LOOK.overhang), triangulate), fr, eave: H, rise, color: tile, seed });
  addGables(main, { rings: [ring], fr, eave: H, rise,
    attr: (u, v, len) => V(C.thWall, KIND.GABLE, [u, v, len, rise], 1, seed, townhallFamily(len, false) ? stripAttr('ratuszTympanon', 0, 1, 1) : TEX.NONE) });

  // wieża: trzon z zegarami, gzyms, hełm barokowy z latarnią i iglicą
  const tw = lm.tower;
  if (!tw) return;
  const box = towerBox(b, fr), { sc, tc, hs, ht } = box;
  const y0 = H + 0.2, yS = tw.shaft;
  frameBox(main, fr, sc - hs, sc + hs, tc - ht, tc + ht, y0, yS,
    () => (u, v, len) => V(C.thWall, KIND.BELFRY, [u, v + (y0 - (yS - 9)), len, 9], 2, seed));
  const r = Math.max(hs, ht);
  frameBox(detail, fr, sc - hs - 0.3, sc + hs + 0.3, tc - ht - 0.3, tc + ht + 0.3, yS - 0.1, yS + 0.4,
    () => V(C.trim, KIND.PLAIN, undefined, MAT.FLAT), V(mul(C.trim, 0.9), KIND.PLAIN, undefined, MAT.FLAT), V(mul(C.trim, 0.6), KIND.PLAIN, undefined, MAT.FLAT));
  // tarcze zegara na czterech ścianach
  const cy = yS - 2.0, cr = Math.min(1.15, Math.min(hs, ht) * 0.42);
  const faces = [[0, -1, hs], [1, 0, ht], [0, 1, hs], [-1, 0, ht]];
  for (const [fs, ft, half] of faces) {
    const os = fs * (hs + 0.04), ot = ft * (ht + 0.04);
    const ax = ft !== 0 ? [1, 0] : [0, 1];                // oś pozioma tarczy w (s, t)
    const p = (h, y) => { const [x, z] = fr.xz(sc + os + ax[0] * h, tc + ot + ax[1] * h); return [x, y, z]; };
    const n2 = fr.xz(fs, ft), wantF = [n2[0], 0, n2[1]];
    const at = (x, y) => V(mul(C.trim, 0.98), KIND.CLOCK, [x, y, 0, 0], 0, seed);
    void half;
    detail.quad(p(-cr, cy - cr), p(cr, cy - cr), p(cr, cy + cr), p(-cr, cy + cr), wantF, at(-1, -1), at(1, -1), at(1, 1), at(-1, 1));
  }
  const [cx, cz] = fr.xz(sc, tc);
  const Hh = tw.top - yS - 0.4, R = r * 1.08, yb = yS + 0.4;
  const profile = [[0, 1.0], [0.05, 1.03], [0.13, 0.88], [0.21, 0.56], [0.25, 0.44], [0.27, 0.40], [0.43, 0.40], [0.45, 0.54],
    [0.50, 0.50], [0.57, 0.30], [0.64, 0.12], [0.67, 0.17], [0.71, 0.05], [1, 0.012]].map(([y, q]) => [yb + y * Hh, q * R]);
  const rot = Math.atan2(fr.ux, fr.uz);
  const slate = V(C.slate, KIND.PLAIN, undefined, MAT.METAL, seed);
  // latarnia hełmu (pas 5 profilu): osiem pól z łukowym prześwitem
  const seg = 2 * profile[5][1] * Math.sin(Math.PI / 8), lh = profile[6][0] - profile[5][0];
  lathe(main, cx, cz, rot, profile, 8, (k, uf, vf) => (k === 5 ? V(C.lantern, KIND.BELFRY, [uf * seg, vf * lh, seg, lh], 3, seed) : slate));
}

// --- kościół ----------------------------------------------------------------------------------

function church(b, { main, detail, triangulate }) {
  const ring = simplifyRing(b.outer), H = b.h, rise = b.roof.rise, lm = b.lm;
  const fr = roofFrame(ring, b.roof.a);
  // lm.brick: kościół ceglany (kolor muru zamiast tynku i obrazu ściany), ten sam rysunek okien i lizen;
  // ściany pod połaciami gładkie (obrys z przyporami ma wiele krótkich boków)
  const brick = !!lm.brick, wallCol = brick ? C.chBrick : C.chWall, seed = brick ? 0.43 : 0.61;
  let start = 0;
  for (const e of edgesOf(ring)) {
    const nb = Math.max(1, Math.round(e.len / 5.2));
    // tekstura: przęsła ściany kościoła jedno za drugim (kolejne wycinki obrazu)
    const strips = brick ? null : wallStrips(e.len, H, 'kosciol');
    const tex = brick ? TEX.NONE : strips ? stripAttr('kosciol', start, strips.n, strips.vFrac) : TEX.PLASTER;
    if (strips) start += strips.n;
    wall(main, e.a, e.b, 0, H, [e.n[0], 0, e.n[1]], (u, v, len) => V(wallCol, KIND.CHURCH, [u, v, len, H], nb, seed, tex));
  }
  if (!brick) corniceBand(detail, ring, 0.3, H - 0.45, H, C.chTrim);     // obrys z przyporami: gzyms to setki trójkątów
  // okap tylko minimalny: wieża stoi w licu ściany szczytowej
  addPitchedRoof(main, { tris: convexParts(toTris(offsetRing(ring, 0.12), triangulate)), fr, eave: H, rise, color: C.tile[1], seed });
  addGables(main, { rings: [ring], fr, eave: H, rise, minH: brick ? 0.2 : 0.02,
    attr: (u, v, len) => (brick ? V(mul(wallCol, 0.95), KIND.PLAIN, undefined, MAT.PLASTER, seed) : V(wallCol, KIND.GABLE, [u, v, len, rise], 2, seed)) });

  const tw = lm.tower;
  if (!tw) return;
  const { sc, tc, hs, ht } = towerBox(b, fr);
  const yS = tw.shaft, fdir = lm.front || [0, 1];
  frameBox(main, fr, sc - hs, sc + hs, tc - ht, tc + ht, 0, yS, (i) => {
    const n = [fr.xz(0, -1), fr.xz(1, 0), fr.xz(0, 1), fr.xz(-1, 0)][i];
    const door = n[0] * fdir[0] + n[1] * fdir[1] > 0.7;
    return (u, v, len) => V(wallCol, KIND.BELFRY, [u, v, len, yS], door ? 1 : 0, seed);
  });
  frameBox(detail, fr, sc - hs - 0.35, sc + hs + 0.35, tc - ht - 0.35, tc + ht + 0.35, yS - 0.15, yS + 0.45,
    () => V(C.chTrim, KIND.PLAIN, undefined, MAT.FLAT), V(mul(C.chTrim, 0.9), KIND.PLAIN, undefined, MAT.FLAT), V(mul(C.chTrim, 0.6), KIND.PLAIN, undefined, MAT.FLAT));
  // hełm ostrosłupowy z patynowanej blachy, z krzyżem
  const [cx, cz] = fr.xz(sc, tc);
  const yb = yS + 0.45, r = Math.max(hs, ht) * Math.SQRT2 * 1.04, top = tw.top - 1.6;
  lathe(main, cx, cz, Math.atan2(fr.ux, fr.uz), [[yb, r], [yb + 0.5, r * 0.97], [top, 0.05]], 4,
    () => V(brick ? C.tile[3] : C.patina, KIND.PLAIN, undefined, MAT.METAL, seed));
  const gold = V(lin(0xc9a44a), KIND.PLAIN, undefined, MAT.FLAT);
  const cross = { ...fr, xz: (s, t) => fr.xz(sc + s, tc + t) };
  frameBox(detail, cross, -0.07, 0.07, -0.07, 0.07, top - 0.2, tw.top, () => gold, gold);
  frameBox(detail, cross, -0.07, 0.07, -0.5, 0.5, tw.top - 0.75, tw.top - 0.6, () => gold, gold, gold);
}

// --- wieża ciśnień ----------------------------------------------------------------------------

// Środek i promień koła o polu obrysu.
export function towerCircle(ring) {
  const a = ringArea(ring);
  let cx = 0, cz = 0;
  for (let i = 0, n = ring.length, j = n - 2; i < n; j = i, i += 2) {
    const w = ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
    cx += (ring[j] + ring[i]) * w; cz += (ring[j + 1] + ring[i + 1]) * w;
  }
  return { cx: cx / (6 * a), cz: cz / (6 * a), r: Math.sqrt(Math.abs(a) / Math.PI) };
}

// Profil wieży ciśnień [[y, r], …]: cokół na obrysie (do wysokości jazdy bryła zgadza się z kolizją), węższy
// trzon, szersza głowica ze zbiornikiem, stożkowy dach. H: szczyt, R: promień obrysu, Rh: promień głowicy.
export function waterTowerProfile(H, R, Rh) {
  const y0 = H * 0.64, y1 = H * 0.9, rs = Math.min(R, Rh) * 0.66;
  const yb = Math.min(3, H * 0.12), yw = (y0 + y1) / 2 - 0.9;
  return [[0, R], [yb, R], [yb + 0.7, rs * 1.06], [y0 - 2.2, rs], [y0, Rh], [yw, Rh], [yw + 1.8, Rh], [y1, Rh], [y1 + 0.35, Rh * 1.05], [H, 0.12]];
}

function watertower(b, { main }) {
  const lm = b.lm, H = b.h + b.roof.rise, { cx, cz, r: ra0 } = towerCircle(b.outer), r = lm.base > 0 ? lm.base : ra0;
  const Rh = lm.head > 0 ? lm.head / 2 : r * 1.04, segs = lm.segs || 12, seed = 0.27;
  // wielokąt o tylu bokach co obrys staje wierzchołkami na wierzchołkach obrysu
  const rot = segs * 2 === b.outer.length ? Math.atan2(b.outer[0] - cx, b.outer[1] - cz) : 0;
  const prof = waterTowerProfile(H, r, Rh);
  // pasy: 0 cokół, 1 odsadzka, 2 trzon, 3 wspornik głowicy (mur); 4–6 głowica (tynk, w pasie 5 okienka); 7 okap, 8 dach (blacha)
  let u0 = 0;
  for (let k = 0; k + 1 < prof.length; k++) {
    const [ya, ra] = prof[k], [yb, rb] = prof[k + 1];
    const dy = yb - ya, dr = ra - rb, segLen = 2 * Math.max(ra, rb) * Math.sin(Math.PI / segs);
    const at = (uu, y) => (k <= 3 ? V(C.wtBrick, KIND.PLAIN, [uu, y, 0, 0], MAT.PLASTER, seed)
      : k === 5 ? V(C.wtHead, KIND.BELFRY, [uu, y - ya, segLen / 2, dy], 3, seed)
        : k <= 6 ? V(C.wtHead, KIND.PLAIN, undefined, MAT.PLASTER, seed)
          : V(C.wtRoof, KIND.PLAIN, undefined, MAT.METAL, seed));
    for (let i = 0; i < segs; i++) {
      const a0 = rot + 2 * Math.PI * i / segs, a1 = rot + 2 * Math.PI * (i + 1) / segs, am = (a0 + a1) / 2;
      const p = (a, rr, y) => [cx + rr * Math.sin(a), y, cz + rr * Math.cos(a)];
      const want = [Math.sin(am) * dy, dr, Math.cos(am) * dy];
      const ua = k === 5 ? 0 : u0 + i * segLen, ub = k === 5 ? segLen : ua + segLen;
      main.quad(p(a0, ra, ya), p(a1, ra, ya), p(a1, rb, yb), p(a0, rb, yb), Math.hypot(...want) > 1e-9 ? want : UP,
        at(ua, ya), at(ub, ya), at(ub, yb), at(ua, yb));
    }
    u0 += 1.7;
  }
}

// bryły z lm-models.js zastępują przybliżenia o tej samej nazwie (ratusz, kościół z wieżą) i dokładają nowe rodzaje
export const LANDMARKS = { townhall: townhallModel, church: churchModel, watertower: watertowerModel, gatehouse: gatehouseModel, none: noModel,
  firestation: firestationModel };   // [miejsca]
export { V as lmV, wall as lmWall, frameBox as lmFrameBox, lathe as lmLathe, corniceBand as lmCornice, edgesOf as lmEdges, facingEdge as lmFacing, C as LM_C, mul as lmMul, lin as lmLin, church as lmChurch, watertower as lmWatertower, townhall as lmTownhall };

// Liczba trójkątów budynku charakterystycznego (raport budżetu): { main, detail }.
export function landmarkTriangles(b, triangulate) {
  const mk = () => ({ count: 0, tri() { this.count++; }, quad() { this.count += 2; } });
  const main = mk(), detail = mk();
  LANDMARKS[b.lm.type](b, { main, detail, triangulate });
  return { main: main.count, detail: detail.count };
}

// --- wystrój placu ----------------------------------------------------------------------------

// Latarnia stylizowana: czarny słup na cokole, latarenka ze świecącym szkłem i daszkiem.
export function addPeriodLamp(buf, p, h, y = 0) {
  const post = V(C.post, KIND.PLAIN, undefined, MAT.FLAT), glass = V(C.glass, KIND.PLAIN, undefined, MAT.GLOW);
  const [x, z] = p, top = y + h;
  lathe(buf, x, z, 0, [[y, 0.16], [y + 0.6, 0.075], [top - 0.95, 0.05], [top - 0.9, 0.14]], 4, () => post);
  lathe(buf, x, z, 0, [[top - 0.9, 0.14], [top - 0.38, 0.24]], 4, () => glass);
  lathe(buf, x, z, 0, [[top - 0.38, 0.3], [top, 0.02]], 4, () => post);
}

// Maszt flagowy z biało-czerwoną flagą (widoczną z obu stron).
export function addFlagpole(buf, p, h, y = 0, dir = [1, 0]) {
  const pole = V(C.pole, KIND.PLAIN, undefined, MAT.FLAT);
  const [x, z] = p, top = y + h;
  lathe(buf, x, z, 0, [[y, 0.07], [top, 0.04]], 4, () => pole);
  const w = 1.7, fh = 1.06;
  const q = (du, yy) => [x + dir[0] * (0.05 + du), yy, z + dir[1] * (0.05 + du)];
  for (const [col, y1] of [[C.white, top - 0.1], [C.red, top - 0.1 - fh / 2]]) {
    for (const s of [1, -1]) {
      buf.quad(q(0, y1 - fh / 2), q(w, y1 - fh / 2 - 0.12), q(w, y1 - 0.12), q(0, y1), [-dir[1] * s, 0, dir[0] * s], V(col, KIND.PLAIN, undefined, MAT.FLAT));
    }
  }
}

// --- shader -----------------------------------------------------------------------------------

const gl = (h) => glslVec3(lin(h));

// Funkcje GLSL fasad charakterystycznych; wstawiane do shadera budynków po sesjaWindow i sesjaGlass.
export const GLSL_LANDMARKS = `
const vec3 L_TRIM = ${gl(LOOK.trim)};
const vec3 L_PLINTH = ${gl(LOOK.plinth)};
const vec3 L_DOOR = ${gl(LOOK.townhall.door)};
const vec3 L_CHDOOR = ${gl(LOOK.church.door)};
const vec3 L_CHTRIM = ${gl(LOOK.church.trim)};
const vec3 L_DARK = ${gl(LOOK.church.dark)};
vec3 sesjaPastel(float h) {
  ${LOOK.pastel.map((c, i) => `if (h < ${((i + 1) / LOOK.pastel.length).toFixed(3)}) return ${gl(c)};`).join('\n  ')}
  return L_TRIM;
}
// Otwór zamknięty łukiem: x od osi, y od progu; hw pół szerokości, hs wysokość do nasady łuku. Odległość > 0 na zewnątrz.
float sesjaArch(float x, float y, float hw, float hs) {
  float side = abs(x) - hw;
  float d = y > hs ? length(vec2(x, y - hs)) - hw : side;
  return max(d, -y);
}
// Dachówka: p = (m wzdłuż kalenicy, m od okapu w górę połaci), len: długość połaci.
vec3 sesjaTiles(vec3 base, vec2 p, float len, float seed, vec3 wp, float mpp) {
  float rowH = 0.34, colW = 0.24;
  float row = floor(p.y / rowH), fy = fract(p.y / rowH);
  float px = p.x / colW + 0.5 * mod(row, 2.0);
  float fx = fract(px);
  float k = sesjaFade(mpp / 0.2);
  float tone = mix(0.5, sesjaH21(vec2(floor(px), row) + seed * 13.0), k);
  vec3 c = base * (0.8 + 0.34 * tone);
  c *= 1.0 - 0.3 * k * smoothstep(0.25, 0.0, fy);                       // cień pod zakładem rzędu
  c *= 1.0 - 0.16 * k * (1.0 - abs(2.0 * fx - 1.0));                    // wklęsłość dachówki
  c *= 0.88 + 0.2 * sesjaNoise(wp.xz * 0.45 + seed * 5.0);              // plamy
  c = mix(c, c * vec3(0.72, 0.78, 0.66), 0.5 * smoothstep(0.55, 0.9, sesjaNoise(wp.xz * 0.9 + 31.0)) * smoothstep(1.6, 0.2, p.y));  // mech przy okapie
  if (p.y > len - 0.22) c = base * 0.72;                                // gąsior
  return c;
}
vec3 sesjaPlaster(vec3 base, vec2 uv, float seed) {
  float stain = sesjaNoise(vec2(uv.x * 2.2 + seed * 13.0, uv.y * 0.22));
  return base * (0.94 + 0.07 * sesjaNoise(uv * 1.4 + seed * 17.0)) * (1.0 - 0.08 * smoothstep(0.55, 0.9, stain));
}
vec3 sesjaPlinth(float u, float v, float top, float mpp) {
  float j = 1.0 - smoothstep(0.008, 0.016 + mpp, abs(fract(u / 1.1) - 0.5) * 1.1);
  return L_PLINTH * (0.9 + 0.12 * sesjaNoise(vec2(u * 3.0, v * 9.0))) * (1.0 - 0.22 * j * sesjaFade(mpp * 4.0)) * (v > top - 0.06 ? 1.18 : 1.0);
}
// Ratusz: cokół, pola między pilastrami (pilastry są geometrią), okna w opaskach, gzyms kordonowy, fryz, drzwi w osi.
vec3 sesjaTownhall(vec3 base, vec4 b, float bays, float seed, float mpp) {
  float u = b.x, v = b.y, L = b.z, H = b.w;
  bool door = bays < 0.0; float nb = abs(bays);
  vec3 wall = sesjaPlaster(base, vec2(u, v), seed) * (1.0 - 0.1 * (1.0 - smoothstep(0.9, 2.8, v)));
  if (v < 0.9) return sesjaPlinth(u, v, 0.9, mpp);
  float ct = H - 0.95;
  if (v > ct) return L_TRIM * (v < ct + 0.07 ? 0.7 : (v < H - 0.55 ? 0.97 : 0.9));
  if (v > ct - 0.2) return wall * mix(0.62, 1.0, (ct - v) / 0.2);        // cień pod fryzem
  float sc = H * 0.455;
  if (abs(v - sc) < 0.15) return L_TRIM * (v < sc - 0.09 ? 0.7 : 1.0);
  if (v < sc - 0.15 && v > sc - 0.3) return wall * 0.8;
  float bw = L / nb, bi = min(floor(u / bw), nb - 1.0), x = u - (bi + 0.5) * bw;
  // cień pilastra na tynku obok (słońce z boku)
  wall *= 1.0 - 0.12 * smoothstep(0.5, 0.31, abs(abs(x) - bw * 0.5));
  vec3 col; vec2 cell = vec2(bi, 0.0) + seed * 23.0;
  float hw = 0.64, tr = 0.17;
  if (door && abs(bi - floor(nb * 0.5)) < 0.5 && v < sc - 0.3) {
    float dh = 0.95, d = sesjaArch(x, v - 0.9, dh, 2.75);
    if (d < 0.0) {
      if (v - 0.9 > 2.75) { if (d > -0.07 || abs(x) < 0.03) return L_TRIM; return sesjaGlass(cell + 5.0, 0.7, 0.4); }
      if (v - 0.9 > 2.65 || abs(x) < 0.025) return L_DOOR * 0.6;
      float panel = step(0.09, abs(fract((v - 0.9) / 0.88) - 0.5)) * step(0.1, abs(abs(x) - 0.48));
      return L_DOOR * (0.8 + 0.35 * panel);
    }
    if (d < 0.24) return L_TRIM * (d > 0.2 ? 0.8 : 1.0);
    if (v < 1.2 && abs(x) < 1.7) return L_PLINTH * (v > 1.05 ? 1.15 : 0.95);   // stopnie
    return wall;
  }
  // parter, piętro reprezentacyjne (wyższe okna z gzymsikiem), mezzanino
  float y0 = v < sc ? 2.0 : (v < ct - 2.05 ? sc + 1.05 : ct - 1.55);
  float hh = v < sc ? sc - 3.35 : (v < ct - 2.05 ? ct - sc - 3.6 : 0.95);
  float hw2 = v > ct - 2.05 ? 0.5 : hw;
  float y = v - y0;
  if (abs(x) < hw2 + tr && y > -tr && y < hh + tr && !(abs(x) < hw2 && y > -0.1 && y < hh)) return L_TRIM * (y < 0.0 ? 0.86 : 1.0);
  if (v > sc && v < ct - 2.05 && y > hh + tr + 0.12 && y < hh + tr + 0.32 && abs(x) < hw2 + 0.36) return L_TRIM * (y < hh + tr + 0.18 ? 0.72 : 1.0);
  if (sesjaWindow(x, y, hw2, hh, cell + vec2(0.0, floor(v / 3.0)), false, col)) return col;
  return wall;
}
// Kościół: lizeny, wysokie okna zamknięte łukiem, fryz arkadkowy pod gzymsem.
vec3 sesjaChurch(vec3 base, vec4 b, float nb, float seed, float mpp) {
  float u = b.x, v = b.y, L = b.z, H = b.w;
  vec3 wall = sesjaPlaster(base, vec2(u, v), seed) * (1.0 - 0.12 * (1.0 - smoothstep(1.0, 3.0, v)));
  if (v < 1.1) return sesjaPlinth(u, v, 1.1, mpp) * vec3(1.05, 0.98, 0.88);
  if (v > H - 0.5) return L_CHTRIM * 0.95;
  float bw = L / nb, bi = min(floor(u / bw), nb - 1.0), x = u - (bi + 0.5) * bw;
  if (v > H - 1.45) {
    // fryz arkadkowy
    float ax = fract(u / 0.62) - 0.5, ay = (v - (H - 1.45)) / 0.95;
    float arch = length(vec2(ax * 0.62, max(0.0, ay - 0.45) * 0.95)) - 0.2;
    return (ay < 0.45 ? abs(ax) < 0.32 : arch < 0.0) ? wall * mix(1.0, 0.66, sesjaFade(mpp / 0.3)) : L_CHTRIM * 0.9;
  }
  if (abs(abs(x) - bw * 0.5) < 0.38) return wall * 1.1;                 // lizena
  float hw = min(0.85, bw * 0.22), y0 = 3.9, hs = H - 1.45 - 2.3 - y0 - hw;
  float d = sesjaArch(x, v - y0, hw, hs);
  if (d < 0.0) {
    if (d > -0.08 || abs(x) < 0.03 || abs(fract((v - y0) / 1.1) - 0.5) < 0.02) return L_DARK * 1.4;
    float sh = smoothstep(-0.3, -0.08, d);
    sesjaEmit = mix(${gl(0x5a6f8c)}, ${gl(0x9d8f80)}, sesjaH21(vec2(bi, floor((v - y0) / 1.1)) + seed)) * 0.22 * (1.0 - 0.7 * sh);
    return ${gl(0x252d38)};
  }
  if (d < 0.2) return L_CHTRIM * (d > 0.16 ? 0.78 : 1.0);
  if (v - y0 > -0.3 && v - y0 < -0.05 && abs(x) < hw + 0.3) return L_CHTRIM * 0.85;
  return wall;
}
// Wieża: mode 0/1 kampanila (1: ściana z drzwiami), 2 trzon wieży ratusza (naroża i gzyms), 3 latarnia hełmu.
vec3 sesjaBelfry(vec3 base, vec4 b, float mode, float seed, float mpp) {
  float u = b.x, v = b.y, L = b.z, H = b.w;
  if (mode > 2.5) {
    float x = u - L * floor(u / L) - L * 0.5;
    float d = sesjaArch(x, v - 0.25, L * 0.3, H * 0.5);
    if (d < 0.0) return L_DARK;
    return base * (v < 0.2 || v > H - 0.18 ? 0.8 : 1.0);
  }
  vec3 wall = sesjaPlaster(base, vec2(u, v), seed);
  float x = u - L * 0.5;
  if (mode > 1.5) {
    if (abs(x) > L * 0.5 - 0.5) return L_TRIM * 0.97;
    if (v > H - 0.5) return L_TRIM * 0.9;
    if (abs(v - (H - 4.4)) < 0.14) return L_TRIM * (v < H - 4.45 ? 0.72 : 1.0);
    return wall;
  }
  wall *= 1.0 - 0.12 * (1.0 - smoothstep(1.0, 3.0, v));
  if (v < 1.1) return sesjaPlinth(u, v, 1.1, mpp) * vec3(1.05, 0.98, 0.88);
  if (v > H - 0.6) return L_CHTRIM * 0.95;
  if (abs(x) > L * 0.5 - 0.75) return wall * 1.1;                        // lizeny narożne
  if (v > H - 1.5) {
    float ax = fract(u / 0.62) - 0.5, ay = (v - (H - 1.5)) / 0.9;
    float arch = length(vec2(ax * 0.62, max(0.0, ay - 0.45) * 0.9)) - 0.2;
    return (ay < 0.45 ? abs(ax) < 0.32 : arch < 0.0) ? wall * mix(1.0, 0.66, sesjaFade(mpp / 0.3)) : L_CHTRIM * 0.9;
  }
  // dwie kondygnacje potrójnych przeźroczy
  float tier = v > H - 8.0 ? H - 7.4 : H - 14.4;
  if (v > H - 14.9 && v < H - 1.5) {
    if (abs(v - (tier - 0.45)) < 0.13) return L_CHTRIM * (v < tier - 0.5 ? 0.72 : 1.0);
    float bw = (L - 2.1) / 3.0, xi = clamp(floor((x + 1.5 * bw) / bw), 0.0, 2.0), xx = x - (xi - 1.0) * bw;
    float hw = bw * 0.33, d = sesjaArch(xx, v - tier, hw, 4.9 - hw - 0.9);
    if (d < 0.0) {
      float lou = step(0.55, fract((v - tier) / 0.34));
      return d > -0.07 ? L_CHTRIM * 0.8 : L_DARK * (0.7 + 0.9 * lou * smoothstep(-0.5, -0.1, d - 0.0));
    }
    if (d < 0.17) return L_CHTRIM * (d > 0.13 ? 0.8 : 1.0);
    return wall;
  }
  if (mode > 0.5 && v < 6.2) {
    float d = sesjaArch(x, v - 0.25, 1.25, 3.1);
    if (d < 0.0) {
      if (v < 0.5) return L_PLINTH;
      if (d > -0.09 || abs(x) < 0.03) return L_CHDOOR * 0.55;
      float plank = 0.82 + 0.18 * step(0.12, fract(x / 0.28));
      return L_CHDOOR * plank * (v > 3.35 ? 0.8 : 1.0);
    }
    if (d < 0.3) return L_CHTRIM * (d > 0.25 ? 0.78 : 1.0);
    return wall;
  }
  // wąskie okienka trzonu
  float lv = floor((v - 6.5) / 6.0), yy = v - 6.5 - lv * 6.0;
  if (v > 6.5 && lv < 2.5) {
    float d = sesjaArch(x, yy - 1.6, 0.38, 1.7);
    if (d < 0.0) return d > -0.06 ? L_CHTRIM * 0.8 : L_DARK;
    if (d < 0.14) return L_CHTRIM;
  }
  return wall;
}
// Szczyt: b = (m wzdłuż podstawy, m nad okapem, długość podstawy, wznios). mode 1: tympanon ratusza, 2: szczyt kościoła.
vec3 sesjaGable(vec3 base, vec4 b, float mode, float seed) {
  float u = b.x, v = b.y, L = b.z, R = b.w;
  vec3 wall = sesjaPlaster(base, vec2(u, v + 20.0), seed);
  vec3 trim = mode > 1.5 ? L_CHTRIM : L_TRIM;
  float hs = R * (1.0 - abs(2.0 * u / L - 1.0));
  float dn = (hs - v) / length(vec2(1.0, 2.0 * R / L));                  // odległość od połaci
  if (dn < 0.55) return trim * (dn > 0.47 ? 0.7 : (dn < 0.12 ? 0.82 : 0.97));
  if (v < 0.4) return trim * (v > 0.33 ? 0.75 : 0.95);
  if (mode > 1.5 && dn < 1.3) {
    // fryz arkadkowy wzdłuż połaci
    float ax = fract(u / 0.62) - 0.5, ay = (dn - 0.55) / 0.75;
    float arch = length(vec2(ax * 0.62, max(0.0, 0.55 - ay) * 0.75)) - 0.2;
    return (ay > 0.55 ? abs(ax) < 0.32 : arch < 0.0) ? wall * 0.7 : trim * 0.9;
  }
  float r = min(mode > 1.5 ? 1.25 : 0.85, R * 0.17);
  float d = length(vec2(u - L * 0.5, v - R * (mode > 1.5 ? 0.3 : 0.42))) - r;
  if (d < 0.0) {
    if (d > -0.07 || abs(u - L * 0.5) < 0.03 || abs(v - R * (mode > 1.5 ? 0.3 : 0.42)) < 0.03) return trim * 0.9;
    return sesjaGlass(vec2(3.0, 7.0) + seed, 0.8, 0.5);
  }
  if (d < 0.2) return trim * (d > 0.16 ? 0.78 : 1.0);
  return wall;
}
// Tarcza zegara: p w −1..1.
vec3 sesjaClock(vec3 base, vec2 p) {
  float r = length(p);
  if (r > 1.0) discard;
  if (r > 0.88) return ${gl(LOOK.townhall.slate)};
  float a = atan(p.x, p.y);
  float tick = step(0.47, abs(fract(a / 6.2831853 * 12.0) - 0.5)) * step(0.7, r);
  // wskazówki: 10 i 2 (godzinowa krótka w lewo w górę, minutowa w prawo w górę)
  vec2 h1 = vec2(-0.5, 0.29), h2 = vec2(0.69, 0.4);
  float d1 = length(p - h1 * clamp(dot(p, h1) / dot(h1, h1), 0.0, 1.0));
  float d2 = length(p - h2 * clamp(dot(p, h2) / dot(h2, h2), 0.0, 1.0));
  if (tick > 0.5 || d1 < 0.06 || d2 < 0.045 || r < 0.08) return ${gl(0x1a1a1c)};
  return base;
}
// Pierzeja: długa ściana pocięta na kamienice ok. 8 m, każda w swoim pastelowym tynku; w części parterów brama z łukiem.
// Zmienia base, u, L, seed i kind na wartości jednej kamienicy; gate = 1, gdy kamienica ma bramę.
void sesjaFront(inout vec3 base, inout float u, inout float L, inout float seed, inout float kind, out float gate) {
  float np = max(1.0, floor(L / 8.0 + 0.5)), pw = L / np, pi = min(floor(u / pw), np - 1.0);
  float ps = sesjaH21(vec2(pi * 3.1 + seed * 57.0, seed * 11.0 + floor(L * 3.0)));
  float tone = 0.93 + 0.1 * sesjaH21(vec2(ps * 91.0, 2.0));
  base = sesjaPastel(ps) * tone;
  u -= pi * pw; L = pw;
  seed = fract(ps * 7.31 + seed);
  kind = sesjaH21(vec2(ps * 17.0, 5.0)) < 0.6 ? 2.0 : 1.0;
  gate = step(sesjaH21(vec2(ps * 29.0, 8.0)), 0.34) * step(5.5, pw);
}
// Brama przejazdowa z łukiem w środkowym przęśle kamienicy. true: col to kolor bramy albo jej opaski.
bool sesjaGate(float u, float v, float L, vec3 wall, out vec3 col) {
  float nb = max(1.0, floor(L / 2.7 + 0.25)), bw = L / nb;
  float x = u - (floor(nb * 0.5) + 0.5) * bw;
  float hw = min(1.3, bw * 0.5 - 0.12);
  float d = sesjaArch(x, v - 0.02, hw, 2.05);
  if (abs(x) > bw * 0.5 || v > 2.2 + hw + 0.3) return false;
  col = wall;
  if (d < 0.0) {
    // ciemny przejazd: głębiej jaśniejsze podwórze, skrzydła bramy uchylone
    float deep = smoothstep(0.0, 2.6, v) * 0.5 + 0.5;
    col = mix(vec3(0.02, 0.018, 0.016), vec3(0.09, 0.08, 0.07), (1.0 - deep) * smoothstep(-hw, -0.1, d));
    if (abs(x) > hw - 0.34) col = ${gl(0x3c2c1e)} * (0.75 + 0.25 * step(0.1, fract(v / 0.6)));
  } else if (d < 0.2) col = ${gl(LOOK.trim)} * (d > 0.16 ? 0.75 : 0.97);
  return true;
}
${GLSL_EXTRA}
// Powierzchnie rodzajów 4–10, 12 i 13 (11 przechodzi przez zwykłą fasadę po sesjaFront).
vec3 sesjaLandmark(vec3 base, vec4 b, vec3 k, vec3 wp, float mpp) {
  float kind = k.x;
  if (kind > 12.5) return sesjaExtra(base, b, k, wp, mpp);
  if (kind < 4.5) return sesjaTiles(base, b.xy, b.z, k.z, wp, mpp);
  if (kind < 5.5) {
    if (k.y > 2.5) return base;
    if (k.y > 1.5) { sesjaEmit = base * 0.85; return base * 0.5; }
    if (k.y > 0.5) return base * (0.84 + 0.22 * sesjaNoise(wp.xz * 2.4 + wp.y * vec2(0.5, 0.3) + k.z * 9.0)) * (0.9 + 0.14 * sesjaNoise(vec2(wp.x + wp.z, wp.y * 0.35) * 3.0));
    return base * (0.94 + 0.08 * sesjaNoise(wp.xz * 1.3 + wp.y));
  }
  if (kind < 6.5) { vec3 col; return sesjaWindow(b.x, b.y, b.z, b.w, vec2(k.z * 97.0, 3.0), false, col) ? col : base; }
  if (kind < 7.5) return sesjaTownhall(base, b, k.y, k.z, mpp);
  if (kind < 8.5) return sesjaChurch(base, b, k.y, k.z, mpp);
  if (kind < 9.5) return sesjaBelfry(base, b, k.y, k.z, mpp);
  if (kind < 10.5) return sesjaClock(base, b.xy);
  return sesjaGable(base, b, k.y, k.z);
}
`;
