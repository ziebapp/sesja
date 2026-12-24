// Pump foil: logika pytania o balans telefonem (karta „Balans telefonem — Włącz”, pozycja w menu) i reguła
// stuknięcia-pompnięcia. Bez DOM-u: kartę i czujnik dostaje z zewnątrz, więc da się to sprawdzić testem.
//
// iOS daje dostęp do czujnika ruchu tylko z gestu, stąd karta. Karta bez odpowiedzi NIE znika z końcem jazdy
// (pierwszy foil kończy się zwykle po paru sekundach) i wraca przy każdym wejściu na wodę, dopóki gracz nie
// odpowie; „Nie teraz” da się cofnąć pozycją w menu.

// Ile razy gra sama ponawia pytanie, gdy system odrzuca wywołanie bez pokazania okna (dotknięcie nie było gestem).
export const ASK_RETRIES = 3;

// Co zapamiętać na następne wizyty po wyniku pytania: tylko prawdziwą odpowiedź systemu. 'retry' / 'failed'
// (okno się nie pokazało), 'later' i brak czujnika zostawiają poprzednią wartość.
export function rememberedAnswer(state, prev = '') {
  return state === 'denied' ? 'denied' : state === 'listening' || state === 'granted' ? 'granted' : prev;
}

// tilt: createTiltInput(…); card: { show(yesFn, noFn), hide(), open() };
// onResult(stan | 'later' | 'retry' | 'failed'): 'retry' = system odrzucił wywołanie, następne dotknięcie pyta znowu;
// 'failed' = odrzucił ASK_RETRIES razy, gra już nie pyta sama (zostaje pozycja w menu).
export function createTiltAsk({ tilt, card, onResult }) {
  let answered = false, pending = false, fails = 0;

  function request() {
    answered = true;
    pending = true;
    if (card.open()) card.hide();
    return tilt.request().then((state) => {
      pending = false;
      if (state === 'prompt') {
        // okno systemu się nie pokazało: gracz nie odpowiedział, więc pytanie (i karta przy wodzie) zostaje
        fails++;
        answered = fails >= ASK_RETRIES;
        state = answered ? 'failed' : 'retry';
        onResult(state);
        return state;
      }
      if (state !== 'denied' && state !== 'unavailable') tilt.calibrate();
      onResult(state);
      return state;
    });
  }
  function later() { answered = true; onResult('later'); }

  // Pierwsze dotknięcie gry (pointerup / touchend — to jest gest dla iOS): pytanie o czujnik ruchu raz, od razu
  // oknem systemu, bez własnej karty. remembered: odpowiedź z poprzedniej wizyty ('' | 'granted' | 'denied').
  // Po zapamiętanej odmowie nie pytamy sami drugi raz (zostaje pozycja w menu) i karta przy wodzie nie wraca.
  // Zwraca 'ask' (poszło pytanie; wynik przyjdzie przez onResult), 'skip' (odmowa z poprzedniej wizyty) albo stan czujnika.
  function firstTouch(remembered = '') {
    if (answered) return tilt.state;
    const state = tilt.check();
    if (remembered === 'denied') { answered = true; return 'skip'; }
    if (state !== 'prompt') return state;
    request();
    return 'ask';
  }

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
    firstTouch,
    answered: () => answered,
    waiting: () => pending || (!answered && card.open()),
  };
}

export function tiltMenuLabel(state, enabled) {
  const what = state === 'denied' ? 'zablokowany' : state === 'unavailable' ? 'brak czujnika'
    : state === 'granted' || state === 'listening' ? (enabled ? 'włączony' : 'wyłączony') : 'włącz';
  return `Balans telefonem (foil): ${what}`;
}

// Pozycja „balans telefonem w manualu i grindzie”: wyłącznik; bez zgody albo czujnika mówi, czego brakuje.
export function tiltBalanceLabel(state, enabled) {
  const what = state === 'denied' ? 'czujnik zablokowany' : state === 'unavailable' ? 'brak czujnika'
    : state === 'prompt' || state === 'idle' ? (enabled ? 'włącz czujnik' : 'wyłączony') : (enabled ? 'włączony' : 'wyłączony');
  return `Balans telefonem (manual, grind): ${what}`;
}

// Stuknięcie po prawej połowie ekranu = pompnięcie; nie liczą się przyciski dotykowe (Skok pompuje własną drogą),
// menu, minimapa i karta.
export function isPumpTap(e, width) {
  if (e.pointerType !== 'touch') return false;
  const t = e.target;
  if (t && t.closest && t.closest('.touch-btn,.menu,.minimap,.foil-card')) return false;
  return e.clientX >= width / 2;
}
