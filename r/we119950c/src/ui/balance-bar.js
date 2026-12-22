// Duży pasek balansu: układ na ekranie. Czysta logika bez DOM — te same liczby czyta HUD i test układu.
// Manual: pionowy pas na wysokość ekranu, grind: poziomy na szerokość. Pas jest przezroczysty i nie łapie dotyku,
// ale nie może nachodzić na minimapę, ikony u góry, ikonę czatu, linię trików ani przyciski dotykowe: tam jest przycinany.
import { computeTouchLayout } from '../input/touch.js';
import { computeMinimapLayout } from './minimap-draw.js';

export const BIG = {
  thick: 14,         // px, grubość pasa
  over: 11,          // px, o ile znacznik wystaje poza pas z każdej strony
  mark: 10,          // px, grubość znacznika
  pad: 8,            // px od bezpiecznej krawędzi ekranu
  gap: 8,            // px odstępu od innych elementów
  edge: 6,           // px od bezpiecznej lewej krawędzi do pasa przy samej krawędzi
  // kandydaci położenia jako ułamek bezpiecznej szerokości (pionowy) i wysokości (poziomy), w kolejności
  // pierwszeństwa: tercja, potem jej okolice; wygrywa najdłuższy wolny odcinek, przy remisie wcześniejszy
  vAt: [1 / 3, 0.30, 0.28, 0.26, 0.36, 0.40],
  hAt: [1 / 3, 0.30, 0.36, 0.27, 0.40],
  minLen: 200,       // px: krótszy pas nie jest „dużym” — HUD pokazuje wtedy mały wskaźnik
  linePortraitCut: 100,  // px: z dużym paskiem linia trików na pionowym ekranie dotykowym jest o tyle węższa niż ekran
};

// Prostokąty elementów, których pas nie może zasłonić (px; liczby jak w styles.css i układach z kodu).
const LINE = { bottom: 28, h: 25, wide: 0.88, touchCut: 460, touchLift: 278 };
const TRICK = { bottom: 62, h: 19, w: 200 };     // nazwa triku nad linią: krótkie nazwy, 15 px
const HINT = { bottom: 96, h: 27, w: 260 };      // podpowiedź „E: przenieś ławkę” (bez dotyku)
// ikona czatu (gra razem, ekran dotykowy): koło 40 px pod minimapą przy lewej krawędzi (styles.css: .mp-chat)
const CHAT = { left: 14, size: 40, top: 172, topSmall: 136, topNarrow: 192, smallBelow: 600, narrowBelow: 354 };

export function balanceObstacles({ w, h, inset = {}, touch = false }) {
  const l = inset.left || 0, r = inset.right || 0, b = inset.bottom || 0;
  const out = [];
  const m = computeMinimapLayout({ w, h, inset });
  out.push({ name: 'minimap', x0: m.x, y0: m.y, x1: m.x + 2 * m.r, y1: m.y + 2 * m.r });
  const portrait = w / h <= 1;
  const lift = touch && portrait ? LINE.touchLift : 0;
  const centred = (name, bw, s) => ({ name, x0: w / 2 - bw / 2, x1: w / 2 + bw / 2, y0: h - b - s.bottom - lift - s.h, y1: h - b - s.bottom - lift });
  // linia trików: na poziomym ekranie dotykowym między gałką a przyciskami; na pionowym dotykowym z dużym paskiem
  // węższa (reguła body.bal-big w styles.css), żeby pas przy lewej krawędzi miał miejsce
  const lineW = !touch ? LINE.wide * w : portrait ? Math.min(LINE.wide * w, w - BIG.linePortraitCut) : Math.max(0, w - LINE.touchCut - l - r);
  out.push(centred('line', lineW, LINE));
  out.push(centred('trick', TRICK.w, TRICK));
  if (!touch) out.push(centred('hint', HINT.w, HINT));
  if (touch) {
    const t = computeTouchLayout({ w, h, inset });
    const box = (name, c) => ({ name, x0: c.cx - c.r, y0: c.cy - c.r, x1: c.cx + c.r, y1: c.cy + c.r });
    for (const [name, c] of Object.entries(t.buttons)) out.push(box(name, c));
    out.push(box('stick', t.stick));
    const cy = (inset.top || 0) + (w < CHAT.narrowBelow ? CHAT.topNarrow : w < CHAT.smallBelow || h < CHAT.smallBelow ? CHAT.topSmall : CHAT.top);
    out.push({ name: 'chat', x0: l + CHAT.left, y0: cy, x1: l + CHAT.left + CHAT.size, y1: cy + CHAT.size });
  }
  return out;
}

// Najdłuższy wolny odcinek [lo, hi] wzdłuż pasa: przeszkody, które pas (razem z wystającym znacznikiem i odstępem)
// przecina w poprzek, wycinają swój zakres. Przy remisie odcinek bliżej początku.
function freeSpan(lo, hi, cuts) {
  const sorted = cuts.filter(([a, b]) => b > lo && a < hi).sort((p, q) => p[0] - q[0]);
  let best = [lo, lo], at = lo;
  for (const [a, b] of sorted) {
    if (a - at > best[1] - best[0]) best = [at, a];
    at = Math.max(at, b);
  }
  if (hi - at > best[1] - best[0]) best = [at, hi];
  return best;
}

// Układ dużego paska: v (manual) i h (grind) jako { x, y, w, h } w px ekranu; null, gdy wolny odcinek jest
// krótszy niż BIG.minLen. Pionowy: lewa tercja albo jej okolice (BIG.vAt), na końcu sama lewa krawędź — prawa
// strona zostaje dla przycisków. Poziomy: górna tercja albo jej okolice (BIG.hAt).
export function computeBalanceBars({ w, h, inset = {}, touch = false }) {
  const l = inset.left || 0, r = inset.right || 0, t = inset.top || 0, b = inset.bottom || 0;
  const obs = balanceObstacles({ w, h, inset, touch });
  const reach = BIG.over + BIG.gap;              // margines w poprzek pasa: znacznik + odstęp
  const W = w - l - r, H = h - t - b;
  const centre = (from, size, k) => Math.round(from + size * k - BIG.thick / 2);

  let v = null;
  for (const x0 of [...BIG.vAt.map(k => centre(l, W, k)), l + BIG.edge + BIG.over]) {
    const cuts = obs.filter(o => o.x1 > x0 - reach && o.x0 < x0 + BIG.thick + reach).map(o => [o.y0 - BIG.gap, o.y1 + BIG.gap]);
    const [y0, y1] = freeSpan(t + BIG.pad, h - b - BIG.pad, cuts);
    if (!v || y1 - y0 > v.h) v = { x: x0, y: Math.ceil(y0), w: BIG.thick, h: Math.floor(y1) - Math.ceil(y0) };
  }
  let hBar = null;
  for (const y0 of BIG.hAt.map(k => centre(t, H, k))) {
    const cuts = obs.filter(o => o.y1 > y0 - reach && o.y0 < y0 + BIG.thick + reach).map(o => [o.x0 - BIG.gap, o.x1 + BIG.gap]);
    const [x0, x1] = freeSpan(l + BIG.pad, w - r - BIG.pad, cuts);
    if (!hBar || x1 - x0 > hBar.w) hBar = { x: Math.ceil(x0), y: y0, w: Math.floor(x1) - Math.ceil(x0), h: BIG.thick };
  }
  return { v: v.h >= BIG.minLen ? v : null, h: hBar.w >= BIG.minLen ? hBar : null };
}
