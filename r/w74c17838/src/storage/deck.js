// Deska ridera (grafika blatu, kolor kółek i trucków) w localStorage, obok stroju (klucz sesja.deska, tekst „tilla-roz,2,1”).
// Storage wstrzykiwany; nic tu nie rzuca, a zły albo stary zapis daje deskę domyślną („Naturalna”).
import { cleanSetup, parseSetup, formatSetup, DEFAULT_SETUP } from '../rider/decks.js';

export const KEY = 'sesja.deska';

export function loadSetup(storage) {
  try {
    return parseSetup(storage ? storage.getItem(KEY) : '') || { ...DEFAULT_SETUP };
  } catch {
    return { ...DEFAULT_SETUP };
  }
}

export function saveSetup(storage, setup) {
  if (!storage) return false;
  try {
    storage.setItem(KEY, formatSetup(cleanSetup(setup)));
    return true;
  } catch {
    return false;
  }
}

// Deska na start: z adresu (?deska=tilla-roz,2,1 albo samo ?deska=tilla-roz) ma pierwszeństwo przed zapisaną.
export function initialSetup(param, storage) {
  return parseSetup(typeof param === 'string' ? param : '') || loadSetup(storage);
}
