// Dawna remiza strażacka z lat 1926–27 przy skrzyżowaniu ul. Kazimierza Wielkiego i Piotra Skargi, odtworzona
// z fotografii właściciela (zdjęcie tylko jako wzór): dwa skrzydła wzdłuż ulicy z łukowymi bramami w białych
// obramieniach, białe piętro z czerwonym pasem i lizenami, stromy czerwony dach z rzędem lukarn, w załamaniu
// kwadratowa biała wieża z galerią z barierką pod szczytem i czerwonym namiotowym hełmem.
// b.lm = { tower: { c, size, shaft, top, rot }, wings: [{ a, b, depth, dormers }] }; a → b: ściana od ulicy.
// Kolizja zostaje na obrysie budynku do okapu; wszystko tutaj jest tylko rysowane (main rzuca cień, detail nie).
// Uwaga: landmarks.js importuje ten plik, a ten plik landmarks.js (jak lm-models.js): wartości stamtąd tylko w funkcjach.
import { hexToRgb, srgbToLinear } from '../scene/palette.js';
import { X } from './lm-glsl.js';
import { REMIZA_LOOK } from './lm-remiza-glsl.js';
import { TEX } from './facade-tex.js';
import { KIND, MAT, simplifyRing, lmV as V, lmWall as wall, lmEdges as edgesOf, lmMul as mul } from './landmarks.js';

const lin = (h) => hexToRgb(h).map(srgbToLinear);
const UP = [0, 1, 0];
export const REMIZA_ROOF = { over: 0.4, hip: 3.2, tile: 0xb24a34, dormer: { w: 1.5, wall: 1.05, gable: 0.55, inset: 0.9 } };
// wieża: galeria wysunięta o `out`, barierka wysokości `rail`, nadstawka węższa o `step` z każdej strony
export const REMIZA_TOWER = { out: 0.45, slab: 0.28, rail: 1.0, step: 0.75, lantern: 2.1, spike: 1.1 };

// Układ skrzydła: u wzdłuż ściany od ulicy, n w głąb budynku (w stronę środka obrysu).
export function wingFrame(w, centroid) {
  const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / L, uz = (w.b[1] - w.a[1]) / L;
  let nx = -uz, nz = ux;
  if ((centroid[0] - w.a[0]) * nx + (centroid[1] - w.a[1]) * nz < 0) { nx = -nx; nz = -nz; }
  return { L, ux, uz, nx, nz, pt: (s, t) => [w.a[0] + ux * s + nx * t, w.a[1] + uz * s + nz * t] };
}

const centroidOf = (ring) => {
  let x = 0, z = 0; const n = ring.length / 2;
  for (let i = 0; i < ring.length; i += 2) { x += ring[i] / n; z += ring[i + 1] / n; }
  return [x, z];
};

// Czy bok obrysu leży na ścianie od ulicy któregoś skrzydła (środek boku do 0,7 m od odcinka a → b).
export function streetEdge(e, wings) {
  const mx = (e.a[0] + e.b[0]) / 2, mz = (e.a[1] + e.b[1]) / 2;
  return wings.some((w) => {
    const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], L2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((mx - w.a[0]) * dx + (mz - w.a[1]) * dz) / L2));
    return Math.hypot(mx - w.a[0] - dx * t, mz - w.a[1] - dz * t) < 0.7;
  });
}

export function firestationModel(b, { main, detail, triangulate }) {
  const lm = b.lm, H = b.h, ridge = H + b.roof.rise, seed = 0.61;
  const white = lin(REMIZA_LOOK.wall), tile = lin(REMIZA_ROOF.tile), frame = lin(REMIZA_LOOK.frame);
  const flat = (c) => V(c, KIND.PLAIN, undefined, MAT.FLAT);
  const ex = (c, mode, a) => V(c, KIND.EXTRA, a, mode, seed);
  const ring = simplifyRing(b.outer), cen = centroidOf(ring), wings = lm.wings || [];
  // ściany: fasada od ulicy z bramami, pozostałe gładkie z oknami
  for (const e of edgesOf(ring)) {
    const street = streetEdge(e, wings) && e.len > 3;
    wall(main, e.a, e.b, 0, H, [e.n[0], 0, e.n[1]], (u, v, len) => ex(white, X.REMIZA, [u, v, street ? len : -len, H]));
  }
  // płaski dach podwórzowej części bryły (pod połaciami skrzydeł)
  const dark = flat(mul(lin(0x3f3f41), 1));
  for (const t of triangulate(ring, [])) main.tri(...t.map(([x, z]) => [x, H, z]), UP, dark);
  // skrzydła: dach dwuspadowy z okapem, na wolnym końcu spadek (kopertowy), lukarny w połaci od ulicy
  const R = REMIZA_ROOF;
  wings.forEach((w, wi) => {
    const f = wingFrame(w, cen), half = w.depth / 2, rise = ridge - H, slope = Math.hypot(half + R.over, rise * (half + R.over) / half);
    const k = rise / half, yE = H - R.over * k;                       // okap wysunięty i opuszczony wzdłuż połaci
    const hipA = wi === 0 ? R.hip : 0, hipB = 0;                     // wolny koniec pierwszego skrzydła ma spadek
    const P = (s, t, y) => { const [x, z] = f.pt(s, t); return [x, y, z]; };
    const s0 = -0.1, s1 = f.L + 0.1;
    const roofAt = (s, d) => V(tile, KIND.ROOF, [s + wi * 60, d, slope, 1], 0, seed, TEX.TILE);
    const quad = (sA, tA, yA, sB, tB, yB, sC, tC, yC, sD, tD, yD, want) => main.quad(P(sA, tA, yA), P(sB, tB, yB), P(sC, tC, yC), P(sD, tD, yD), want,
      roofAt(sA, 0), roofAt(sB, 0), roofAt(sC, slope), roofAt(sD, slope));
    // połać od ulicy i od podwórza
    quad(s0, -R.over, yE, s1, -R.over, yE, s1 - hipB, half, ridge, s0 + hipA, half, ridge, [-f.nx, 0.7, -f.nz]);
    quad(s0, w.depth, H, s1, w.depth, H, s1 - hipB, half, ridge, s0 + hipA, half, ridge, [f.nx, 0.7, f.nz]);
    // końce: spadek albo ściana szczytowa (biała)
    for (const [s, hip, sign] of [[s0, hipA, -1], [s1, hipB, 1]]) {
      const top = P(s - sign * hip, half, ridge), want = [f.ux * sign, hip > 0 ? 0.7 : 0, f.uz * sign];
      if (hip > 0) main.tri(P(s, -R.over, yE), P(s, w.depth, H), top, want, roofAt(0, 0), roofAt(w.depth, 0), roofAt(half, slope));
      else main.tri(P(s, 0, H), P(s, w.depth, H), top, want, flat(mul(white, 0.95)));
    }
    // lukarny: lico z oknem, policzki, daszek dwuspadowy
    const D = R.dormer, n = w.dormers || 0, run = half / rise;
    const front = half - D.inset, y0 = H + rise * (1 - front / half);     // lico: front m od kalenicy
    const backWall = front - D.wall * run, backTop = front - (D.wall + D.gable) * run;
    const lo = hipA + 1.6, hi = f.L - 1.2 - (wi === 0 ? 2.8 : 0), from = wi === 0 ? lo : 3.4;
    for (let i = 0; i < n; i++) {
      const sc = n === 1 ? (from + hi) / 2 : from + (hi - from) * i / (n - 1), hw = D.w / 2;
      const at = (ds, d, y) => P(sc + ds, half - d, y);                  // d: m od kalenicy w stronę ulicy
      const want = [-f.nx, 0, -f.nz];
      const wv = (x, y) => V(mul(white, 0.97), KIND.WINDOW, [x, y - 0.16, hw - 0.2, D.wall - 0.3], 0, seed);
      detail.quad(at(-hw, front, y0), at(hw, front, y0), at(hw, front, y0 + D.wall), at(-hw, front, y0 + D.wall), want, wv(-hw, 0), wv(hw, 0), wv(hw, D.wall), wv(-hw, D.wall));
      detail.tri(at(-hw, front, y0 + D.wall), at(hw, front, y0 + D.wall), at(0, front, y0 + D.wall + D.gable), want, flat(mul(white, 0.93)));
      for (const side of [-1, 1]) {
        const sw = [f.ux * side, 0, f.uz * side];
        detail.tri(at(side * hw, front, y0), at(side * hw, front, y0 + D.wall), at(side * hw, backWall, y0 + D.wall), sw, flat(mul(white, 0.78)));
        const e = side * (hw + 0.12), fr = front + 0.14;
        detail.quad(at(e, fr, y0 + D.wall - 0.05), at(0, fr, y0 + D.wall + D.gable), at(0, backTop, y0 + D.wall + D.gable), at(e, backWall, y0 + D.wall - 0.05),
          [sw[0] * 0.6, 0.8, sw[2] * 0.6], flat(mul(tile, 0.86)));
      }
    }
  });
  if (lm.tower) firestationTower(lm.tower, { main, detail }, { white, tile, frame, seed });
}

// Wieża: trzon do galerii (shaft), płyta galerii z barierką, węższa nadstawka i namiotowy hełm do top, iglica.
function firestationTower(tw, { main, detail }, { white, tile, frame, seed }) {
  const T = REMIZA_TOWER, rot = tw.rot ?? 0, ux = Math.sin(rot), uz = Math.cos(rot), hs = tw.size[0] / 2, ht = tw.size[1] / 2;
  const xz = (s, t) => [tw.c[0] + ux * s - uz * t, tw.c[1] + uz * s + ux * t];
  const flat = (c) => V(c, KIND.PLAIN, undefined, MAT.FLAT);
  const box = (buf, a, y0, y1, attr, top = null) => {
    const c = [xz(-a, -a * ht / hs), xz(a, -a * ht / hs), xz(a, a * ht / hs), xz(-a, a * ht / hs)];
    for (let i = 0; i < 4; i++) {
      const p = c[i], q = c[(i + 1) % 4], want = [(p[0] + q[0]) / 2 - tw.c[0], 0, (p[1] + q[1]) / 2 - tw.c[1]];
      const at = attr(i);
      if (at) wall(buf, p, q, y0, y1, want, typeof at === 'function' ? at : () => at);
    }
    if (top) buf.quad(...c.map(([x, z]) => [x, y1, z]), UP, top);
    return c;
  };
  const shaft = tw.shaft, capBase = shaft + T.slab + T.lantern, topY = tw.top;
  box(main, hs, 0, shaft, () => (u, v, len) => V(white, KIND.EXTRA, [u, v, len, shaft], X.REMIZA_TOWER, seed));
  // płyta galerii: biały pas wysunięty przed lico, spód ciemniejszy
  const slab = box(detail, hs + T.out, shaft, shaft + T.slab, () => flat(frame), flat(mul(frame, 0.9)));
  detail.quad(...slab.map(([x, z]) => [x, shaft, z]), [0, -1, 0], flat(mul(frame, 0.55)));
  // barierka galerii: pręty widoczne z obu stron
  const g0 = shaft + T.slab;
  for (let i = 0; i < 4; i++) {
    const p = slab[i], q = slab[(i + 1) % 4], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const want = [(p[0] + q[0]) / 2 - tw.c[0], 0, (p[1] + q[1]) / 2 - tw.c[1]];
    const at = (u, v) => V(mul(frame, 0.5), KIND.EXTRA, [u, v, 0.16, T.rail], X.LATTICE, seed);
    for (const s of [1, -1]) {
      detail.quad([p[0], g0, p[1]], [q[0], g0, q[1]], [q[0], g0 + T.rail, q[1]], [p[0], g0 + T.rail, p[1]], want.map((x) => x * s), at(0, 0), at(len, 0), at(len, T.rail), at(0, T.rail));
    }
  }
  // nadstawka z oknem na każdej ścianie i hełm
  const a2 = hs - T.step;
  box(main, a2, g0, capBase, () => (u, v, len) => V(white, KIND.EXTRA, [u, v, len, -T.lantern], X.REMIZA_TOWER, seed));
  const eave = a2 + 0.35, cap = [xz(-eave, -eave), xz(eave, -eave), xz(eave, eave), xz(-eave, eave)], apex = [tw.c[0], topY, tw.c[1]];
  const slope = Math.hypot(eave, topY - capBase);
  for (let i = 0; i < 4; i++) {
    const p = cap[i], q = cap[(i + 1) % 4], want = [(p[0] + q[0]) / 2 - tw.c[0], eave, (p[1] + q[1]) / 2 - tw.c[1]];
    const at = (u, v) => V(tile, KIND.ROOF, [u + i * 20, v, slope, 1], 0, seed, TEX.TILE);
    main.tri([p[0], capBase, p[1]], [q[0], capBase, q[1]], apex, want, at(0, 0), at(2 * eave, 0), at(eave, slope));
  }
  detail.quad(...cap.map(([x, z]) => [x, capBase, z]), [0, -1, 0], flat(mul(frame, 0.6)));
  // iglica z kulą
  const sp = 0.06, y1 = topY + T.spike;
  for (const [dx, dz] of [[1, 0], [0, 1]]) {
    for (const s of [1, -1]) {
      detail.quad([tw.c[0] - dx * sp, topY - 0.2, tw.c[1] - dz * sp], [tw.c[0] + dx * sp, topY - 0.2, tw.c[1] + dz * sp], [tw.c[0] + dx * sp, y1, tw.c[1] + dz * sp], [tw.c[0] - dx * sp, y1, tw.c[1] - dz * sp],
        [dz * s, 0, dx * s], flat(lin(0x2a2a2c)));
    }
  }
}

