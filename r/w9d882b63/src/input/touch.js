// Dotyk → Raw. Czysta logika bez API przeglądarki: mapper dostaje współrzędne palców
// (px, ekran: x w prawo, y w dół) i pisze do Raw w apply(). Układ liczy computeTouchLayout.

export const TOUCH = {
  stickR: 60,        // px, promień gałki
  button: 72,        // px, średnica przycisku rombu
  gap: 12,           // px, odstęp sąsiednich przycisków rombu
  icon: 44,          // px, ikony u góry
  iconGap: 8,
  carry: 56,         // px, przycisk carry (przenoszenie ławek) nad rombem (na niskim ekranie: po lewej)
  margin: 16,        // px od bezpiecznej krawędzi
  bottom: 28,        // px pod rombem: pas na podpis OSM
  barPad: 10,        // px nad i pod ikonami górnego pasa
  leaveSlop: 1.15,   // palec puszcza przycisk dopiero po wyjściu poza r·leaveSlop
};

const AXIS_ACTION = 0.5;    // push przy axisY > 0,5, brake przy axisY < −0,5
const HELD = ['jump', 'flip', 'grab', 'grind'];
const BUTTONS = ['jump', 'flip', 'grab', 'grind', 'marker', 'recall', 'music', 'menu', 'carry'];

// Układ dla ekranu w × h z bezpiecznymi wcięciami (env(safe-area-inset-*)).
export function computeTouchLayout({ w, h, inset = {} }) {
  const t = inset.top || 0, r = inset.right || 0, b = inset.bottom || 0, l = inset.left || 0;
  const R = TOUCH.button / 2, off = (TOUCH.button + TOUCH.gap) / Math.SQRT2;
  const cx = w - r - TOUCH.margin - off - R;
  const cy = h - b - TOUCH.bottom - off - R;
  const btn = (x, y, rad) => ({ cx: x, cy: y, r: rad });
  const iconR = TOUCH.icon / 2, iconY = t + TOUCH.barPad + iconR;
  const iconX = i => w - r - TOUCH.margin - iconR - i * (TOUCH.icon + TOUCH.iconGap);
  const bar = t + TOUCH.barPad * 2 + TOUCH.icon;
  // carry nad rombem; na niskim ekranie (telefon poziomo z paskiem przeglądarki) wszedłby pod ikony
  // u góry, więc wtedy stoi po lewej stronie rombu, na wysokości flip
  const carryR = TOUCH.carry / 2;
  const above = cy - off - R - TOUCH.gap - carryR;
  const carry = above - carryR >= bar
    ? btn(cx, above, carryR)
    : btn(cx - off - R - TOUCH.gap - carryR, cy, carryR);
  return {
    stick: {
      cx: l + TOUCH.margin + TOUCH.stickR + 20, cy, r: TOUCH.stickR,
      zone: [l, bar, w / 2, h - b],
    },
    buttons: {
      jump: btn(cx, cy + off, R), flip: btn(cx - off, cy, R),
      grab: btn(cx + off, cy, R), grind: btn(cx, cy - off, R),
      menu: btn(iconX(0), iconY, iconR), music: btn(iconX(1), iconY, iconR),
      recall: btn(iconX(2), iconY, iconR), marker: btn(iconX(3), iconY, iconR),
      carry,
    },
    carry,                                     // ten sam obiekt co buttons.carry
  };
}

const inside = (c, x, y, k = 1) => Math.hypot(x - c.cx, y - c.cy) <= c.r * k;

// layout czytany przy każdym zdarzeniu: można go aktualizować w miejscu (obrót ekranu).
export function createTouchMapper(layout) {
  const pointers = new Map();   // id → { kind:'stick', ox, oy, x, y } | { kind:'button', name }
  const pending = { down: new Set(), up: new Set() };
  let axisX = 0, axisY = 0;
  let carryVisible = false, carryDown = false;   // niewidoczny przycisk carry nie przechwytuje dotknięć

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

  function release(id) {
    const p = pointers.get(id);
    if (!p) return;
    pointers.delete(id);
    if (p.kind === 'stick') updateStick();
    else if (HELD.includes(p.name) && holders(p.name) === 0) pending.up.add(p.name);
  }

  function hitButton(x, y) {
    for (const name of BUTTONS) {
      if (name === 'carry' && !carryVisible) continue;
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
        pointers.set(id, { kind: 'button', name });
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
      const c = layout.buttons[p.name];
      if (!c || !inside(c, x, y, TOUCH.leaveSlop)) release(id);
    },
    up(id) { release(id); },
    cancel(id) { release(id); },
    cancelAll() { for (const id of [...pointers.keys()]) release(id); },
    // przycisk carry widoczny tylko przy ławce w zasięgu albo podczas niesienia
    setCarryVisible(visible) {
      carryVisible = !!visible;
      if (carryVisible) return;
      for (const [id, p] of [...pointers]) if (p.kind === 'button' && p.name === 'carry') release(id);
    },
    isCarryVisible: () => carryVisible,
    // do rysowania: środek i wychylenie gałki, przyciski trzymane palcem
    view() {
      let stick = null;
      const held = new Set();
      for (const p of pointers.values()) {
        if (p.kind === 'stick') stick = { ox: p.ox, oy: p.oy, ax: axisX, ay: axisY };
        else held.add(p.name);
      }
      return { stick, held };
    },
    apply(raw) {
      raw.axisX = axisX; raw.axisY = axisY;
      raw.push = axisY > AXIS_ACTION ? 1 : 0;
      raw.brake = axisY < -AXIS_ACTION ? 1 : 0;
      for (const n of pending.down) raw.down[n] = true;
      if (carryDown) raw.carryDown = true;
      carryDown = false;
      for (const n of pending.up) raw.up[n] = true;
      for (const n of HELD) raw.held[n] = holders(n) > 0;
      pending.down.clear(); pending.up.clear();
    },
  };
}
