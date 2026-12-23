// Wspólny stan sterowania: źródła (klawiatura, pad, dotyk) piszą do Raw,
// stepInput() zamienia Raw w Input czytany przez fizykę i triki. Bez API przeglądarki.

const DEAD_ZONE = 0.2;
const DIR_THRESHOLD = 0.5;
const DIR_WINDOW = 0.05;       // s, w których neutralny kierunek można jeszcze zastąpić
const GESTURE_THRESHOLD = 0.6;
const GESTURE_WINDOW = 0.25;   // s między wychyleniem w dół i w górę (lub odwrotnie)
const FLICK_THRESHOLD = 0.5;   // wychylenie osi (surowe) liczone jako kierunek flipa przy puszczeniu skoku
const FLICK_GRACE = 0.08;      // s: kierunek puszczony tuż przed skokiem jeszcze się liczy
const FLICK_COMPS = ['U', 'D', 'L', 'R'];

const HELD = ['jump', 'flip', 'grab', 'grind'];
const DOWN = ['jump', 'flip', 'grab', 'grind', 'marker', 'recall', 'music', 'menu'];
const DIR_BUTTONS = [['flip', 'flipDir'], ['grab', 'grabDir'], ['grind', 'grindDir']];

const flags = names => Object.fromEntries(names.map(n => [n, false]));

export function createRaw() {
  // jumpFlick: kierunek flipa podany przez źródło przy puszczeniu skoku (dotyk: przesunięcie palca), null = z osi
  return { axisX: 0, axisY: 0, push: 0, brake: 0, spin: 0, held: flags(HELD), down: flags(DOWN), up: flags(HELD), carryDown: false, jumpFlick: null,
    stickSpin: false };   // źródło bez osobnych przycisków obrotu (dotyk): w locie obraca tylko gałka
}

export function resetRaw(raw) {
  raw.axisX = 0; raw.axisY = 0; raw.push = 0; raw.brake = 0; raw.spin = 0;
  for (const n of HELD) { raw.held[n] = false; raw.up[n] = false; }
  for (const n of DOWN) raw.down[n] = false;
  raw.carryDown = false;
  raw.jumpFlick = null;
  raw.stickSpin = false;
}

export function createInput() {
  return {
    steer: 0, lean: 0, push: 0, brake: 0, spin: 0,   // spin: obrót w locie z osobnych przycisków (−1..1)
    camYaw: NaN,      // [rampy] kierunek patrzenia kamery (rad); na rampie drążek jest liczony w układzie ekranu. NaN: domyślny bok
    steerRaw: null,   // wychylenie skrętu bez martwej strefy (−1..1) dla kształtowania skrętu w fizyce; null: fizyka bierze steer
    held: flags(HELD), pressed: flags(DOWN), released: flags(HELD), carryPressed: false,
    flipDir: 'C', grabDir: 'C', grindDir: 'C',
    jumpDir: 'C',          // kierunek flipa w kroku puszczenia skoku (8 kierunków albo C), poza nim C
    jumpBySource: false,   // ostatnie puszczenie skoku: kierunek podało źródło (dotyk: palec na Skoku), nie gałka / strzałki
    stickSpin: false,      // źródło nie ma osobnych przycisków obrotu (dotyk): gałka jest jedynym obrotem w locie
    grindBufT: Infinity, manualCmd: null,
    // stan wewnętrzny
    _t: 0, _prevHeld: flags(HELD), _deferredUp: flags(HELD),
    _dir: { flip: null, grab: null, grind: null },   // { t0, locked }
    _flick: null, _flickPrev: flags(FLICK_COMPS), _flickT: Object.fromEntries(FLICK_COMPS.map(c => [c, -Infinity])),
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
  input.steerRaw = signedUnit(raw.axisX);
  input.push = unit(raw.push); input.brake = unit(raw.brake); input.spin = signedUnit(raw.spin);
  input.stickSpin = !!raw.stickSpin;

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

  // flip w przycisku skoku: kierunek w chwili puszczenia. Liczy się tylko kierunek wciśnięty PO wciśnięciu skoku
  // (świadomy ruch w przysiadzie): trzymane ↑ do odpychania albo skręt nie zamieniają każdego ollie w trik.
  const rx = Number.isFinite(raw.axisX) ? raw.axisX : 0, ry = Number.isFinite(raw.axisY) ? raw.axisY : 0;
  const comp = { U: ry > FLICK_THRESHOLD, D: ry < -FLICK_THRESHOLD, L: rx < -FLICK_THRESHOLD, R: rx > FLICK_THRESHOLD };
  if (input.pressed.jump) {
    input._flick = null;
    for (const c of FLICK_COMPS) { input._flickPrev[c] = comp[c]; input._flickT[c] = -Infinity; }
  } else {
    for (const c of FLICK_COMPS) {
      if (comp[c] && (!input._flickPrev[c] || input._flickT[c] > -Infinity)) input._flickT[c] = t;
      else if (!comp[c] && t - input._flickT[c] > FLICK_GRACE) input._flickT[c] = -Infinity;
      input._flickPrev[c] = comp[c];
    }
  }
  if (raw.jumpFlick !== null && raw.jumpFlick !== undefined) { input._flick = raw.jumpFlick; raw.jumpFlick = null; }
  input.jumpDir = 'C';
  if (input.released.jump) {
    input.jumpBySource = input._flick !== null;
    if (input._flick !== null) input.jumpDir = input._flick;
    else {
      const T = input._flickT, on = c => t - T[c] <= FLICK_GRACE;
      const v = on('U') && on('D') ? (T.U >= T.D ? 'U' : 'D') : on('U') ? 'U' : on('D') ? 'D' : '';
      const h = on('L') && on('R') ? (T.L >= T.R ? 'L' : 'R') : on('L') ? 'L' : on('R') ? 'R' : '';
      input.jumpDir = (v + h) || 'C';
    }
    input._flick = null;
    for (const c of FLICK_COMPS) input._flickT[c] = -Infinity;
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
