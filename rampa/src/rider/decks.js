// Deska ridera: grafika na spodzie blatu, kolor kółek i trucków. Czyste dane i funkcje (bez three i DOM):
// korzysta z nich panel „Graj razem”, zapis w przeglądarce, wiadomości między graczami, model deski
// i narzędzie tools/deski (obrys blatu). Grafiki „tilla-*” to projekty właściciela gry, wyprostowane ze zdjęć.
// Identyfikatory i kolejność palet są częścią zapisu i protokołu: nowe pozycje tylko na końcu.

const deck = (id, name, file, tile) => Object.freeze({ id, name, file, tile });
// file: plik w assets/deski/ (null = sam blat z kodu, barwiona sklejka); tile: tło kafelka w panelu, zanim wczyta się miniatura
export const DECKS = Object.freeze([
  deck('naturalna', 'Naturalna', null, '#7a2a22'),
  deck('tilla-czerwone-swiatlo', 'Czerwone światło', 'tilla-czerwone-swiatlo', '#150b0b'),
  deck('tilla-roz', 'Róż', 'tilla-roz', '#d63f95'),
  deck('tilla-crime', 'Crime', 'tilla-crime', '#e9e7e2'),
  deck('tilla-linia', 'Linia', 'tilla-linia', '#0d0d0e'),
  deck('tilla-zielona', 'Zielona', 'tilla-zielona', '#1f3a26'),
  deck('tilla-gwiazda', 'Gwiazda', 'tilla-gwiazda', '#0d0d0e'),
]);
export const DEFAULT_DECK = DECKS[0].id;
export const DECK_TEX = Object.freeze({ w: 256, h: 1024 });        // pełna grafika; połowa wymiaru: plik <id>-pol.jpg

const color = (id, name, hex) => Object.freeze({ id, name, hex });
export const WHEELS = Object.freeze([
  color('cream', 'kremowe', 0xece4cf), color('white', 'białe', 0xf6f6f2), color('black', 'czarne', 0x1b1b1e),
  color('red', 'czerwone', 0xc22a2a), color('green', 'zielone', 0x2f8f4a), color('purple', 'fioletowe', 0x7a3fb0),
]);
// marble: fioletowy marmurek (jak na różowej desce właściciela) — wzór rysuje shader deski
export const TRUCKS = Object.freeze([
  Object.freeze({ id: 'raw', name: 'surowe', hex: 0x8f9398, marble: false }),
  Object.freeze({ id: 'black', name: 'czarne', hex: 0x1d1e21, marble: false }),
  Object.freeze({ id: 'marble', name: 'fioletowy marmur', hex: 0x6a3d9a, marble: true }),
]);
// Sprzęt domyślny: zwykła deska, kremowe kółka, surowe trucki (jak przed wyborem desek).
export const DEFAULT_SETUP = Object.freeze({ deck: DEFAULT_DECK, wheels: 0, trucks: 0 });

const DECK_INDEX = new Map(DECKS.map((d, i) => [d.id, i]));
export const deckIndex = id => (DECK_INDEX.has(id) ? DECK_INDEX.get(id) : 0);
export const deckById = id => DECKS[deckIndex(id)];
const inList = (v, list) => (Number.isInteger(v) && v >= 0 && v < list.length ? v : 0);

// Cokolwiek → poprawny sprzęt { deck, wheels, trucks } (zawsze nowy obiekt). Nieznana deska albo kolor → domyślne. Nie rzuca.
export function cleanSetup(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    deck: typeof o.deck === 'string' && DECK_INDEX.has(o.deck) ? o.deck : DEFAULT_DECK,
    wheels: inList(o.wheels, WHEELS),
    trucks: inList(o.trucks, TRUCKS),
  };
}
export const sameSetup = (a, b) => a.deck === b.deck && a.wheels === b.wheels && a.trucks === b.trucks;

// Tekst „tilla-roz,2,1” (zapis, adres ?deska=) → sprzęt; pusty albo zły → null. Sama nazwa deski też wystarcza.
export function parseSetup(text) {
  if (typeof text !== 'string') return null;
  const m = /^([a-z0-9-]{1,40})(?:,(\d{1,2}),(\d{1,2}))?$/.exec(text.trim());
  if (!m || !DECK_INDEX.has(m[1])) return null;
  return cleanSetup({ deck: m[1], wheels: m[2] === undefined ? 0 : Number(m[2]), trucks: m[3] === undefined ? 0 : Number(m[3]) });
}
export const formatSetup = (s) => { const c = cleanSetup(s); return `${c.deck},${c.wheels},${c.trucks}`; };

// Plik grafiki względem katalogu assets/deski/ (null dla deski bez grafiki). half: połowa wymiaru (najniższa jakość, miniatury).
export function deckFile(id, half = false) {
  const d = deckById(id);
  return d.file ? `${d.file}${half ? '-pol' : ''}.jpg` : null;
}

// Obrys blatu: połowa szerokości (0..1 połowy największej) w miejscu t wzdłuż deski (0 = czubek nosa, 1 = koniec ogona)
// przy stosunku długość : szerokość = aspect. Końce to półkola — ten sam kształt ma siatka blatu (rider.js).
export function deckHalfWidth(t, aspect = DECK_TEX.h / DECK_TEX.w) {
  if (!(t >= 0 && t <= 1)) return 0;
  const d = Math.min(t, 1 - t) * aspect * 2;          // odległość od końca w połowach szerokości
  return d >= 1 ? 1 : Math.sqrt(1 - (1 - d) * (1 - d));
}

// Współrzędna v tekstury dla położenia z wzdłuż deski (nos na +z, długość len). W three.js (flipY) v = 1 to górny
// brzeg obrazu, a grafiki mają nos u góry — więc nos dostaje v = 1.
export const deckV = (z, len) => z / len + 0.5;
// Współrzędna u dla położenia x w poprzek (szerokość width). Spód deski oglądany od dołu z nosem u góry ma +x po prawej
// (y × z = x), więc u rośnie z x i napisy na spodzie nie są lustrzane.
export const deckU = (x, width) => x / width + 0.5;
