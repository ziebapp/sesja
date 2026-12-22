// Zwolnione tempo przy triku: skala czasu symulacji. Czysta logika, bez three.js i API przeglądarki.
// Cel to 1; w locie po wybiciu (ollie, hop) albo po zeskoku bez wybicia z co najmniej SLOWMO_MIN_DROP
// cel spada do SLOWMO_SCALE[mode]. Lądowanie, gleba, grind i manual: cel z powrotem 1 (grind i manual
// biegną w pełnym tempie). Skala goni cel wykładniczo ze stałą SLOWMO_TAU liczoną w czasie rzeczywistym.

export const SLOWMO_MODES = ['off', 'light', 'strong'];
export const SLOWMO_DEFAULT = 'light';
export const SLOWMO_SCALE = { off: 1, light: 0.7, strong: 0.5 };
export const SLOWMO_TAU = 0.12;        // s czasu rzeczywistego
export const SLOWMO_MIN_DROP = 0.3;    // m nad podłożem: niższy zjazd z krawężnika bez wybicia nie zwalnia
const SNAP = 1e-3;                     // reszta podejścia (0,1%, po ok. 0,7 s) domykana do celu

export function createTimeScale(mode = SLOWMO_DEFAULT) {
  return {
    scale: 1,
    mode,              // 'off' | 'light' | 'strong'; można zmienić w każdej chwili
    drop: false,       // w tym locie rider był już co najmniej SLOWMO_MIN_DROP nad podłożem
  };
}

// rider: { mode, airPopped, y, groundY } (stan ridera z fizyki). Zwraca nową skalę.
export function updateTimeScale(ts, realDt, rider) {
  const air = !!rider && rider.mode === 'air';
  if (!air) ts.drop = false;
  else if (rider.y - rider.groundY >= SLOWMO_MIN_DROP) ts.drop = true;
  const slow = air && (rider.airPopped || ts.drop);
  const target = slow ? SLOWMO_SCALE[Object.hasOwn(SLOWMO_SCALE, ts.mode) ? ts.mode : SLOWMO_DEFAULT] : 1;
  if (!(realDt > 0)) return ts.scale;
  ts.scale += (target - ts.scale) * (1 - Math.exp(-realDt / SLOWMO_TAU));
  if (Math.abs(target - ts.scale) < SNAP) ts.scale = target;   // koniec podejścia: dokładnie cel
  return ts.scale;
}
