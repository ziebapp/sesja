// Wspólny stan sterowania: źródła (klawiatura, pad, dotyk) piszą do Raw,
// stepInput() zamienia Raw w Input czytany przez fizykę i triki. Bez API przeglądarki.

const DEAD_ZONE = 0.2;
const DIR_THRESHOLD = 0.5;
const DIR_WINDOW = 0.05;       // s, w których neutralny kierunek można jeszcze zastąpić
const GESTURE_THRESHOLD = 0.6;
const GESTURE_WINDOW = 0.25;   // s między wychyleniem w dół i w górę (lub odwrotnie)

const HELD = ['jump', 'flip', 'grab', 'grind'];
const DOWN = ['jump', 'flip', 'grab', 'grind', 'marker', 'recall', 'music', 'menu'];
const DIR_BUTTONS = [['flip', 'flipDir'], ['grab', 'grabDir'], ['grind', 'grindDir']];

const flags = names => Object.fromEntries(names.map(n => [n, false]));

export function createRaw() {
  return { axisX: 0, axisY: 0, push: 0, brake: 0, spin: 0, held: flags(HELD), down: flags(DOWN), up: flags(HELD), carryDown: false };
}

export function resetRaw(raw) {
  raw.axisX = 0; raw.axisY = 0; raw.push = 0; raw.brake = 0; raw.spin = 0;
  for (const n of HELD) { raw.held[n] = false; raw.up[n] = false; }
  for (const n of DOWN) raw.down[n] = false;
  raw.carryDown = false;
}

export function createInput() {
  return {
    steer: 0, lean: 0, push: 0, brake: 0, spin: 0,   // spin: obrót w locie z osobnych przycisków (−1..1)
    held: flags(HELD), pressed: flags(DOWN), released: flags(HELD), carryPressed: false,
    flipDir: 'C', grabDir: 'C', grindDir: 'C',
    grindBufT: Infinity, manualCmd: null,
    // stan wewnętrzny
    _t: 0, _prevHeld: flags(HELD), _deferredUp: flags(HELD),
    _dir: { flip: null, grab: null, grind: null },   // { t0, locked }
    _lowT: -Infinity, _highT: -Infinity, _prevLow: false, _prevHigh: false,
  };
}

function axis(v) {
  if (!Number.isFinite(v)) return 0;
  const a = Math.abs(v);
  if (a <= DEAD_ZONE) return 0;
  return Math.sign(v) * Math.min(1, (a - DEAD_ZONE) / (1 - DEAD_ZONE));
}

function quantize(x, y) {
  const v = y >= DIR_THRESHOLD ? 'U' : y <= -DIR_THRESHOLD ? 'D' : '';
  const h = x >= DIR_THRESHOLD ? 'R' : x <= -DIR_THRESHOLD ? 'L' : '';
  return (v + h) || 'C';
}

const unit = v => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const signedUnit = v => (Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0);

export function stepInput(input, raw, dt) {
  input._t += dt;
  const t = input._t;
  const x = axis(raw.axisX), y = axis(raw.axisY);
  input.steer = x; input.lean = y;
  input.push = unit(raw.push); input.brake = unit(raw.brake); input.spin = signedUnit(raw.spin);

  // zbocza przycisków
  for (const n of DOWN) input.pressed[n] = !!raw.down[n];
  input.carryPressed = !!raw.carryDown;   // akcja carry poza ośmioma nazwami pressed
  for (const n of HELD) {
    const held = !!raw.held[n];
    const sameStep = raw.down[n] && raw.up[n];            // stuknięcie krótsze niż krok
    input.released[n] = input._deferredUp[n] || (!sameStep && (!!raw.up[n] || (input._prevHeld[n] && !held)));
    input._deferredUp[n] = sameStep;
    input._prevHeld[n] = held;
    input.held[n] = held;
  }

  // kierunki zatrzaśnięte w chwili wciśnięcia
  for (const [btn, field] of DIR_BUTTONS) {
    if (input.pressed[btn]) {
      const dir = quantize(x, y);
      input[field] = dir;
      input._dir[btn] = { t0: t, locked: dir !== 'C' };
    } else {
      const st = input._dir[btn];
      if (st && !st.locked) {
        if (t - st.t0 > DIR_WINDOW) st.locked = true;
        else { const dir = quantize(x, y); if (dir !== 'C') { input[field] = dir; st.locked = true; } }
      }
    }
  }

  input.grindBufT = input.pressed.grind ? 0 : input.grindBufT + dt;

  // gest manuala: szybkie wychylenie dół-góra (manual) albo góra-dół (nose)
  const low = y <= -GESTURE_THRESHOLD, high = y >= GESTURE_THRESHOLD;
  input.manualCmd = null;
  if (low && !input._prevLow) {
    if (t - input._highT <= GESTURE_WINDOW) { input.manualCmd = 'nose'; input._highT = -Infinity; }
    else input._lowT = t;
  }
  if (high && !input._prevHigh) {
    if (t - input._lowT <= GESTURE_WINDOW) { input.manualCmd = 'manual'; input._lowT = -Infinity; }
    else input._highT = t;
  }
  if (low && input.manualCmd === 'nose') input._lowT = -Infinity;
  input._prevLow = low; input._prevHigh = high;

  // zatrzaski źródeł są jednorazowe
  for (const n of DOWN) raw.down[n] = false;
  for (const n of HELD) raw.up[n] = false;
  raw.carryDown = false;
}
