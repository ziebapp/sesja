// Mała architektura: krawędzie grindowe i bryły kolizyjne obiektów, krawężniki z pierścieni podłoża.
// Układ lokalny obiektu: oś długa wzdłuż lokalnego z, szerokość wzdłuż lokalnego x, obrót `rot` wokół +y
// (lokalne (0, 1) → świat (sin rot, cos rot), jak przód przy yaw). Wymiary w metrach.
import { Surface } from '../vehicles/params.js';
import { pipeShapes, pipeCoping } from './pipe-shapes.js';   // [rampy] rampa analityczna (miniramp z promieniem r)

export const GRINDABLE = ['ledge', 'rail', 'curb', 'bench', 'stairs', 'bank', 'planter',
                          'miniramp', 'quarter', 'kicker', 'funbox', 'picnic', 'ramp', 'terrace', 'bench90'];
export const SCENERY = ['fence', 'canopy', 'chimney'];    // tylko kolizja, bez krawędzi
export const MOVABLE = ['bench'];
// Łuk rampy: płaskie fasety do kąta stycznej topDeg (najbardziej stroma faseta ma ny ≥ collide.minNy).
export const ARC = { topDeg: 48, facets: 6 };

const MAT = { STEEL: 0, GRANITE: 1, WOOD: 2, CONCRETE: 3 };
const MIN_EDGE = 0.5;                       // krótsza krawędź (i odcinek krawężnika) nie powstaje
const EPS = 1e-9;

const RAIL = { wall: 0.05 };                   // rura Ø 0,048; kolizja to pełna ścianka od ziemi
const CURB = { h: 0.12, depth: 0.15 };
const BENCH = { len: 1.8, depth: 0.45, seat: 0.45, back: 0.80, backThick: 0.06 };
const STAIRS = { rise: 0.15, tread: 0.32, handrail: 0.90, handrailInset: 0.2, post: 0.05, cheek: 0.4, cheekRise: 0.15 };
const PLANTER = { w: 1.2, h: 0.5, roundR: 1.0, roundSegs: 32, roundBoxes: 4 };
const COPING = { above: 0.02 };                // oś rury copingu nad szczytem łuku
const FUNBOX = { deg: 18, wall: 0.4 };
const PICNIC = { len: 1.8, topW: 0.75, topH: 0.70, seatW: 0.28, seatH: 0.45, seatOff: 0.62 };
// Ławka z lat 90. (stała, nie do przenoszenia): siedzisko i oparcie z grubych desek z turkusowego plastiku z recyklingu
// na betonowych prefabrykowanych podporach. Długość obj.len (domyślnie len), podpory pośrednie co bay; przód siedziska to lokalne +x.
// Deski leżą między blokami końcowymi (end wzdłuż ławki, endD w głąb, endH wysokości — wystają nad siedzisko jak
// małe murki); seatX / backX: zakres siedziska i oś oparcia w poprzek.
export const BENCH90 = { len: 6, seat: 0.45, back: 0.80, seatX: [-0.18, 0.24], backX: -0.24, backThick: 0.08,
  end: 0.30, endX: [-0.30, 0.26], endH: 0.50, bay: 1.9 };
const FENCE = { thick: 0.06 };
const CANOPY = { post: 0.2, maxGap: 6 };
// Pomost mostu albo kładki: płyta, chodniki mostu drogowego (podniesione o kerb), balustrady z górną rurą do grindu.
export const BRIDGE = { rail: 1.1, railIn: 0.12, railWall: 0.05, kerb: 0.12, walkMin: 1.0 };
// Podjazd dla wózków: pochylnia o długości len i wysokości h, z murkiem po stronie `side` (±1 wzdłuż lokalnego x).
export const RAMP = { wall: 0.35, wallW: 0.22 };
// Trybuna: n betonowych stopni rise × tread wznoszących się w stronę lokalnego +x, długość len wzdłuż lokalnego z;
// `seats`: rząd krzesełek na każdym stopniu (blok seatX od czoła stopnia, wysokość seatH, oparcie backH),
// `fence`: płot wysokości fence nad ostatnim stopniem.
export const TERRACE = { seatX: [0.36, 0.66], seatH: 0.28, backH: 0.2, fenceT: 0.12 };

// Przekształcenie lokalne → świat dla obiektu. Na terenie obiekt może leżeć na pochyłej płaszczyźnie:
// obj.sl = [ax, az] to spadki wzdłuż lokalnych osi x i z (ścinanie w pionie, ściany zostają pionowe),
// obj.dn to głębokość, o jaką bryły sięgają poniżej tej płaszczyzny (wypełnienie od strony spadku).
function frame(obj) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0);
  const [px, pz] = obj.p, y = obj.y;
  const ax = obj.sl ? obj.sl[0] : 0, az = obj.sl ? obj.sl[1] : 0, dn = obj.dn || 0;
  return {
    x: (lx, lz) => px + lx * c + lz * s,
    z: (lx, lz) => pz - lx * s + lz * c,
    pt(lx, ly, lz) { return [this.x(lx, lz), y + ly + ax * lx + az * lz, this.z(lx, lz)]; },
    // Prostopadłościan stojący na obj.y; (lx, lz) to środek podstawy w układzie lokalnym.
    box(lx, lz, sx, sy, sz, extraRot = 0) {
      const b = { kind: 'box', cx: this.x(lx, lz), cy: y + ax * lx + az * lz + (sy - dn) / 2, cz: this.z(lx, lz), sx, sy: sy + dn, sz, rot: (obj.rot || 0) + extraRot };
      if (ax || az) {
        const ce = Math.cos(extraRot), se = Math.sin(extraRot);
        b.ax = ax * ce - az * se; b.az = ax * se + az * ce;
      }
      return b;
    },
    ramp(corners, surface) {
      return { kind: 'ramp', corners: corners.map(([lx, ly, lz]) => this.pt(lx, ly, lz)), surface };
    },
  };
}

function polyLen(pts, closed) {
  let len = 0;
  const n = pts.length / 3;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    len += Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1], pts[b + 2] - pts[a + 2]);
  }
  return len;
}

function makeEdges(obj) {
  const edges = [];
  return {
    edges,
    add(type, points, mat, closed = false) {
      const pts = points.flat();
      const len = polyLen(pts, closed);
      if (!(len >= MIN_EDGE - EPS)) return;
      edges.push({ id: `${obj.id}/${edges.length}`, obj: obj.id, type, pts, closed, mat, len });
    },
  };
}

// Krawędzie prostokąta [−w/2, w/2] × [z0, z1] na wysokości ly: lista wybranych boków.
function rectSides(f, w, z0, z1, ly) {
  const a = f.pt(-w / 2, ly, z0), b = f.pt(w / 2, ly, z0), c = f.pt(w / 2, ly, z1), d = f.pt(-w / 2, ly, z1);
  return { near: [a, b], right: [b, c], far: [c, d], left: [d, a], loop: [a, b, c, d] };
}

function circlePts(f, r, ly) {
  const pts = [];
  for (let i = 0; i < PLANTER.roundSegs; i++) {
    const a = 2 * Math.PI * i / PLANTER.roundSegs;
    pts.push(f.pt(r * Math.sin(a), ly, r * Math.cos(a)));
  }
  return pts;
}

const stairsH = obj => obj.n * STAIRS.rise;
const stairsRun = obj => obj.n * STAIRS.tread;    // linia noska dochodzi do ziemi po n stopniach
const bankRun = obj => obj.h / Math.tan(obj.deg * Math.PI / 180);

// Łuk o wysokości h: promień i bieg poziomy do kąta stycznej ARC.topDeg.
function arcGeom(h) {
  const top = ARC.topDeg * Math.PI / 180;
  const R = h / (1 - Math.cos(top));
  return { R, run: R * Math.sin(top), top };
}
// Fasety łuku od stopy w lokalnym z = z0, wznoszące się w stronę dir (±1) na szerokości w.
function arcFacets(f, w, h, z0, dir) {
  const { R, top } = arcGeom(h), out = [];
  const pt = i => { const a = top * i / ARC.facets; return [z0 + dir * R * Math.sin(a), R * (1 - Math.cos(a))]; };
  for (let i = 0; i < ARC.facets; i++) {
    const [za, ya] = pt(i), [zb, yb] = pt(i + 1);
    const yaFix = i === 0 ? 0 : ya, ybFix = i === ARC.facets - 1 ? h : yb;
    out.push(f.ramp([[-w / 2, yaFix, za], [w / 2, yaFix, za], [w / 2, ybFix, zb], [-w / 2, ybFix, zb]], Surface.OSB));
  }
  return out;
}
// Lokalne z stopy łuku quartera (p w środku obrysu łuk + podest).
const quarterFoot = obj => -(arcGeom(obj.h).run + obj.deck) / 2;
const funboxRun = obj => obj.h / Math.tan(FUNBOX.deg * Math.PI / 180);
const funboxSide = obj => (obj.side === 'R' ? -1 : 1);     // 'L' to +x

const EDGES = {
  ledge(obj, f, E) {
    const s = rectSides(f, obj.w, -obj.len / 2, obj.len / 2, obj.h);
    const mat = obj.mat ?? MAT.GRANITE;
    E.add('ledge', s.right, mat); E.add('ledge', s.left, mat);
    E.add('ledge', s.near, mat); E.add('ledge', s.far, mat);
  },
  rail(obj, f, E) {
    E.add('rail', [f.pt(0, obj.h, -obj.len / 2), f.pt(0, obj.h, obj.len / 2)], obj.mat ?? MAT.STEEL);
  },
  curb(obj, f, E) {
    const h = obj.h ?? CURB.h, pts = [];
    // obj.ys: wysokość wierzchu krawężnika w każdym punkcie (teren); bez niej poziomo na obj.y + h
    for (let i = 0; i < obj.pts.length; i += 2) pts.push([obj.pts[i], obj.ys ? obj.ys[i / 2] : obj.y + h, obj.pts[i + 1]]);
    E.add('curb', pts, obj.mat ?? MAT.GRANITE, !!obj.closed);
  },
  bridge(obj, f, E) {
    if (obj.kind === 'rail') return;
    const L = obj.len / 2, x = obj.w / 2 - BRIDGE.railIn, h = BRIDGE.rail + (bridgeWalk(obj) > 0 ? BRIDGE.kerb : 0);
    for (const sd of [-1, 1]) E.add('rail', [f.pt(sd * x, h, -L), f.pt(sd * x, h, L)], MAT.STEEL);
  },
  bench(obj, f, E) {
    const { len, depth, seat, back, backThick } = BENCH;
    const s = rectSides(f, depth, -len / 2, len / 2, seat);
    E.add('ledge', s.right, MAT.WOOD);                       // przód siedziska (lokalne +x)
    if (obj.backrest) {
      const bx = -depth / 2 + backThick / 2;
      E.add('ledge', [f.pt(bx, back, -len / 2), f.pt(bx, back, len / 2)], MAT.WOOD);
    } else {
      E.add('ledge', s.left, MAT.WOOD);
    }
  },
  stairs(obj, f, E) {
    const H = stairsH(obj), run = stairsRun(obj), w = obj.w, mat = obj.mat ?? MAT.CONCRETE;
    for (let i = 0; i < obj.n; i++) {
      const lz = i * STAIRS.tread, ly = H - i * STAIRS.rise;
      E.add('ledge', [f.pt(-w / 2, ly, lz), f.pt(w / 2, ly, lz)], mat);
    }
    const pod = rectSides(f, w, -obj.podium, 0, H);
    E.add('ledge', pod.near, mat); E.add('ledge', pod.right, mat); E.add('ledge', pod.left, mat);
    if (obj.handrail) {
      const lx = w / 2 - STAIRS.handrailInset;
      E.add('rail', [f.pt(lx, H + STAIRS.handrail, 0), f.pt(lx, STAIRS.handrail, run)], MAT.STEEL);
    }
    if (obj.cheeks) {
      for (const side of [1, -1]) {
        const lx = side * w / 2;                             // wewnętrzna krawędź policzka, od strony biegu
        E.add('ledge', [f.pt(lx, H + STAIRS.cheekRise, 0), f.pt(lx, STAIRS.cheekRise, run)], mat);
      }
    }
  },
  bank(obj, f, E) {
    const run = bankRun(obj);
    E.add('ledge', [f.pt(-obj.w / 2, obj.h, run / 2), f.pt(obj.w / 2, obj.h, run / 2)], obj.mat ?? MAT.CONCRETE);
  },
  planter(obj, f, E) {
    const h = obj.h ?? PLANTER.h, mat = obj.mat ?? MAT.CONCRETE;
    if (obj.round) E.add('ledge', circlePts(f, PLANTER.roundR, h), mat, true);
    else E.add('ledge', rectSides(f, obj.w ?? PLANTER.w, -obj.len / 2, obj.len / 2, h).loop, mat, true);
  },
  miniramp(obj, f, E) {
    if (obj.r > 0) { for (const e of pipeCoping(obj, f)) E.add('rail', e, MAT.STEEL); return; }   // [rampy] rampa analityczna
    const zc = obj.flat / 2 + arcGeom(obj.h).run, y = obj.h + COPING.above;
    for (const dir of [-1, 1]) E.add('rail', [f.pt(-obj.w / 2, y, dir * zc), f.pt(obj.w / 2, y, dir * zc)], MAT.STEEL);
  },
  quarter(obj, f, E) {
    const zc = quarterFoot(obj) + arcGeom(obj.h).run, y = obj.h + COPING.above;
    E.add('rail', [f.pt(-obj.w / 2, y, zc), f.pt(obj.w / 2, y, zc)], MAT.STEEL);
  },
  kicker(obj, f, E) {
    E.add('ledge', [f.pt(-obj.w / 2, obj.h, obj.len / 2), f.pt(obj.w / 2, obj.h, obj.len / 2)], MAT.WOOD);
  },
  funbox(obj, f, E) {
    const s = funboxSide(obj), mat = obj.mat ?? MAT.WOOD, t = obj.top / 2;
    const inner = s * (obj.w / 2 - FUNBOX.wall), outer = s * obj.w / 2, wallY = obj.h + obj.ledgeH;
    E.add('ledge', [f.pt(inner, wallY, -t), f.pt(inner, wallY, t)], mat);
    E.add('ledge', [f.pt(outer, wallY, -t), f.pt(outer, wallY, t)], mat);
    E.add('ledge', [f.pt(-outer, obj.h, -t), f.pt(-outer, obj.h, t)], mat);
  },
  // Podjazd: obie górne krawędzie pochyłego murka (grind w dół i w górę pochylni).
  ramp(obj, f, E) {
    const s = obj.side < 0 ? -1 : 1, t = obj.len / 2, wh = obj.wall ?? RAMP.wall, mat = obj.mat ?? MAT.CONCRETE;
    for (const lx of [s * obj.w / 2, s * (obj.w / 2 + RAMP.wallW)]) E.add('ledge', [f.pt(lx, wh, -t), f.pt(lx, obj.h + wh, t)], mat);
  },
  // Trybuna: czoło każdego stopnia to krawędź do grindu.
  terrace(obj, f, E) {
    const t = obj.len / 2, mat = obj.mat ?? MAT.CONCRETE;
    for (let i = 0; i < obj.n; i++) E.add('ledge', [f.pt(i * obj.tread, (i + 1) * obj.rise, -t), f.pt(i * obj.tread, (i + 1) * obj.rise, t)], mat);
  },
  // Ławka z lat 90.: przód siedziska i wierzch oparcia (plastik, ślizga się jak drewno) oraz wierzchy betonowych końców.
  bench90(obj, f, E) {
    const B = BENCH90, t = (obj.len ?? B.len) / 2, in1 = t - B.end;
    E.add('ledge', [f.pt(B.seatX[1], B.seat, -in1), f.pt(B.seatX[1], B.seat, in1)], MAT.WOOD);
    E.add('ledge', [f.pt(B.backX, B.back, -in1), f.pt(B.backX, B.back, in1)], MAT.WOOD);
    for (const s of [-1, 1]) E.add('ledge', [f.pt(B.endX[0], B.endH, s * t), f.pt(B.endX[1], B.endH, s * t)], MAT.CONCRETE);
  },
  picnic(obj, f, E) {
    const { len, topW, topH, seatW, seatH, seatOff } = PICNIC, t = len / 2;
    for (const s of [1, -1]) {
      E.add('ledge', [f.pt(s * topW / 2, topH, -t), f.pt(s * topW / 2, topH, t)], MAT.WOOD);
      E.add('ledge', [f.pt(s * (seatOff + seatW / 2), seatH, -t), f.pt(s * (seatOff + seatW / 2), seatH, t)], MAT.WOOD);
    }
  },
};

const SHAPES = {
  ledge: (obj, f) => [f.box(0, 0, obj.w, obj.h, obj.len)],
  rail: (obj, f) => [f.box(0, 0, RAIL.wall, obj.h, obj.len)],
  curb(obj, f) {
    // Pas krawężnika po prawej stronie kierunku polilinii (jezdnia jest po lewej).
    const h = obj.h ?? CURB.h, p = obj.pts, out = [];
    const n = p.length / 2, segs = obj.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = ((i + 1) % n) * 2;
      const dx = p[b] - p[a], dz = p[b + 1] - p[a + 1], L = Math.hypot(dx, dz);
      if (L < EPS) continue;
      const rx = -dz / L, rz = dx / L, off = CURB.depth / 2;
      out.push({ kind: 'box', cx: (p[a] + p[b]) / 2 + rx * off, cy: obj.y + h / 2, cz: (p[a + 1] + p[b + 1]) / 2 + rz * off,
                 sx: CURB.depth, sy: h, sz: L, rot: Math.atan2(dx, dz) });
    }
    return out;
  },
  bench(obj, f) {
    const { len, depth, seat, back, backThick } = BENCH;
    const shapes = [f.box(0, 0, depth, seat, len)];
    if (obj.backrest) shapes.push(f.box(-depth / 2 + backThick / 2, 0, backThick, back, len));
    return shapes;
  },
  stairs(obj, f) {
    const H = stairsH(obj), run = stairsRun(obj), w = obj.w;
    const shapes = [
      f.box(0, -obj.podium / 2, w, H, obj.podium),
      f.ramp([[-w / 2, H, 0], [w / 2, H, 0], [w / 2, 0, run], [-w / 2, 0, run]], Surface.STAIRS),
    ];
    if (obj.handrail) {
      const lx = w / 2 - STAIRS.handrailInset, s = STAIRS.post;
      shapes.push(f.box(lx, 0, s, H + STAIRS.handrail, s), f.box(lx, run, s, STAIRS.handrail, s));
    }
    if (obj.cheeks) {
      const r = STAIRS.cheekRise;
      for (const side of [1, -1]) {
        const a = side * w / 2, b = side * (w / 2 + STAIRS.cheek);
        shapes.push(f.ramp([[a, H + r, 0], [b, H + r, 0], [b, r, run], [a, r, run]], Surface.SLABS));
      }
    }
    return shapes;
  },
  bank(obj, f) {
    const run = bankRun(obj), w = obj.w;
    return [f.ramp([[-w / 2, 0, -run / 2], [w / 2, 0, -run / 2], [w / 2, obj.h, run / 2], [-w / 2, obj.h, run / 2]],
                   obj.surface ?? Surface.ASPHALT)];
  },
  planter(obj, f) {
    const h = obj.h ?? PLANTER.h;
    if (!obj.round) return [f.box(0, 0, obj.w ?? PLANTER.w, h, obj.len)];
    // Koło jako suma obróconych prostokątów wpisanych w okrąg.
    const k = PLANTER.roundBoxes, r = PLANTER.roundR, half = Math.PI / (2 * k);
    const shapes = [];
    for (let i = 0; i < k; i++) shapes.push(f.box(0, 0, 2 * r * Math.sin(half), h, 2 * r * Math.cos(half), i * Math.PI / k));
    return shapes;
  },
  // Płaskie dno miniramp nie ma kształtu (nawierzchnię daje pad spotu); rura copingu nie ma bryły.
  miniramp(obj, f) {
    if (obj.r > 0) return pipeShapes(obj, f);  // [rampy]
    const { run } = arcGeom(obj.h), foot = obj.flat / 2;
    const shapes = [...arcFacets(f, obj.w, obj.h, -foot, -1), ...arcFacets(f, obj.w, obj.h, foot, 1)];
    for (const dir of [-1, 1]) shapes.push(f.box(0, dir * (foot + run + obj.deck / 2), obj.w, obj.h, obj.deck));
    return shapes;
  },
  quarter(obj, f) {
    const { run } = arcGeom(obj.h), foot = quarterFoot(obj);
    return [...arcFacets(f, obj.w, obj.h, foot, 1), f.box(0, foot + run + obj.deck / 2, obj.w, obj.h, obj.deck)];
  },
  kicker(obj, f) {
    const w = obj.w, l = obj.len / 2;
    return [f.ramp([[-w / 2, 0, -l], [w / 2, 0, -l], [w / 2, obj.h, l], [-w / 2, obj.h, l]], Surface.OSB)];
  },
  funbox(obj, f) {
    const w = obj.w, h = obj.h, t = obj.top / 2, run = funboxRun(obj), s = funboxSide(obj), ww = FUNBOX.wall;
    return [
      f.ramp([[-w / 2, 0, -t - run], [w / 2, 0, -t - run], [w / 2, h, -t], [-w / 2, h, -t]], Surface.OSB),
      f.ramp([[-w / 2, h, t], [w / 2, h, t], [w / 2, 0, t + run], [-w / 2, 0, t + run]], Surface.OSB),
      f.box(-s * ww / 2, 0, w - ww, h, obj.top),                       // blat bez pasa murka
      f.box(s * (w / 2 - ww / 2), 0, ww, h + obj.ledgeH, obj.top),     // murek
    ];
  },
  // Podjazd: pochylnia do jazdy (od y = 0 przy z = −len/2 do h przy z = +len/2) i murek wzdłuż jednego boku.
  ramp(obj, f) {
    const s = obj.side < 0 ? -1 : 1, t = obj.len / 2, w = obj.w / 2, wh = obj.wall ?? RAMP.wall;
    const a = s * w, b = s * (w + RAMP.wallW);
    return [
      f.ramp([[-w, 0, -t], [w, 0, -t], [w, obj.h, t], [-w, obj.h, t]], obj.surface ?? Surface.SLABS),
      f.ramp([[Math.min(a, b), wh, -t], [Math.max(a, b), wh, -t], [Math.max(a, b), obj.h + wh, t], [Math.min(a, b), obj.h + wh, t]], Surface.SLABS),
    ];
  },
  // Trybuna: wierzch każdego stopnia to pozioma płyta do jazdy (ściany do ziemi), krzesełka i płot to bryły.
  terrace(obj, f) {
    const t = obj.len / 2, out = [];
    for (let i = 0; i < obj.n; i++) {
      const x0 = i * obj.tread, x1 = x0 + obj.tread, y = (i + 1) * obj.rise;
      out.push(f.ramp([[x0, y, -t], [x1, y, -t], [x1, y, t], [x0, y, t]], Surface.SLABS));
      if (obj.seats) {
        const [a, b] = TERRACE.seatX;
        out.push(f.box(x0 + (a + b) / 2, 0, b - a, y + TERRACE.seatH + TERRACE.backH, Math.max(0.2, obj.len - 0.4)));
      }
    }
    if (obj.fence > 0) out.push(f.box(obj.n * obj.tread + TERRACE.fenceT / 2, 0, TERRACE.fenceT, obj.n * obj.rise + obj.fence, obj.len));
    return out;
  },
  bench90(obj, f) {
    const B = BENCH90, len = obj.len ?? B.len, in1 = len - 2 * B.end;
    const sx = (B.seatX[0] + B.seatX[1]) / 2, ex = (B.endX[0] + B.endX[1]) / 2;
    return [
      f.box(sx, 0, B.seatX[1] - B.seatX[0], B.seat, in1),
      f.box(B.backX, 0, B.backThick, B.back, in1),
      f.box(ex, -(len - B.end) / 2, B.endX[1] - B.endX[0], B.endH, B.end),
      f.box(ex, (len - B.end) / 2, B.endX[1] - B.endX[0], B.endH, B.end),
    ];
  },
  picnic(obj, f) {
    const { len, topW, topH, seatW, seatH, seatOff } = PICNIC;
    return [f.box(0, 0, topW, topH, len), f.box(seatOff, 0, seatW, seatH, len), f.box(-seatOff, 0, seatW, seatH, len)];
  },
  fence(obj) {
    const p = obj.pts, out = [];
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], L = Math.hypot(dx, dz);
      if (L < EPS) continue;
      // obj.ys: wysokość podłoża w każdym punkcie (teren): przęsło pochylone, sięga dn poniżej
      const ya = obj.ys ? obj.ys[i / 2] : obj.y, yb = obj.ys ? obj.ys[i / 2 + 1] : obj.y, dn = obj.dn || 0;
      const b = { kind: 'box', cx: (p[i] + p[i + 2]) / 2, cy: (ya + yb) / 2 + (obj.h - dn) / 2, cz: (p[i + 1] + p[i + 3]) / 2,
                  sx: FENCE.thick, sy: obj.h + dn, sz: L, rot: Math.atan2(dx, dz) };
      if (ya !== yb) { b.ax = 0; b.az = (yb - ya) / L; }
      out.push(b);
    }
    return out;
  },
  // Słupy w rogach i co najwyżej co CANOPY.maxGap wzdłuż dłuższych boków; dach bez kolizji.
  canopy(obj, f) {
    const s = CANOPY.post, alongZ = obj.len >= obj.w;
    const long = (alongZ ? obj.len : obj.w) - s, short = (alongZ ? obj.w : obj.len) - s;
    const n = Math.max(1, Math.ceil(long / CANOPY.maxGap - EPS));
    const out = [];
    for (const side of [-1, 1]) {
      for (let i = 0; i <= n; i++) {
        const a = -long / 2 + long * i / n, b = side * short / 2;
        out.push(alongZ ? f.box(b, a, s, obj.h, s) : f.box(a, b, s, obj.h, s));
      }
    }
    return out;
  },
  chimney: (obj, f) => [f.box(0, 0, 2 * obj.r, obj.h, 2 * obj.r)],
  // obj.y: wierzch płyty w środku, obj.sl[1]: spadek wzdłuż osi, obj.base: spód płyty; nawierzchnia z obj.surf
  // (raster pod pomostem to woda, więc wierzch niesie własną nawierzchnię jak pochylnia)
  bridge(obj, f) {
    const L = obj.len / 2, W = obj.w / 2, out = [];
    out.push(f.ramp([[-W, 0, -L], [W, 0, -L], [W, 0, L], [-W, 0, L]], obj.surf ?? Surface.SLABS));
    const walk = bridgeWalk(obj);
    if (walk > 0) for (const sd of [-1, 1]) {
      const a = sd * (W - walk), b = sd * W, k = BRIDGE.kerb;
      out.push(f.ramp([[Math.min(a, b), k, -L], [Math.max(a, b), k, -L], [Math.max(a, b), k, L], [Math.min(a, b), k, L]], Surface.SLABS));
    }
    if (obj.kind !== 'rail') {
      const top = walk > 0 ? BRIDGE.kerb : 0;
      for (const sd of [-1, 1]) { const b = f.box(sd * (W - BRIDGE.railIn), 0, BRIDGE.railWall, BRIDGE.rail + top, obj.len); out.push(b); }
    }
    return out;
  },
};
// Szerokość chodnika z każdej strony jezdni mostu drogowego (0: bez chodników).
export const bridgeWalk = (obj) => (obj.kind === 'road' && obj.road > 0 && obj.w / 2 - obj.road >= BRIDGE.walkMin ? obj.w / 2 - obj.road : 0);

export function grindEdgesFor(obj) {
  const fill = EDGES[obj.cls];
  if (!fill || SCENERY.includes(obj.cls)) return [];
  const E = makeEdges(obj);
  fill(obj, frame(obj), E);
  return E.edges;
}

export function collisionShapesFor(obj) {
  const make = SHAPES[obj.cls];
  return make ? make(obj, frame(obj)) : [];
}

// Pierścienie krawężników → odcinki `curb` z pominięciem przedziałów `drops`.
// terrain (terrain.js): na terenie polilinia dostaje punkty podziału krawędzi bloku i wysokości `ys`
// wierzchu krawężnika, dokładnie na krawędzi wierzchu bloku.
export function kerbObjects(ground, terrain = null) {
  const h = ground.kerbH ?? CURB.h;
  const out = [];
  const hilly = terrain && !terrain.flat;
  for (const kerb of ground.kerbs) {
    const ring = kerb.pts, n = ring.length / 2;
    if (n < 2) continue;
    const cum = ringCumLen(ring);
    const L = cum[n];
    if (!(L > EPS)) continue;

    for (const [s, e, closed] of keptRanges(kerb.drops || [], L)) {
      if (e - s < MIN_EDGE - EPS) continue;
      const mid = arcPoint(ring, cum, (s + e) / 2);
      const o = { id: `kerb${kerb.id}/${out.length}`, cls: 'curb', p: mid, y: 0, rot: 0, src: 'osm', h, closed };
      if (hilly) {
        const line = kerbTopLine(ring, cum, s, e, terrain, h);
        if (closed) { line.pts.length -= 2; line.ys.length -= 1; }
        o.pts = line.pts; o.ys = line.ys;
      } else o.pts = closed ? ring.slice() : arcPolyline(ring, cum, s, e);
      out.push(o);
    }
  }
  return out;
}

export function ringCumLen(ring) {
  const n = ring.length / 2, cum = [0];
  for (let i = 0; i < n; i++) {
    const a = i * 2, b = ((i + 1) % n) * 2;
    cum.push(cum[i] + Math.hypot(ring[b] - ring[a], ring[b + 1] - ring[a + 1]));
  }
  return cum;
}

// Górna krawędź krawężnika na łuku pierścienia od s do e (e ≤ s + L): { pts: [x, z, …], ys: [y, …] }.
// Punkty: początek, wierzchołki pierścienia i punkty podziału jego boków (terrain.cuts) po drodze, koniec.
// Wysokość = teren + h w wierzchołkach i punktach podziału, liniowo między nimi (jak krawędź wierzchu bloku).
export function kerbTopLine(ring, cum, s, e, terrain, h) {
  const n = ring.length / 2, L = cum[n], pts = [], ys = [];
  const push = (x, z, y) => {
    const k = pts.length;
    if (k && Math.abs(pts[k - 2] - x) < 1e-9 && Math.abs(pts[k - 1] - z) < 1e-9) return;
    pts.push(x, z); ys.push(y);
  };
  for (let lap = 0; lap <= 1; lap++) {
    for (let i = 0; i < n; i++) {
      const a0 = cum[i] + lap * L, a1 = cum[i + 1] + lap * L, len = a1 - a0;
      const lo = Math.max(s, a0), hi = Math.min(e, a1);
      if (!(len > EPS) || hi - lo <= EPS) continue;
      const j = (i + 1) % n, ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
      const ts = [0, ...terrain.cuts(ax, az, bx, bz), 1];
      const yAt = terrain.vertexY || terrain.heightAt;      // wierzchołki siatki podłoża (z poprawkami drzazg)
      const hs = ts.map((t) => yAt(ax + (bx - ax) * t, az + (bz - az) * t) + h);
      const t0 = (lo - a0) / len, t1 = (hi - a0) / len;
      const at = (t) => {
        let k = 0;
        while (k < ts.length - 2 && ts[k + 1] < t) k++;
        const f = (t - ts[k]) / (ts[k + 1] - ts[k]);
        return hs[k] + (hs[k + 1] - hs[k]) * Math.min(1, Math.max(0, f));
      };
      push(ax + (bx - ax) * t0, az + (bz - az) * t0, at(t0));
      for (let k = 0; k < ts.length; k++) if (ts[k] > t0 + 1e-9 && ts[k] < t1 - 1e-9) push(ax + (bx - ax) * ts[k], az + (bz - az) * ts[k], hs[k]);
      push(ax + (bx - ax) * t1, az + (bz - az) * t1, at(t1));
    }
  }
  return { pts, ys };
}

// Dopełnienie `drops` na pierścieniu długości L: [[s, e, closed]], e może przekraczać L (zawinięcie przez 0).
function keptRanges(drops, L) {
  const iv = [];
  for (const [a0, b0] of drops) {
    const a = Math.min(Math.max(a0, 0), L), b = Math.min(Math.max(b0, 0), L);
    if (a <= b) iv.push([a, b]);
    else iv.push([a, L], [0, b]);                     // zawija się przez 0
  }
  if (!iv.length) return [[0, L, true]];
  iv.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const [a, b] of iv) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1] + EPS) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  const kept = [];
  for (let i = 0; i < merged.length; i++) {
    const s = merged[i][1], e = i + 1 < merged.length ? merged[i + 1][0] : L + merged[0][0];
    if (e - s > EPS) kept.push([s, e, false]);
  }
  return kept;
}

function arcPoint(ring, cum, s) {
  const n = ring.length / 2, L = cum[n];
  s = ((s % L) + L) % L;
  let i = 0;
  while (i < n - 1 && cum[i + 1] <= s) i++;
  const a = i * 2, b = ((i + 1) % n) * 2, seg = cum[i + 1] - cum[i];
  const t = seg > EPS ? (s - cum[i]) / seg : 0;
  return [ring[a] + (ring[b] - ring[a]) * t, ring[a + 1] + (ring[b + 1] - ring[a + 1]) * t];
}

// Polilinia [x0,z0,…] po łuku od s do e (e ≤ s + L), z wierzchołkami pierścienia po drodze.
function arcPolyline(ring, cum, s, e) {
  const n = ring.length / 2, L = cum[n];
  const pts = [...arcPoint(ring, cum, s)];
  for (let lap = 0; lap <= 1; lap++) {
    for (let i = 0; i < n; i++) {
      const v = cum[i] + lap * L;
      if (v > s + EPS && v < e - EPS) pts.push(ring[i * 2], ring[i * 2 + 1]);
    }
  }
  pts.push(...arcPoint(ring, cum, e));
  return pts;
}
