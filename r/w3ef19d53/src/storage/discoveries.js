// Odkryte tajne spoty mapy w localStorage (klucz sesja.spots.<mapId>). storage wstrzykiwany;
// zły zapis, inna wersja albo wyjątek ze storage dają pustą listę; nic tu nie rzuca.

export const PREFIX = 'sesja.spots.';
export const VERSION = 1;
const MAX = 200;

const key = mapId => `${PREFIX}${mapId}`;

function sanitize(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src) || src.v !== VERSION || !Array.isArray(src.found)) return [];
  return [...new Set(src.found.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 80))].slice(0, MAX);
}

export function loadDiscovered(storage, mapId) {
  try {
    const text = storage ? storage.getItem(key(mapId)) : null;
    return text == null ? [] : sanitize(JSON.parse(text));
  } catch {
    return [];
  }
}

export function saveDiscovered(storage, mapId, ids) {
  if (!storage) return false;
  try {
    storage.setItem(key(mapId), JSON.stringify({ v: VERSION, found: sanitize({ v: VERSION, found: [...ids] }) }));
    return true;
  } catch {
    return false;
  }
}
