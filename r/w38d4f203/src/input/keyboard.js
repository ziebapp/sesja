// Klawiatura → Raw w klasycznym układzie (specyfikacja, sekcja 19): strzałki jazda, S D F G triki,
// Q/E obrót w locie, numeryczna 2 4 6 8 drugi zestaw. Klawisze liczone ze zbioru trzymanych kodów,
// więc dwa klawisze tej samej akcji (D i Spacja) nie kasują się nawzajem. Utrata fokusu czyści wszystko.
import { resetRaw } from './input.js';

const AXIS = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  KeyQ: 'spinLeft', KeyE: 'spinRight',
};
const BUTTON = {
  KeyD: 'jump', Space: 'jump', KeyF: 'flip', KeyG: 'grab', KeyS: 'grind',
  Numpad2: 'jump', Numpad4: 'flip', Numpad6: 'grab', Numpad8: 'grind',
  KeyJ: 'flip', KeyK: 'grab', KeyL: 'grind',
  KeyT: 'marker', KeyR: 'recall', KeyM: 'music', Escape: 'menu',
};
// Przenoszenie ławek: zatrzask raw.carryDown. E w locie obraca deskę; fizyka bierze carry tylko na ziemi.
const CARRY_KEY = 'KeyE';
const HELD = new Set(['jump', 'flip', 'grab', 'grind']);

export function attachKeyboard(target, raw, sources) {
  const keys = new Set();
  const has = name => {
    for (const c of keys) if (AXIS[c] === name || BUTTON[c] === name) return true;
    return false;
  };

  function writeAxes() {
    raw.axisX = (has('right') ? 1 : 0) - (has('left') ? 1 : 0);
    raw.axisY = (has('up') ? 1 : 0) - (has('down') ? 1 : 0);
    raw.push = has('up') ? 1 : 0;
    raw.brake = has('down') ? 1 : 0;
    raw.spin = (has('spinRight') ? 1 : 0) - (has('spinLeft') ? 1 : 0);
  }
  // Po przejęciu sterowania od innego źródła: pełny stan trzymanych klawiszy bez zboczy.
  function writeHeld() {
    for (const n of HELD) raw.held[n] = has(n);
  }

  function onDown(e) {
    const code = e.code;
    if (!(code in AXIS || code in BUTTON)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.cancelable && e.preventDefault) e.preventDefault();
    if (e.repeat || keys.has(code)) return;
    const name = BUTTON[code];
    const holdingBefore = name && has(name);
    keys.add(code);
    if (sources.activate('keyboard')) writeHeld();
    writeAxes();
    if (code === CARRY_KEY) raw.carryDown = true;
    if (name && !holdingBefore) {
      raw.down[name] = true;
      if (HELD.has(name)) raw.held[name] = true;
    }
  }

  function onUp(e) {
    const code = e.code;
    if (!keys.delete(code)) return;
    if (!sources.isActive('keyboard')) return;
    writeAxes();
    const name = BUTTON[code];
    if (name && HELD.has(name) && !has(name)) { raw.held[name] = false; raw.up[name] = true; }
  }

  function onLost() {
    keys.clear();
    resetRaw(raw);
  }

  const doc = target.document || target;
  target.addEventListener('keydown', onDown);
  target.addEventListener('keyup', onUp);
  target.addEventListener('blur', onLost);
  doc.addEventListener('visibilitychange', onLost);
  return function detach() {
    target.removeEventListener('keydown', onDown);
    target.removeEventListener('keyup', onUp);
    target.removeEventListener('blur', onLost);
    doc.removeEventListener('visibilitychange', onLost);
  };
}
