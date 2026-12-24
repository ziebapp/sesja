// [znajdź] Szukanie ekipy na mapie i w widoku 3D: czyste przeliczenia, bez DOM i bez three.js.
// Kropki graczy na minimapie (przycięcie do obwodu), podpis nad riderem, strzałki przy krawędzi ekranu
// (wybór, kolejność, położenie poza przyciskami), lista „Ekipa” na dużej mapie i notka o wejściu gracza.
// Gracz (kropka z net/remotes.js): { slot, x, y, z, color, hoodie, name, vehicle, away, tag, front, sx, sy, cx, cy, cz }.

export const FIND = Object.freeze({
  tagFar: 40,        // m od kamery: dalej podpis nad riderem zastępuje strzałka z odległością
  tagConst: 25,      // m: od tej odległości podpis ma stały rozmiar na ekranie (bliżej jest większy)
  tagGrow: 1.35,     // największe powiększenie podpisu z bliska
  tagNear: 3,        // m: bliżej podpis blednie, żeby nie zasłaniał ridera
  tagNearMin: 1,     // m: tu ma już tylko tagNearAlpha
  tagNearAlpha: 0.25,
  arrows: 4,         // najwięcej strzałek naraz (najbliżsi gracze)
  edge: 10,          // px od bezpiecznej krawędzi ekranu do strzałki
  chipH: 26,         // px, wysokość strzałki z podpisem
  chipPad: 34,       // px: grot i odstępy; reszta szerokości to tekst
  chipChar: 8,       // px na znak (13 px, pogrubione; z zapasem)
  gap: 6,            // px odstępu od przycisków i od innych strzałek
  lift: 20,          // px: strzałka gracza widocznego w kadrze stoi tyle nad nim
  nameMax: 14,       // znaków nazwy na strzałce i na mapie
  noteWait: 3000,    // ms: tyle notka o wejściu czeka na pierwsze położenie gracza
  hit: 22,           // px: promień trafienia kropki gracza na dużej mapie
});

const BAD = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff9-\ufffc]/g;

// Nazwa gracza do podpisów: bez znaków sterujących i odwracających kierunek pisma, jeden wiersz, najwyżej max znaków.
// Wszystko, co nie jest tekstem albo po oczyszczeniu jest puste → „Gracz”. Do strony trafia tylko przez textContent.
export function tagName(nick, max = FIND.nameMax) {
  let s = typeof nick === 'string' ? nick : '';
  s = s.replace(BAD, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return 'Gracz';
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, Math.max(1, max - 1)).join('').trim() + '…' : s;
}

// Odległość do napisów: metry bez ułamków, od kilometra „1,2 km”.
export function distText(m) {
  if (!Number.isFinite(m) || m < 0) return '';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(Math.round(m / 100) / 10).toFixed(1).replace('.', ',')} km`;
}

// Punkt (x, y) względem środka koła: w promieniu lim zostaje, dalej ląduje na obwodzie lim.
// angle: kierunek od środka (0 = w górę ekranu, rośnie zgodnie z zegarem) — tak obraca się grot strzałki.
export function clampToCircle(x, y, cx, cy, lim) {
  const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
  if (!Number.isFinite(d)) return { x: cx, y: cy, clamped: false, angle: 0 };
  const angle = d > 0 ? Math.atan2(dx, -dy) : 0;
  if (d <= lim) return { x, y, clamped: false, angle };
  return { x: cx + dx * lim / d, y: cy + dy * lim / d, clamped: true, angle };
}

// Podpis nad zdalnym riderem dla odległości od kamery: { opacity, scale }; opacity 0 = podpisu nie ma
// (dalej niż tagFar pokazuje go strzałka). Od tagConst rozmiar stały, z bliska większy; tuż przy kamerze blednie.
export function tagStyle(dist) {
  if (!Number.isFinite(dist) || dist > FIND.tagFar) return { opacity: 0, scale: 1 };
  const scale = dist >= FIND.tagConst ? 1 : Math.min(FIND.tagGrow, FIND.tagConst / Math.max(dist, 1e-3));
  let opacity = 1;
  if (dist < FIND.tagNear) {
    const k = Math.max(0, (dist - FIND.tagNearMin) / (FIND.tagNear - FIND.tagNearMin));
    opacity = FIND.tagNearAlpha + (1 - FIND.tagNearAlpha) * k;
  }
  return { opacity, scale };
}

const dist2d = (p, x, z) => Math.hypot(p.x - x, p.z - z);
const located = p => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);

// Gracze od najbliższego: [{ p, dist }]. Przy równej odległości niższe miejsce w pokoju (stała kolejność).
export function byDistance(players, x, z) {
  const out = [];
  for (const p of players || []) if (located(p)) out.push({ p, dist: dist2d(p, x, z) });
  return out.sort((a, b) => a.dist - b.dist || (a.p.slot | 0) - (b.p.slot | 0));
}

export function nearestPlayer(players, x, z) {
  const list = byDistance(players, x, z);
  return list.length ? list[0] : null;
}

// Którzy gracze dostają strzałkę: ci bez podpisu nad głową (poza kadrem albo dalej niż tagFar), najbliżsi pierwsi,
// najwyżej max. (x, z): położenie lokalnego ridera — od niego liczona jest odległość na strzałce.
export function pickArrows(players, x, z, max = FIND.arrows) {
  return byDistance(players, x, z).filter(e => !e.p.tag).slice(0, Math.max(0, max));
}

// Kierunek na ekranie (px, y w dół) do punktu w układzie kamery (x w prawo, y w górę, patrzy wzdłuż −z).
// Przed kamerą: rzut perspektywiczny; za kamerą: w bok i w dół ekranu (gracz dokładnie z tyłu → dolna krawędź).
export function screenDir(cx, cy, cz, tanY, aspect, w, h) {
  if (![cx, cy, cz].every(Number.isFinite)) return [0, 1];
  if (cz < -1e-3 && tanY > 0 && aspect > 0) {
    const dx = cx / -cz / (tanY * aspect) * w / 2, dy = -cy / -cz / tanY * h / 2;
    if (dx !== 0 || dy !== 0) return [dx, dy];
  }
  const dx = cx, dy = -cy + 0.5 * Math.max(0, cz);
  return dx === 0 && dy === 0 ? [0, 1] : [dx, dy];
}

// Punkt na brzegu prostokąta [x0, y0, x1, y1] na półprostej ze środka ekranu (ox, oy) w kierunku (dx, dy).
// Środek ekranu spoza prostokąta jest najpierw do niego dosuwany.
export function clampToRect(ox, oy, dx, dy, rect) {
  const [x0, y0, x1, y1] = rect;
  const sx = Math.min(x1, Math.max(x0, ox)), sy = Math.min(y1, Math.max(y0, oy));
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || !Number.isFinite(len)) return { x: sx, y: y1, angle: Math.PI };
  let t = Infinity;
  if (dx > 0) t = Math.min(t, (x1 - sx) / dx); else if (dx < 0) t = Math.min(t, (x0 - sx) / dx);
  if (dy > 0) t = Math.min(t, (y1 - sy) / dy); else if (dy < 0) t = Math.min(t, (y0 - sy) / dy);
  if (!Number.isFinite(t)) t = 0;
  return { x: sx + dx * t, y: sy + dy * t, angle: Math.atan2(dx, -dy) };
}

export const chipWidth = text => Math.round(FIND.chipPad + FIND.chipChar * Array.from(String(text)).length);

const overlaps = (x, y, hw, hh, o, gap) => x + hw + gap > o.x0 && x - hw - gap < o.x1 && y + hh + gap > o.y0 && y - hh - gap < o.y1;

// Rozkład strzałek na ekranie w × h. picked: wynik pickArrows; cam: { tanY, aspect };
// obstacles: prostokąty { x0, y0, x1, y1 }, których strzałka nie może zasłonić (przyciski dotykowe, gałka, minimapa,
// ikony, pasek balansu, linia trików); inset: bezpieczne wcięcia ekranu.
// Wynik: [{ slot, name, dist, text, color, hoodie, x, y, w, h, angle, onScreen }] — (x, y) to środek strzałki,
// angle obraca grot (0 = w górę). Gracz widoczny w kadrze (daleko) ma strzałkę nad sobą, grotem w dół.
export function layoutArrows(picked, { w, h, cam, obstacles = [], inset = {} }) {
  const out = [];
  if (!(w > 0) || !(h > 0)) return out;
  const l = inset.left || 0, r = inset.right || 0, t = inset.top || 0, b = inset.bottom || 0;
  const ox = w / 2, oy = h / 2;
  for (const { p, dist } of picked || []) {
    const name = tagName(p.name);
    const text = `${name} ${distText(dist)}`;
    const cw = chipWidth(text), hw = cw / 2, hh = FIND.chipH / 2;
    const rect = [l + FIND.edge + hw, t + FIND.edge + hh, w - r - FIND.edge - hw, h - b - FIND.edge - hh];
    if (rect[2] < rect[0]) rect[0] = rect[2] = w / 2;
    if (rect[3] < rect[1]) rect[1] = rect[3] = h / 2;
    const seen = !!p.front && Number.isFinite(p.sx) && Number.isFinite(p.sy) && p.sx >= 0 && p.sx <= w && p.sy >= 0 && p.sy <= h;
    let x, y, angle;
    if (seen) {
      x = Math.min(rect[2], Math.max(rect[0], p.sx));
      y = Math.min(rect[3], Math.max(rect[1], p.sy - FIND.lift));
      angle = Math.PI;
    } else {
      const [dx, dy] = screenDir(p.cx, p.cy, p.cz, cam ? cam.tanY : 0, cam ? cam.aspect : 0, w, h);
      ({ x, y, angle } = clampToRect(ox, oy, dx, dy, rect));
    }
    // z przycisków i z wcześniejszych strzałek: krokami w stronę środka ekranu (kierunek do gracza zostaje ten sam)
    const taken = [...obstacles, ...out.map(a => ({ x0: a.x - a.w / 2, y0: a.y - a.h / 2, x1: a.x + a.w / 2, y1: a.y + a.h / 2 }))];
    const hit = () => taken.some(o => overlaps(x, y, hw, hh, o, FIND.gap));
    const wantX = x, wantY = y;
    const vx = ox - x, vy = oy - y, vl = Math.hypot(vx, vy);
    let free = !hit();
    for (let s = 4; !free && s <= vl; s += 4) {
      x = wantX + vx * s / vl; y = wantY + vy * s / vl;
      free = !hit();
    }
    // na tej półprostej wszystko zajęte (mały ekran z przyciskami): wolne miejsce najbliższe temu, w którym miała stać
    if (!free) {
      let bd = Infinity, bx = 0, by = 0;
      for (let gy = rect[1]; gy <= rect[3]; gy += 8) {
        for (let gx = rect[0]; gx <= rect[2]; gx += 8) {
          const d = Math.hypot(gx - wantX, gy - wantY);
          if (d >= bd) continue;
          x = gx; y = gy;
          if (!hit()) { bd = d; bx = gx; by = gy; }
        }
      }
      if (bd < Infinity) { x = bx; y = by; free = true; }
    }
    if (!free) continue;          // nie ma gdzie jej postawić: gracza i tak pokazuje minimapa
    out.push({ slot: p.slot, name, dist, text, color: p.color || '#fff8ec', hoodie: p.hoodie || p.color || '#fff8ec',
      x: Math.round(x), y: Math.round(y), w: cw, h: FIND.chipH, angle, onScreen: seen });
  }
  return out;
}

// ---- lista „Ekipa” i kropki na dużej mapie ----

// Wiersze listy od najbliższego gracza: { slot, name, dist, sub: „120 m · BMX”, color, hoodie, p }.
// vehicleText(numer sprzętu) → nazwa sprzętu albo ''.
export function crewRows(players, x, z, vehicleText = () => '') {
  return byDistance(players, x, z).map(({ p, dist }) => {
    const parts = [distText(dist), vehicleText(p.vehicle) || '', p.away ? 'nieobecny' : ''].filter(Boolean);
    return { slot: p.slot, name: tagName(p.name, 16), dist, sub: parts.join(' · '), color: p.color || '#fff8ec', hoodie: p.hoodie || p.color || '#fff8ec', p };
  });
}

// Kropka gracza pod palcem: najbliższa w promieniu radius px. toScreen(x, z) → [sx, sy].
export function hitPlayer(players, toScreen, sx, sy, radius = FIND.hit) {
  let best = null, bd = radius;
  for (const p of players || []) {
    if (!located(p)) continue;
    const [px, py] = toScreen(p.x, p.z);
    const d = Math.hypot(px - sx, py - sy);
    if (d <= bd) { bd = d; best = p; }
  }
  return best;
}

// ---- notka o wejściu gracza ----

const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];

// Strzałka kierunku do punktu oddalonego o (dx, dz) przy kierunku patrzenia heading (przód = (sin h, cos h)):
// ↑ przed nami, → po prawej (tak samo jak na minimapie obróconej zgodnie z jazdą).
export function dirArrow(dx, dz, heading = 0) {
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) return '';
  const s = Math.sin(heading), c = Math.cos(heading);
  const fwd = dx * s + dz * c, right = -dx * c + dz * s;
  const i = Math.round(Math.atan2(right, fwd) / (Math.PI / 4));
  return ARROWS[((i % 8) + 8) % 8];
}

// „nazwa dołączył(a) — 120 m ↗”; already: gracz był w pokoju przed nami („jest w pokoju”). Bez położenia sama nazwa.
export function joinText(nick, dist, arrow, already = false) {
  const head = `${tagName(nick, 16)} ${already ? 'jest w pokoju' : 'dołączył(a)'}`;
  const d = distText(dist);
  return d ? `${head} — ${d}${arrow ? ` ${arrow}` : ''}` : head;
}

// Notki o wejściu czekają na pierwsze położenie gracza (migawka przychodzi chwilę po połączeniu); po wait ms
// idą bez odległości (np. gracz z kartą w tle nie wysyła położenia).
export function createJoinNotes({ wait = FIND.noteWait } = {}) {
  const pending = new Map();        // slot → { nick, t, already }
  return {
    joined(slot, nick, t, already = false) { pending.set(slot, { nick, t, already }); },
    left(slot) { pending.delete(slot); },
    clear() { pending.clear(); },
    size: () => pending.size,
    // players: kropki graczy z tej klatki; me: { x, z, heading }. Zwraca teksty do pokazania.
    tick(t, players, me) {
      if (!pending.size) return [];
      const out = [];
      for (const [slot, n] of pending) {
        const p = (players || []).find(q => q && q.slot === slot && located(q));
        if (p && me && Number.isFinite(me.x) && Number.isFinite(me.z)) {
          const dx = p.x - me.x, dz = p.z - me.z;
          out.push(joinText(p.name || n.nick, Math.hypot(dx, dz), dirArrow(dx, dz, me.heading || 0), n.already));
        } else if (t - n.t >= wait) out.push(joinText(n.nick, NaN, '', n.already));
        else continue;
        pending.delete(slot);
      }
      return out;
    },
  };
}
