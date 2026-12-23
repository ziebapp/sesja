// Zwolnione tempo przy triku: skala czasu symulacji. Czysta logika, bez three.js i API przeglądarki.
// Cel to 1; w locie po wybiciu (ollie, hop) albo po zeskoku bez wybicia z co najmniej SLOWMO_MIN_DROP
// cel spada łagodnie do SLOWMO_SCALE[mode]. Gdy startuje flip albo chwyt (rider.trickSlow z automatu
// trików), cel schodzi wyraźnie niżej, do SLOWMO_TRICK[mode], na czas triku; wraca do skali lotu, gdy trik
// jest skończony albo do lądowania zostało mniej niż SLOWMO_LAND_T. Lądowanie, gleba, grind i manual: cel
// z powrotem 1 (grind i manual biegną w pełnym tempie). Skala goni cel wykładniczo w czasie rzeczywistym:
// wejście w trik ze stałą SLOWMO_TAU_TRICK (ma być widać), reszta ze stałą SLOWMO_TAU.

export const SLOWMO_MODES = ['off', 'light', 'strong'];
export const SLOWMO_DEFAULT = 'light';
export const SLOWMO_SCALE = { off: 1, light: 0.8, strong: 0.7 };    // sam lot (ollie, zeskok)
export const SLOWMO_TRICK = { off: 1, light: 0.55, strong: 0.4 };   // flip albo chwyt w toku
export const SLOWMO_TAU = 0.12;        // s czasu rzeczywistego
export const SLOWMO_TAU_TRICK = 0.06;  // s czasu rzeczywistego: zejście do skali triku
export const SLOWMO_LAND_T = 0.10;     // s symulacji przed lądowaniem: skala wraca już do skali lotu
export const SLOWMO_MIN_DROP = 0.3;    // m nad podłożem: niższy zjazd z krawężnika bez wybicia nie zwalnia
const SNAP = 1e-3;                     // reszta podejścia (0,1%, po ok. 0,7 s) domykana do celu

export function createTimeScale(mode = SLOWMO_DEFAULT) {
  return {
    scale: 1,
    mode,              // 'off' | 'light' | 'strong'; można zmienić w każdej chwili
    drop: false,       // w tym locie rider był już co najmniej SLOWMO_MIN_DROP nad podłożem
  };
}

// Cel skali dla stanu ridera: { mode, airPopped, y, groundY, trickSlow, airLeft }.
export function timeScaleTarget(ts, rider) {
  const air = !!rider && rider.mode === 'air';
  if (!air) ts.drop = false;
  else if (rider.y - rider.groundY >= SLOWMO_MIN_DROP) ts.drop = true;
  const mode = Object.hasOwn(SLOWMO_SCALE, ts.mode) ? ts.mode : SLOWMO_DEFAULT;
  if (!air) return 1;
  const landing = Number.isFinite(rider.airLeft) && rider.airLeft < SLOWMO_LAND_T;
  if (rider.trickSlow && !landing) return SLOWMO_TRICK[mode];
  return rider.airPopped || ts.drop ? SLOWMO_SCALE[mode] : 1;
}

// rider: stan ridera z fizyki (trickSlow dopisuje automat trików). Zwraca nową skalę.
export function updateTimeScale(ts, realDt, rider) {
  const target = timeScaleTarget(ts, rider);
  if (!(realDt > 0)) return ts.scale;
  const tau = target < ts.scale && target < SLOWMO_SCALE[Object.hasOwn(SLOWMO_SCALE, ts.mode) ? ts.mode : SLOWMO_DEFAULT] ? SLOWMO_TAU_TRICK : SLOWMO_TAU;
  ts.scale += (target - ts.scale) * (1 - Math.exp(-realDt / tau));
  if (Math.abs(target - ts.scale) < SNAP) ts.scale = target;   // koniec podejścia: dokładnie cel
  return ts.scale;
}
