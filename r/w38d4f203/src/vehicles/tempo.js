// Tempo jazdy (ustawienie gracza): jedna funkcja skaluje parametry pojazdu. Bez three.js i API przeglądarki.
// k mnoży prędkości (vCap, cruise, pushDv, limit zjazdu roll.vHill), hamulec i przyspieszenie boczne skrętu (aLatMax): promień pełnego
// skrętu przy prędkości przelotowej rośnie więc razem z tempem (cruise²/aLatMax = 5 m · k), jak na prawdziwej desce.
// Zasięg łapania krawędzi (grind.dist) też rośnie z k, najwyżej do grind.distMax: szybszy rider ma mniej czasu.
// Bez zmian zostają: wysokości wybicia, progi lądowania, grind.minSpeed, manual.minSpeed i cała reszta.

export const TEMPOS = ['real', 'fast', 'turbo'];
export const TEMPO_DEFAULT = 'fast';
export const TEMPO_FACTOR = { real: 1, fast: 1.4, turbo: 1.8 };

// Zwraca nowy obiekt parametrów; `base` (VEHICLES.*) nie jest zmieniany. Nieznane tempo = domyślne.
export function applyTempo(base, tempo) {
  const k = TEMPO_FACTOR[Object.hasOwn(TEMPO_FACTOR, tempo) ? tempo : TEMPO_DEFAULT];
  const out = {};
  for (const [name, v] of Object.entries(base)) out[name] = v && typeof v === 'object' ? { ...v } : v;
  const { drive, steer, grind, roll } = out;
  drive.vCap *= k; drive.cruise *= k; drive.pushDv *= k; drive.brake *= k;
  roll.vHill *= k;                      // limit zjazdu rośnie z tempem jak prędkość przelotowa
  steer.aLatMax *= k;
  grind.dist = Math.min(grind.distMax, grind.dist * k);
  return out;
}
