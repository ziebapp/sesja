// Bryły budynków charakterystycznych odtworzone z fotografii właściciela: wieża ratusza (trzon z boniami, ośmioboczny
// bęben z zegarami, otwarta latarnia z balustradą, wieniec szczycików, cebulasty hełm z kulą i gwiazdą), kampanila
// kościoła św. Wojciecha (dwie kondygnacje przeźroczy, miedziana iglica), stara wieża ciśnień z 1916 r., wieża „UFO”
// i budynek bramny zamku z przejazdem. Układ buforów i atrybutów jak w landmarks.js (main rzuca cień, detail nie).
// Kolizja zostaje na obrysie budynku: wszystko tutaj jest tylko rysowane.
// Uwaga: landmarks.js importuje ten plik, a ten plik landmarks.js; wartości stamtąd są używane wyłącznie wewnątrz
// funkcji (deklaracje funkcji są gotowe przed wykonaniem modułów), stałe tego pliku biorą się z palette.js i lm-glsl.js.
import { hexToRgb, srgbToLinear } from '../scene/palette.js';
import { X } from './lm-glsl.js';
import { TEX, stripAttr } from './facade-tex.js';
import {
  KIND, MAT, LOOK, roofFrame, roofPlanes, addRoofSurface, simplifyRing, offsetRing, towerBox, townhallBays, townhallFamily,
  towerCircle, convexParts, lmV as V, lmWall as wall, lmFrameBox as frameBox, lmLathe as lathe, lmCornice as corniceBand,
  lmEdges as edgesOf, lmFacing as facingEdge, LM_C as C, lmMul as mul, lmChurch, lmWatertower,
} from './landmarks.js';

const lin = (h) => hexToRgb(h).map(srgbToLinear);
const UP = [0, 1, 0], DOWN = [0, -1, 0];

export const MODEL_LOOK = {
  townhall: { wall: 0xe9c3b4, copper: 0x4b4741, iron: 0x1c1c1d, gold: 0xd9b23c, gutter: 0x2b2a2a },
  church: { wall: 0xc79a4c, patina: 0x86c2a6, patinaDark: 0x5f9a82, gold: 0xc9a44a },
  oldtower: { wall: 0x6a6157, tank: 0x73695d, roof: 0x3b3431, mast: 0xb9bcc0 },
  ufo: { concrete: 0x8f908d, band: 0xc3c5c4, dark: 0x70726f, steel: 0x8d9296, light: 0xff2a14 },
  gate: { wall: 0xf1eee6, tile: 0xb4553a, brick: 0x8a4a38, dark: 0x1c1a18 },
};
const P = {
  thWall: lin(MODEL_LOOK.townhall.wall), copper: lin(MODEL_LOOK.townhall.copper), iron: lin(MODEL_LOOK.townhall.iron),
  gold: lin(MODEL_LOOK.townhall.gold), gutter: lin(MODEL_LOOK.townhall.gutter),
  chWall: lin(MODEL_LOOK.church.wall), patina: lin(MODEL_LOOK.church.patina), patinaDark: lin(MODEL_LOOK.church.patinaDark), chGold: lin(MODEL_LOOK.church.gold),
  otWall: lin(MODEL_LOOK.oldtower.wall), otTank: lin(MODEL_LOOK.oldtower.tank), otRoof: lin(MODEL_LOOK.oldtower.roof), mast: lin(MODEL_LOOK.oldtower.mast),
  ufo: lin(MODEL_LOOK.ufo.concrete), ufoBand: lin(MODEL_LOOK.ufo.band), ufoDark: lin(MODEL_LOOK.ufo.dark), steel: lin(MODEL_LOOK.ufo.steel),
  red: [1.5, 0.02, 0.01],                                   // światło przeszkodowe: czysta czerwień ponad zakres (świeci)
  gateWall: lin(MODEL_LOOK.gate.wall), gateTile: lin(MODEL_LOOK.gate.tile), gateBrick: lin(MODEL_LOOK.gate.brick), gateDark: lin(MODEL_LOOK.gate.dark),
};

// Atrybuty: gładki kolor, blacha z zaciekami, tynk, świecenie, tryb rodzaju EXTRA.
const flat = (c) => V(c, KIND.PLAIN, undefined, MAT.FLAT);
const metal = (c, seed = 0) => V(c, KIND.PLAIN, undefined, MAT.METAL, seed);
const glow = (c) => V(c, KIND.PLAIN, undefined, MAT.GLOW);
const ex = (c, mode, a, seed = 0) => V(c, KIND.EXTRA, a, mode, seed);
const scale = (c, k) => mul(c, k);

// Układ lokalny: środek (cx, cz), oś s wzdłuż (ax, az), oś t prostopadła; zgodny z frameBox (potrzebne tylko xz).
const local = (cx, cz, ax, az) => ({ xz: (s, t) => [cx + s * ax - t * az, cz + s * az + t * ax] });

// Czworokąt widoczny z obu stron (balustrada, siatka, gwiazda).
function both(buf, a, b, c, d, n, ...at) {
  buf.quad(a, b, c, d, n, ...at);
  buf.quad(a, b, c, d, n.map((v) => -v), ...at);
}

// Długość boku wielokąta foremnego o promieniu opisanym r.
const sideOf = (r, segs) => 2 * r * Math.sin(Math.PI / segs);

// Bryła obrotowa z atrybutami liczonymi dla każdej ściany: attr(k, u, v, len, h) z u w m od lewej krawędzi ściany.
function latheFaces(buf, cx, cz, rot, profile, segs, attr) {
  lathe(buf, cx, cz, rot, profile, segs, (k, uf, vf) => {
    const [ya, ra] = profile[k], [yb, rb] = profile[k + 1];
    const len = sideOf(Math.max(ra, rb), segs), h = Math.hypot(yb - ya, (ra - rb) * Math.cos(Math.PI / segs));
    return attr(k, uf * len, vf * h, len, h);
  });
}

// --- ratusz -----------------------------------------------------------------------------------

// Różowa bryła z białymi pilastrami (obraz ściany z atlasu), mocny biały gzyms z ciemną rynną, dach czterospadowy
// z czerwonej dachówki; z kalenicy wyrasta wieża. Na ścianie `front` portal z dużymi drzwiami (lm.door).
export function townhallModel(b, { main, detail, triangulate }) {
  const ring = simplifyRing(b.outer), H = b.h, rise = b.roof.rise, lm = b.lm;
  const fr = roofFrame(ring, b.roof.a);
  const edges = edgesOf(ring), front = facingEdge(edges, lm.front || [0, 1]);
  const PL = LOOK.pilaster, seed = 0.37;
  for (const e of edges) {
    const door = e === front, nb = townhallBays(e.len, door);
    const want = [e.n[0], 0, e.n[1]];
    const dx = (e.b[0] - e.a[0]) / e.len, dz = (e.b[1] - e.a[1]) / e.len;
    const family = townhallFamily(e.len, Math.abs(dx * fr.ux + dz * fr.uz) > 0.7);
    const tex = family ? stripAttr(family, 0, 1, 1) : TEX.PLASTER;
    wall(main, e.a, e.b, 0, H, want, (u, v, len) => V(P.thWall, KIND.TOWNHALL, [u, v, len, H], door ? -nb : nb, seed, tex));
    // białe lizeny narożne na każdym narożniku (także na ścianach z obrazem)
    for (const u of family ? [PL.w / 2 + 0.05, e.len - PL.w / 2 - 0.05] : Array.from({ length: nb + 1 }, (_, k) => Math.min(e.len - PL.w / 2, Math.max(PL.w / 2, k * e.len / nb)))) {
      const p = (du, out) => [e.a[0] + dx * (u + du) + e.n[0] * out, e.a[1] + dz * (u + du) + e.n[1] * out];
      const shaft = flat(C.trim), side = flat(mul(C.trim, 0.8));
      wall(detail, p(-PL.w / 2, PL.d), p(PL.w / 2, PL.d), 0.9, H - 0.6, want, () => shaft);
      wall(detail, p(-PL.w / 2, 0), p(-PL.w / 2, PL.d), 0.9, H - 0.6, [-dx, 0, -dz], () => side);
      wall(detail, p(PL.w / 2, PL.d), p(PL.w / 2, 0), 0.9, H - 0.6, [dx, 0, dz], () => side);
    }
  }
  // gzyms wieńczący: biały pas i wysunięta ciemna rynna
  corniceBand(detail, ring, 0.42, H - 0.62, H, C.trim);
  corniceBand(detail, ring, 0.56, H, H + 0.14, P.gutter);
  // dach czterospadowy; okap na krawędzi rynny
  const over = 0.52, rr = (rise - 0.14) * fr.half / (fr.half + over), planes = roofPlanes(fr, { rise: rr, k: 'hip' });
  addRoofSurface(main, { tris: convexParts(triangulate(offsetRing(ring, over), [])), fr, planes, eave: H + 0.14 + over * rr / fr.half, rise: rr, color: C.tile[0], seed });

  if (lm.door) addPortal(detail, front, lm.door, seed);
  if (lm.tower) townhallTower(b, fr, { main, detail });
}

// Portal: ościeże wysunięte przed lico, duże drzwi dwuskrzydłowe z nadświetlem, gzymsik nad nimi.
function addPortal(detail, e, door, seed) {
  const dx = (e.b[0] - e.a[0]) / e.len, dz = (e.b[1] - e.a[1]) / e.len;
  const uc = e.len / 2 + (door.off || 0), hw = (door.w ?? 2.3) / 2, Hd = door.h ?? 3.7, y0 = door.sill ?? 0.9;
  const out = 0.16, fw = hw + 0.3;
  const p = (du, o, y) => [e.a[0] + dx * (uc + du) + e.n[0] * o, y, e.a[1] + dz * (uc + du) + e.n[1] * o];
  const want = [e.n[0], 0, e.n[1]];
  const at = (x, y) => ex(mul(C.trim, 1), X.DOOR, [x, y, hw, Hd], seed);
  detail.quad(p(-fw, out, y0), p(fw, out, y0), p(fw, out, y0 + Hd + 0.3), p(-fw, out, y0 + Hd + 0.3), want,
    at(-fw, 0), at(fw, 0), at(fw, Hd + 0.3), at(-fw, Hd + 0.3));
  const side = flat(mul(C.trim, 0.78));
  for (const s of [-1, 1]) detail.quad(p(s * fw, 0, y0), p(s * fw, out, y0), p(s * fw, out, y0 + Hd + 0.3), p(s * fw, 0, y0 + Hd + 0.3), [dx * s, 0, dz * s], side);
  // gzymsik nad drzwiami i próg
  const band = (yA, yB, w, o, col) => {
    detail.quad(p(-w, o, yA), p(w, o, yA), p(w, o, yB), p(-w, o, yB), want, flat(col));
    detail.quad(p(-w, 0, yB), p(w, 0, yB), p(w, o, yB), p(-w, o, yB), UP, flat(col));
    detail.quad(p(-w, 0, yA), p(w, 0, yA), p(w, o, yA), p(-w, o, yA), DOWN, flat(mul(col, 0.6)));
    for (const s of [-1, 1]) detail.quad(p(s * w, 0, yA), p(s * w, o, yA), p(s * w, o, yB), p(s * w, 0, yB), [dx * s, 0, dz * s], flat(mul(col, 0.8)));
  };
  band(y0 + Hd + 0.3, y0 + Hd + 0.55, fw + 0.2, 0.38, C.trim);
  band(Math.max(0, y0 - 0.9), y0, fw, out, C.plinth);
}

// Wieża ratusza. Wysokości powyżej trzonu w proporcjach z fotografii, przeskalowane do zmierzonego szczytu.
export const TOWNHALL_SPIRE = { cap: 0.7, drum: 2.1, lantern: 2.55, ring: 0.25, onion: 4.25, ball: 0.65, post: 0.35, figure: 0.7, star: 0.6 };
function townhallTower(b, fr, { main, detail }) {
  const tw = b.lm.tower, seed = 0.37, H = b.h;
  const { sc, tc, hs, ht } = towerBox(b, fr);
  const yS = tw.shaft;
  const T = TOWNHALL_SPIRE, total = Object.values(T).reduce((a, v) => a + v, 0), k = (tw.top - yS - 0.2) / total;
  // trzon: różowy tynk z białymi boniami na narożach
  frameBox(main, fr, sc - hs, sc + hs, tc - ht, tc + ht, H, yS, () => (u, v, len) => ex(P.thWall, X.STAGE, [u, v, len, yS - H], seed));
  // ciemny gzyms i niski daszek przechodzący w bęben
  const dark = metal(P.copper, seed), darkFlat = flat(mul(P.copper, 0.9));
  frameBox(detail, fr, sc - hs - 0.42, sc + hs + 0.42, tc - ht - 0.42, tc + ht + 0.42, yS - 0.22, yS + 0.2,
    () => flat(mul(P.copper, 1.15)), darkFlat, flat(mul(P.copper, 0.5)));
  const [cx, cz] = fr.xz(sc, tc), rot = Math.atan2(fr.ux, fr.uz);
  const r4 = (Math.max(hs, ht) + 0.42) * Math.SQRT2;
  const R = 1.84 * k, inR = R * Math.cos(Math.PI / 8);             // bęben: ok. 3,4 m między ścianami
  let y = yS + 0.2;
  const yDrum = y + T.cap * k;
  // daszek: z kwadratu trzonu do ośmioboku bębna (cztery połacie i cztery trójkąty naroży)
  {
    const sq = Array.from({ length: 4 }, (_, i) => { const a = rot + Math.PI / 4 + i * Math.PI / 2; return [cx + r4 * Math.sin(a), y, cz + r4 * Math.cos(a)]; });
    const oc = Array.from({ length: 8 }, (_, i) => { const a = rot + Math.PI / 8 + i * Math.PI / 4; return [cx + R * 1.18 * Math.sin(a), yDrum, cz + R * 1.18 * Math.cos(a)]; });
    for (let i = 0; i < 4; i++) {
      const a = rot + (i + 1) * Math.PI / 2, n = [Math.sin(a), 0.8, Math.cos(a)];
      detail.quad(sq[i], sq[(i + 1) % 4], oc[(2 * i + 2) % 8], oc[(2 * i + 1) % 8], n, dark);
      const c = rot + Math.PI / 4 + i * Math.PI / 2;
      detail.tri(sq[i], oc[(2 * i + 1) % 8], oc[(2 * i) % 8], [Math.sin(c), 0.8, Math.cos(c)], dark);
    }
  }
  // bęben ośmioboczny z rozszerzoną podstawą i gzymsem; blacha na rąbek
  const yD1 = yDrum + T.drum * k;
  latheFaces(detail, cx, cz, rot, [[yDrum, R * 1.18], [yDrum + 0.32 * k, R], [yD1 - 0.26 * k, R], [yD1 - 0.2 * k, R * 1.13], [yD1, R * 1.13]], 8,
    (kk, u, v, len) => (kk === 1 ? ex(P.copper, X.SEAM, [u, v, len / 3, 0], seed) : kk === 3 ? null : dark));
  lathe(detail, cx, cz, rot, [[yD1 - 0.2 * k, R * 1.13], [yD1, R * 1.13], [yD1 + 0.001, 0.05]], 8, () => darkFlat);       // gzyms bębna i podłoga latarni
  // tarcze zegara na czterech głównych ścianach bębna
  const cr = Math.min(0.68 * k, sideOf(R, 8) * 0.46), cy = yDrum + (T.drum * 0.5 + 0.05) * k;
  for (let i = 0; i < 4; i++) {
    const a = rot + i * Math.PI / 2, n = [Math.sin(a), 0, Math.cos(a)], t = [Math.cos(a), 0, -Math.sin(a)];
    const p = (h, yy) => [cx + n[0] * (inR + 0.035) + t[0] * h, yy, cz + n[2] * (inR + 0.035) + t[2] * h];
    const at = (px, py) => ex(P.copper, X.CLOCK, [px * 1.1, py * 1.1, 0, 0], seed);
    detail.quad(p(-cr, cy - cr), p(cr, cy - cr), p(cr, cy + cr), p(-cr, cy + cr), n, at(-1, -1), at(1, -1), at(1, 1), at(-1, 1));
  }
  // otwarta latarnia: osiem smukłych kolumn na narożach, między nimi kuta balustrada, w środku trzpień
  const yL1 = yD1 + T.lantern * k, RL = R * 0.9, iron = flat(P.iron), col = metal(mul(P.copper, 1.25), seed);
  for (let i = 0; i < 8; i++) {
    const a = rot + Math.PI / 8 + i * Math.PI / 4, px = cx + RL * Math.sin(a), pz = cz + RL * Math.cos(a);
    lathe(detail, px, pz, a, [[yD1, 0.15 * k], [yL1 - 0.22 * k, 0.11 * k], [yL1, 0.2 * k]], 4, () => col);
    const a2 = a + Math.PI / 4, q = [cx + RL * Math.sin(a2), cz + RL * Math.cos(a2)], am = a + Math.PI / 8;
    const len = Math.hypot(q[0] - px, q[1] - pz), hr = 0.72 * k;
    const at = (u, v) => ex(P.iron, X.LATTICE, [u, v, 0.14, hr], seed);
    both(detail, [px, yD1 + 0.04, pz], [q[0], yD1 + 0.04, q[1]], [q[0], yD1 + 0.04 + hr, q[1]], [px, yD1 + 0.04 + hr, pz], [Math.sin(am), 0, Math.cos(am)],
      at(0, 0), at(len, 0), at(len, hr), at(0, hr));
  }
  // belkowanie nad kolumnami
  const yR1 = yL1 + T.ring * k, RR = RL * 1.13;
  lathe(detail, cx, cz, rot, [[yL1, 0.06], [yL1 + 0.001, RR], [yR1, RR]], 8, () => dark);
  // wieniec ostrych szczycików z pinaklami między nimi
  const gh = 1.6 * k;
  for (let i = 0; i < 8; i++) {
    const a0 = rot + Math.PI / 8 + i * Math.PI / 4, a1 = a0 + Math.PI / 4, am = (a0 + a1) / 2;
    const pA = [cx + RR * Math.sin(a0), yR1, cz + RR * Math.cos(a0)], pB = [cx + RR * Math.sin(a1), yR1, cz + RR * Math.cos(a1)];
    const rin = RR * Math.cos(Math.PI / 8) * 1.02;
    const apex = [cx + rin * Math.sin(am), yR1 + gh, cz + rin * Math.cos(am)];
    const back = [cx + rin * 0.42 * Math.sin(am), yR1 + gh * 0.92, cz + rin * 0.42 * Math.cos(am)];
    detail.tri(pA, pB, apex, [Math.sin(am), 0.1, Math.cos(am)], col);
    detail.tri(pA, apex, back, [Math.sin(a0), 0.7, Math.cos(a0)], dark);
    detail.tri(pB, apex, back, [Math.sin(a1), 0.7, Math.cos(a1)], dark);
    lathe(detail, pA[0], pA[2], a0, [[yR1, 0.11 * k], [yR1 + 1.15 * k, 0.012]], 3, () => iron);
  }
  // hełm cebulasty: lekko wybrzuszony, wklęsło zwężony do szyjki
  const yO = yR1, oh = T.onion * k, RO = RL * 0.98;
  const onion = [[0, 0.97], [0.15, 1.03], [0.34, 0.9], [0.58, 0.56], [0.82, 0.25], [1, 0.1]].map(([f, q]) => [yO + f * oh, q * RO]);
  latheFaces(detail, cx, cz, rot, onion, 8, (kk, u, v, len) => ex(P.copper, X.SEAM, [u, v, Math.max(0.12, len / 2), 0], seed));
  // kula, trzpień, figura i złota gwiazda
  const yB = yO + oh, bh = T.ball * k, rb = 0.37 * k;
  lathe(detail, cx, cz, rot, [[yB, 0.1 * RO], [yB + bh * 0.25, rb], [yB + bh * 0.75, rb], [yB + bh, 0.07]], 6, () => dark);
  const yP = yB + bh, yF = yP + T.post * k, yStar = yF + T.figure * k;
  lathe(detail, cx, cz, rot, [[yP, 0.05], [yF, 0.045], [yF + T.figure * k * 0.4, 0.16 * k], [yStar + T.star * k * 0.5, 0.02]], 3, () => iron);
  const sr = T.star * k * 0.5, ys = yStar + sr, gold = glow(mul(P.gold, 1.1));
  for (const [a, tw2] of [[rot, 0], [rot, Math.PI / 4], [rot + Math.PI / 2, 0], [rot + Math.PI / 2, Math.PI / 4]]) {
    const t = [Math.cos(a), -Math.sin(a)], pt = (ang) => [cx + t[0] * sr * Math.cos(ang), ys + sr * Math.sin(ang), cz + t[1] * sr * Math.cos(ang)];
    both(detail, pt(tw2), pt(tw2 + Math.PI / 2), pt(tw2 + Math.PI), pt(tw2 + 1.5 * Math.PI), [Math.sin(a), 0, Math.cos(a)], gold);
  }
}

// --- kościół św. Wojciecha: kampanila ---------------------------------------------------------

// Bryła kościoła jak dotąd (landmarks.js); wieża o stylu `campanile` jest budowana tutaj.
export function churchModel(b, ctx) {
  const tw = b.lm.tower;
  if (!tw || tw.style !== 'campanile') return lmChurch(b, ctx);
  lmChurch({ ...b, lm: { ...b.lm, tower: null } }, ctx);
  campanile(b, ctx);
}

export const CAMPANILE = { tier: 6.2, finial: 1.8, porch: 0.55, pediment: 1.9 };
function campanile(b, { main, detail }) {
  const lm = b.lm, tw = lm.tower, seed = 0.61;
  const fr = roofFrame(simplifyRing(b.outer), b.roof.a);
  const { sc, tc, hs, ht } = towerBox(b, fr);
  const yW = tw.shaft, y2 = yW - CAMPANILE.tier, y1 = y2 - CAMPANILE.tier, fdir = lm.front || [0, 1];
  const wcol = P.chWall;
  // trzon do pierwszej kondygnacji przeźroczy; ściana zwrócona do placu ma portal
  const normals = [fr.xz(0, -1), fr.xz(1, 0), fr.xz(0, 1), fr.xz(-1, 0)];
  const F = normals.reduce((best, n, i) => (n[0] * fdir[0] + n[1] * fdir[1] > normals[best][0] * fdir[0] + normals[best][1] * fdir[1] ? i : best), 0);
  frameBox(main, fr, sc - hs, sc + hs, tc - ht, tc + ht, 0, y1, () => (u, v, len) => ex(wcol, X.SHAFT, [u, v, len, y1], seed));
  // ryzalit wejścia z trójkątnym naczółkiem pod miedzianą blachą: portal na jego licu, od strony placu
  {
    const d = CAMPANILE.porch, yP = y1 * 0.42 + 0.2, rise = CAMPANILE.pediment, w = 0.3;
    const B = [[sc - hs - w, sc + hs + w, tc - ht - d, tc - ht], [sc + hs, sc + hs + d, tc - ht - w, tc + ht + w],
      [sc - hs - w, sc + hs + w, tc + ht, tc + ht + d], [sc - hs - d, sc - hs, tc - ht - w, tc + ht + w]][F];
    frameBox(detail, fr, B[0], B[1], B[2], B[3], 0, yP, (i) => (i === F ? (u, v, len) => ex(wcol, X.SHAFT, [u, v, -len, y1], seed)
      : i === (F + 2) % 4 ? null : flat(scale(wcol, 0.86))));
    // lico naczółka i dwie połacie blachy od lica do ściany wieży
    const along = F % 2 === 0, lo = along ? B[0] : B[2], hi = along ? B[1] : B[3], mid = (lo + hi) / 2;
    const out = [B[2], B[1], B[3], B[0]][F], back = [B[3], B[0], B[2], B[1]][F];
    const P3 = (a, o, y) => { const [x, z] = along ? fr.xz(a, o) : fr.xz(o, a); return [x, y, z]; };
    const nF = [normals[F][0], 0, normals[F][1]], ov = 0.18, sgn = out > back ? 1 : -1;
    detail.tri(P3(lo, out, yP), P3(hi, out, yP), P3(mid, out, yP + rise), nF, flat(scale(wcol, 1.06)));
    const green = metal(P.patina, seed), slope = rise / (mid - lo);
    for (const [e, sd] of [[lo, -1], [hi, 1]]) {
      const ee = e + sd * ov, ye = yP - ov * slope;
      detail.quad(P3(ee, out + sgn * ov, ye), P3(mid, out + sgn * ov, yP + rise + 0.04), P3(mid, back, yP + rise + 0.04), P3(ee, back, ye),
        [nF[0] * 0.1 + (along ? fr.ux : -fr.uz) * sd * 0.5, 0.85, nF[2] * 0.1 + (along ? fr.uz : fr.ux) * sd * 0.5], green);
    }
  }
  // dwie kondygnacje: po trzy łukowe przeźrocza z zielonymi żaluzjami na każdej ścianie
  for (const [ya, yb] of [[y1, y2], [y2, yW]]) {
    frameBox(main, fr, sc - hs, sc + hs, tc - ht, tc + ht, ya, yb, () => (u, v, len) => ex(wcol, X.TIER, [u, v, len, yb - ya], seed));
  }
  // gzymsy: kordonowe między kondygnacjami i wieńczący na dwóch odsadzkach
  const band = (out, ya, yb, k) => frameBox(detail, fr, sc - hs - out, sc + hs + out, tc - ht - out, tc + ht + out, ya, yb,
    () => flat(scale(wcol, 1.1 * k)), flat(scale(wcol, 0.95 * k)), flat(scale(wcol, 0.55 * k)));
  band(0.28, y1 - 0.2, y1 + 0.16, 1);
  band(0.34, y2 - 0.22, y2 + 0.18, 1);
  band(0.3, yW - 0.3, yW + 0.05, 0.95);
  band(0.62, yW + 0.05, yW + 0.42, 1.02);
  // iglica: miedziany ostrosłup z rąbkami, u podstawy lekko rozchylony
  const [cx, cz] = fr.xz(sc, tc), rot = Math.atan2(fr.ux, fr.uz);
  const R = (Math.max(hs, ht) + 0.62) * Math.SQRT2, yb = yW + 0.42, tip = tw.top - CAMPANILE.finial;
  const prof = [[yb, R * 1.03], [yb + 0.9, R * 0.86], [tip, 0.08]];
  lathe(main, cx, cz, rot, prof, 4, (k, uf, vf) => {
    const r = prof[k + vf][1], len = sideOf(r, 4);
    const sl = Math.hypot(prof[k + 1][0] - prof[k][0], (prof[k][1] - prof[k + 1][1]) * Math.SQRT1_2);
    return ex(P.patina, X.SEAM, [(uf - 0.5) * len + 40, (k ? 1.2 : 0) + vf * sl, 0.62, 0], seed);
  });
  // lukarny wentylacyjne pod szczytem, złota kula i krzyż
  const yv = yb + (tip - yb) * 0.86, rv = R * Math.SQRT1_2 * (1 - 0.86) * 0.98;
  for (let i = 0; i < 4; i++) {
    const a = rot + i * Math.PI / 2, f = local(cx + Math.sin(a) * rv, cz + Math.cos(a) * rv, Math.cos(a), -Math.sin(a));
    frameBox(detail, f, -0.22, 0.22, -0.3, 0.3, yv - 0.1, yv + 0.5, (j) => (j === 3 ? null : flat(scale(P.patinaDark, 0.7))), flat(P.patinaDark));
  }
  const gold = glow(scale(P.chGold, 0.9));
  lathe(detail, cx, cz, rot, [[tip - 0.2, 0.08], [tip + 0.15, 0.34], [tip + 0.5, 0.34], [tip + 0.7, 0.05]], 5, () => gold);
  const cross = local(cx, cz, fr.ux, fr.uz);
  frameBox(detail, cross, -0.06, 0.06, -0.06, 0.06, tip + 0.7, tw.top, () => gold, gold);
  frameBox(detail, cross, -0.06, 0.06, -0.42, 0.42, tw.top - 0.62, tw.top - 0.5, () => gold, gold, gold);
}

// --- stara wieża ciśnień (1916) ---------------------------------------------------------------

// Masywny czworoboczny trzon z ciemnego tynku, zwężający się ku górze; piętro zbiornika wysunięte na fryzie
// arkadkowym, wieżyczki na narożach pod własnymi daszkami; łamany dach z latarnią i ostrym szczytem; anteny.
// Trzon i piętro zbiornika w siatce głównej (rzucają cień), reszta w detalach.
export const OLD_TOWER = { corbel: 0.67, tank: 0.83, taper: 0.945 };
export function oldTowerModel(b, { main, detail }) {
  const H = b.h + b.roof.rise, seed = 0.27;
  const { cx, cz } = towerCircle(b.outer);
  const R0 = Math.hypot(b.outer[0] - cx, b.outer[1] - cz), a0 = R0 * Math.SQRT1_2;       // pół boku
  const rot = Math.atan2(b.outer[0] - cx, b.outer[1] - cz) - Math.PI / 4;
  const S = Math.SQRT2, yC = H * OLD_TOWER.corbel, yT = H * OLD_TOWER.tank, aT = a0 * OLD_TOWER.taper;
  const L0 = 2 * a0;
  // trzon
  lathe(main, cx, cz, rot, [[0, a0 * S], [yC, aT * S]], 4, (k, uf, vf) => ex(P.otWall, X.OLDWALL, [uf * L0, vf * yC, L0, yC], seed));
  // fryz arkadkowy i piętro zbiornika
  const aK = a0 + 0.12, yK = yC + 1.15;
  lathe(main, cx, cz, rot, [[yC, aT * S], [yK, aK * S]], 4, (k, uf, vf) => ex(P.otTank, X.CORBEL, [uf * L0, vf * 1.15, L0, 1.15], seed));
  lathe(main, cx, cz, rot, [[yK, aK * S], [yT, aK * S]], 4, (k, uf, vf) => ex(P.otTank, X.OLDWALL, [uf * 2 * aK, vf * (yT - yK), 2 * aK, -(yT - yK)], seed));
  // dach: okap, łamana połać, latarnia, ostry szczyt z iglicą
  const roof = metal(P.otRoof, seed);
  const aE = aK + 0.7, top = H - 0.9, yLn = yT + (top - yT) * 0.46, yCap = yLn + 1.25;
  lathe(detail, cx, cz, rot, [[yT - 0.04, aK * S], [yT - 0.03, aE * S], [yT + 0.22, aE * S], [yT + (yLn - yT) * 0.4, a0 * 0.8 * S], [yLn, a0 * 0.52 * S]], 4,
    (k) => (k < 2 ? flat(scale(P.otRoof, 0.7)) : roof));
  lathe(detail, cx, cz, rot, [[yLn, a0 * 0.5 * S], [yCap, a0 * 0.5 * S]], 4, (k, uf, vf) => ex(scale(P.otTank, 0.8), X.OLDWALL, [uf * a0, vf * 1.25, a0, -1.25], seed));
  lathe(detail, cx, cz, rot, [[yCap - 0.01, a0 * 0.48 * S], [yCap, a0 * 0.66 * S], [yCap + (top - yCap) * 0.45, a0 * 0.3 * S], [H, 0.03]], 4, () => roof);
  // wieżyczki narożne: na wsporniku, z okienkiem, pod ostrosłupowym daszkiem
  const rt = 0.95, yb0 = yK + (yT - yK) * 0.35, ybt = yT + 0.5;
  for (let i = 0; i < 4; i++) {
    const a = rot + Math.PI / 4 + i * Math.PI / 2, d = aK * S + 0.05;
    const px = cx + d * Math.sin(a), pz = cz + d * Math.cos(a);
    lathe(detail, px, pz, rot, [[yb0 - 1.1, 0.15], [yb0, rt * S], [ybt, rt * S]], 4,
      (k, uf, vf) => (k ? ex(P.otTank, X.OLDWALL, [uf * 1.9, vf * (ybt - yb0), 1.9, -(ybt - yb0)], seed + 0.1) : flat(scale(P.otTank, 0.6))));
    lathe(detail, px, pz, rot, [[ybt, (rt + 0.2) * S], [ybt + 1.9, 0.05]], 4, () => roof);
  }
  // anteny na galerii
  const mast = flat(P.mast);
  for (const [ang, d, h] of [[0.3, 0.9, 4.2], [3.6, 0.9, 3.6], [1.9, 0.6, 2.6]]) {
    const a = rot + ang, px = cx + d * aE * Math.sin(a), pz = cz + d * aE * Math.cos(a);
    lathe(detail, px, pz, a, [[yT + 0.2, 0.06], [yT + 0.2 + h, 0.03]], 3, () => mast);
    const t = [Math.cos(a) * 0.3, -Math.sin(a) * 0.3], y = yT + h * 0.6;
    both(detail, [px - t[0], y, pz - t[1]], [px + t[0], y, pz + t[1]], [px + t[0], y + 0.75, pz + t[1]], [px - t[0], y + 0.75, pz - t[1]], [Math.sin(a), 0, Math.cos(a)], mast);
  }
}

// --- wieża ciśnień „UFO” ----------------------------------------------------------------------

// Smukły trzon z pęku betonowych słupów i rur z pomostami, na nim spodek: odwrócony stożek i niski walec;
// na dachu balustrada, anteny i czerwone światła przeszkodowe (świecą). Cień na ziemi daje mapa światła
// (lm.shadow), więc cała bryła jest w detalach (bez mapy cieni).
export const UFO = { cone0: 0.73, band0: 0.845, top: 0.958, shaftR: 2.6, colR: 0.52 };
export function ufoModel(b, { detail }) {
  const H = b.h + b.roof.rise, lm = b.lm, seed = 0.19;
  const { cx, cz } = towerCircle(b.outer);
  const Rh = (lm.head > 0 ? lm.head : 16) / 2, yC = H * UFO.cone0, yB = H * UFO.band0, yT = H * UFO.top;
  // słupy na okręgu i rura w osi
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + 0.2, px = cx + UFO.shaftR * Math.sin(a), pz = cz + UFO.shaftR * Math.cos(a);
    lathe(detail, px, pz, a, [[0, UFO.colR * 1.15], [yC + 0.6, UFO.colR]], 5, (k, uf, vf) => ex(P.ufo, X.CONCRETE, [uf * 0.6 + i, vf * yC, 0, 0], seed));
  }
  lathe(detail, cx, cz, 0, [[0, 0.8], [yC, 0.8]], 6, (k, uf, vf) => ex(P.ufoDark, X.CONCRETE, [uf * 0.8, vf * yC, 0, 0], seed));
  // pomosty spinające słupy (z dołu widać spód i krawędź)
  for (const f of [0.34, 0.68]) {
    const y = yC * f;
    lathe(detail, cx, cz, 0.2, [[y, 0.85], [y + 0.001, UFO.shaftR + 0.75], [y + 0.36, UFO.shaftR + 0.75]], 6, () => flat(scale(P.ufoDark, 0.9)));
  }
  // spodek: stożek z żebrami szalunku, jaśniejszy pas walca, płaski dach
  const segs = 16, rib = sideOf(Rh, segs);
  lathe(detail, cx, cz, 0, [[yC, UFO.shaftR + 0.9], [yB, Rh]], segs, (k, uf, vf) => ex(P.ufoDark, X.CONCRETE, [uf * rib, vf * 8, rib / 2, 0], seed));
  lathe(detail, cx, cz, 0, [[yB, Rh * 1.01], [yT, Rh * 1.01]], segs, (k, uf, vf) => ex(vf ? P.ufoBand : scale(P.ufoBand, 0.62), X.CONCRETE, [uf * 2.5, vf * (yT - yB), 0, 0], seed));
  lathe(detail, cx, cz, 0, [[yT, Rh * 1.01], [yT + 0.45, 0.05]], segs, () => flat(scale(P.ufoDark, 1.05)));
  // balustrada pomostu na dachu, maszty anten i światła
  const yR = yT + 0.3, rr = 3.0, hr = 1.1;
  for (let i = 0; i < 8; i++) {
    const a0 = i * Math.PI / 4, a1 = a0 + Math.PI / 4, am = (a0 + a1) / 2;
    const p = (a, y) => [cx + rr * Math.sin(a), y, cz + rr * Math.cos(a)], len = sideOf(rr, 8);
    const at = (u, v) => ex(P.steel, X.LATTICE, [u, v, 0.2, hr], seed);
    both(detail, p(a0, yR), p(a1, yR), p(a1, yR + hr), p(a0, yR + hr), [Math.sin(am), 0, Math.cos(am)], at(0, 0), at(len, 0), at(len, hr), at(0, hr));
  }
  const mast = flat(P.steel), red = glow(P.red), hm = H - yR;
  [[0.4, 2.2, hm + 1.2], [2.9, 1.2, hm + 0.4], [4.4, 2.4, hm - 0.3], [0, 0, hm + 2.2]].forEach(([a, d, h], i) => {
    const px = cx + d * Math.sin(a), pz = cz + d * Math.cos(a);
    lathe(detail, px, pz, a, [[yR, 0.08], [yR + h, 0.04]], 3, () => mast);
    if (i < 2) {
      const t = [Math.cos(a) * 0.16, -Math.sin(a) * 0.16], y = yR + h * 0.5, o = [Math.sin(a) * 0.14, Math.cos(a) * 0.14];
      both(detail, [px - t[0] + o[0], y, pz - t[1] + o[1]], [px + t[0] + o[0], y, pz + t[1] + o[1]], [px + t[0] + o[0], y + 1.2, pz + t[1] + o[1]], [px - t[0] + o[0], y + 1.2, pz - t[1] + o[1]],
        [Math.sin(a), 0, Math.cos(a)], flat(scale(P.ufoBand, 1.05)));
    }
  });
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + 0.4;
    lathe(detail, cx + rr * Math.sin(a), cz + rr * Math.cos(a), a, [[yR + hr - 0.05, 0.42], [yR + hr + 0.6, 0.42], [yR + hr + 0.601, 0.02]], 4, () => red);
  }
  lathe(detail, cx, cz, 0, [[yR + hm + 2.2, 0.3], [yR + hm + 2.7, 0.3], [yR + hm + 2.701, 0.02]], 4, () => red);
}

// Wieża ciśnień według rodzaju bryły: `old` (1916), `ufo`, w pozostałych przypadkach profil obrotowy z landmarks.js.
export function watertowerModel(b, ctx) {
  if (b.lm.style === 'old') return oldTowerModel(b, ctx);
  if (b.lm.style === 'ufo') return ufoModel(b, ctx);
  return lmWatertower(b, ctx);
}

// --- budynek bramny zamku ---------------------------------------------------------------------

// Parterowy, biały, z wysokim stromym dachem czterospadowym z czerwonej dachówki; przejazd na jezdni ulicy (kolizja: dwa
// skrzydła po bokach przejazdu, osobne budynki mapy), nad przejazdem niska lukarna „wole oko”, po bokach lukarny
// dwuspadowe, okna z brązowymi okiennicami, dwa kominy.
// b.lm.gate = { o, to, wid, pass: [s0, s1], passH, ridge } (o → to: ściana długa, budynek po jej prawej stronie).
export function gatehouseModel(b, { main, detail, triangulate }) {
  const g = b.lm.gate, H = b.h, seed = 0.52;
  const Ln = Math.hypot(g.to[0] - g.o[0], g.to[1] - g.o[1]), ux = (g.to[0] - g.o[0]) / Ln, uz = (g.to[1] - g.o[1]) / Ln;
  const vx = -uz, vz = ux;                                                  // v: w poprzek, w prawo od osi długiej
  const pt = (s, t) => [g.o[0] + ux * s + vx * t, g.o[1] + uz * s + vz * t];
  const P3 = (s, t, y) => { const [x, z] = pt(s, t); return [x, y, z]; };
  const [s0, s1] = g.pass, yP = g.passH ?? 2.8, W = g.wid;
  const wcol = P.gateWall;
  const w = (sa, ta, sb, tb, n, len, plain, y0 = 0, y1 = H) => {
    const A = pt(sa, ta), B = pt(sb, tb);
    wall(main, A, B, y0, y1, n, (u, v) => ex(wcol, X.GATE, [u, v + y0, plain ? -len : len, H], seed));
  };
  const nS = [ux, 0, uz], nT = [vx, 0, vz], neg = (n) => n.map((q) => -q);
  for (const [a, e] of [[0, s0], [s1, Ln]]) {
    w(a, 0, e, 0, neg(nT), e - a, false);
    w(a, W, e, W, nT, e - a, false);
  }
  w(0, 0, 0, W, neg(nS), W, false); w(Ln, 0, Ln, W, nS, W, false);
  w(s0, 0, s0, W, nS, W, true); w(s1, 0, s1, W, neg(nS), W, true);           // ściany przejazdu
  // nadproże i strop przejazdu
  w(s0, 0, s1, 0, neg(nT), s1 - s0, true, yP, H); w(s0, W, s1, W, nT, s1 - s0, true, yP, H);
  main.quad(P3(s0, 0, yP), P3(s1, 0, yP), P3(s1, W, yP), P3(s0, W, yP), DOWN, flat(scale(wcol, 0.45)));
  // dach czterospadowy, stromy, z okapem (kalenica na zmierzonej wysokości)
  const ring = [pt(0, 0), pt(Ln, 0), pt(Ln, W), pt(0, W)].flat();
  const fr = roofFrame(ring, Math.atan2(ux, uz)), over = 0.4, rise = (g.ridge - H) * fr.half / (fr.half + over);
  const planes = roofPlanes(fr, { rise, k: 'hip' }), slope = rise / fr.half;
  const eave = H + over * slope;
  const o2 = offsetRing(ring, over);
  addRoofSurface(main, { tris: convexParts(triangulate(o2, [])), fr, planes, eave, rise, color: P.gateTile, seed });
  // spód okapu
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    detail.quad([ring[i * 2], H, ring[i * 2 + 1]], [ring[j * 2], H, ring[j * 2 + 1]], [o2[j * 2], H, o2[j * 2 + 1]], [o2[i * 2], H, o2[i * 2 + 1]], DOWN, flat(scale(wcol, 0.6)));
  }
  // lukarny: po dwie dwuspadowe na każdej długiej połaci i „wole oko” nad przejazdem
  // boczne lukarny i kominy symetrycznie względem środka budynku (przejazd leży na jezdni, nie w osi bryły)
  const half = fr.half, run = half / rise, sm = (s0 + s1) / 2, mid = Ln / 2;
  const dormer = (sign, sc, hw, wallH, gable, inset, eye) => {
    const front = half - inset, y0 = eave + rise * (1 - front / half);
    const backWall = front - wallH * run, backTop = front - (wallH + gable) * run;
    const at = (ds, d, y) => { const [x, z] = fr.xz(fr.s0 + sc + ds, fr.tm + sign * d); return [x, y, z]; };
    const want = [-fr.uz * sign, 0, fr.ux * sign], along = [fr.ux, 0, fr.uz];
    const dark = flat(scale(P.gateDark, 1.2)), tileA = flat(scale(P.gateTile, 0.85));
    if (wallH > 0.05) {
      const wv = (x, y) => V(scale(wcol, 0.96), KIND.WINDOW, [x, y - 0.18, hw - 0.16, wallH - 0.3], 0, seed);
      detail.quad(at(-hw, front, y0), at(hw, front, y0), at(hw, front, y0 + wallH), at(-hw, front, y0 + wallH), want, wv(-hw, 0), wv(hw, 0), wv(hw, wallH), wv(-hw, wallH));
    }
    detail.tri(at(-hw, front, y0 + wallH), at(hw, front, y0 + wallH), at(0, front, y0 + wallH + gable), want, eye ? dark : flat(scale(wcol, 0.92)));
    for (const side of [-1, 1]) {
      const sw = along.map((q) => q * side);
      if (wallH > 0.05) detail.tri(at(side * hw, front, y0), at(side * hw, front, y0 + wallH), at(side * hw, backWall, y0 + wallH), sw, flat(scale(wcol, 0.75)));
      const upn = [sw[0] * 0.6, 0.8, sw[2] * 0.6], e = side * (hw + 0.14), f = front + 0.16;
      detail.quad(at(e, f, y0 + wallH - 0.05), at(0, f, y0 + wallH + gable), at(0, backTop, y0 + wallH + gable), at(e, backWall, y0 + wallH - 0.05), upn, tileA);
    }
  };
  for (const sign of [1, -1]) {
    dormer(sign, mid - Ln * 0.27, 0.62, 0.95, 0.5, 1.15, false);
    dormer(sign, mid + Ln * 0.27, 0.62, 0.95, 0.5, 1.15, false);
    dormer(sign, sm, 1.5, 0.0, 0.62, 0.55, true);
  }
  // kominy przy kalenicy
  for (const ds of [-Ln * 0.2, Ln * 0.16]) {
    const [x, z] = fr.xz(fr.s0 + mid + ds, fr.tm + 0.5);
    frameBox(detail, local(x, z, ux, uz), -0.38, 0.38, -0.28, 0.28, H + rise * 0.7, g.ridge + 0.9, () => V(P.gateBrick, KIND.PLAIN, undefined, MAT.PLASTER, seed), flat(scale(P.gateBrick, 0.5)));
  }
}

// Budynek, którego bryłę rysuje sąsiad (drugie skrzydło budynku bramnego): tylko kolizja.
export function noModel() {}
