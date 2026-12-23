// Strój ridera: kolor bluzy, spodni i czapki jako trzy numery z palet. Czyste dane i funkcje (bez three i DOM):
// korzysta z nich panel „Graj razem”, zapis w przeglądarce, wiadomości między graczami i materiał postaci.
// Kolejność kolorów w paletach jest częścią protokołu i zapisu: nowe kolory tylko na końcu.

const entry = (id, name, hex, keep = false) => Object.freeze({ id, name, hex, keep });
// keep: kolor z tekstury postaci zostaje bez zmian (tak postać została namalowana)
const TOPS = [
  ['black', 'czarny', 0x15161a, true], ['graphite', 'grafitowy', 0x3d4046], ['white', 'biały', 0xecebe6],
  ['navy', 'granatowy', 0x1c2a52], ['forest', 'butelkowa zieleń', 0x21492f], ['burgundy', 'bordowy', 0x611b29],
  ['mustard', 'musztardowy', 0xc9992b], ['sky', 'błękitny', 0x7fb2dc],
];
export const OUTFIT_PARTS = Object.freeze([
  Object.freeze({ key: 'hoodie', label: 'Bluza', colors: Object.freeze(TOPS.map(c => entry(...c))) }),
  Object.freeze({ key: 'pants', label: 'Spodnie', colors: Object.freeze([
    entry('washed', 'sprany jeans', 0x6e8fb8, true), entry('indigo', 'ciemny jeans', 0x232f52), entry('black', 'czarne', 0x17181b),
    entry('grey', 'szare', 0x7c7f85), entry('khaki', 'khaki', 0xb09a6b), entry('olive', 'oliwkowe', 0x4f5632),
    entry('white', 'białe', 0xe9e7e1), entry('brown', 'brązowe', 0x5a4030),
  ]) }),
  Object.freeze({ key: 'cap', label: 'Czapka', colors: Object.freeze(TOPS.map(c => entry(...c))) }),
]);
export const OUTFIT_LEN = OUTFIT_PARTS.length;
export const DEFAULT_OUTFIT = Object.freeze([0, 0, 0]);       // czarna bluza, sprany jeans, czarna czapka

// Jeden numer koloru: liczba całkowita z palety; wszystko inne (tekst, ułamek, spoza zakresu) → domyślny.
function index(v, part) {
  return Number.isInteger(v) && v >= 0 && v < OUTFIT_PARTS[part].colors.length ? v : DEFAULT_OUTFIT[part];
}

// Cokolwiek → poprawny strój [bluza, spodnie, czapka] (zawsze nowa tablica). Nie rzuca.
export function cleanOutfit(v) {
  const a = Array.isArray(v) ? v : [];
  return [index(a[0], 0), index(a[1], 1), index(a[2], 2)];
}

export const sameOutfit = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

// Tekst „3,0,5” (adres ?stroj=, zapis) → strój; pusty albo zły → null.
export function parseOutfit(text) {
  if (typeof text !== 'string' || !/^\d{1,2}(,\d{1,2}){2}$/.test(text.trim())) return null;
  return cleanOutfit(text.trim().split(',').map(Number));
}

// Kolory do materiału: [{ hex, keep }, …] w kolejności bluza, spodnie, czapka.
export function outfitColors(outfit) {
  const o = cleanOutfit(outfit);
  return OUTFIT_PARTS.map((p, i) => p.colors[o[i]]);
}

export const cssColor = hex => '#' + hex.toString(16).padStart(6, '0');
