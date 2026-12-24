// Stara rampa stadionu i jej otoczenie z pamięci właściciela: ogromny, szeroki (9,6 m) stalowy halfpipe ze starym czerwonym
// lakierem na nitowanych arkuszach, szkielet z niebieskich rur, podesty z barierkami i drabinkami; obok betonowe
// boisko do piłki ręcznej z bramkami w biało-czerwone pasy i ścianka tenisowa.
// Geometria idzie do siatki detali strefy (shader budynków, rodzaj EXTRA): rury szkieletu, barierki i drabinki to
// płaskie czworokąty, z których shader wycina rury (jak balustrady), więc cała rampa to ok. 180 trójkątów i żadnego
// nowego wywołania rysowania; z daleka rury rzedną zamiast migotać. Szeroką blachę niosą cztery kratownice wzdłuż
// rampy (dwie boczne i dwie pośrednie co frameBay) oraz ramy poprzeczne z krzyżulcami w każdym polu: za podestem,
// pod copingiem i niska pod łukiem. Boisko leży w siatce podłoża (rodzaj 8).
// Bez three.js.
import { hexToRgb, srgbToLinear, glslVec3 } from '../scene/palette.js';
import { createPipe, profile, surfacePoint } from '../physics/ramp-shape.js';
import { BENCH90 } from './furniture.js';

// Tryby rodzaju EXTRA (aBld2.y) tej scenki; numery od 20, żeby nie wchodzić w tryby z lm-glsl.js.
export const XR = {
  SHEET: 20,     // blacha jazdy: (u w poprzek, s wzdłuż łuku, 0, spód 0/1)
  TUBES: 21,     // rury wycinane z czworokąta: (x, y, typ, parametr); typ 0 kratownica wzdłuż rampy, 1 rama poprzeczna
                 // (parametr: szerokość), 2 barierka (wzdłuż, nad podestem, 2, długość), 3 drabinka (w poprzek,
                 // wysokość, 3, 0), 4 niska rama poprzeczna pod łukiem (parametr: wysokość ramy)
  TWALL: 22,     // ścianka tenisowa: (u, v, L, H)
  GOAL: 23,      // bramka do ręcznej: (u od osi, v, szerokość, wysokość); wnętrze wycięte
  PLANK: 24,     // deski ławki z lat 90.: (u w poprzek desek, v wzdłuż, szerokość deski, 0 lico / 1 bok deski)
};
export const XR_MIN = 19.5;

// Wymiary rampy wpisane w shader kratownicy (jedna taka rampa w grze; test pilnuje zgodności z obiektem mapy).
export const PIPE_DIMS = { w: 9.6, h: 3.4, r: 3.1, flat: 4.2, deck: 2.5 };
export const RAMP_LOOK = {
  red: 0x8e2a20, blue: 0x2b5ea6, rust: 0x6d3a1d, steel: 0x77787b, concrete: 0xa7a59e, courtConcrete: 0x9c9a92, white: 0xe6e3da, goalRed: 0xb3271f,
  arcSegs: 8, underSegs: 4, under: 0.09, copingR: 0.045, sheet: 0.03, slab: 0.018, rail: 1.05, ladderW: 0.5, bay: 1.15,
  frameBay: 3.2,            // m: rozstaw kratownic wzdłuż rampy i pól ram poprzecznych (szerokość dawnej, wąskiej rampy)
  lowFrame: 2,              // niska rama poprzeczna pod łukiem stoi przy tym słupku kratownicy (licząc od stopy łuku)
  court: { goalW: 3, goalH: 2, lift: 0.004 }, wall: { net: 0.914 },
  // ławka z lat 90.: wypłowiały turkusowy plastik z recyklingu, deski grubości plank, szczelina gap, łby śrub nad podporami
  bench: { turq: 0x2fa59c, plank: 0.045, gap: 0.012, seatPlanks: 3, backPlanks: 2, backY: [0.50, 0.80], lean: 0.04, post: 0.2 },
};
const lin = (h) => hexToRgb(h).map(srgbToLinear);
const gl = (h) => glslVec3(lin(h));
const f2 = (v) => v.toFixed(3);

const V = (col, mode, a = [0, 0, 0, 0], seed = 0) => [...col, ...a, 13, mode, seed, 0, 0, 0, 0];
const FLAT = (col) => [...col, 0, 0, 0, 0, 5, 3, 0, 0, 0, 0, 0];      // KIND.PLAIN, gładki kolor
const neg = (v) => v.map((q) => -q);

// Rampa: blacha jazdy (wierzch, a pod łukami także spód), rura copingu, kratownice boczne, ramy poprzeczne,
// barierki podestów i drabinki. buf: bufor detali strefy (build.js).
export function drawPipe(obj, buf) {
  const pipe = createPipe(obj), K = RAMP_LOOK, o = {}, q = {};
  const hw = pipe.W / 2, seed = 0.37;
  const red = lin(K.red), blue = lin(K.blue), steel = lin(K.steel);
  const S = (s, u, lift = 0) => { surfacePoint(pipe, s, u, o); return [o.x + o.nx * lift, o.y + o.ny * lift, o.z + o.nz * lift]; };
  const N = (s) => { surfacePoint(pipe, s, 0, o); return [o.nx, o.ny, o.nz]; };
  // punkt w układzie rampy: p wzdłuż osi, y nad dnem, u w poprzek
  const at = (p, y, u) => [pipe.x0 + pipe.dirX * p + pipe.latX * u, pipe.y0 + y, pipe.z0 + pipe.dirZ * p + pipe.latZ * u];
  const dir = [pipe.dirX, 0, pipe.dirZ], lat = [pipe.latX, 0, pipe.latZ];

  // blacha: pasy wzdłuż s (dno, łuki po arcSegs, pion, podesty)
  const cuts = [-pipe.sEnd, -pipe.sC];
  if (pipe.vert > 0) cuts.push(-pipe.sV);
  for (let i = K.arcSegs - 1; i >= 1; i--) cuts.push(-(pipe.sA + pipe.arcLen * i / K.arcSegs));
  cuts.push(-pipe.sA, pipe.sA);
  for (let i = 1; i < K.arcSegs; i++) cuts.push(pipe.sA + pipe.arcLen * i / K.arcSegs);
  if (pipe.vert > 0) cuts.push(pipe.sV);
  cuts.push(pipe.sC, pipe.sEnd);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s0 = cuts[i], s1 = cuts[i + 1], mid = (s0 + s1) / 2, n = N(mid);
    const sv = (u, s, under) => V(red, XR.SHEET, [u, s, 0, under], seed);
    buf.quad(S(s0, -hw), S(s0, hw), S(s1, hw), S(s1, -hw), n, sv(-hw, s0, 0), sv(hw, s0, 0), sv(hw, s1, 0), sv(-hw, s1, 0));
  }
  // spód blachy pod łukami i pionem: widać go tylko przez kratownice, więc łuk ma tu połowę pasów (underSegs)
  // i leży under niżej (rzadsza łamana nie przebija wierzchu)
  for (const sg of [-1, 1]) {
    const us = [];
    for (let i = 0; i <= K.underSegs; i++) us.push(sg * (pipe.sA + pipe.arcLen * i / K.underSegs));
    if (pipe.vert > 0) us.push(sg * pipe.sC);
    for (let i = 0; i + 1 < us.length; i++) {
      const s0 = us[i], s1 = us[i + 1], n = N((s0 + s1) / 2), d = K.under;
      const sv = (u, s) => V(red, XR.SHEET, [u, s, 0, 1], seed);
      buf.quad(S(s0, -hw, -d), S(s0, hw, -d), S(s1, hw, -d), S(s1, -hw, -d), neg(n), sv(-hw, s0), sv(hw, s0), sv(hw, s1), sv(-hw, s1));
    }
  }
  // betonowa płyta pod całą rampą (przykrywa pad spotu), tuż nad podłożem i pod blachą dna
  {
    const e = pipe.pC + pipe.D + 0.45, w = hw + 0.5, y = K.slab - K.sheet, conc = lin(K.concrete);
    const cv = (u, v2) => V(conc, 14, [u, v2, 0, 0], 0.61);           // X.CONCRETE z lm-glsl.js
    buf.quad(at(-e, y, -w), at(-e, y, w), at(e, y, w), at(e, y, -w), [0, 1, 0], cv(-w, -e), cv(w, -e), cv(w, e), cv(-w, e));
  }
  // coping: rura (trzy widoczne ściany rombu) nad krawędzią podestu
  for (const sg of [-1, 1]) {
    const pc = sg * pipe.pC, r = K.copingR, y = pipe.H + r * 0.4;
    const c = FLAT(steel.map((v) => v * 1.25));
    const a = [pc - sg * r, y], top = [pc, y + r], b = [pc + sg * r, y], low = [pc, y - r];
    const face = (m, n2, nrm) => buf.quad(at(m[0], m[1], -hw), at(m[0], m[1], hw), at(n2[0], n2[1], hw), at(n2[0], n2[1], -hw), nrm, c);
    face(low, a, [-sg * pipe.dirX, -0.7, -sg * pipe.dirZ]);
    face(a, top, [-sg * pipe.dirX, 0.7, -sg * pipe.dirZ]);
    face(top, b, [sg * pipe.dirX, 0.7, sg * pipe.dirZ]);
  }
  // kratownice wzdłuż rampy (boczne i pośrednie co frameBay): jeden czworokąt na ścianę rampy, rury wycina shader (p, y)
  const end = pipe.pC + pipe.D;
  const tv = (x, y, type, par) => V(blue, XR.TUBES, [x, y, type, par], seed);
  const bays = Math.max(1, Math.round(pipe.W / K.frameBay)), trussU = [];
  for (let i = 0; i <= bays; i++) trussU.push(i === 0 ? -(hw + 0.04) : i === bays ? hw + 0.04 : -hw + pipe.W * i / bays);
  for (const u of trussU) for (const sg of [-1, 1]) {
    const su = u < 0 ? -1 : 1, p0 = sg * pipe.pA, p1 = sg * end;
    // kratownice pośrednie mają jedno lico (na zewnątrz, do bliższego boku): z drugiej strony zasłania je bliższa kratownica
    for (const face of Math.abs(u) > hw ? [1, -1] : [1]) {
      buf.quad(at(p0, 0, u), at(p1, 0, u), at(p1, pipe.H, u), at(p0, pipe.H, u), lat.map((v) => v * su * face),
        tv(p0, 0, 0, 0), tv(p1, 0, 0, 0), tv(p1, pipe.H, 0, 0), tv(p0, pipe.H, 0, 0));
    }
  }
  // ramy poprzeczne: za podestem i pod copingiem (pola co frameBay, w każdym krzyżulce)
  for (const sg of [-1, 1]) for (const p of [sg * end, sg * (pipe.pC + 0.06)]) {
    for (const face of [1, -1]) {
      buf.quad(at(p, 0, -hw), at(p, 0, hw), at(p, pipe.H, hw), at(p, pipe.H, -hw), dir.map((v) => v * sg * face),
        tv(-hw, 0, 1, pipe.W), tv(hw, 0, 1, pipe.W), tv(hw, pipe.H, 1, pipe.W), tv(-hw, pipe.H, 1, pipe.W));
    }
  }
  // niska rama poprzeczna pod łukiem: podpiera blachę w połowie rozpiętości łuku
  {
    const a = lowFrameAt(pipe), h = lowFrameH(pipe, a);
    for (const sg of [-1, 1]) for (const face of [1, -1]) {
      buf.quad(at(sg * a, 0, -hw), at(sg * a, 0, hw), at(sg * a, h, hw), at(sg * a, h, -hw), dir.map((v) => v * sg * face),
        tv(-hw, 0, 4, h), tv(hw, 0, 4, h), tv(hw, h, 4, h), tv(-hw, h, 4, h));
    }
  }
  // barierki podestów (tył i boki) i drabinka przy tylnej ramie
  for (const sg of [-1, 1]) {
    const y0 = pipe.H, y1 = pipe.H + K.rail + 0.03, pb = sg * end, pf = sg * (pipe.pC + 0.25), L = pipe.D - 0.25;
    for (const face of [1, -1]) {
      buf.quad(at(pb, y0, -hw), at(pb, y0, hw), at(pb, y1, hw), at(pb, y1, -hw), dir.map((v) => v * sg * face),
        tv(0, 0, 2, pipe.W), tv(pipe.W, 0, 2, pipe.W), tv(pipe.W, K.rail + 0.03, 2, pipe.W), tv(0, K.rail + 0.03, 2, pipe.W));
      for (const su of [-1, 1]) {
        buf.quad(at(pf, y0, su * hw), at(pb, y0, su * hw), at(pb, y1, su * hw), at(pf, y1, su * hw), lat.map((v) => v * su * face),
          tv(0, 0, 2, L), tv(L, 0, 2, L), tv(L, K.rail + 0.03, 2, L), tv(0, K.rail + 0.03, 2, L));
      }
      const pl = sg * (end + 0.07), u0 = hw - 0.25 - K.ladderW, u1 = hw - 0.25, top = pipe.H + K.rail;
      if (face > 0) buf.quad(   // drabinka: jedno lico, od zewnątrz
        at(pl, 0, u0), at(pl, 0, u1), at(pl, top, u1), at(pl, top, u0), dir.map((v) => v * sg * face),
        tv(0, 0, 3, 0), tv(K.ladderW, 0, 3, 0), tv(K.ladderW, top, 3, 0), tv(0, top, 3, 0));
    }
  }
}

// Niska rama poprzeczna: odległość od środka rampy (przy słupku kratownicy nr lowFrame) i wysokość do pasa górnego.
export function lowFrameAt(pipe) { return pipe.pA + 0.3 + RAMP_LOOK.bay * RAMP_LOOK.lowFrame; }
export function lowFrameH(pipe, a = lowFrameAt(pipe)) {
  const d = Math.max(0, a - pipe.pA);
  return Math.max(0.3, pipe.R - Math.sqrt(Math.max(0, pipe.R * pipe.R - d * d)) - 0.1);
}

// Ścianka tenisowa (obiekt `ledge` z look: 'tenniswall'): betonowa ściana z namalowaną linią siatki.
// Długość wzdłuż lokalnego z, grubość wzdłuż x; kolizja i krawędź do grindu jak zwykły murek.
export function drawTennisWall(obj, buf) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0), [px, pz] = obj.p, y = obj.y || 0;
  const pt = (lx, ly, lz) => [px + lx * c + lz * s, y + ly, pz - lx * s + lz * c];
  const ax = [c, 0, -s], az = [s, 0, c], h = obj.len / 2, w = obj.w / 2, H = obj.h, conc = lin(RAMP_LOOK.concrete), lo = -(obj.dn || 0);   // teren: ściana schodzi o dn do podłoża
  const wv = (u, v, side) => V(conc, XR.TWALL, [u, v, obj.len, H], side);
  for (const sg of [1, -1]) {
    buf.quad(pt(sg * w, lo, -h), pt(sg * w, lo, h), pt(sg * w, H, h), pt(sg * w, H, -h), ax.map((q) => q * sg),
      wv(0, lo, sg > 0 ? 0.2 : 0.7), wv(obj.len, lo, sg > 0 ? 0.2 : 0.7), wv(obj.len, H, sg > 0 ? 0.2 : 0.7), wv(0, H, sg > 0 ? 0.2 : 0.7));
    buf.quad(pt(-w, lo, sg * h), pt(w, lo, sg * h), pt(w, H, sg * h), pt(-w, H, sg * h), az.map((q) => q * sg), FLAT(conc.map((q) => q * 0.8)));
  }
  buf.quad(pt(-w, H, -h), pt(w, H, -h), pt(w, H, h), pt(-w, H, h), [0, 1, 0], FLAT(conc.map((q) => q * 1.08)));
}

// Ławka z lat 90. (obiekt `bench90`, wymiary BENCH90 z furniture.js): deski siedziska i oparcia z turkusowego plastiku
// (shader PLANK), betonowe bloki końcowe o skośnym wierzchu i podpory pośrednie co BENCH90.bay (pod łbami śrub z shadera).
// 30 trójkątów i 8 na każdą podporę: ławka 6 m ma 46, długa 20 m przy rampie 110.
export function drawBench90(obj, buf) {
  const B = BENCH90, K = RAMP_LOOK.bench;
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0), [px, pz] = obj.p, y = obj.y || 0;
  const pt = (lx, ly, lz) => [px + lx * c + lz * s, y + ly, pz - lx * s + lz * c];
  const ax = [c, 0, -s], az = [s, 0, c], up = [0, 1, 0];
  const len = obj.len ?? B.len, t = len / 2, in1 = t - B.end;
  const turq = lin(K.turq), conc = lin(RAMP_LOOK.concrete), seed = (Math.abs(px * 7.3 + pz * 3.1) % 1);
  const pv = (u, v, pw, kind) => V(turq, XR.PLANK, [u, v, pw, kind], seed);
  const cv = (u, v) => V(conc, 14, [u, v, 0, 0], 0.23 + seed * 0.5);           // X.CONCRETE z lm-glsl.js
  // deski siedziska: wierzch i czoło przedniej deski
  const [x0, x1] = B.seatX, sw = (x1 - x0) / K.seatPlanks;
  buf.quad(pt(x0, B.seat, -in1), pt(x0, B.seat, in1), pt(x1, B.seat, in1), pt(x1, B.seat, -in1), up,
    pv(0, -in1, sw, 0), pv(0, in1, sw, 0), pv(x1 - x0, in1, sw, 0), pv(x1 - x0, -in1, sw, 0));
  buf.quad(pt(x1, B.seat - K.plank, -in1), pt(x1, B.seat - K.plank, in1), pt(x1, B.seat, in1), pt(x1, B.seat, -in1), ax,
    pv(0, -in1, K.plank, 1), pv(0, in1, K.plank, 1), pv(K.plank, in1, K.plank, 1), pv(K.plank, -in1, K.plank, 1));
  // oparcie: dwie deski lekko odchylone w tył (przód, tył i wierzch)
  const [by0, by1] = K.backY, bx0 = B.backX + K.lean / 2 + K.plank / 2, bx1 = B.backX - K.lean / 2 + K.plank / 2;
  const bh = Math.hypot(by1 - by0, bx1 - bx0), bw = bh / K.backPlanks;
  buf.quad(pt(bx0, by0, -in1), pt(bx0, by0, in1), pt(bx1, by1, in1), pt(bx1, by1, -in1), ax,
    pv(0, -in1, bw, 0), pv(0, in1, bw, 0), pv(bh, in1, bw, 0), pv(bh, -in1, bw, 0));
  buf.quad(pt(bx0 - K.plank, by0, -in1), pt(bx0 - K.plank, by0, in1), pt(bx1 - K.plank, by1, in1), pt(bx1 - K.plank, by1, -in1), neg(ax),
    pv(0, -in1, bw, 0), pv(0, in1, bw, 0), pv(bh, in1, bw, 0), pv(bh, -in1, bw, 0));
  buf.quad(pt(bx1 - K.plank, by1, -in1), pt(bx1 - K.plank, by1, in1), pt(bx1, by1, in1), pt(bx1, by1, -in1), up,
    pv(0, -in1, K.plank, 1), pv(0, in1, K.plank, 1), pv(K.plank, in1, K.plank, 1), pv(K.plank, -in1, K.plank, 1));
  // beton: prostopadłościan bez spodu; faces: które ściany rysować (x+, x−, z+, z−, góra)
  const box = (a0, a1, h0, h1, z0, z1, faces = 'XxZzT') => {
    if (faces.includes('X')) buf.quad(pt(a1, h0, z0), pt(a1, h0, z1), pt(a1, h1, z1), pt(a1, h1, z0), ax, cv(z0, h0), cv(z1, h0), cv(z1, h1), cv(z0, h1));
    if (faces.includes('x')) buf.quad(pt(a0, h0, z0), pt(a0, h0, z1), pt(a0, h1, z1), pt(a0, h1, z0), neg(ax), cv(z0, h0), cv(z1, h0), cv(z1, h1), cv(z0, h1));
    if (faces.includes('Z')) buf.quad(pt(a0, h0, z1), pt(a1, h0, z1), pt(a1, h1, z1), pt(a0, h1, z1), az, cv(a0, h0), cv(a1, h0), cv(a1, h1), cv(a0, h1));
    if (faces.includes('z')) buf.quad(pt(a0, h0, z0), pt(a1, h0, z0), pt(a1, h1, z0), pt(a0, h1, z0), neg(az), cv(a0, h0), cv(a1, h0), cv(a1, h1), cv(a0, h1));
    if (faces.includes('T')) buf.quad(pt(a0, h1, z0), pt(a1, h1, z0), pt(a1, h1, z1), pt(a0, h1, z1), up, cv(a0, z0), cv(a1, z0), cv(a1, z1), cv(a0, z1));
  };
  const [e0, e1] = B.endX, top = by1 + 0.03, lo = -(obj.dn || 0);   // teren: beton schodzi o dn do podłoża
  for (const sg of [-1, 1]) {
    // blok końcowy: prefabrykat o skośnym wierzchu — z przodu endH (mały murek), z tyłu do wierzchu oparcia
    const z0 = sg > 0 ? in1 : -t, z1 = sg > 0 ? t : -in1;
    buf.quad(pt(e1, lo, z0), pt(e1, lo, z1), pt(e1, B.endH, z1), pt(e1, B.endH, z0), ax, cv(z0, lo), cv(z1, lo), cv(z1, B.endH), cv(z0, B.endH));
    buf.quad(pt(e0, lo, z0), pt(e0, lo, z1), pt(e0, top, z1), pt(e0, top, z0), neg(ax), cv(z0, lo), cv(z1, lo), cv(z1, top), cv(z0, top));
    for (const [z, n] of [[z0, neg(az)], [z1, az]]) {
      buf.quad(pt(e0, lo, z), pt(e1, lo, z), pt(e1, B.endH, z), pt(e0, top, z), n, cv(e0, lo), cv(e1, lo), cv(e1, B.endH), cv(e0, top));
    }
    const sl = Math.hypot(e1 - e0, top - B.endH), ny = (e1 - e0) / sl, nx = (top - B.endH) / sl;
    buf.quad(pt(e0, top, z0), pt(e1, B.endH, z0), pt(e1, B.endH, z1), pt(e0, top, z1), [ax[0] * nx, ny, ax[2] * nx], cv(0, z0), cv(sl, z0), cv(sl, z1), cv(0, z1));
  }
  for (const zc of bench90Posts(len)) {
    // podpora pośrednia: blok pod siedziskiem (przód, tył, boki); deski oparcia niosą bloki końcowe
    box(e0 + 0.04, x1 - 0.05, lo, B.seat - K.plank, zc - K.post / 2, zc + K.post / 2, 'XxZz');
  }
}
// Podpory pośrednie ławki długości len: symetrycznie co BENCH90.bay od środka (±bay/2, ±3·bay/2, …), nie bliżej niż
// 0,6 m od bloku końcowego. Łby śrub w shaderze desek wypadają w tym samym rozstawie.
export function bench90Posts(len = BENCH90.len) {
  const out = [], lim = len / 2 - BENCH90.end - 0.6;
  for (let z = BENCH90.bay / 2; z <= lim + 1e-9; z += BENCH90.bay) out.push(-z, z);
  return out.sort((a, b) => a - b);
}
// Rozstaw podpór ławki (m) dla długości len: łby śrub w shaderze desek wypadają nad podporami.
export const bench90Bay = () => BENCH90.bay;

// Boisko do piłki ręcznej: opis { c: [x, z], rot, w, l } (metry mapy; długość wzdłuż lokalnego z).
function courtFrame(ct) {
  const c = Math.cos(ct.rot || 0), s = Math.sin(ct.rot || 0), [px, pz] = ct.c;
  return { at: (lx, lz) => [px + lx * c + lz * s, pz - lx * s + lz * c], ax: [c, 0, -s], az: [s, 0, c] };
}
export const COURT_KIND = 8;
// Czworokąt podłoża boiska z marginesem 1 m: { p: [[x, z] × 4], a: [[rodzaj, u, v] × 4] } (jak stadiumGround).
export function courtQuad(ct) {
  const f = courtFrame(ct), hw = ct.w / 2 + 1, hl = ct.l / 2 + 1;
  const pts = [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]];
  return { p: pts.map(([u, v]) => f.at(u, v)), a: pts.map(([u, v]) => [COURT_KIND, u, v]) };
}
// Bramki do ręcznej na obu końcach: rama 3 × 2 m w biało-czerwone pasy, bez siatki (jeden czworokąt, wnętrze wycięte).
export function courtGoals(ct, buf, y0 = 0) {
  const f = courtFrame(ct), G = RAMP_LOOK.court, white = lin(RAMP_LOOK.white), m = 0.08;
  for (const end of [1, -1]) {
    const at = (u, y) => { const [x, z] = f.at(u, end * ct.l / 2); return [x, y0 + y, z]; };
    const gv = (u, v) => V(white, XR.GOAL, [u, v, G.goalW + 2 * m, G.goalH + m], 0);
    for (const face of [1, -1]) {
      buf.quad(at(-G.goalW / 2 - m, 0), at(G.goalW / 2 + m, 0), at(G.goalW / 2 + m, G.goalH + m), at(-G.goalW / 2 - m, G.goalH + m),
        f.az.map((q) => q * face), gv(-G.goalW / 2 - m, 0), gv(G.goalW / 2 + m, 0), gv(G.goalW / 2 + m, G.goalH + m), gv(-G.goalW / 2 - m, G.goalH + m));
    }
  }
}

const D = PIPE_DIMS, K = RAMP_LOOK;
// Shader rodzaju EXTRA dla trybów XR (wstawiany przed sesjaExtra w lm-glsl.js).
export const GLSL_RAMP = `
const vec3 R_BLUE = ${gl(K.blue)};
const vec3 R_RUST = ${gl(K.rust)};
const vec3 R_STEEL = ${gl(K.steel)};
const vec3 R_CONC = ${gl(K.concrete)};
const vec3 R_GOALRED = ${gl(K.goalRed)};
// spód blachy nad punktem kratownicy (a: odległość od środka rampy wzdłuż osi)
float sesjaPipeTop(float a) {
  float f2 = ${f2(D.flat / 2)}, R = ${f2(D.r)};
  if (a < f2 + R) { float d = max(a - f2, 0.0); return R - sqrt(max(R * R - d * d, 0.0)); }
  return ${f2(D.h)};
}
vec3 sesjaRampLook(vec3 base, vec4 b, vec3 k, float mpp) {
  float mode = k.y, seed = k.z;
  if (mode < 20.5) {
    float u = b.x, s = b.y;
    if (b.w > 0.5) {
      // spód: goła blacha, rdza i żebra co 0,62 m
      vec3 c = R_STEEL * (0.5 + 0.25 * sesjaNoise(vec2(u * 3.0, s * 3.0) + seed));
      c = mix(c, R_RUST, 0.6 * smoothstep(0.35, 0.75, sesjaNoise(vec2(u * 1.3, s * 0.9) + 7.0)));
      float rib = 1.0 - smoothstep(0.025, 0.04 + mpp, abs(fract(s / 0.62) - 0.5) * 0.62);
      return mix(c, R_BLUE * 0.75, rib * sesjaFade(mpp / 0.2));
    }
    // arkusze 1,6 × 1,25 m; lakier łuszczy się w linii jazdy i przy łączeniach, spod niego blacha i zacieki rdzy
    vec2 f = abs(fract(vec2(u / 1.6, s / 1.25)) - 0.5) * vec2(1.6, 1.25);
    float jx = 0.8 - f.x, jy = 0.625 - f.y, joint = min(jx, jy);
    float wear = 0.5 * sesjaNoise(vec2(u * 1.7, s * 0.6) + seed * 13.0) + 0.3 * sesjaNoise(vec2(u * 5.1, s * 2.3) + 3.0) + 0.2 * sesjaNoise(vec2(u, s) * 15.0);
    float ul = mod(u + ${f2(K.frameBay / 2)}, ${f2(K.frameBay)}) - ${f2(K.frameBay / 2)};          // linie jazdy co ${f2(K.frameBay)} m szerokości
    wear += 0.16 * exp(-ul * ul * 1.6) + 0.14 * (1.0 - smoothstep(0.0, 0.14, joint));
    float chip = smoothstep(0.55, 0.59 + mpp * 2.0, wear);
    vec3 paint = base * (0.78 + 0.3 * sesjaNoise(vec2(u * 0.7, s * 0.31) + seed * 5.0)) * (0.92 + 0.12 * sesjaNoise(vec2(u * 38.0, s * 3.0)));
    float streak = smoothstep(0.5, 0.82, sesjaNoise(vec2(u * 3.1 + seed, s * 0.42)));
    vec3 steel = mix(R_STEEL * (0.75 + 0.3 * sesjaNoise(vec2(u * 9.0, s * 2.0))), R_RUST * (0.8 + 0.5 * sesjaNoise(vec2(u, s) * 21.0)), 0.25 + 0.6 * streak);
    vec3 c = mix(paint, steel, chip);
    c = mix(c, R_RUST * 0.9, 0.4 * smoothstep(0.44, 0.55, wear) * (1.0 - chip) + 0.25 * streak * (1.0 - chip));
    float nearK = sesjaFade(mpp / 0.05);
    c *= 1.0 - 0.5 * nearK * (1.0 - smoothstep(0.004, 0.012 + mpp, joint));
    float along = jx < jy ? s : u;
    float rivet = length(vec2(joint - 0.035, abs(fract(along / 0.16) - 0.5) * 0.16));
    c = mix(c, R_STEEL * 1.7, 0.8 * nearK * (1.0 - smoothstep(0.008, 0.012 + mpp, rivet)));
    return c;
  }
  if (mode < 21.5) {
    float type = b.z, m = 9.0, r = 0.034;
    if (type < 0.5) {
      // kratownica boczna pod łukiem i podestem: pas górny po łuku, pas dolny, słupki co ${f2(K.bay)} m i krzyżulce
      float a = abs(b.x), y = b.y, f2 = ${f2(D.flat / 2)}, R = ${f2(D.r)}, pc = ${f2(D.flat / 2 + D.r)}, bay = ${f2(K.bay)};
      float top = sesjaPipeTop(a) - 0.1;
      if (a < f2 + 0.3 || y > top + 0.05) discard;
      m = a < pc ? abs(length(vec2(a - f2, y - R)) - (R + 0.1)) : abs(y - top);
      m = min(m, abs(y - 0.1));
      float qb = (a - (f2 + 0.3)) / bay, t = fract(qb);
      float post = min(t, 1.0 - t) * bay;
      m = min(m, post);
      m = min(m, abs(a - (pc + 0.06)));
      float top1 = max(sesjaPipeTop(f2 + 0.3 + (floor(qb) + 1.0) * bay) - 0.1, 0.1), sl = (top1 - 0.1) / bay;
      m = min(m, abs(y - mix(0.1, top1, t)) / sqrt(1.0 + sl * sl));
      if (y < 0.07 && post < 0.2) return R_CONC * (0.8 + 0.25 * sesjaNoise(vec2(b.x * 7.0, y * 30.0)));    // stopy na betonowych bloczkach
    } else if (type < 1.5) {
      // rama poprzeczna: słupki co pole (${f2(K.frameBay)} m), trzy rygle, w każdym polu dwa piętra krzyżulców
      float y = b.y, wAll = b.w, hh = ${f2(D.h)} * 0.5;
      float w = wAll / max(1.0, floor(wAll / ${f2(K.frameBay)} + 0.5)), u = mod(b.x + wAll * 0.5, w) - w * 0.5;
      m = min(w * 0.5 - abs(u), min(abs(y - 0.1), min(abs(y - hh), abs(y - (2.0 * hh - 0.1)))));
      float yy = mod(y, hh), sl = hh / w;
      m = min(m, min(abs(yy - (u / w + 0.5) * hh), abs(yy - (0.5 - u / w) * hh)) / sqrt(1.0 + sl * sl));
      if (y < 0.07 && w * 0.5 - abs(u) < 0.2) return R_CONC * (0.8 + 0.25 * sesjaNoise(vec2(b.x * 7.0, y * 30.0)));
    } else if (type > 3.5) {
      // niska rama poprzeczna pod łukiem: słupki co pole, pas dolny i górny, w każdym polu krzyżulce
      float y = b.y, hh = b.w, wAll = ${f2(D.w)};
      float w = wAll / max(1.0, floor(wAll / ${f2(K.frameBay)} + 0.5)), u = mod(b.x + wAll * 0.5, w) - w * 0.5;
      m = min(w * 0.5 - abs(u), min(abs(y - 0.1), abs(y - (hh - 0.04))));
      float sl = hh / w;
      m = min(m, min(abs(y - (u / w + 0.5) * hh), abs(y - (0.5 - u / w) * hh)) / sqrt(1.0 + sl * sl));
      if (y < 0.07 && w * 0.5 - abs(u) < 0.2) return R_CONC * (0.8 + 0.25 * sesjaNoise(vec2(b.x * 7.0, y * 30.0)));
    } else if (type < 2.5) {
      // barierka z rur: pochwyt, przeciąg w połowie, słupki
      float u = b.x, v = b.y, len = b.w, bay = len / max(1.0, floor(len / 1.3 + 0.5));
      r = 0.024;
      if (v > ${f2(K.rail)} + r) discard;
      m = min(abs(v - ${f2(K.rail)}), min(abs(v - 0.55), abs(fract(u / bay + 0.5) - 0.5) * bay));
    } else {
      // drabinka: dwie podłużnice i szczeble co 0,3 m
      float u = b.x, v = b.y;
      r = 0.022;
      m = min(min(abs(u - 0.03), abs(u - ${f2(K.ladderW - 0.03)})), abs(fract(v / 0.3 + 0.5) - 0.5) * 0.3);
    }
    // z daleka rura nie robi się cieńsza niż piksel, a gdy jest dużo cieńsza, szkielet rzednie (co któryś piksel)
    float rr = max(r, 0.5 * mpp);
    if (m > rr) discard;
    if (mpp > r * 3.0 && sesjaH21(floor(gl_FragCoord.xy)) > r * 3.0 / mpp + 0.15) discard;
    float rd = 1.0 - (m / rr) * (m / rr);
    vec3 c = base * (0.6 + 0.55 * rd);
    float chip = smoothstep(0.7, 0.78, 0.6 * sesjaNoise(b.xy * vec2(2.3, 2.9) + seed * 31.0 + type * 5.0) + 0.4 * sesjaNoise(b.xy * 13.0));
    c = mix(c, c * 0.78, smoothstep(0.4, 0.7, sesjaNoise(b.xy * 0.9 + 3.0)));                    // wypłowiała farba
    return mix(c, R_RUST * (0.55 + 0.5 * rd), 0.8 * chip * sesjaFade(mpp / 0.1));
  }
  if (mode < 22.5) {
    // ścianka tenisowa: beton z odciskiem szalunku, zacieki od góry, wytarta biała linia siatki
    float u = b.x, v = b.y, H = b.w;
    vec3 c = base * (0.82 + 0.16 * sesjaNoise(vec2(u * 0.8 + seed * 7.0, v * 0.12)) + 0.08 * sesjaNoise(vec2(u, v) * 2.7));
    c *= 1.0 - 0.2 * smoothstep(0.5, 0.85, sesjaNoise(vec2(u * 2.3, v * 0.2) + 17.0)) * smoothstep(0.0, 1.5, v);
    c *= 1.0 - 0.1 * (1.0 - smoothstep(0.006, 0.014 + mpp, abs(fract(v / 0.5) - 0.5) * 0.5)) * sesjaFade(mpp / 0.2);
    c *= 1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.3, v));
    if (seed < 0.5) {
      float line = 1.0 - smoothstep(0.035, 0.045 + mpp, abs(v - ${f2(K.wall.net)}));
      float worn = 0.45 + 0.55 * smoothstep(0.3, 0.6, sesjaNoise(vec2(u * 2.6, v * 9.0) + 5.0));
      c = mix(c, ${gl(K.white)}, 0.85 * line * worn);
      // ślady po piłkach nad linią
      vec2 g = vec2(u, v) / 0.45; vec2 id = floor(g);
      float d = length(fract(g) - 0.5 - 0.3 * (vec2(sesjaH21(id + 3.1), sesjaH21(id + 8.7)) - 0.5));
      c *= 1.0 - 0.1 * step(0.6, sesjaH21(id + 1.3)) * (1.0 - smoothstep(0.05, 0.09, d)) * step(${f2(K.wall.net)}, v) * sesjaFade(mpp / 0.05);
    }
    return v > H - 0.05 ? c * 1.1 : c;
  }
  if (mode > 23.5) {
    // deski z plastiku z recyklingu: wypłowiały turkus, drobne cętki przemiału, zaokrąglone krawędzie, łby śrub nad podporami
    float u = b.x, v = b.y, pw = b.z;
    float id = floor(u / pw), pu = u - id * pw, edge = min(pu, pw - pu);
    vec3 c = base * (0.86 + 0.16 * sesjaH21(vec2(id + 3.0, seed * 57.0)));
    c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))) * 1.25, 0.16 + 0.2 * sesjaNoise(vec2(v * 0.7 + id * 5.0, u * 3.0) + seed * 11.0));   // wypłowienie od słońca
    float nearK = sesjaFade(mpp / 0.02);
    c *= 1.0 + 0.1 * nearK * (sesjaH21(floor(vec2(u, v) * 260.0)) - 0.5);                        // cętki przemiału
    c *= 0.93 + 0.07 * sesjaNoise(vec2(v * 9.0, u * 40.0));                                       // smugi z formy
    if (b.w < 0.5) {
      if (edge < ${f2(K.bench.gap / 2)} && sesjaFade(mpp / 0.03) > 0.5) discard;                 // szczelina między deskami
      c *= 0.72 + 0.28 * smoothstep(${f2(K.bench.gap / 2)}, 0.022 + mpp, edge);                  // zaokrąglona krawędź
      float bay = ${f2(bench90Bay())}, vb = abs(mod(v, bay) - bay * 0.5);
      float bolt = length(vec2(vb, pu - pw * 0.5));
      c = mix(c, R_STEEL * 0.9, nearK * (1.0 - smoothstep(0.011, 0.014 + mpp, bolt)));
      c *= 1.0 - 0.3 * nearK * (1.0 - smoothstep(0.014, 0.02 + mpp, bolt)) * step(0.014, bolt);
    } else c *= 0.82;
    return c;
  }
  // bramka do ręcznej: słupki i poprzeczka 8 cm w biało-czerwone pasy co 20 cm, wnętrze wycięte
  float u = b.x, v = b.y, w = b.z, h = b.w;
  bool postPart = abs(u) > w * 0.5 - 0.08, bar = v > h - 0.08;
  if (!(postPart || bar)) discard;
  float band = step(0.5, fract((bar && !postPart ? abs(u) : v) / 0.4));
  return mix(base, R_GOALRED, band) * (0.9 + 0.12 * sesjaNoise(vec2(u, v) * 6.0));
}
`;

// Boisko w shaderze podłoża (rodzaj ${COURT_KIND}; ku.y: m w poprzek od środka, ku.z: m wzdłuż). Korzysta z sesjaLine
// ze stadium.js. Popękane płyty betonowe 2 × 2 m i wyblakłe linie boiska 40 × 20 m: pola bramkowe 6 m,
// przerywana linia 9 m, linia środkowa, znaki 7 m.
export const GLSL_COURT = `
vec3 sesjaCourt(vec3 ku, vec2 xz, float mpp) {
  float u = ku.y, v = ku.z, au = abs(u), av = abs(v);
  vec2 cell = floor(vec2(u, v) / 2.0 + 0.5);
  vec3 c = ${glslVec3(hexToRgb(K.courtConcrete))} * (0.8 + 0.14 * sesjaNoise(xz * 0.35) + 0.08 * sesjaNoise(xz * 2.1)) * (0.94 + 0.1 * sesjaH21(cell + 3.7));
  vec2 jd = abs(fract(vec2(u, v) / 2.0) - 0.5) * 2.0;
  float joint = min(jd.x, jd.y);
  float nearK = sesjaFade(mpp / 0.08);
  c = mix(c, vec3(0.22, 0.26, 0.17), 0.75 * nearK * (1.0 - smoothstep(0.012, 0.03 + mpp, joint)));           // dylatacje zarośnięte mchem
  float n = sesjaNoise(xz * 0.8 + 4.0) + 0.25 * sesjaNoise(xz * 3.3);
  float crack = (1.0 - smoothstep(0.0, 0.01 + mpp * 0.5, abs(n - 0.62))) * step(0.45, sesjaNoise(xz * 0.21 + 9.0));
  c *= 1.0 - 0.5 * crack * nearK;
  c *= 1.0 - 0.14 * smoothstep(0.55, 0.8, sesjaNoise(xz * 0.5 + 21.0));                                         // ciemne plamy
  float hw = ${f2(10)}, hl = ${f2(20)}, lw = 0.045, k = 0.0;
  if (au < hw + 0.1 && av < hl + 0.1) {
    k = max(sesjaLine(au - hw, lw, mpp), max(sesjaLine(av - hl, lw, mpp), sesjaLine(v, lw, mpp)));
    float dv = hl - av, dg = length(vec2(max(au - 1.5, 0.0), dv));
    k = max(k, sesjaLine(dg - 6.0, lw, mpp));
    k = max(k, sesjaLine(dg - 9.0, lw, mpp) * step(0.5, fract((au + dv) * 0.9)));
    k = max(k, sesjaLine(dv - 7.0, lw, mpp) * step(au, 0.5));
  }
  float worn = 0.3 + 0.6 * smoothstep(0.25, 0.7, sesjaNoise(xz * 1.9 + 2.0));
  return mix(c, ${glslVec3(hexToRgb(K.white))} * 0.95, k * worn * (1.0 - smoothstep(0.25, 0.7, mpp)));
}
`;
