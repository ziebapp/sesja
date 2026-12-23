// Ustawienia pump foila i balansu telefonem: czułość (3 stopnie), wyłącznik balansu telefonem na foilu, wyłącznik
// balansu telefonem w manualu i grindzie oraz zapamiętana odpowiedź na pytanie o czujnik ruchu (pytamy raz, przy
// pierwszym dotknięciu gry). Leży w tym samym magazynie co reszta ustawień gracza (localStorage), pod własnym
// kluczem, żeby nie zmieniać formatu sesja.settings.
// storage wstrzykiwany; zła wartość, zły JSON albo wyjątek dają wartość domyślną, nic tu nie rzuca.
import { TILT_SENS, TILT_SENS_DEFAULT } from '../input/tilt.js';

export const FOIL_KEY = 'sesja.foil';
export const TILT_SENS_TEXT = { low: 'niska', medium: 'średnia', high: 'wysoka' };
export const TILT_ASKS = ['', 'granted', 'denied'];   // '' = jeszcze nie pytano

export function loadFoilSettings(storage) {
  const out = { tiltSens: TILT_SENS_DEFAULT, tiltOn: true, tiltBal: true, tiltAsk: '' };
  try {
    const src = storage ? JSON.parse(storage.getItem(FOIL_KEY) ?? 'null') : null;
    if (src && typeof src === 'object') {
      if (TILT_SENS.includes(src.tiltSens)) out.tiltSens = src.tiltSens;
      if (typeof src.tiltOn === 'boolean') out.tiltOn = src.tiltOn;
      if (typeof src.tiltBal === 'boolean') out.tiltBal = src.tiltBal;
      if (TILT_ASKS.includes(src.tiltAsk)) out.tiltAsk = src.tiltAsk;
    }
  } catch { /* domyślne */ }
  return out;
}

export function saveFoilSettings(storage, settings) {
  if (!storage) return false;
  try {
    storage.setItem(FOIL_KEY, JSON.stringify({
      tiltSens: TILT_SENS.includes(settings.tiltSens) ? settings.tiltSens : TILT_SENS_DEFAULT,
      tiltOn: settings.tiltOn !== false, tiltBal: settings.tiltBal !== false,
      tiltAsk: TILT_ASKS.includes(settings.tiltAsk) ? settings.tiltAsk : '',
    }));
    return true;
  } catch { return false; }
}

export const nextTiltSens = v => TILT_SENS[(TILT_SENS.indexOf(v) + 1) % TILT_SENS.length] ?? TILT_SENS_DEFAULT;
