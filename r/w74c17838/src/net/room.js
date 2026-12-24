// Pokój gry wspólnej: identyfikator, miejsca (sloty) i decyzje o łączeniu. Czyste funkcje, bez sieci i DOM.
// Pokój to siatka do 8 przeglądarek bez gospodarza: każda zajmuje u brokera identyfikator
// „sesja-<pokój>-<0..7>” (pierwszy wolny) i łączy się bezpośrednio z pozostałymi.

export const ROOM_MAX = 8;
export const ROOM_ID_LEN = 8;
export const ROOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';   // bez znaków łatwych do pomylenia (i l o 0 1)
export const SLOT_COLORS = Object.freeze(['#ffd36b', '#6bd6ff', '#ff8d7a', '#9be37a', '#d7a3ff', '#ffb35c', '#7af0d2', '#ff9ed1']);
export const FULL_TEXT = `Pokój pełny (${ROOM_MAX}/${ROOM_MAX})`;

function cryptoFill(bytes) { globalThis.crypto.getRandomValues(bytes); return bytes; }

// Losowy identyfikator pokoju; fill(Uint8Array) wstrzykiwany w testach. Próbkowanie z odrzucaniem: bez skosu.
export function makeRoomId(fill = cryptoFill, len = ROOM_ID_LEN) {
  const n = ROOM_ALPHABET.length, limit = 256 - (256 % n);
  const buf = new Uint8Array(len * 2);
  let out = '';
  for (let guard = 0; out.length < len && guard < 64; guard++) {
    fill(buf);
    for (let i = 0; i < buf.length && out.length < len; i++) if (buf[i] < limit) out += ROOM_ALPHABET[buf[i] % n];
  }
  if (out.length < len) throw new Error('Brak losowych danych');
  return out;
}

// Identyfikator z adresu (?pokoj=): 6–24 znaki a–z, 0–9; inne → null.
export function normalizeRoomId(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return /^[a-z0-9]{6,24}$/.test(s) ? s : null;
}

export const slotId = (room, slot) => `sesja-${room}-${slot}`;

// Numer miejsca z identyfikatora brokera; −1, gdy to nie jest miejsce tego pokoju.
export function parseSlot(id, room) {
  if (typeof id !== 'string') return -1;
  const prefix = `sesja-${room}-`;
  if (!id.startsWith(prefix) || id.length !== prefix.length + 1) return -1;
  const n = id.charCodeAt(prefix.length) - 48;
  return n >= 0 && n < ROOM_MAX ? n : -1;
}

// Dwa połączenia z tym samym miejscem. Inny identyfikator sesji: druga strona przeładowała stronę, nowe
// zastępuje stare. Ten sam: jeśli stare milczy (stale) albo zaczęła je ta sama strona co nowe, to jest
// ponowne połączenie po zerwaniu i wygrywa nowe. Zostaje przypadek, gdy obie strony zadzwoniły naraz:
// wygrywa połączenie zaczęte przez niższe miejsce (obie strony liczą tak samo, więc wybierają to samo).
export function resolveDuplicate(cur, next) {
  if (cur.sid !== next.sid || cur.stale) return 'replace';
  return next.initiator <= cur.initiator ? 'replace' : 'keep';
}

export function maskOf(slots) {
  let m = 0;
  for (const s of slots) if (Number.isInteger(s) && s >= 0 && s < ROOM_MAX) m |= 1 << s;
  return m;
}

// Miejsca, do których warto zadzwonić: są w masce (ktoś je widzi albo sprawdzamy wszystkie), nie są nasze,
// nie mamy z nimi połączenia i ostatnia próba była dawniej niż minGap.
export function slotsToDial({ mask = (1 << ROOM_MAX) - 1, self, has, lastDial, now, minGap = 0 }) {
  const out = [];
  for (let j = 0; j < ROOM_MAX; j++) {
    if (j === self || !((mask >> j) & 1) || has(j)) continue;
    if (now - lastDial[j] < minGap) continue;
    out.push(j);
  }
  return out;
}

// Odstęp przed kolejną próbą połączenia z brokerem: 1, 2, 4 … najwyżej 30 s.
export function backoffMs(attempt) {
  const a = Number.isFinite(attempt) ? Math.max(0, Math.min(10, Math.floor(attempt))) : 0;
  return Math.min(30000, 1000 * 2 ** a);
}

// Adres pokoju do wysłania: ten sam plik gry, tylko ?pokoj= (i opcjonalnie ?gracz= dla linku imiennego).
export function roomLink(href, room, nick = '') {
  const u = new URL(href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('pokoj', room);
  if (nick) u.searchParams.set('gracz', nick);
  return u.toString();
}

// Adres bieżącej karty po wejściu do pokoju albo wyjściu: pozostałe parametry zostają.
export function withRoomParam(href, room) {
  const u = new URL(href);
  if (room) u.searchParams.set('pokoj', room);
  else u.searchParams.delete('pokoj');
  return u.toString();
}
