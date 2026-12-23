// Wykrywanie „momentów” wartych ujęcia i pamięć ostatnich ujęć sesji. Czysta logika.
// Moment powstaje po czystym lądowaniu, gdy:
//  (a) skok spadł o co najmniej RULES.drop albo przeleciał RULES.gap w poziomie i w linii był flip, grab albo
//      obrót ≥ 180°; albo zeskok ze schodów z takim trikiem; albo grind ≥ RULES.grindLen na poręczy schodów
//      lub krawędzi co najmniej RULES.edgeHigh nad ziemią;
//  (b) linia poszła po przeszkodzie albo nad przeszkodą z ręcznie ustawionego spotu — z dowolnym trikiem;
//  (c) gracz sam poprosił o ujęcie (ostatnie RULES.manual sekund) — także po glebie.
import { describe, edgeHeight, isHandSpot } from './obstacles.js';

export const RULES = {
  drop: 1.0, gap: 3.5, spin: 180, grindLen: 3, edgeHigh: 0.6,
  stairsDrop: 0.4,          // m: zeskok ze schodów liczy się od tylu (3 stopnie)
  pre: 1.5, post: 1.0,      // s przed wybiciem i po lądowaniu w ujęciu
  manual: 6, maxLen: 6,     // s: ujęcie na życzenie i najdłuższy wycinek
  bailCancel: 0.3,          // s: gleba tuż po lądowaniu kasuje ujęcie
  minAir: 0.12,             // s: krótszy lot bez wybicia (krawężnik) nie zaczyna sekwencji
};

const hasSpin = (deg, R) => Math.abs(deg || 0) >= R.spin - 1;

export function createDetector({ obstacles = null, rules = RULES } = {}) {
  const R = rules;
  let seq = null;          // trwająca sekwencja: lot (i grindy) od wybicia do lądowania
  let pending = null;      // moment czekający na R.post sekund po lądowaniu
  let lastFlight = null;   // ostatni zakończony lot (do ujęcia na życzenie)
  let line = null;         // { text, t } ostatnia nazwa linii z kombo
  let seen = { x: 0, y: 0, z: 0, t: -Infinity, mode: 'ground', vx: 0, vz: 0 };

  const find = (x, z, m) => (obstacles ? obstacles.find(x, z, m) : null);

  function begin(t, r, popped) {
    seq = {
      t0: t, x0: r.x, y0: r.y, z0: r.z, popped: !!popped,
      apexT: t, apexY: r.y, tricks: [], names: [], spin: 0, grinds: [], grind: null,
      objs: [], hand: false, stairs: null, px: r.x, pz: r.z,
    };
    touch(r, 1.0);
  }

  function touch(r, margin = 0.6) {
    const o = find(r.x, r.z, margin);
    if (!o || seq.objs.includes(o)) return;
    seq.objs.push(o);
    if (isHandSpot(o)) seq.hand = true;
    if (o.cls === 'stairs' && !seq.stairs) seq.stairs = o;
  }

  function closeGrind() {
    if (seq && seq.grind) { seq.grinds.push(seq.grind); seq.grind = null; }
  }

  function reasonsOf(s, drop, gap, spinDeg) {
    const trick = s.tricks.length > 0 || hasSpin(spinDeg, R) || hasSpin(s.spin, R);
    const out = [];
    if (trick && drop >= R.drop) out.push('drop');
    if (trick && gap >= R.gap) out.push('gap');
    if (trick && s.stairs && drop >= R.stairsDrop) out.push('stairs');
    if (s.grinds.some(g => g.len >= R.grindLen && (g.handrail || g.high))) out.push('grind');
    if (s.hand && (s.popped || trick || s.grinds.length > 0)) out.push('spot');
    return out;
  }

  function finish(t, r, spinDeg, clean) {
    closeGrind();
    const s = seq;
    seq = null;
    const drop = s.y0 - r.y, gap = Math.hypot(r.x - s.x0, r.z - s.z0);
    let dx = r.x - s.x0, dz = r.z - s.z0;
    if (gap < 0.3) { dx = seen.vx; dz = seen.vz; }
    const l = Math.hypot(dx, dz) || 1;
    const flight = {
      t0: s.t0, apexT: s.apexT, landT: t,
      from: { x: s.x0, y: s.y0, z: s.z0 }, to: { x: r.x, y: r.y, z: r.z }, apexY: s.apexY,
      dir: { x: dx / l, z: dz / l }, drop, gap,
    };
    lastFlight = flight;
    if (!clean) return;
    const reasons = reasonsOf(s, drop, gap, spinDeg);
    if (!reasons.length) return;
    const main = s.stairs || s.objs.find(isHandSpot) || (s.grinds[0] && s.grinds[0].obj) || s.objs[0] || null;
    const own = [...s.tricks, ...s.names];
    if (hasSpin(spinDeg, R) && !own.length) own.push(`${Math.round(Math.abs(spinDeg) / 180) * 180}`);
    const m = {
      kind: 'auto', reasons, ...flight,
      obstacle: describe(main), tricks: s.tricks.slice(),
      name: own.join(' + ') || (s.popped ? 'Ollie' : 'Zeskok'), lineT: -Infinity,
    };
    // drugi skok tej samej linii, zanim pierwsze ujęcie się domknęło: jedno ujęcie od pierwszego wybicia
    if (pending && t - pending.t0 <= R.maxLen - R.pre - R.post) {
      m.reasons = [...new Set([...pending.reasons, ...reasons])];
      m.chainT0 = pending.chainT0 ?? pending.t0;
    }
    pending = m;
  }

  return {
    get busy() { return !!seq; },
    // Zdarzenie fizyki, trików albo kombo (pop, land, bail, grindStart, grindEnd, trickDone, grindNamed,
    // manualNamed, lineUpdate). t: czas symulacji, r: stan ridera po kroku.
    event(e, t, r) {
      switch (e.type) {
        case 'pop':
          if (!seq) begin(t, r, true); else seq.popped = true;
          break;
        case 'trickDone': if (seq && e.kind === 'air') seq.tricks.push(e.name); break;
        case 'grindNamed': if (seq) seq.names.push(e.name); break;
        case 'grindStart': {
          if (!seq) begin(t, r, false);
          closeGrind();
          seq.spin = Math.max(seq.spin, Math.abs(e.spinDeg || 0));
          const o = find(r.x, r.z, 1.0);
          if (o) touch(r, 1.0);
          const handrail = e.edgeType === 'rail' && !!o && o.cls === 'stairs';
          const hgt = o ? edgeHeight(o, e.edgeType) : (Number.isFinite(r.groundY) ? r.y - r.groundY : 0);
          seq.grind = { len: 0, handrail, high: hgt >= R.edgeHigh - 1e-9, obj: o, edgeType: e.edgeType, x: r.x, y: r.y, z: r.z };
          seq.px = r.x; seq.pz = r.z;
          break;
        }
        case 'grindEnd': closeGrind(); break;
        case 'land':
          if (seq) finish(t, r, e.spinDeg, e.clean !== false);
          break;
        case 'bail':
          if (seq) finish(t, r, 0, false);
          if (pending && t - pending.landT <= R.bailCancel) pending = null;
          break;
        case 'lineUpdate':
          line = { text: e.text, t };
          if (pending && t >= pending.landT - 1e-6) { pending.name = e.text; pending.lineT = t; }
          break;
        default:
      }
    },
    // Raz na klatkę: położenie ridera (do szczytu lotu, długości grinda, przeszkód pod torem).
    sample(t, r) {
      const dt = t - seen.t;
      if (dt > 1e-6 && dt < 0.5) { seen.vx = (r.x - seen.x) / dt; seen.vz = (r.z - seen.z) / dt; }
      const air = r.mode === 'air', grind = r.mode === 'grind';
      if (!seq && air && seen.mode === 'air' && t - seen.airT >= R.minAir) begin(seen.airT, seen.air, false);
      if (air && seen.mode !== 'air') { seen.airT = t; seen.air = { x: r.x, y: r.y, z: r.z }; }
      if (seq) {
        if (air && r.y > seq.apexY) { seq.apexY = r.y; seq.apexT = t; }
        if (grind && seq.grind) seq.grind.len += Math.hypot(r.x - seq.px, r.z - seq.pz);
        seq.px = r.x; seq.pz = r.z;
        if (air || grind) touch(r);
        // lot skończył się bez zdarzenia lądowania (zjazd z krawędzi prosto na ziemię)
        else finish(t, r, 0, r.mode !== 'bail');
      }
      seen.x = r.x; seen.y = r.y; seen.z = r.z; seen.t = t; seen.mode = r.mode;
    },
    // Gotowy moment (po R.post sekund od lądowania) albo null. Wycinek: [segT0, segT1].
    poll(t) {
      if (!pending || t < pending.landT + R.post) return null;
      const m = pending;
      pending = null;
      m.segT1 = m.landT + R.post;
      m.segT0 = Math.max((m.chainT0 ?? m.t0) - R.pre, m.segT1 - R.maxLen);
      delete m.chainT0; delete m.lineT;
      return m;
    },
    // Ujęcie na życzenie: ostatnie R.manual sekund; z lotem, jeśli jakiś w nich był (także zakończony glebą).
    manual(t) {
      const segT0 = t - R.manual, f = lastFlight && lastFlight.t0 >= segT0 + 0.2 && lastFlight.landT <= t ? lastFlight : null;
      const m = f ? { ...f } : { t0: null, apexT: null, landT: null, from: null, to: null, dir: null, drop: 0, gap: 0 };
      return {
        ...m, kind: 'manual', reasons: ['manual'], obstacle: f ? describe(find((f.from.x + f.to.x) / 2, (f.from.z + f.to.z) / 2, 1.5)) : null,
        tricks: [], name: line && line.t >= segT0 ? line.text : 'Ujęcie', segT0, segT1: t,
      };
    },
    reset() { seq = null; pending = null; },
  };
}

// Pamięć ujęć sesji: najwyżej `max` ostatnich i `maxBytes` łącznie; najstarsze wypadają. Tylko w pamięci.
export const STORE = { max: 10, maxBytes: 24 * 1024 * 1024 };
export function createMomentStore({ max = STORE.max, maxBytes = STORE.maxBytes } = {}) {
  const list = [];
  let nextId = 1;
  const bytes = () => list.reduce((s, m) => s + (m.seg ? m.seg.data.byteLength : 0), 0);
  return {
    list,
    get bytes() { return bytes(); },
    add(m) {
      m.id = nextId++;
      list.push(m);
      while (list.length > max || (list.length > 1 && bytes() > maxBytes)) list.shift();
      return m;
    },
    get: id => list.find(m => m.id === id) || null,
    last: () => (list.length ? list[list.length - 1] : null),
  };
}
