// Oznakowanie poziome jezdni wyznaczane z danych mapy (krawężniki + raster nawierzchni), bez three.js.
// Z każdego krawężnika idą próbki co `step`; od próbki w stronę jezdni mierzona jest szerokość ulicy
// (do pierwszego bloku naprzeciw). Gdzie ulica jest asfaltowa i ma szerokość pasa ruchu w obie strony,
// powstaje oś: przerywana linia środkowa, przy końcach linia zatrzymania albo przejście,
// a na szerokich ulicach kreski zatok postojowych przy krawężniku. Tylko wygląd: kolizja ich nie zna.

export const MARK = {
  step: 1.0,            // m między próbkami wzdłuż krawężnika
  probe: 0.25,          // m kroku pomiaru szerokości
  minW: 5.0, maxW: 13,  // m: ulice z linią środkową
  minRun: 14,           // m: krótsze odcinki bez oznakowania
  jump: 1.6,            // m: większy skok osi między próbkami kończy odcinek
  dash: 2, gap: 4, line: 0.12,
  endMargin: 3,         // m bez kresek przy końcu odcinka
  stop: { back: 1.6, w: 0.4, minRun: 24 },
  zebra: { back: 1.2, len: 3, bar: 0.5, pitch: 1.0, minRun: 40 },
  bays: { minW: 6.8, depth: 1.9, pitch: 5.6, tick: 0.1, foot: 0.7, chunk: 28, share: 0.6 },
  smooth: 3,            // próbki z każdej strony do wygładzenia osi
};

const ASPHALT = 0;

// Kanoniczna strona ulicy: z dwóch krawężników tej samej ulicy (normalne przeciwne) próbki daje jeden.
export const canonicalSide = (nx, nz) => nx > 0.02 || (Math.abs(nx) <= 0.02 && nz > 0);

// Szerokość jezdni od punktu (x, z) w kierunku (nx, nz): odległość do pierwszego bloku, albo Infinity.
export function roadWidth(lm, x, z, nx, nz, max = MARK.maxW + 1) {
  for (let d = MARK.probe; d <= max; d += MARK.probe) {
    const px = x + nx * d, pz = z + nz * d;
    if (!lm.inBounds(px, pz)) return Infinity;
    if (lm.isBlock(px, pz)) return d - MARK.probe / 2;
  }
  return Infinity;
}

// Odcinki osi: [{ pts: [[x, z, half, side]…] }] — half: połowa szerokości pasa do krawężnika po stronie próbek.
export function centreRuns(ground, lm, surfaceAt) {
  const runs = [];
  for (const kerb of ground.kerbs || []) {
    const p = kerb.pts, n = p.length / 2;
    if (n < 2) continue;
    let run = null;
    const close = () => { if (run && run.pts.length >= 2) runs.push(run); run = null; };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = p[i * 2], az = p[i * 2 + 1], dx = p[j * 2] - ax, dz = p[j * 2 + 1] - az, L = Math.hypot(dx, dz);
      if (!(L > 1e-6)) continue;
      const nx = dz / L, nz = -dx / L;               // strona jezdni (lewa od kierunku obiegu)
      if (!canonicalSide(nx, nz)) { close(); continue; }
      const m = Math.max(1, Math.round(L / MARK.step));
      for (let k = 0; k < m; k++) {
        const t = (k + 0.5) / m, x = ax + dx * t, z = az + dz * t;
        const W = roadWidth(lm, x + nx * 0.3, z + nz * 0.3, nx, nz) + 0.3;
        const bay = W >= MARK.bays.minW ? MARK.bays.depth : 0;
        const c = bay + (W - bay) / 2;
        const cx = x + nx * c, cz = z + nz * c;
        const ok = W >= MARK.minW && W <= MARK.maxW && surfaceAt(cx, cz) === ASPHALT
          && surfaceAt(x + nx * 1.2, z + nz * 1.2) === ASPHALT && surfaceAt(x + nx * (W - 1.2), z + nz * (W - 1.2)) === ASPHALT;
        if (!ok) { close(); continue; }
        const q = [cx, cz, W - c, nx, nz, x, z, bay];
        if (run) {
          const last = run.pts[run.pts.length - 1];
          if (Math.hypot(cx - last[0], cz - last[1]) > MARK.jump) close();
        }
        if (!run) run = { pts: [] };
        run.pts.push(q);
      }
    }
    close();
  }
  // wygładzenie osi i długość
  const out = [];
  for (const r of runs) {
    const src = r.pts, n = src.length, pts = [];
    for (let i = 0; i < n; i++) {
      let x = 0, z = 0, c = 0;
      for (let k = Math.max(0, i - MARK.smooth); k <= Math.min(n - 1, i + MARK.smooth); k++) { x += src[k][0]; z += src[k][1]; c++; }
      pts.push([x / c, z / c, ...src[i].slice(2)]);
    }
    let len = 0;
    const cum = [0];
    for (let i = 1; i < n; i++) { len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(len); }
    if (len >= MARK.minRun) out.push({ pts, cum, len });
  }
  return out;
}

const hash01 = (a, b) => {
  let h = (Math.imul(Math.round(a * 8) | 0, 374761393) ^ Math.imul(Math.round(b * 8) | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// Punkt i styczna osi w odległości s od początku odcinka.
function along(run, s) {
  const { pts, cum } = run;
  let i = 1;
  while (i < pts.length - 1 && cum[i] < s) i++;
  const a = pts[i - 1], b = pts[i], seg = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / seg;
  const tx = (b[0] - a[0]) / seg, tz = (b[1] - a[1]) / seg;
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx, tz, half: a[2] + (b[2] - a[2]) * t, src: t < 0.5 ? a : b };
}

// Czworokąt wzdłuż osi: środek (x, z), styczna (tx, tz), długość wzdłuż, szerokość w poprzek, przesunięcie w bok.
function bar(out, x, z, tx, tz, len, width, side = 0) {
  const px = -tz, pz = tx, hl = len / 2, hw = width / 2;
  const cx = x + px * side, cz = z + pz * side;
  out.push({
    pts: [[cx - tx * hl - px * hw, cz - tz * hl - pz * hw], [cx + tx * hl - px * hw, cz + tz * hl - pz * hw],
      [cx + tx * hl + px * hw, cz + tz * hl + pz * hw], [cx - tx * hl + px * hw, cz - tz * hl + pz * hw]],
    uv: [[0, 0], [len, 0], [len, 1], [0, 1]],
  });
}

// Położenia nacięć wzdłuż osi o długości len: środki przerw między kreskami (kreski od s0 + pad co period),
// ciągnięte tym samym rytmem w obie strony aż do lo i hi (końce odcinka bez znaków poprzecznych).
export function jointStations(s0, pad, count, len, lo, hi) {
  const period = MARK.dash + MARK.gap, first = s0 + pad - MARK.gap / 2;
  const out = [];
  if (!(count > 0)) return out;
  for (let s = first - Math.ceil((first - lo) / period) * period; s <= hi + 1e-9; s += period) if (s >= lo - 1e-9) out.push(s);
  return out;
}

// --- oznakowanie z osi jezdni (mapa z ground.axes) ------------------------------------------------
// Oś z OSM wygładzona i próbkowana co 1 m; każdy znak dostaje styczną osi w swoim miejscu, więc linie, pasy
// przejść i zatoki idą wzdłuż ulicy także na łuku. Znak, którego środek wypada na bloku, nie powstaje.
export const AXIS = {
  lined: ['secondary', 'tertiary', 'residential', 'unclassified', 'living_street'],
  edged: ['secondary', 'tertiary'],          // linia krawędziowa ciągła
  edgeIn: 0.35, edgePiece: 6,                // m: linia krawędziowa od krawędzi jezdni; długość jednego czworokąta
  junction: 5.5,                             // m: bez linii tak blisko skrzyżowania (koniec innej osi)
  smooth: 0.4,                               // m: wygładzenie osi (ścinanie narożników)
  crossReach: 3.5,                           // m: przejście z OSM szuka osi jezdni w tym promieniu
  joinTurn: 40 * Math.PI / 180,              // największy skręt w węźle, przez który oś idzie dalej bez przerwy (joinAxes)
};
const ASPHALT_S = 0;

function cutCorners(pts, dev) {
  let p = pts;
  for (const k of [0.55, 0.3, 0.15]) {
    const n = p.length / 2, out = [];
    for (let i = 0; i < n; i++) {
      const px = p[i * 2], pz = p[i * 2 + 1];
      if (i === 0 || i === n - 1) { out.push(px, pz); continue; }
      const ux = p[i * 2 - 2] - px, uz = p[i * 2 - 1] - pz, vx = p[i * 2 + 2] - px, vz = p[i * 2 + 3] - pz;
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
      if (!(lu > 1e-9) || !(lv > 1e-9)) { out.push(px, pz); continue; }
      const half = Math.sqrt(Math.max(0, (1 + (ux * vx + uz * vz) / (lu * lv)) / 2));
      let c = Math.min(lu, lv) / 4;
      if (half > 1e-6) c = Math.min(c, dev * k / half);
      if (c < 1e-4 || half < 1e-4) { out.push(px, pz); continue; }
      out.push(px + ux / lu * c, pz + uz / lu * c, px + vx / lv * c, pz + vz / lv * c);
    }
    p = out;
  }
  return p;
}

// Oś jako odcinek: { pts: [[x, z]…] co ok. 1 m, cum, len, hw } z punktem i styczną w odległości s (alongAxis).
export function axisRun(axis) {
  const p = cutCorners(axis.pts, AXIS.smooth), cum = [0];
  for (let i = 0; i + 3 < p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]));
  return { p, cum, len: cum[cum.length - 1], hw: axis.hw, kind: axis.kind, id: axis.id };
}
export function alongAxis(run, s) {
  const { p, cum } = run;
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < s) i++;
  const seg = cum[i + 1] - cum[i] || 1, t = Math.min(1, Math.max(0, (s - cum[i]) / seg));
  const tx = (p[i * 2 + 2] - p[i * 2]) / seg, tz = (p[i * 2 + 3] - p[i * 2 + 1]) / seg;
  return { x: p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t, z: p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t, tx, tz };
}

// Osie stykające się końcami w węźle bez skrzyżowania (ta sama ulica pocięta w OSM na odcinki, np. na końcach mostu)
// jako jedna oś: linie i rytm kresek idą przez taki węzeł bez przerwy. Węzeł łączy, gdy spotykają się w nim dokładnie
// dwa końce osi tego samego rodzaju, nawierzchni i szerokości, skręt jest mniejszy niż AXIS.joinTurn i żadna inna
// oś nie ma tam wierzchołka. Zwraca osie w kolejności pierwszych odcinków: { id, ids, kind, hw, surf, pts }.
export function joinAxes(roads) {
  const key = (x, z) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
  const ends = new Map(), verts = new Map();
  roads.forEach((a, i) => {
    const n = a.pts.length;
    for (let q = 0; q < n; q += 2) { const k = key(a.pts[q], a.pts[q + 1]); verts.set(k, (verts.get(k) || 0) + 1); }
    for (const e of [0, 1]) { const k = key(a.pts[e ? n - 2 : 0], a.pts[e ? n - 1 : 1]); if (!ends.has(k)) ends.set(k, []); ends.get(k).push([i, e]); }
  });
  const dirOut = (a, e) => { const p = a.pts, n = p.length; const dx = e ? p[n - 2] - p[n - 4] : p[0] - p[2], dz = e ? p[n - 1] - p[n - 3] : p[1] - p[3], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  // link[i][e]: [j, f] — koniec e osi i przechodzi w koniec f osi j
  const link = roads.map(() => [null, null]);
  for (const [k, list] of ends) {
    if (list.length !== 2 || verts.get(k) !== 2) continue;
    const [[i, e], [j, f]] = list, a = roads[i], b = roads[j];
    if (i === j || a.kind !== b.kind || a.surf !== b.surf || Math.abs(a.hw - b.hw) > 0.05) continue;
    const u = dirOut(a, e), v = dirOut(b, f);
    if (-(u[0] * v[0] + u[1] * v[1]) < Math.cos(AXIS.joinTurn)) continue;
    link[i][e] = [j, f]; link[j][f] = [i, e];
  }
  const used = new Uint8Array(roads.length), out = [];
  const rev = (p) => { const o = []; for (let q = p.length - 2; q >= 0; q -= 2) o.push(p[q], p[q + 1]); return o; };
  for (let i0 = 0; i0 < roads.length; i0++) {
    if (used[i0]) continue;
    // początek łańcucha: cofanie od i0 przez końce 0 (pętla zamknięta zatrzymuje się na i0)
    let i = i0, e = 0;
    for (let guard = 0; guard < roads.length && link[i][e]; guard++) { const [j, f] = link[i][e]; if (j === i0) break; i = j; e = 1 - f; }
    // i, e: pierwszy odcinek i jego koniec początkowy
    const pts = [], ids = [];
    for (let cur = i, start = e; cur !== null && !used[cur];) {
      used[cur] = 1; ids.push(roads[cur].id);
      const p = start === 0 ? roads[cur].pts : rev(roads[cur].pts);
      pts.push(...(pts.length ? p.slice(2) : p));
      const nx = link[cur][1 - start];
      if (!nx) break;
      cur = nx[0]; start = nx[1];
    }
    const a = roads[i];
    out.push({ ...a, id: ids[0], ids, pts });
  }
  return out;
}

function axisMarkings(ground, lm) {
  const quads = [], runs = [];
  const roads = joinAxes(ground.axes.filter((a) => a.kind !== 'walk'));
  // skrzyżowania: końce osi (każdy koniec leży na innej osi albo na krańcu mapy)
  const ends = [];
  for (const a of roads) { const n = a.pts.length; ends.push([a.pts[0], a.pts[1], a.id], [a.pts[n - 2], a.pts[n - 1], a.id]); }
  const onRoad = (x, z) => lm.inBounds(x, z) && !lm.isBlock(x, z);
  const put = (x, z, tx, tz, len, width, side = 0) => {
    const cx = x - tz * side, cz = z + tx * side;
    if (onRoad(cx, cz)) bar(quads, x, z, tx, tz, len, width, side);
  };
  // przejścia: [s na osi] dla każdej osi
  const zebraAt = new Map();
  for (const c of ground.crossings || []) {
    let best = null;
    for (const a of roads) {
      if (a.surf !== ASPHALT_S || a.hw < 2.2) continue;
      const p = a.pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ex = p[i + 2] - p[i], ez = p[i + 3] - p[i + 1], l2 = ex * ex + ez * ez;
        const t = l2 > 0 ? Math.min(1, Math.max(0, ((c[0] - p[i]) * ex + (c[1] - p[i + 1]) * ez) / l2)) : 0;
        const d = Math.hypot(c[0] - p[i] - ex * t, c[1] - p[i + 1] - ez * t);
        // przejście leży w poprzek osi
        const cross = Math.abs(ex * c[2] + ez * c[3]) / (Math.sqrt(l2) || 1);
        if (d < AXIS.crossReach && cross < 0.6 && (!best || d < best.d)) best = { d, a, x: p[i] + ex * t, z: p[i + 1] + ez * t };
      }
    }
    if (best) { if (!zebraAt.has(best.a.id)) zebraAt.set(best.a.id, []); zebraAt.get(best.a.id).push([best.x, best.z]); }
  }
  for (const a of roads) {
    if (a.surf !== ASPHALT_S) continue;
    const run = axisRun(a), W = 2 * a.hw, lined = AXIS.lined.includes(a.kind) && W >= MARK.minW && run.len >= MARK.minRun;
    runs.push(run);
    // stacje przejść na tej osi
    const zs = [];
    for (const [zx, zz] of zebraAt.get(a.id) || []) {
      let bs = 0, bd = Infinity;
      for (let s = 0; s <= run.len; s += 0.5) { const q = alongAxis(run, s), d = Math.hypot(q.x - zx, q.z - zz); if (d < bd) { bd = d; bs = s; } }
      zs.push(bs);
    }
    for (const s of zs) {
      const q = alongAxis(run, s);
      for (let o = -a.hw + 0.35 + MARK.zebra.bar / 2; o <= a.hw - 0.35 - MARK.zebra.bar / 2 + 1e-6; o += MARK.zebra.pitch) put(q.x, q.z, q.tx, q.tz, MARK.zebra.len, MARK.zebra.bar, o);
    }
    if (!lined) continue;
    // wolne od linii: przy skrzyżowaniach (końce innych osi i własne) oraz na przejściach
    const clear = (s) => {
      const q = alongAxis(run, s);
      for (const [ex, ez, id] of ends) if (Math.hypot(ex - q.x, ez - q.z) < (id === a.id ? MARK.endMargin : AXIS.junction)) return false;
      for (const z of zs) if (Math.abs(z - s) < MARK.zebra.len / 2 + 1.2) return false;
      return true;
    };
    const period = MARK.dash + MARK.gap;
    for (let s = MARK.endMargin + MARK.dash / 2; s < run.len - MARK.endMargin; s += period) {
      if (!clear(s - MARK.dash / 2) || !clear(s + MARK.dash / 2)) continue;
      const q = alongAxis(run, s);
      put(q.x, q.z, q.tx, q.tz, MARK.dash, MARK.line);
    }
    if (AXIS.edged.includes(a.kind)) {
      const n = Math.max(1, Math.round(run.len / AXIS.edgePiece)), L = run.len / n;
      for (let k = 0; k < n; k++) {
        const s = (k + 0.5) * L;
        if (!clear(s - L / 2) || !clear(s + L / 2) || !clear(s)) continue;
        const q = alongAxis(run, s);
        for (const sd of [-1, 1]) put(q.x, q.z, q.tx, q.tz, L + 0.02, MARK.line, sd * (a.hw - AXIS.edgeIn));
      }
    }
    // zatoki postojowe na szerokiej ulicy: kreski T przy krawędzi jezdni po jednej stronie, na części odcinków
    if (W >= MARK.bays.minW && !AXIS.edged.includes(a.kind)) {
      for (let s = MARK.bays.pitch; s < run.len - MARK.bays.pitch; s += MARK.bays.pitch) {
        if (hash01(a.pts[0] + Math.floor(s / MARK.bays.chunk) * 7.3, a.pts[1]) > MARK.bays.share || !clear(s)) continue;
        const q = alongAxis(run, s), d = MARK.bays.depth, off = a.hw - d / 2 - 0.05;
        put(q.x - q.tz * off, q.z + q.tx * off, -q.tz, q.tx, d - 0.1, MARK.bays.tick);
        put(q.x - q.tz * (a.hw - d), q.z + q.tx * (a.hw - d), q.tx, q.tz, MARK.bays.foot, MARK.bays.tick);
      }
    }
  }
  return { quads, runs, joints: [] };
}

// Wszystkie znaki jako czworokąty { pts: [[x, z]×4], uv: [[u (m wzdłuż), v (0..1 w poprzek)]×4] };
// joints: nacięcia dylatacyjne jezdni w tym samym formacie (u: 0..jointQuad m wzdłuż osi, nacięcie w połowie).
export function roadMarkings(ground, lm, surfaceAt, { jointQuad = 0.3, jointInset = 0.06 } = {}) {
  // mapa z osiami jezdni: znaki z osi; asfalt nie ma nacięć dylatacyjnych
  if (ground.axes) return axisMarkings(ground, lm);
  const quads = [], joints = [];
  const runs = centreRuns(ground, lm, surfaceAt);
  for (const run of runs) {
    const { len } = run;
    const ends = [0, 1].map((e) => {
      const p = run.pts[e ? run.pts.length - 1 : 0];
      const zebra = len >= MARK.zebra.minRun && hash01(p[0], p[1]) < 0.5;
      const stop = len >= MARK.stop.minRun;
      return { zebra, stop, clear: zebra ? MARK.zebra.back + MARK.zebra.len + 1.2 + MARK.stop.w + 1 : stop ? MARK.stop.back + MARK.stop.w + 1 : MARK.endMargin };
    });
    // linia środkowa
    const period = MARK.dash + MARK.gap;
    const s0 = Math.max(MARK.endMargin, ends[0].clear), s1 = len - Math.max(MARK.endMargin, ends[1].clear);
    const count = Math.floor((s1 - s0 + MARK.gap) / period);
    const pad = (s1 - s0 - (count * period - MARK.gap)) / 2;
    for (let k = 0; k < count; k++) {
      const q = along(run, s0 + pad + k * period + MARK.dash / 2);
      bar(quads, q.x, q.z, q.tx, q.tz, MARK.dash, MARK.line);
    }
    // nacięcia dylatacyjne: poza przejściem i linią zatrzymania, od krawężnika do krawężnika
    {
      const edge = (end) => (end.zebra || end.stop ? end.clear : MARK.endMargin / 2);
      for (const s of jointStations(s0, pad, count, len, edge(ends[0]), len - edge(ends[1]))) {
        const q = along(run, s), src = q.src;
        const near = (src[5] - src[0]) * src[3] + (src[6] - src[1]) * src[4] + jointInset, far = src[2] - jointInset;   // wzdłuż n od osi
        const nSide = q.tx * src[4] - q.tz * src[3] >= 0 ? 1 : -1;
        if (far - near > 1) bar(joints, q.x, q.z, q.tx, q.tz, jointQuad, far - near, (near + far) / 2 * nSide);
      }
    }
    // końce: przejście i linia zatrzymania (na pasie prowadzącym do końca odcinka)
    ends.forEach((end, e) => {
      const dir = e ? 1 : -1;                       // kierunek jazdy w stronę tego końca względem stycznej
      const at = (back) => along(run, e ? len - back : back);
      let stopBack = MARK.stop.back;
      if (end.zebra) {
        const q = at(MARK.zebra.back + MARK.zebra.len / 2);
        const src = q.src, far = src[2], near = (src[5] - src[0]) * src[3] + (src[6] - src[1]) * src[4];   // do krawężników
        // strona próbek leży po −n; pasy od krawężnika do krawężnika (n = (src[3], src[4]))
        const nSide = q.tx * src[4] - q.tz * src[3] >= 0 ? 1 : -1;   // znak n względem osi poprzecznej (−tz, tx)
        const a = near + 0.35, b = far - 0.35;       // a < 0 po stronie próbek, b > 0 naprzeciw
        for (let o = a + MARK.zebra.bar / 2; o <= b - MARK.zebra.bar / 2 + 1e-6; o += MARK.zebra.pitch) {
          bar(quads, q.x, q.z, q.tx, q.tz, MARK.zebra.len, MARK.zebra.bar, o * nSide);
        }
        stopBack = MARK.zebra.back + MARK.zebra.len + 1.2;
      }
      if (end.stop) {
        const q = at(stopBack + MARK.stop.w / 2);
        const src = q.src;
        const nSide = q.tx * src[4] - q.tz * src[3] >= 0 ? 1 : -1;
        // prawa strona jazdy w kierunku dir·t to (−tz, tx)·dir; szerokość pasa po tej stronie
        const right = dir;
        const onN = right * nSide > 0;               // prawa strona = strona +n (naprzeciw próbek)?
        const near = -((src[5] - src[0]) * src[3] + (src[6] - src[1]) * src[4]) - src[7];
        const w = (onN ? src[2] : near) - 0.25;
        if (w > 1) bar(quads, q.x, q.z, q.tx, q.tz, MARK.stop.w, w, right * (w / 2 + MARK.line));
      }
    });
    // zatoki postojowe po stronie próbek (krawężnik w src[5..6], normalna src[3..4])
    let next = MARK.bays.pitch / 2;
    for (let i = 1; i < run.pts.length - 1; i++) {
      const s = run.pts[i];
      if (!(s[7] > 0) || run.cum[i] < next || run.cum[i] < ends[0].clear + 2 || run.cum[i] > len - ends[1].clear - 2) continue;
      next = run.cum[i] + MARK.bays.pitch;
      // zatoki tylko na części odcinków (stały los na kawałek ulicy)
      if (hash01(run.pts[0][0] + Math.floor(run.cum[i] / MARK.bays.chunk) * 7.3, run.pts[0][1]) > MARK.bays.share) continue;
      const nx = s[3], nz = s[4], d = MARK.bays.depth;
      // kreska prostopadła od krawężnika i stopka wzdłuż jezdni (kształt T)
      bar(quads, s[5] + nx * (d / 2 + 0.05), s[6] + nz * (d / 2 + 0.05), nx, nz, d - 0.1, MARK.bays.tick);
      bar(quads, s[5] + nx * d, s[6] + nz * d, -nz, nx, MARK.bays.foot, MARK.bays.tick);
    }
  }
  return { quads, runs, joints };
}
