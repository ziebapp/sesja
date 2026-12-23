// Nick gracza do gry wspólnej w localStorage (klucz sesja.nick). Storage wstrzykiwany; nic tu nie rzuca.
import { cleanNick } from '../net/protocol.js';

export const KEY = 'sesja.nick';

export function loadNick(storage) {
  try {
    return cleanNick(storage ? storage.getItem(KEY) : '');
  } catch {
    return '';
  }
}

export function saveNick(storage, nick) {
  if (!storage) return false;
  try {
    storage.setItem(KEY, cleanNick(nick));
    return true;
  } catch {
    return false;
  }
}

// Nick na start: z adresu (?gracz=, link imienny) ma pierwszeństwo przed zapisanym.
export function initialNick(param, storage) {
  return cleanNick(typeof param === 'string' ? param : '') || loadNick(storage);
}

// Gdy gracz nic nie wpisał (np. gra padem): „Gracz 123”. fill(Uint8Array) wstrzykiwany w testach.
export function defaultNick(fill = bytes => globalThis.crypto.getRandomValues(bytes)) {
  const b = fill(new Uint8Array(2));
  return `Gracz ${100 + ((b[0] << 8) | b[1]) % 900}`;
}
