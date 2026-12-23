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

// muteBelow: komórki piramidy o boku do tylu metrów nie liczą szorstkości przy wodzie (załamanie brzegu
// zagęściłoby siatkę wzdłuż każdego cieku; linię brzegu rysuje płaska tafla wody, nie siatka terenu)
export const MESH = { tol: 0.125, minEdge: 5, maxEdge: 96, muteBelow: 16 };

const cache = new WeakMap();
// Teren mapy (jeden na obiekt mapy).
export function terrainOf(map) {
  let t = cache.get(map);
  if (!t) { const H = heightOf(map); t = createTerrain(H, MESH, H.flat ? null : waterNodes(map, H)); cache.set(map, t); }
  return t;
}

// Węzły wody: w kwadracie ±cell wokół węzła leży komórka rastra z wodą (tak samo liczy je wypiek).
// Pole wysokości ma w nich dno (poziom wody − bed).
export function waterNodes(map, H) {
  const S = map.ground.surface, B = map.bounds, data = map.surfaceData, { cols, rows, cell, x0, z0 } = H;
  const mask = new Uint8Array(cols * rows);
  if (!data) return mask;
  for (let r = 0; r < S.rows; r++) {
    const o = r * S.cols, z = B[1] + (r + 0.5) * S.cell;
    for (let c = 0; c < S.cols; c++) {
      if (data[o + c] !== Surface.WATER) continue;
      const x = B[0] + (c + 0.5) * S.cell;
      const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
      for (let dj = 0; dj <= 1; dj++) for (let di = 0; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < cols && jj < rows) mask[jj * cols + ii] = 1;
      }
    }
  }
  return mask;
}

const FLAT_CUTS = [];

// water: maska węzłów wody (waterNodes) albo null.
export function createTerrain(H, cfg = MESH, water = null) {
  if (H.flat) {
    return { flat: true, height: H, heightAt: H.heightAt, normalAt: H.normalAt, water: null, splits: () => false, cuts: () => FLAT_CUTS,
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
  const splitsLen = (ax, az, bx, bz, len) => len > cfg.minEdge && (len > cfg.maxEdge || roughness((ax + bx) / 2, (az + bz) / 2, len / 2) > cfg.tol);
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

  return { flat: false, height: H, heightAt: H.heightAt, normalAt: H.normalAt, water, splits, cuts, refine };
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
