// Linia brzegowa i pola szczegółów podłoża. Bez three.js; wspólne dla wypieku i gry.
//
// Brzeg: obrysy wody z OSM (wielokąty i osie cieków) wygładzone ścinaniem narożników (Chaikin z limitem
// odchyłki), z nich pole odległości ze znakiem (woda < 0) na siatce 0,5 m. Zero tego pola to linia brzegowa:
// wzdłuż niej biegnie krawędź siatki podłoża (pierścień bloku), a tafla wody i brzeg rysują się z tego samego pola.
//
// Plik szczegółów (maps/<id>.detail.bin): cztery płaszczyzny u8 na tej samej siatce węzłów:
//   R  odległość od brzegu wody, ±SHORE.range m (128 = brzeg)
//   G  odległość od granicy nawierzchni twardej i miękkiej, ±SHORE.hardRange m (128 = granica, < 128 twarda)
//   B  odległość od krawężnika (jezdnia < 0), ±SHORE.hardRange m
//   A  kierunek osi ulicy albo ścieżki: 0 = brak, 1..255 → kąt (v − 1) / 254 · π

export const SHORE = {
  cell: 0.5, range: 4, hardRange: 2,
  dev: 0.3,          // m: największe odejście wygładzonego obrysu od obrysu z OSM
  slope: 0.5,        // skarpa 1:2
  band: 0.6,         // m: pas brzegu o stałym profilu (pole wysokości = poziom + slope · d − sink)
  ease: 0.5,         // m: za pasem brzegu siatka podłoża przechodzi z profilu skarpy w pole wysokości na takiej odległości
  sink: 0.06,        // m: brzeg leży tyle poniżej tafli na samej linii brzegowej (tafla nie miga z podłożem)
  top: 0.62, topAt: 1.36,  // m: ląd dalej niż topAt od wody leży co najmniej top nad taflą
  paved: 2.0,        // m: nawierzchnie twarde (poza pomostami) zaczynają się tak daleko od wody
  pavedMin: 0.4,     // m: nawierzchnia twarda najniżej tyle nad taflą
};

// Wysokość brzegu nad poziomem wody w odległości d od linii brzegowej (d < 0: pod wodą, do dna −bed).
export function bankProfile(d, bed) {
  const h = SHORE.slope * d - SHORE.sink;
  return h < -bed ? -bed : h;
}
// Najniższa dozwolona wysokość lądu nad taflą w odległości d od wody.
export function shoreFloor(d) {
  const h = SHORE.slope * d - SHORE.sink;
  return h > SHORE.top ? SHORE.top : h;
}

const PASSES = [0.55, 0.3, 0.15];   // udział limitu odchyłki w kolejnych przejściach (suma = 1)

// Jedno przejście ścinania narożników. Narożnik P z sąsiadami A, B zastępują dwa punkty na ramionach
// w odległości c od P; c ≤ 1/4 ramienia (Chaikin) i tak, żeby P nie odszedł od nowej linii dalej niż dev.
function cutPass(pts, closed, dev) {
  const n = pts.length / 2, out = [];
  if (n < 3) return pts.slice();
  for (let i = 0; i < n; i++) {
    const px = pts[i * 2], pz = pts[i * 2 + 1];
    if (!closed && (i === 0 || i === n - 1)) { out.push(px, pz); continue; }
    const a = ((i - 1 + n) % n) * 2, b = ((i + 1) % n) * 2;
    const ux = pts[a] - px, uz = pts[a + 1] - pz, vx = pts[b] - px, vz = pts[b + 1] - pz;
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (!(lu > 1e-9) || !(lv > 1e-9)) { out.push(px, pz); continue; }
    // kąt skrętu φ: 0 na prostej; odejście P od cięciwy = c · sin(φ / 2) · … ≤ c · cos(θ / 2), θ kąt wewnętrzny
    const cosT = (ux * vx + uz * vz) / (lu * lv);
    const half = Math.sqrt(Math.max(0, (1 + cosT) / 2));      // cos(θ / 2)
    let c = Math.min(lu, lv) / 4;
    if (half > 1e-6) c = Math.min(c, dev / half);
    if (c < 1e-4 || half < 1e-4) { out.push(px, pz); continue; }
    out.push(px + ux / lu * c, pz + uz / lu * c, px + vx / lv * c, pz + vz / lv * c);
  }
  return out;
}

// Wygładzony pierścień [x, z, …]; każdy punkt wyniku leży najdalej `dev` od pierścienia wejściowego i odwrotnie.
export function smoothRing(ring, dev = SHORE.dev) {
  let p = ring;
  for (const k of PASSES) p = cutPass(p, true, dev * k);
  return p;
}
// To samo dla linii otwartej (końce zostają).
export function smoothLine(line, dev = SHORE.dev) {
  let p = line;
  for (const k of PASSES) p = cutPass(p, false, dev * k);
  return p;
}

// Odległość punktu od łamanej [x, z, …] (closed: z odcinkiem zamykającym).
export function distToLine(pts, x, z, closed = false) {
  let best = Infinity;
  const n = pts.length / 2, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2;
    const ex = pts[b] - pts[a], ez = pts[b + 1] - pts[a + 1], l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - pts[a]) * ex + (z - pts[a + 1]) * ez) / l2)) : 0;
    const d = Math.hypot(x - pts[a] - ex * t, z - pts[a + 1] - ez * t);
    if (d < best) best = d;
  }
  return best;
}

// Bulwar: szerokości ścieżek i pary jasnych płyt w szarej (co ile m, wymiar płyty w poprzek i wzdłuż osi, odstęp pary).
export const BLV = { grey: 4.0, red: 2.5, slabs: { period: 6.5, len: 1.25, w: 0.9, gap: 0.2 } };


const u8m = (v, range) => (v - 128) / 127 * range;
export const encodeDist = (d, range) => { const v = Math.round(128 + d / range * 127); return v < 1 ? 1 : v > 255 ? 255 : v; };
export const encodeDir = (ang) => { let a = ang % Math.PI; if (a < 0) a += Math.PI; return 1 + Math.round(a / Math.PI * 254) % 254; };
export const decodeDir = (v) => (v - 1) / 254 * Math.PI;

// header: map.ground.detail { x0, z0, cols, rows, cell, range, hardRange }; data: Uint8Array 4 · cols · rows
// (płaszczyzny R, G, B, A jedna po drugiej). Mapa bez pliku szczegółów: brak wody i kierunków.
export function createDetail(header, data) {
  if (!header || !data) return NONE;
  const { x0, z0, cols, rows, cell, range, hardRange } = header, N = cols * rows;
  if (data.length !== 4 * N) throw new Error(`szczegóły podłoża: ${data.length} B, nagłówek opisuje ${4 * N}`);
  const lin = (o, x, z) => {
    let gx = (x - x0) / cell, gz = (z - z0) / cell;
    gx = gx < 0 ? 0 : gx > cols - 1 ? cols - 1 : gx; gz = gz < 0 ? 0 : gz > rows - 1 ? rows - 1 : gz;
    const i = Math.min(cols - 2, Math.floor(gx)), j = Math.min(rows - 2, Math.floor(gz)), fx = gx - i, fz = gz - j, k = o + j * cols + i;
    const a = data[k] + (data[k + 1] - data[k]) * fx, b = data[k + cols] + (data[k + cols + 1] - data[k + cols]) * fx;
    return a + (b - a) * fz;
  };
  const near = (o, x, z) => {
    const i = Math.min(cols - 1, Math.max(0, Math.round((x - x0) / cell))), j = Math.min(rows - 1, Math.max(0, Math.round((z - z0) / cell)));
    return data[o + j * cols + i];
  };
  return {
    none: false, header, data,
    // m od linii brzegowej (woda < 0), obcięte do ±range
    shoreAt: (x, z) => u8m(lin(0, x, z), range),
    // m od granicy twarde | miękkie (twarde < 0), obcięte do ±hardRange
    hardAt: (x, z) => u8m(lin(N, x, z), hardRange),
    // m od krawężnika (jezdnia < 0), obcięte do ±hardRange
    kerbAt: (x, z) => u8m(lin(2 * N, x, z), hardRange),
    // kąt osi w [0, π) albo NaN
    dirAt: (x, z) => { const v = near(3 * N, x, z); return v ? decodeDir(v) : NaN; },
  };
}
const NONE = { none: true, header: null, data: null, shoreAt: () => Infinity, hardAt: () => -1, kerbAt: () => 0, dirAt: () => NaN };

// Pomost z mapy (map.bridges) jako prostokąt: środek, kierunek osi, długość, szerokość.
export const deckOf = (b) => ({ cx: b.p[0], cz: b.p[1], ux: Math.sin(b.rot || 0), uz: Math.cos(b.rot || 0), len: b.len, w: b.w });
// Czy punkt leży na pomoście (z zapasem wzdłuż i w poprzek).
export function onDeck(b, x, z, extraLen = 0, extraW = 0) {
  const s = Math.sin(b.rot || 0), c = Math.cos(b.rot || 0), dx = x - b.p[0], dz = z - b.p[1];
  return Math.abs(dx * s + dz * c) <= b.len / 2 + extraLen && Math.abs(dx * c - dz * s) <= b.w / 2 + extraW;
}

const cache = new WeakMap();
export function detailOf(map) {
  let d = cache.get(map);
  if (!d) { d = map.ground?.detail && map.detailData ? createDetail(map.ground.detail, map.detailData) : NONE; cache.set(map, d); }
  return d;
}
