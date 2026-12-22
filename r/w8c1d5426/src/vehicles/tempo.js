// Tempo jazdy (ustawienie gracza): jedna funkcja skaluje parametry pojazdu. Bez three.js i API przeglądarki.
// k mnoży prędkości (vCap, cruise, pushDv) i hamulec; przyspieszenie boczne rośnie z k², żeby promień
// skrętu przy prędkości przelotowej (v²/aLatMax) był w każdym tempie taki sam jak bazowy.
// Bez zmian zostają: wysokości wybicia, progi lądowania, grind.minSpeed, manual.minSpeed i cała reszta.

export const TEMPOS = ['real', 'fast', 'turbo'];
export const TEMPO_DEFAULT = 'fast';
export const TEMPO_FACTOR = { real: 1, fast: 1.4, turbo: 1.8 };

// Prędkość kątowa pełnego skrętu przy prędkości v (jak w ride-ground.js, powyżej steer.lowSpeed).
const omegaAt = (steer, v) => Math.min(steer.omegaMax, steer.aLatMax / v);

// Zwraca nowy obiekt parametrów; `base` (VEHICLES.*) nie jest zmieniany. Nieznane tempo = domyślne.
export function applyTempo(base, tempo) {
  const k = TEMPO_FACTOR[Object.hasOwn(TEMPO_FACTOR, tempo) ? tempo : TEMPO_DEFAULT];
  const out = {};
  for (const [name, v] of Object.entries(base)) out[name] = v && typeof v === 'object' ? { ...v } : v;
  const { drive, steer } = out;
  drive.vCap *= k; drive.cruise *= k; drive.pushDv *= k; drive.brake *= k;
  steer.aLatMax *= k * k;
  // ten sam promień wymaga k razy większej prędkości kątowej: limit omegaMax nie może jej uciąć
  const omegaNeed = omegaAt(base.steer, base.drive.cruise) * k;
  if (steer.omegaMax < omegaNeed) steer.omegaMax = omegaNeed;
  return out;
}
