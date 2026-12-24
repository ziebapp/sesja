// Ustawienia gracza w localStorage (klucz sesja.settings). Bez API przeglądarki:
// storage wstrzykiwany. Każde pole spoza zakresu, inna wersja, zły JSON albo wyjątek
// ze storage dają wartość domyślną; nic tu nie rzuca.
import { TEMPOS, TEMPO_DEFAULT } from '../vehicles/tempo.js';
import { SLOWMO_MODES, SLOWMO_DEFAULT } from '../core/timescale.js';
import { STEER_SENS, STEER_SENS_DEFAULT } from '../vehicles/params.js';
import { VEHICLE_IDS, VEHICLE_DEFAULT } from '../vehicles/ids.js';
import { SHOT_MODES, SHOT_MODE_DEFAULT } from '../replay/modes.js';   // [ujęcia]

export const KEY = 'sesja.settings';
export const VERSION = 2;   // 2: samo odpychanie domyślnie wyłączone (odpycha się tylko, gdy trzymasz przód)
export const QUALITIES = ['auto', 'low', 'medium', 'high'];
export const STANCES = ['regular', 'goofy'];
export const CAMERAS = ['filmer', 'classic', 'wide', 'fisheye'];   // filmer (szeroka + delikatne rybie oko), klasyczna, szeroka, rybie oko
// Pasek balansu: mały przy riderze, duży przez ekran, wyłączony. Bez zapisu: duży na ekranie dotykowym
// (pointer: coarse), mały na pozostałych.
export const BALANCE_BARS = ['small', 'big', 'off'];
export const defaultBalanceBar = coarse => (coarse ? 'big' : 'small');
// Czułość skrętu: Niska / Średnia / Wysoka (mnożniki w STEER_SENS, params.js).
export const STEER_SENS_LEVELS = Object.keys(STEER_SENS);

export const DEFAULTS = Object.freeze({
  v: VERSION, quality: 'auto', sfxVolume: 0.8, musicVolume: 0.6, balanceAssist: 1, stance: 'regular', autoPush: false,
  tempo: TEMPO_DEFAULT, slowmo: SLOWMO_DEFAULT,
  minimap: true,
  camera: 'filmer',
  balanceBar: defaultBalanceBar(false),
  steerSens: STEER_SENS_DEFAULT,
  vehicle: VEHICLE_DEFAULT,                // sprzęt: deskorolka albo BMX
  autoGrind: true,
  autoPump: true,                          // [rampy] sama jazda po rampie trzyma wysokość (opory zniesione)
  shots: SHOT_MODE_DEFAULT,                // [ujęcia] „Ujęcia po triku”: karta / od razu / wyłączone
});

const range = (lo, hi) => v => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const oneOf = list => v => list.includes(v);
const VALID = {
  quality: oneOf(QUALITIES),
  sfxVolume: range(0, 1),
  musicVolume: range(0, 1),
  balanceAssist: range(0.5, 1),
  stance: oneOf(STANCES),
  autoPush: v => typeof v === 'boolean',   // brak pola w starszym zapisie → domyślne
  tempo: oneOf(TEMPOS),
  slowmo: oneOf(SLOWMO_MODES),
  minimap: v => typeof v === 'boolean',    // brak pola w starszym zapisie → domyślne
  camera: oneOf(CAMERAS),                  // brak pola w starszym zapisie → domyślna
  balanceBar: oneOf(BALANCE_BARS),         // brak pola albo nieznana wartość → domyślny dla urządzenia
  steerSens: oneOf(STEER_SENS_LEVELS),     // brak pola w starszym zapisie → średnia
  vehicle: oneOf(VEHICLE_IDS),             // brak pola w starszym zapisie albo nieznany sprzęt → deskorolka
  autoGrind: v => typeof v === 'boolean',  // brak pola w starszym zapisie → domyślne true
  autoPump: v => typeof v === 'boolean',   // [rampy] brak pola w starszym zapisie → domyślne true
  shots: oneOf(SHOT_MODES),                // [ujęcia] brak pola w starszym zapisie → karta
};

// env.coarse: ekran dotykowy (matchMedia('(pointer: coarse)')) — od niego zależy domyślny pasek balansu.
export function sanitizeSettings(src, { coarse = false } = {}) {
  const out = { ...DEFAULTS, balanceBar: defaultBalanceBar(coarse) };
  if (!src || typeof src !== 'object' || Array.isArray(src) || src.v !== VERSION) return out;
  for (const [k, ok] of Object.entries(VALID)) if (ok(src[k])) out[k] = src[k];
  return out;
}

export function loadSettings(storage, env = {}) {
  try {
    const text = storage ? storage.getItem(KEY) : null;
    return sanitizeSettings(text == null ? null : JSON.parse(text), env);
  } catch {
    return sanitizeSettings(null, env);
  }
}

export function saveSettings(storage, settings, env = {}) {
  if (!storage) return false;
  try {
    storage.setItem(KEY, JSON.stringify(sanitizeSettings({ ...settings, v: VERSION }, env)));
    return true;
  } catch {
    return false;
  }
}
