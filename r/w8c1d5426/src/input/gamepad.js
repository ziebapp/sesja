// Pad w mapowaniu standard → Raw. Wywoływane raz na klatkę. Pad przejmuje sterowanie
// nowym wciśnięciem przycisku albo wychyleniem osi ponad ACTIVATE; pisze do Raw tylko jako źródło aktywne.
import { resetRaw } from './input.js';

const ACTIVATE = 0.2;
const BUTTON = { jump: 0, flip: 2, grab: 1, grind: 3, marker: 12, recall: 13, menu: 9 };
const CARRY_BUTTON = 11;       // R3 (wciśnięcie prawej gałki): przenoszenie ławek, zatrzask raw.carryDown
const SPIN_LEFT = 4, SPIN_RIGHT = 5;   // LB / RB: obrót w locie
const HELD = ['jump', 'flip', 'grab', 'grind'];
const PUSH = 7, BRAKE = 6;

const states = new WeakMap();   // raw → { index, buttons:boolean[], axes:boolean[] }

const value = b => (b ? (typeof b === 'object' ? (Number.isFinite(b.value) ? b.value : (b.pressed ? 1 : 0)) : Number(b) || 0) : 0);
const isPressed = b => !!b && (typeof b === 'object' ? !!b.pressed || value(b) > 0.5 : value(b) > 0.5);
const finite = v => (Number.isFinite(v) ? v : 0);

function pick(list, index) {
  const ok = p => p && p.connected !== false && p.mapping === 'standard';
  if (index !== null) for (const p of list) if (ok(p) && p.index === index) return p;
  for (const p of list) if (ok(p)) return p;
  return null;
}

export function pollGamepad(raw, getGamepads, sources) {
  let st = states.get(raw);
  if (!st) states.set(raw, st = { index: null, buttons: [], axes: [] });
  let list = [];
  try { list = Array.from(getGamepads() || []); } catch { list = []; }
  const p = pick(list, st.index);

  if (!p) {
    if (st.index !== null && sources.isActive('gamepad')) resetRaw(raw);
    st.index = null; st.buttons = []; st.axes = [];
    return false;
  }
  if (st.index !== p.index) { st.index = p.index; st.buttons = []; st.axes = []; }

  const buttons = Array.from(p.buttons || [], isPressed);
  const axes = Array.from(p.axes || [], a => Math.abs(finite(a)) > ACTIVATE);
  const fresh = buttons.some((b, i) => b && !st.buttons[i]) || axes.slice(0, 2).some((a, i) => a && !st.axes[i]);
  if (fresh) sources.activate('gamepad');

  if (sources.isActive('gamepad')) {
    const ax = p.axes || [];
    raw.axisX = finite(ax[0]);
    raw.axisY = -finite(ax[1]) + 0;
    raw.push = value(p.buttons[PUSH]);
    raw.brake = value(p.buttons[BRAKE]);
    raw.spin = (buttons[SPIN_RIGHT] ? 1 : 0) - (buttons[SPIN_LEFT] ? 1 : 0);
    if (buttons[CARRY_BUTTON] && !st.buttons[CARRY_BUTTON]) raw.carryDown = true;
    for (const [name, i] of Object.entries(BUTTON)) {
      const now = buttons[i], before = !!st.buttons[i];
      if (now && !before) raw.down[name] = true;
      if (HELD.includes(name)) {
        raw.held[name] = now;
        if (!now && before) raw.up[name] = true;
      }
    }
  }
  st.buttons = buttons; st.axes = axes;
  return sources.isActive('gamepad');
}
