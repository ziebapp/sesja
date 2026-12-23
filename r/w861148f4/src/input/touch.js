// Dotyk → Raw. Czysta logika bez API przeglądarki: mapper dostaje współrzędne palców
// (px, ekran: x w prawo, y w dół) i pisze do Raw w apply(). Układ liczy computeTouchLayout.

export const TOUCH = {
  stickR: 60,        // px, promień gałki
  button: 82,        // px, średnica przycisku triku (Skok, Grab, Grind); ~14% więcej niż dawne 72, w miejscu po przycisku obrotu
  buttonMin: 72,     // px, najmniejsza średnica na bardzo niskim ekranie
  gap: 12,           // px, odstęp sąsiednich przycisków triku
  icon: 44,          // px, ikony u góry
  iconGap: 8,
  carry: 56,         // px, przycisk carry (przenoszenie ławek) nad rombem (na niskim ekranie: po lewej)
  margin: 16,        // px od bezpiecznej krawędzi
  bottom: 28,        // px pod rombem: pas na podpis OSM
  barPad: 10,        // px nad i pod ikonami górnego pasa
  leaveSlop: 1.15,   // palec puszcza przycisk dopiero po wyjściu poza r·leaveSlop
  flick: 22,         // px: przesunięcie palca na przycisku Skok, od którego puszczenie daje flipa w tym kierunku
};

const AXIS_ACTION = 0.5;    // push przy axisY > 0,5, brake przy axisY < −0,5
const HELD = ['jump', 'grab', 'grind'];
const BUTTONS = ['jump', 'grab', 'grind', 'marker', 'recall', 'music', 'menu', 'carry'];
const SECTORS = ['R', 'UR', 'U', 'UL', 'L', 'DL', 'D', 'DR'];   // co 45° od osi x przeciwnie do zegara

// Kierunek flipa z przesunięcia palca (px, ekran: y w dół): 8 sektorów po 45°, poniżej TOUCH.flick → 'C'.
export function flickDir(dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < TOUCH.flick) return 'C';
  const a = Math.atan2(-dy, dx);
  return SECTORS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}

// Układ dla ekranu w × h z bezpiecznymi wcięciami (env(safe-area-inset-*)).
// Trzy przyciski triku w układzie rombu bez lewego rogu: dół Skok, prawo Grab, góra Grind. Osobnego przycisku
// obrotu nie ma — w powietrzu obraca gałka (lewo / prawo). Średnica TOUCH.button; na bardzo niskim ekranie
// (telefon poziomo z paskiem przeglądarki) maleje co 1 px, najwyżej do TOUCH.buttonMin, aż Grind zmieści się
// pod ikonami u góry.
export function computeTouchLayout({ w, h, inset = {} }) {
  const t = inset.top || 0, r = inset.right || 0, b = inset.bottom || 0, l = inset.left || 0;
  const btn = (x, y, rad) => ({ cx: x, cy: y, r: rad });
  const iconR = TOUCH.icon / 2, iconY = t + TOUCH.barPad + iconR;
  const iconX = i => w - r - TOUCH.margin - iconR - i * (TOUCH.icon + TOUCH.iconGap);
  const bar = t + TOUCH.barPad * 2 + TOUCH.icon;
  const icons = {
    menu: btn(iconX(0), iconY, iconR), music: btn(iconX(1), iconY, iconR),
    recall: btn(iconX(2), iconY, iconR), marker: btn(iconX(3), iconY, iconR),
  };
  const gapOf = (A, B) => Math.hypot(A.cx - B.cx, A.cy - B.cy) - A.r - B.r;
  let size = TOUCH.button, R, off, cx, cy, grind;
  for (;;) {
    R = size / 2; off = (size + TOUCH.gap) / Math.SQRT2;
    cx = w - r - TOUCH.margin - off - R;
    cy = h - b - TOUCH.bottom - off - R;
    grind = btn(cx, cy - off, R);
    if (size <= TOUCH.buttonMin || Object.values(icons).every(c => gapOf(grind, c) >= TOUCH.iconGap)) break;
    size -= 1;
  }
  // carry nad przyciskami; na niskim ekranie wszedłby pod ikony u góry, więc wtedy stoi w wolnym lewym rogu rombu
  // (dawne miejsce przycisku obrotu), na wysokości chwytu
  const carryR = TOUCH.carry / 2;
  const above = cy - off - R - TOUCH.gap - carryR;
  const carry = above - carryR >= bar ? btn(cx, above, carryR) : btn(cx - off, cy, carryR);
  return {
    stick: {
      cx: l + TOUCH.margin + TOUCH.stickR + 20, cy, r: TOUCH.stickR,
      zone: [l, bar, w / 2, h - b],
    },
    buttons: {
      jump: btn(cx, cy + off, R),
      grab: btn(cx + off, cy, R), grind,
      ...icons,
      carry,
    },
    carry,                                     // ten sam obiekt co buttons.carry
  };
}

const inside = (c, x, y, k = 1) => Math.hypot(x - c.cx, y - c.cy) <= c.r * k;

// layout czytany przy każdym zdarzeniu: można go aktualizować w miejscu (obrót ekranu).
export function createTouchMapper(layout) {
  // id → { kind:'stick', ox, oy, x, y } | { kind:'button', name, ox, oy, x, y }
  const pointers = new Map();
  const pending = { down: new Set(), up: new Set(), flick: null };
  let axisX = 0, axisY = 0;
  let carryVisible = false, carryDown = false;   // niewidoczny przycisk carry nie przechwytuje dotknięć
  const hidden = new Set();                      // przyciski schowane na czas trybu (pump foil: Grab, Grind) też nie

  const holders = name => {
    let n = 0;
    for (const p of pointers.values()) if (p.kind === 'button' && p.name === name) n++;
    return n;
  };

  function updateStick() {
    axisX = 0; axisY = 0;
    for (const p of pointers.values()) {
      if (p.kind !== 'stick') continue;
      const R = layout.stick.r;
      let dx = (p.x - p.ox) / R, dy = (p.oy - p.y) / R;      // w górę = +axisY
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      axisX = dx + 0; axisY = dy + 0;
    }
  }

  function release(id, cancelled = false) {
    const p = pointers.get(id);
    if (!p) return;
    pointers.delete(id);
    if (p.kind === 'stick') updateStick();
    else if (HELD.includes(p.name) && holders(p.name) === 0) {
      pending.up.add(p.name);
      // Skok działa jak gałka: przesunięcie palca od miejsca wciśnięcia wybiera flipa przy puszczeniu
      if (p.name === 'jump') pending.flick = cancelled ? 'C' : flickDir(p.x - p.ox, p.y - p.oy);
    }
  }

  function hitButton(x, y) {
    for (const name of BUTTONS) {
      if ((name === 'carry' && !carryVisible) || hidden.has(name)) continue;
      const c = layout.buttons[name];
      if (c && inside(c, x, y)) return name;
    }
    return null;
  }

  function inZone(x, y) {
    const s = layout.stick;
    if (s.zone) {
      const [x0, y0, x1, y1] = s.zone;
      return x >= x0 && x < x1 && y >= y0 && y <= y1;
    }
    return inside(s, x, y);
  }

  return {
    down(id, x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      release(id);
      const name = hitButton(x, y);
      if (name === 'carry') {
        if (holders(name) === 0) carryDown = true;
        pointers.set(id, { kind: 'button', name });
        return;
      }
      if (name) {
        if (!HELD.includes(name) || holders(name) === 0) pending.down.add(name);
        pointers.set(id, { kind: 'button', name, ox: x, oy: y, x, y });
        return;
      }
      if (!inZone(x, y)) return;
      for (const [other, p] of pointers) if (p.kind === 'stick') pointers.delete(other);  // jedna gałka
      const s = layout.stick;
      const [ox, oy] = s.zone ? [x, y] : [s.cx, s.cy];
      pointers.set(id, { kind: 'stick', ox, oy, x, y });
      updateStick();
    },
    move(id, x, y) {
      const p = pointers.get(id);
      if (!p || !Number.isFinite(x) || !Number.isFinite(y)) return;
      if (p.kind === 'stick') { p.x = x; p.y = y; updateStick(); return; }
      p.x = x; p.y = y;
      if (p.name === 'jump') return;           // palec na Skoku może odjechać: to gałka flipa
      const c = layout.buttons[p.name];
      if (!c || !inside(c, x, y, TOUCH.leaveSlop)) release(id);
    },
    up(id) { release(id); },
    cancel(id) { release(id, true); },
    cancelAll() { for (const id of [...pointers.keys()]) release(id, true); },
    // przycisk carry widoczny tylko przy ławce w zasięgu albo podczas niesienia
    setCarryVisible(visible) {
      carryVisible = !!visible;
      if (carryVisible) return;
      for (const [id, p] of [...pointers]) if (p.kind === 'button' && p.name === 'carry') release(id);
    },
    isCarryVisible: () => carryVisible,
    // przyciski schowane (np. Grab i Grind na pump foilu): nie łapią dotknięć, trzymane są puszczane
    setHidden(names) {
      hidden.clear();
      for (const n of names || []) if (BUTTONS.includes(n)) hidden.add(n);
      for (const [id, p] of [...pointers]) if (p.kind === 'button' && hidden.has(p.name)) release(id, true);
    },
    isHidden: name => hidden.has(name),
    // do rysowania: środek i wychylenie gałki, przyciski trzymane palcem,
    // flick: palec na Skoku { ox, oy, dx, dy, dir }
    view() {
      let stick = null, flick = null;
      const held = new Set();
      for (const p of pointers.values()) {
        if (p.kind === 'stick') stick = { ox: p.ox, oy: p.oy, ax: axisX, ay: axisY };
        else {
          held.add(p.name);
          if (p.name === 'jump') flick = { ox: p.ox, oy: p.oy, dx: p.x - p.ox, dy: p.y - p.oy, dir: flickDir(p.x - p.ox, p.y - p.oy) };
        }
      }
      return { stick, held, flick };
    },
    apply(raw) {
      raw.axisX = axisX; raw.axisY = axisY;
      raw.push = axisY > AXIS_ACTION ? 1 : 0;
      raw.brake = axisY < -AXIS_ACTION ? 1 : 0;
      raw.spin = 0;                            // dotyk nie ma osobnego obrotu: w locie obraca gałka (axisX → steer)
      raw.stickSpin = true;                    // …więc przycisk triku nie blokuje jej obrotu na rowerze (ride-air)
      if (pending.flick !== null) { raw.jumpFlick = pending.flick; pending.flick = null; }
      for (const n of pending.down) raw.down[n] = true;
      if (carryDown) raw.carryDown = true;
      carryDown = false;
      for (const n of pending.up) raw.up[n] = true;
      for (const n of HELD) raw.held[n] = holders(n) > 0;
      pending.down.clear(); pending.up.clear();
    },
  };
}
