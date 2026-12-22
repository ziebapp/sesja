// Pump foil: logika pytania o balans telefonem (karta „Balans telefonem — Włącz”, pozycja w menu) i reguła
// stuknięcia-pompnięcia. Bez DOM-u: kartę i czujnik dostaje z zewnątrz, więc da się to sprawdzić testem.
//
// iOS daje dostęp do czujnika ruchu tylko z gestu, stąd karta. Karta bez odpowiedzi NIE znika z końcem jazdy
// (pierwszy foil kończy się zwykle po paru sekundach) i wraca przy każdym wejściu na wodę, dopóki gracz nie
// odpowie; „Nie teraz” da się cofnąć pozycją w menu.

// tilt: createTiltInput(…); card: { show(yesFn, noFn), hide(), open() }; onResult(stan | 'later').
export function createTiltAsk({ tilt, card, onResult }) {
  let answered = false, pending = false;

  function request() {
    answered = true;
    pending = true;
    if (card.open()) card.hide();
    return tilt.request().then((state) => {
      pending = false;
      if (state !== 'denied' && state !== 'unavailable') tilt.calibrate();
      onResult(state);
      return state;
    });
  }
  function later() { answered = true; onResult('later'); }

  return {
    // wejście na wodę: 'card' = pokazana karta (podpowiedź po odpowiedzi), 'hint' = od razu podpowiedź
    start() {
      const state = tilt.check();
      tilt.calibrate();                       // tak, jak gracz trzyma telefon w tej chwili = poziom
      if (state !== 'prompt' || answered) return 'hint';
      if (!card.open()) card.show(request, later);
      return 'card';
    },
    end() { /* karta bez odpowiedzi zostaje: stuknięcie „Włącz” na lądzie też jest gestem */ },
    request,                                  // pozycja w menu (z gestu)
    answered: () => answered,
    waiting: () => pending || (!answered && card.open()),
  };
}

export function tiltMenuLabel(state, enabled) {
  const what = state === 'denied' ? 'zablokowany' : state === 'unavailable' ? 'brak czujnika'
    : state === 'granted' || state === 'listening' ? (enabled ? 'włączony' : 'wyłączony') : 'włącz';
  return `Balans telefonem (foil): ${what}`;
}

// Stuknięcie po prawej połowie ekranu = pompnięcie; nie liczą się przyciski dotykowe (Skok pompuje własną drogą),
// menu, minimapa i karta.
export function isPumpTap(e, width) {
  if (e.pointerType !== 'touch') return false;
  const t = e.target;
  if (t && t.closest && t.closest('.touch-btn,.menu,.minimap,.foil-card')) return false;
  return e.clientX >= width / 2;
}
