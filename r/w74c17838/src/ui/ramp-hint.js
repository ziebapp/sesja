// Podpowiedź przy wjeździe na rampę: pierwsze trzy razy krótki komunikat HUD (nie okno). Licznik w localStorage
// (klucz sesja.rampHint); storage wstrzykiwany, wyjątki ze storage nie przerywają gry (wtedy licznik żyje do
// zamknięcia karty).
export const RAMP_HINT = 'Rampa: puść drążek, jedzie sama · Skok przy krawędzi = wylot · bez skoku = grind / stall';
export const RAMP_HINT_KEY = 'sesja.rampHint';
export const RAMP_HINT_TIMES = 3;

// show(text): np. hud.showMessage. Zwraca { update(onRamp) → true, gdy pokazał podpowiedź, shown() }.
export function createRampHint(storage, show) {
  let n = 0, was = false;
  try { const v = Number(storage && storage.getItem(RAMP_HINT_KEY)); if (Number.isFinite(v) && v > 0) n = Math.floor(v); } catch { /* brak storage */ }
  return {
    shown: () => n,
    update(onRamp) {
      const enter = !!onRamp && !was;
      was = !!onRamp;
      if (!enter || n >= RAMP_HINT_TIMES) return false;
      n++;
      try { if (storage) storage.setItem(RAMP_HINT_KEY, String(n)); } catch { /* tryb prywatny */ }
      show(RAMP_HINT);
      return true;
    },
  };
}
