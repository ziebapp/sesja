// Ściąga sterowania w menu dla BMX (role przycisków z docs/koncept/bmx-projekt-szkic.md, pkt 4.1).
// Bary są też w przycisku hopa (kierunek przy puszczeniu), a na ekranie dotykowym przycisku „Bary” nie ma; obrót w powietrzu robi gałka.
// Opisuje to, co działa dziś; wyjazd z fakie, kickturn, tap i wall ride dojdą razem z ich mechaniką.
export const BMX_CHEATS = {
  keyboard: [
    ['← →', 'skręt, w powietrzu obrót'], ['↑', 'pedałowanie'], ['↓', 'hamowanie stopą o oponę (bez hamulca)'],
    ['↓ ↑ szybko', 'manual (↑ ↓: nose manual)'],
    ['D / Spacja', 'bunny hop: przytrzymaj i puść'],
    ['Strzałka w przysiadzie', 'bary przy wybiciu: ← → barspin w tę stronę, ↑ x-up, ↓ tailwhip (↓← ↓→: w lewo, w prawo)'],
    ['F', 'bary od razu w locie: barspin, ↑ x-up, ← → ↓ tailwhip'],
    ['G', 'styl: no-footer, ↑ no-hander, ← → tabletop, ↓ turndown (trzymaj, puść przed lądowaniem)'],
    ['S', 'pegi: wymuś z dala, na krawędzi zejdź w bok (krawędź łapie się sama)'],
    ['Q / E', 'obrót w powietrzu'], ['E', 'przenieś / postaw ławkę'],
    ['2 4 6 8 (numeryczna)', 'hop, bary, styl, pegi'],
    ['T', 'znacznik'], ['R', 'powrót do znacznika'], ['M', 'muzyka'], ['N', 'mapa miasta'], ['Esc', 'menu'],
  ],
  gamepad: [
    ['Lewa gałka', 'skręt, obrót, balans'], ['RT / LT', 'pedałowanie / hamowanie'], ['A', 'bunny hop'],
    ['Gałka w przysiadzie', 'bary przy wybiciu: ← → barspin, ↑ x-up, ↓ tailwhip'],
    ['X', 'bary od razu w locie'], ['B', 'styl'], ['Y', 'pegi: wymuś z dala, na krawędzi zejdź w bok'], ['LB / RB', 'obrót w powietrzu'],
    ['Prawa gałka (wciśnij)', 'przenieś / postaw ławkę'],
    ['Krzyżak ↑ / ↓', 'znacznik / powrót'], ['Start', 'menu'],
    ['W menu', 'krzyżak ↑ ↓ wybór, A zmienia, B albo Start zamyka'],
  ],
  touch: [
    ['Lewa połowa ekranu', 'gałka: do przodu pedałowanie, do tyłu hamowanie'],
    ['Przyciski z prawej', 'dół hop, prawo styl, góra pegi'],
    ['Obrót', 'w powietrzu drążek w bok = obrót'],
    ['Hop: przytrzymaj i puść', 'bunny hop; przesuń palec przed puszczeniem: bary'],
    ['Kierunek palca', '← → barspin w tę stronę, ↑ x-up, ↓ tailwhip (skosy w dół: w lewo, w prawo)'],
    ['Ławka nad przyciskami', 'przenieś / postaw ławkę (przy ławce)'],
    ['Ikony u góry', 'znacznik, powrót, muzyka, menu'],
    ['Minimapa w rogu', 'dotknij: mapa miasta'],
  ],
};
