// Ustawienia gracza w localStorage (klucz sesja.settings). Bez API przeglądarki:
// storage wstrzykiwany. Każde pole spoza zakresu, inna wersja, zły JSON albo wyjątek
// ze storage dają wartość domyślną; nic tu nie rzuca.
import { TEMPOS, TEMPO_DEFAULT } from '../vehicles/tempo.js';
import { SLOWMO_MODES, SLOWMO_DEFAULT } from '../core/timescale.js';

export const KEY = 'sesja.settings';
export const VERSION = 2;   // 2: samo odpychanie domyślnie wyłączone (odpycha się tylko, gdy trzymasz przód)
export const QUALITIES = ['auto', 'low', 'medium', 'high'];
export const STANCES = ['regular', 'goofy'];
export const CAMERAS = ['filmer', 'classic', 'wide', 'fisheye'];   // filmer (szeroka + delikatne rybie oko), klasyczna, szeroka, rybie oko

export const DEFAULTS = Object.freeze({
  v: VERSION, quality: 'auto', sfxVolume: 0.8, musicVolume: 0.6, balanceAssist: 1, stance: 'regular', autoPush: false,
  tempo: TEMPO_DEFAULT, slowmo: SLOWMO_DEFAULT,
  minimap: true,
  camera: 'filmer',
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
};

export function sanitizeSettings(src) {
  const out = { ...DEFAULTS };
  if (!src || typeof src !== 'object' || Array.isArray(src) || src.v !== VERSION) return out;
  for (const [k, ok] of Object.entries(VALID)) if (ok(src[k])) out[k] = src[k];
  return out;
}

export function loadSettings(storage) {
  try {
    const text = storage ? storage.getItem(KEY) : null;
    return sanitizeSettings(text == null ? null : JSON.parse(text));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(storage, settings) {
  if (!storage) return false;
  try {
    storage.setItem(KEY, JSON.stringify(sanitizeSettings({ ...settings, v: VERSION })));
    return true;
  } catch {
    return false;
  }
}
