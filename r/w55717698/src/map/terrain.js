// Teren mapy dla siatek: pole wysokości (height.js) i reguła zagęszczania trójkątów podłoża.
// Bez three.js. Mapa bez pola wysokości jest płaska: nic się nie dzieli, wysokość 0.
//
// Zagęszczanie: krawędź (a, b) dzieli się w połowie wtedy i tylko wtedy, gdy jest dłuższa niż minEdge,
// a pole wysokości w kwadracie wokół niej (środek w połowie krawędzi, bok = jej długość) odchodzi od
// płaszczyzny najmniejszych kwadratów średnio (RMS) o więcej niż tol. Reguła zależy tylko od końców
// krawędzi, więc dwa trójkąty o wspólnej krawędzi dzielą ją tak samo: siatka nie ma szczelin, a lico
// krawężnika, wierzch bloku, jezdnia i klin obniżenia zbudowane na tej samej krawędzi mają te same wierzchołki.
// Drobna rzeźba poniżej tol znika w siatce: jeździ się i stawia obiekty na siatce, nie na polu.
import { heightOf } from './height.js';
import { Surface } from '../vehicles/params.js';
import { SHORE, bankProfile, shoreFloor, detailOf } from './shore.js';

// muteBelow: komórki piramidy o boku do tylu metrów nie liczą szorstkości przy wodzie (załamanie brzegu
// zagęściłoby siatkę wzdłuż każdego cieku; linię brzegu rysuje płaska tafla wody, nie siatka terenu)
export const MESH = { tol: 0.14, minEdge: 5, maxEdge: 96, muteBelow: 16 };
// dojazd do pomostu: krawędź wychodząca z dojazdu dzieli się do minEdge, gdy teren na jej drugim końcu odchodzi od
// wysokości dojazdu o więcej niż tol + grade · odległość od dojazdu; hide: zapas pod płytą przy jej końcu
export const PLATEAU = { minEdge: 0.8, tol: 0.04, grade: 0.35, hide: 0.3 };

const cache = new WeakMap();
// Teren mapy (jeden na obiekt mapy).
export function terrainOf(map) {
  let t = cache.get(map);
  if (!t) { const H = heightOf(map); t = createTerrain(H, MESH, H.flat ? null : waterNodes(map, H), H.flat ? null : detailOf(map)); cache.set(map, t); }
  return t;
}

// Nawierzchnie przepraw (most, kładka, płyty nad ciekiem): węzeł z taką komórką do `cell` metrów nie jest wodą.
const PAVED = new Set([Surface.ASPHALT, Surface.SLABS, Surface.PAVERS, Surface.SETT, Surface.COBBLES, Surface.STAIRS, Surface.OSB]);

// Węzły wody: w kwadracie ±cell wokół węzła leży komórka rastra z wodą i nie ma w nim nawierzchni przeprawy
// (tak samo liczy je wypiek). Pole wysokości ma w nich dno (poziom wody − bed).
// Zwraca maskę; maska.deck: węzły pomostów przepraw — przy wodzie, z nawierzchnią przeprawy w kwadracie
// i z wodą po dwóch przeciwnych stronach.
export function waterNodes(map, H) {
  const D = detailOf(map);
  if (!D.none) return shoreNodes(D, H, map.ground.height.pool || 0.25);
  const S = map.ground.surface, B = map.bounds, data = map.surfaceData, { cols, rows, cell, x0, z0 } = H;
  const mask = new Uint8Array(cols * rows), paved = new Uint8Array(cols * rows);
  mask.deck = new Uint8Array(cols * rows);
  if (!data) return mask;
  for (let r = 0; r < S.rows; r++) {
    const o = r * S.cols, z = B[1] + (r + 0.5) * S.cell;
    for (let c = 0; c < S.cols; c++) {
      const s = data[o + c], wet = s === Surface.WATER;
      if (!wet && !PAVED.has(s)) continue;
      const x = B[0] + (c + 0.5) * S.cell, to = wet ? mask : paved;
      const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
      for (let dj = 0; dj <= 1; dj++) for (let di = 0; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < cols && jj < rows) to[jj * cols + ii] = 1;
      }
    }
  }
  const deck = new Uint8Array(cols * rows);
  for (let k = 0; k < mask.length; k++) if (mask[k] && paved[k]) { mask[k] = 0; deck[k] = 1; }
  // przeprawa, nie nabrzeże: woda leży po dwóch przeciwnych stronach węzła (do CROSSING metrów w jednym z czterech kierunków)
  const reach = Math.round(CROSSING / cell), DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const wetAlong = (i, j, di, dj) => {
    for (let q = 1; q <= reach; q++) {
      const ii = i + di * q, jj = j + dj * q;
      if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) return false;
      if (mask[jj * cols + ii]) return true;
    }
    return false;
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    if (!deck[j * cols + i]) continue;
    for (const [di, dj] of DIRS) if (wetAlong(i, j, di, dj) && wetAlong(i, j, -di, -dj)) { mask.deck[j * cols + i] = 1; break; }
  }
  return mask;
}
const CROSSING = 16;

// Mapa z plikiem szczegółów: węzły wody to pas brzegu z pola odległości (bliżej niż SHORE.band od linii brzegowej
// i cała woda), tak jak w wypieku. maska.level: poziom tafli w każdym takim węźle (wysokość węzła minus profil
// skarpy, zaokrąglona do stopnia poziomów `pool`). Pomosty są osobnymi bryłami, więc maska.deck jest pusta.
function shoreNodes(D, H, pool) {
  const { cols, rows, cell, x0, z0 } = H;
  const mask = new Uint8Array(cols * rows), level = new Float32Array(cols * rows).fill(NaN);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const d = D.shoreAt(x0 + i * cell, z0 + j * cell);
    if (!(d < SHORE.band)) continue;
    const k = j * cols + i;
    mask[k] = 1;
    level[k] = Math.round((H.node(i, j) - bankProfile(d, H.bed)) / pool) * pool;
  }
  mask.level = level;
  mask.deck = new Uint8Array(cols * rows);
  return mask;
}

// Węzły siatki wysokości wokół przepraw: węzły pomostów i ich sąsiedzi (dno tuż obok, dojazd). Siatka podłoża
// dostaje w nich wierzchołki, więc pomost leży na swojej wysokości, a nie na trójkącie rozpiętym między dnem
// po obu stronach. Zwraca [[x, z], …].
export function deckPoints(H, water) {
  if (!water || !water.deck) return [];
  const { cols, rows, cell, x0, z0 } = H, D = water.deck, seen = new Uint8Array(cols * rows), out = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    if (!D[j * cols + i]) continue;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= cols || jj >= rows || seen[jj * cols + ii]) continue;
      seen[jj * cols + ii] = 1;
      out.push([x0 + ii * cell, z0 + jj * cell]);
    }
  }
  return out;
}

const FLAT_CUTS = [];

// water: maska węzłów wody (waterNodes) albo null.
// detail: pole brzegu (shore.js) — wierzchołki w pasie brzegu dostają wysokość z profilu skarpy, nie z oczek 2 m.
export function createTerrain(H, cfg = MESH, water = null, detail = null) {
  if (H.flat) {
    return { flat: true, height: H, heightAt: H.heightAt, vertexY: H.heightAt, adjust: null, normalAt: H.normalAt, water: null, splits: () => false, cuts: () => FLAT_CUTS,
      refine: (a, b, c, emit) => emit(a, b, c) };
  }
  const { cols, rows, cell, x0, z0, node } = H;
  // Sumy częściowe h, i·h, j·h i h² po węzłach: odchylenie pola od płaszczyzny najmniejszych kwadratów
  // w dowolnym prostokącie węzłów liczy się w stałym czasie.
  const W = cols + 1, Sh = new Float64Array(W * (rows + 1)), Si = new Float64Array(W * (rows + 1)), Sj = new Float64Array(W * (rows + 1)), Sq = new Float64Array(W * (rows + 1));
  let mean = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) mean += node(i, j);
  mean /= cols * rows;
  for (let j = 0; j < rows; j++) {
    let rh = 0, ri = 0, rj = 0, rq = 0;
    for (let i = 0; i < cols; i++) {
      const h = node(i, j) - mean;
      rh += h; ri += i * h; rj += j * h; rq += h * h;
      const k = (j + 1) * W + i + 1, up = j * W + i + 1;
      Sh[k] = Sh[up] + rh; Si[k] = Si[up] + ri; Sj[k] = Sj[up] + rj; Sq[k] = Sq[up] + rq;
    }
  }
  const box = (S, i0, j0, i1, j1) => S[(j1 + 1) * W + i1 + 1] - S[j0 * W + i1 + 1] - S[(j1 + 1) * W + i0] + S[j0 * W + i0];
  // Średnie kwadratowe odchylenie pola od płaszczyzny w prostokącie węzłów [i0, i1] × [j0, j1].
  function rms(i0, j0, i1, j1) {
    i0 = Math.max(0, i0); j0 = Math.max(0, j0); i1 = Math.min(cols - 1, i1); j1 = Math.min(rows - 1, j1);
    const ni = i1 - i0 + 1, nj = j1 - j0 + 1, n = ni * nj;
    if (ni < 2 || nj < 2) return 0;
    const sh = box(Sh, i0, j0, i1, j1), a = sh / n;
    const mi = (i0 + i1) / 2, mj = (j0 + j1) / 2;
    const vi = nj * ni * (ni * ni - 1) / 12, vj = ni * nj * (nj * nj - 1) / 12;
    const ci = box(Si, i0, j0, i1, j1) - mi * sh, cj = box(Sj, i0, j0, i1, j1) - mj * sh;
    const ss = box(Sq, i0, j0, i1, j1) - n * a * a - ci * ci / vi - cj * cj / vj;
    return ss > 0 ? Math.sqrt(ss / n) : 0;
  }
  // Piramida: komórka poziomu k to blok 2^k oczek siatki; jej szorstkość = większa z własnej i z czterech
  // podkomórek. Dzięki temu krawędź leżąca w szorstkiej okolicy dzieli się zawsze, gdy dzieli się krótsza
  // krawędź w jej wnętrzu (zagęszczanie kończy się i nie zostawia długich krawędzi obok krótkich).
  // węzły przy wodzie (do 2 oczek): sumy częściowe do pytania „czy w komórce jest brzeg”
  let Sw = null;
  if (water) {
    Sw = new Float64Array(W * (rows + 1));
    for (let j = 0; j < rows; j++) {
      let run = 0;
      for (let i = 0; i < cols; i++) { run += water[j * cols + i]; Sw[(j + 1) * W + i + 1] = Sw[j * W + i + 1] + run; }
    }
  }
  const wet = (i0, j0, i1, j1) => Sw !== null && box(Sw, Math.max(0, i0 - 2), Math.max(0, j0 - 2), Math.min(cols - 1, i1 + 2), Math.min(rows - 1, j1 + 2)) > 0;
  const levels = [];
  for (let lv = 0, size = 1; ; lv++, size *= 2) {
    const nc = Math.max(1, Math.ceil((cols - 1) / size)), nr = Math.max(1, Math.ceil((rows - 1) / size));
    const d = new Float32Array(nc * nr), prev = levels[lv - 1];
    for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) {
      let m = size * cell <= cfg.muteBelow && wet(i * size, j * size, (i + 1) * size, (j + 1) * size) ? 0 : rms(i * size, j * size, (i + 1) * size, (j + 1) * size);
      if (prev) for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
        const ii = 2 * i + di, jj = 2 * j + dj;
        if (ii < prev.cols && jj < prev.rows && prev.data[jj * prev.cols + ii] > m) m = prev.data[jj * prev.cols + ii];
      }
      d[j * nc + i] = m;
    }
    levels.push({ cols: nc, rows: nr, size, data: d });
    if (nc === 1 && nr === 1) break;
  }
  // Szorstkość okolicy: największa z komórek piramidy (bok od r do 2r) nachodzących na kwadrat (x ± r, z ± r).
  function roughness(x, z, r) {
    let lv = 0;
    while (lv < levels.length - 1 && levels[lv].size * cell < r) lv++;
    const L = levels[lv], s = L.size * cell;
    const i0 = Math.max(0, Math.floor((x - r - x0) / s)), i1 = Math.min(L.cols - 1, Math.floor((x + r - x0) / s));
    const j0 = Math.max(0, Math.floor((z - r - z0) / s)), j1 = Math.min(L.rows - 1, Math.floor((z + r - z0) / s));
    let m = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const v = L.data[j * L.cols + i]; if (v > m) m = v; }
    return m;
  }
  // Dojazdy do pomostów (plateaus, niżej): wierzchołki w prostokącie dojazdu leżą na jego wysokości, ale trójkąt
  // z wierzchołkiem poza prostokątem (dno pod pomostem, skarpa obok) pochyliłby dojazd i zostawił próg przy końcu
  // płyty. Krawędź, która wychodzi z dojazdu w teren o innej wysokości, dzieli się więc aż do PLATEAU.minEdge:
  // załamanie zostaje przy samej granicy prostokąta. Pod płytą (granica s0, schowana) wystarczy, że koniec
  // krawędzi po stronie dojazdu leży jeszcze pod pomostem.
  const inPlateau = (p, x, z, pad) => { const dx = x - p.cx, dz = z - p.cz, sd = dx * p.ux + dz * p.uz; return sd >= p.s0 - pad && sd <= p.s1 + pad && Math.abs(-dx * p.uz + dz * p.ux) <= p.hw + pad; };
  const plateauSplit = (ax, az, bx, bz, len) => {
    if (len <= PLATEAU.minEdge) return false;
    for (let q = 0; q < plateaus.length; q++) {
      const p = plateaus[q];
      if (Math.hypot((ax + bx) / 2 - p.mx, (az + bz) / 2 - p.mz) > p.rad + len / 2) continue;
      const ia = inPlateau(p, ax, az, 0), ib = inPlateau(p, bx, bz, 0);
      if (ia && ib) continue;
      if (!ia && !ib) {
        // oba końce poza dojazdem: krawędź, która przez niego przechodzi (dłużej niż 0,1 m), też się dzieli
        const sa = (ax - p.cx) * p.ux + (az - p.cz) * p.uz, ta = -(ax - p.cx) * p.uz + (az - p.cz) * p.ux;
        const sb = (bx - p.cx) * p.ux + (bz - p.cz) * p.uz, tb = -(bx - p.cx) * p.uz + (bz - p.cz) * p.ux;
        let t0 = 0, t1 = 1;
        for (const [a, d, lo, hi] of [[sa, sb - sa, p.s0, p.s1], [ta, tb - ta, -p.hw, p.hw]]) {
          if (Math.abs(d) < 1e-12) { if (a < lo || a > hi) { t1 = -1; break; } continue; }
          const u = (lo - a) / d, v = (hi - a) / d;
          t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
        }
        if ((t1 - t0) * len > 0.1) return true;
        continue;
      }
      const ix = ia ? ax : bx, iz = ia ? az : bz, ox = ia ? bx : ax, oz = ia ? bz : az;
      const dx = ox - p.cx, dz = oz - p.cz, sd = dx * p.ux + dz * p.uz, t = Math.abs(-dx * p.uz + dz * p.ux);
      const isd = (ix - p.cx) * p.ux + (iz - p.cz) * p.uz;
      // drugi koniec pod pomostem: załamanie może leżeć wszędzie pod płytą
      if (sd < p.s0 && t <= p.hw) { if (isd > p.edge - PLATEAU.hide) return true; continue; }
      const out = Math.hypot(Math.max(0, p.s0 - sd, sd - p.s1), Math.max(0, t - p.hw));
      if (Math.abs(baseY(ox, oz) - plateauY(p, isd)) > PLATEAU.tol + PLATEAU.grade * out) return true;
    }
    return false;
  };
  const splitsLen = (ax, az, bx, bz, len) => (len > cfg.minEdge && (len > cfg.maxEdge || roughness((ax + bx) / 2, (az + bz) / 2, len / 2) > cfg.tol)) || (plateaus.length > 0 && plateauSplit(ax, az, bx, bz, len));
  const splits = (ax, az, bx, bz) => splitsLen(ax, az, bx, bz, Math.hypot(bx - ax, bz - az));

  // Parametry t ∈ (0, 1) punktów podziału krawędzi a → b, rosnąco.
  function cuts(ax, az, bx, bz) {
    const out = [];
    const rec = (px, pz, qx, qz, t0, t1, depth) => {
      if (depth > 24 || !splits(px, pz, qx, qz)) return;
      const mx = (px + qx) / 2, mz = (pz + qz) / 2, tm = (t0 + t1) / 2;
      rec(px, pz, mx, mz, t0, tm, depth + 1);
      out.push(tm);
      rec(mx, mz, qx, qz, tm, t1, depth + 1);
    };
    rec(ax, az, bx, bz, 0, 1, 0);
    return out;
  }

  // Trójkąt [x, z] × 3 → emit(p, q, r) dla każdego trójkąta po zagęszczeniu (ta sama orientacja).
  function refine(a, b, c, emit) {
    const stack = [a, b, c];
    while (stack.length) {
      const r = stack.pop(), q = stack.pop(), p = stack.pop();
      const lpq = Math.hypot(q[0] - p[0], q[1] - p[1]), lqr = Math.hypot(r[0] - q[0], r[1] - q[1]), lrp = Math.hypot(p[0] - r[0], p[1] - r[1]);
      let best = -1, bl = 0;
      if (lpq > bl && splitsLen(p[0], p[1], q[0], q[1], lpq)) { best = 0; bl = lpq; }
      if (lqr > bl && splitsLen(q[0], q[1], r[0], r[1], lqr)) { best = 1; bl = lqr; }
      if (lrp > bl && splitsLen(r[0], r[1], p[0], p[1], lrp)) { best = 2; bl = lrp; }
      if (best < 0) { emit(p, q, r); continue; }
      if (best === 0) { const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; stack.push(p, m, r, m, q, r); }
      else if (best === 1) { const m = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2]; stack.push(p, q, m, p, m, r); }
      else { const m = [(r[0] + p[0]) / 2, (r[1] + p[1]) / 2]; stack.push(p, q, m, m, q, r); }
    }
  }

  // Wysokość wierzchołka siatki podłoża: pole wysokości, chyba że wierzchołek dostał poprawkę (flattenSlivers).
  // Tej samej funkcji używają wierzchy bloków, jezdnia i krawężniki, więc zostają spięte.
  // plateaus: prostokąty o stałej wysokości wierzchołków (dojazd do pomostu leży równo z jego końcem, bez względu
  // na oczka pola): [{ cx, cz, ux, uz, s0, s1, hw, y, edge, k }] — wzdłuż osi od s0 do s1, w poprzek ±hw;
  // edge: koniec pomostu na osi, k: spadek płyty wzdłuż osi (y obowiązuje od edge na zewnątrz)
  const adjust = new Map(), plateaus = [];
  // Pas brzegu: pole wysokości (oczka 2 m) nie odda profilu skarpy co do centymetra, a linia brzegowa jest krawędzią
  // siatki — jej wierzchołki leżą dokładnie SHORE.sink pod taflą, dno i skarpa według profilu od linii brzegowej.
  const LV = water && water.level && detail && !detail.none ? water.level : null;
  // poziom tafli w każdym węźle: węzeł wody ma własny, węzeł obok wody — najwyższy z sąsiednich węzłów wody.
  // Między węzłami poziom idzie dwuliniowo: przy kaskadzie cieku brzeg i tafla (build.js) schodzą razem, bez stopni.
  let LF = null;
  if (LV) {
    LF = new Float32Array(cols * rows).fill(NaN);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (water[k]) { LF[k] = LV[k]; continue; }
      let y = -Infinity;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= cols || jj >= rows || !water[jj * cols + ii]) continue;
        if (LV[jj * cols + ii] > y) y = LV[jj * cols + ii];
      }
      if (y > -Infinity) LF[k] = y;
    }
  }
  // to samo dwa pierścienie węzłów dalej: wąski ciek potrafi minąć węzły tak, że oczko tuż przy brzegu nie ma
  // żadnego węzła z poziomem — przejście profilu skarpy w pole (shoreY) potrzebuje go i tam
  let LW = null;
  if (LF) {
    LW = LF;
    for (let ring = 0; ring < 2; ring++) {
      const next = LW.slice();
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        if (LW[k] === LW[k]) continue;
        let y = -Infinity;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
          const v = LW[jj * cols + ii];
          if (v > y) y = v;
        }
        if (y > -Infinity) next[k] = y;
      }
      LW = next;
    }
  }
  // poziom tafli przy punkcie (dwuliniowo z węzłów wody i ich sąsiadów); NaN: żadnej wody w pobliżu
  const levelAt = (x, z) => {
    const gx = (x - x0) / cell, gz = (z - z0) / cell;
    const i = Math.min(cols - 2, Math.max(0, Math.floor(gx))), j = Math.min(rows - 2, Math.max(0, Math.floor(gz)));
    const k = j * cols + i;
    let a = LF[k], b = LF[k + 1], c = LF[k + cols], e = LF[k + cols + 1], hi = -Infinity;
    if (a > hi) hi = a; if (b > hi) hi = b; if (c > hi) hi = c; if (e > hi) hi = e;
    if (!(hi > -Infinity)) {
      a = LW[k]; b = LW[k + 1]; c = LW[k + cols]; e = LW[k + cols + 1];
      if (a > hi) hi = a; if (b > hi) hi = b; if (c > hi) hi = c; if (e > hi) hi = e;
      if (!(hi > -Infinity)) return NaN;
    }
    if (a !== a) a = hi; if (b !== b) b = hi; if (c !== c) c = hi; if (e !== e) e = hi;
    if (a === hi && b === hi && c === hi && e === hi) return hi;
    const fx = Math.min(1, Math.max(0, gx - i)), fz = Math.min(1, Math.max(0, gz - j));
    const p = a + (b - a) * fx, q = c + (e - c) * fx;
    return p + (q - p) * fz;
  };
  // Wysokość wierzchołka przy wodzie; h: wysokość z pola (albo z poprawki drzazg). W pasie brzegu sam profil skarpy.
  // Tuż za pasem (SHORE.ease m) profil przechodzi w pole płynnie: pierścień siatki biegnie po granicy pasu, więc
  // bez przejścia co drugi jego wierzchołek brałby profil, a co drugi pole (oczka 2 m, bywa 0,2–0,3 m wyżej) —
  // i brzeg miałby ząbki ze ściankami stromszymi niż minNy.
  const shoreY = (x, z, h) => {
    const d = detail.shoreAt(x, z);
    if (!(d < SHORE.band + SHORE.ease)) return h;
    const lv = levelAt(x, z);
    if (lv !== lv) return h;
    if (d < SHORE.band) return lv + bankProfile(d, H.bed);
    const f = lv + shoreFloor(d);
    return f + (h - f) * (d - SHORE.band) / SHORE.ease;
  };
  // najniższa wysokość lądu przy wodzie (poprawki drzazg nie schodzą pod skarpę ani pod taflę)
  const floorY = (x, z) => {
    if (!LV) return -Infinity;
    const d = detail.shoreAt(x, z);
    if (!(d < SHORE.range - 0.05)) return -Infinity;
    const lv = levelAt(x, z);
    return lv === lv ? lv + shoreFloor(d) : -Infinity;
  };
  // pod pomostem (sd < edge) podłoże idzie równo z pochyloną płytą, za jej końcem poziomo
  const plateauY = (p, sd) => p.y + (sd < p.edge ? p.k * (sd - p.edge) : 0);
  // wysokość wierzchołka bez poprawek drzazg: inny dojazd, pas brzegu albo pole wysokości
  const baseY = (x, z) => {
    for (let q = 0; q < plateaus.length; q++) {
      const p = plateaus[q], dx = x - p.cx, dz = z - p.cz, sd = dx * p.ux + dz * p.uz;
      if (sd >= p.s0 && sd <= p.s1 && Math.abs(-dx * p.uz + dz * p.ux) <= p.hw) return plateauY(p, sd);
    }
    const h = H.heightAt(x, z);
    return LV ? shoreY(x, z, h) : h;
  };
  const vertexY = (x, z) => {
    for (let q = 0; q < plateaus.length; q++) {
      const p = plateaus[q], dx = x - p.cx, dz = z - p.cz, sd = dx * p.ux + dz * p.uz;
      if (sd >= p.s0 && sd <= p.s1 && Math.abs(-dx * p.uz + dz * p.ux) <= p.hw) return plateauY(p, sd);
    }
    let h;
    if (adjust.size) h = adjust.get(vertexKey(x, z));
    if (h === undefined) h = H.heightAt(x, z);
    return LV ? shoreY(x, z, h) : h;
  };
  // wierzchołek o wysokości narzuconej (dojazd do pomostu, pas brzegu): poprawki drzazg go nie ruszają
  const pinned = (x, z) => {
    for (let q = 0; q < plateaus.length; q++) {
      const p = plateaus[q], dx = x - p.cx, dz = z - p.cz, sd = dx * p.ux + dz * p.uz;
      if (sd >= p.s0 && sd <= p.s1 && Math.abs(-dx * p.uz + dz * p.ux) <= p.hw) return true;
    }
    return !!LV && detail.shoreAt(x, z) < SHORE.band && levelAt(x, z) === levelAt(x, z);
  };
  return { flat: false, height: H, heightAt: H.heightAt, vertexY, floorY, pinned, adjust, plateaus, normalAt: H.normalAt, water, waterFill: LF, splits, cuts, refine };
}

export const vertexKey = (x, z) => `${Math.round(x * 1e4)},${Math.round(z * 1e4)}`;

// Drzazgi: trójkąt podłoża prawie zdegenerowany w planie (trzy wierzchołki prawie na jednej prostej, np. wąski
// pas chodnika z punktami podziału tylko po jednej stronie) stoi stromo jak ściana, gdy wysokości jego
// wierzchołków nie leżą na jednej prostej — koło staje na nim jak na murze. Poprawka: wierzchołek naprzeciw
// najdłuższego boku schodzi na ten bok, a końce boku wychodzą mu naprzeciw (najmniejszy łączny ruch); żaden
// wierzchołek nie odchodzi od pola wysokości dalej niż SLIVER.shift. tris: [[x, z], [x, z], [x, z]] × n;
// poprawki trafiają do T.adjust (vertexY). skip(x, z): trójkąty o takim środku zostają (woda: brzeg jest stromy
// naprawdę). Zwraca liczbę stromych drzazg, które zostały.
export const SLIVER = { ny: 0.72, alt: 0.75, rounds: 60, shift: 0.5 };
export function flattenSlivers(T, tris, skip = null) {
  if (T.flat) return 0;
  const Y = T.adjust, yOf = (p) => T.vertexY(p[0], p[1]);
  const floor = T.floorY || (() => -Infinity);
  const move = (p, y, d) => {
    if (T.pinned && T.pinned(p[0], p[1])) return;
    const h = T.heightAt(p[0], p[1]);
    Y.set(vertexKey(p[0], p[1]), Math.max(floor(p[0], p[1]), Math.min(h + SLIVER.shift, Math.max(h - SLIVER.shift, y + d))));
  };
  // kandydaci: trójkąty wąskie w planie (wysokość nad najdłuższym bokiem < alt); reszta nigdy nie jest drzazgą
  const thin = [];
  for (const t of tris) {
    const P = [t[0], t[1], t[2]];
    const area2 = Math.abs((P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[1][1] - P[0][1]) * (P[2][0] - P[0][0]));
    if (!(area2 > 1e-9)) continue;
    let b = 0, L2 = 0;
    for (let k = 0; k < 3; k++) {
      const a = P[(k + 1) % 3], c = P[(k + 2) % 3], d2 = (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2;
      if (d2 > L2) { L2 = d2; b = k; }
    }
    if (area2 / Math.sqrt(L2) >= SLIVER.alt) continue;
    if (skip && skip((P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3)) continue;
    const A = P[(b + 1) % 3], B = P[b], C = P[(b + 2) % 3];
    const f = Math.min(1, Math.max(0, ((B[0] - A[0]) * (C[0] - A[0]) + (B[1] - A[1]) * (C[1] - A[1])) / L2));
    thin.push({ A, B, C, f, area2 });
  }
  let left = 0;
  for (let round = 0; round < SLIVER.rounds; round++) {
    left = 0;
    for (const { A, B, C, f, area2 } of thin) {
      const ya = yOf(A), yb = yOf(B), yc = yOf(C);
      const ux = B[0] - A[0], uz = B[1] - A[1], vx = C[0] - A[0], vz = C[1] - A[1], uy = yb - ya, vy = yc - ya;
      const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
      if (area2 / Math.sqrt(nx * nx + nz * nz + area2 * area2) >= SLIVER.ny) continue;
      left++;
      const dev = yb - (ya + (yc - ya) * f), k = dev / (1 + (1 - f) * (1 - f) + f * f);
      move(B, yb, -k); move(A, ya, k * (1 - f)); move(C, yc, k * f);
    }
    if (!left) break;
  }
  return left;
}

// Indeks trójkątów podłoża w siatce 2D: wysokość najwyższej powierzchni pod punktem (wierzch bloku
// nad jezdnią) i samej jezdni. Trójkąty jako [ax, ay, az, bx, by, bz, cx, cy, cz], warstwa 0 = jezdnia.
export function createSurfaceIndex(cellSize = 4) {
  const tris = [], layers = [], grid = new Map();
  const OFF = 1 << 15;
  const key = (i, j) => (i + OFF) * 65536 + (j + OFF);
  function add(a, b, c, layer) {
    const id = layers.length;
    tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    layers.push(layer);
    const i0 = Math.floor(Math.min(a[0], b[0], c[0]) / cellSize), i1 = Math.floor(Math.max(a[0], b[0], c[0]) / cellSize);
    const j0 = Math.floor(Math.min(a[2], b[2], c[2]) / cellSize), j1 = Math.floor(Math.max(a[2], b[2], c[2]) / cellSize);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i, j);
      let list = grid.get(k);
      if (!list) grid.set(k, list = []);
      list.push(id);
    }
  }
  // Najwyższy trójkąt pod (x, z); onlyRoad: tylko warstwa 0. NaN, gdy nic tam nie leży.
  function yAt(x, z, onlyRoad = false) {
    const list = grid.get(key(Math.floor(x / cellSize), Math.floor(z / cellSize)));
    if (!list) return NaN;
    let best = NaN;
    for (const id of list) {
      if (onlyRoad && layers[id] !== 0) continue;
      const o = id * 9;
      const ax = tris[o], az = tris[o + 2], bx = tris[o + 3], bz = tris[o + 5], cx = tris[o + 6], cz = tris[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (d === 0) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
      if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue;
      const y = u * tris[o + 1] + v * tris[o + 4] + w * tris[o + 7];
      if (!(y <= best)) best = y;
    }
    return best;
  }
  return { add, yAt, get count() { return layers.length; } };
}
