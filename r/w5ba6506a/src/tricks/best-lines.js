// Najlepsza linia sesji osobno dla każdego sprzętu. Kombo trzyma jedną (combo.best); przy zmianie sprzętu
// bieżąca jest odkładana pod starym sprzętem, a kombo dostaje tę zapamiętaną dla nowego. Bez DOM i three.js.

export function createBestLines() {
  return { by: {} };
}

// Odkłada combo.best pod `from` i wstawia do kombo najlepszą linię sprzętu `to` (albo null).
export function swapBestLine(store, combo, from, to) {
  if (from != null) store.by[from] = combo.best;
  combo.best = (to != null && store.by[to]) || null;
  return combo.best;
}

export const bestLineOf = (store, combo, current, id) => (id === current ? combo.best : store.by[id] || null);
