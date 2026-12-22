// Strój ridera (kolor bluzy, spodni, czapki) w localStorage, obok nicku (klucz sesja.stroj, tekst „3,0,5”).
// Storage wstrzykiwany; nic tu nie rzuca, a zły albo stary zapis daje strój domyślny.
import { cleanOutfit, parseOutfit, DEFAULT_OUTFIT } from '../rider/outfit.js';

export const KEY = 'sesja.stroj';

export function loadOutfit(storage) {
  try {
    return parseOutfit(storage ? storage.getItem(KEY) : '') || [...DEFAULT_OUTFIT];
  } catch {
    return [...DEFAULT_OUTFIT];
  }
}

export function saveOutfit(storage, outfit) {
  if (!storage) return false;
  try {
    storage.setItem(KEY, cleanOutfit(outfit).join(','));
    return true;
  } catch {
    return false;
  }
}

// Strój na start: z adresu (?stroj=3,0,5) ma pierwszeństwo przed zapisanym; zły parametr niczego nie zmienia.
export function initialOutfit(param, storage) {
  return parseOutfit(typeof param === 'string' ? param : '') || loadOutfit(storage);
}
