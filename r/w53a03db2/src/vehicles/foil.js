// Pump foil: jedyne miejsce z liczbami strojenia trybu foil (fizyka: src/physics/ride-foil.js).
// Deska wjeżdża na wodę z prędkością ≥ minEntry i staje się pump foilem: gracz pompuje stuknięciami
// w rytmie pump.period i balansuje przechyłem telefonu (albo drążkiem / strzałkami).
// Prędkości (minEntry, stallSpeed, cruise, exitSpeed) mnoży tempo jazdy z ustawień, jak prędkości deski;
// czasy, wysokości i kąty zostają te same w każdym tempie.
import { VEHICLES } from './params.js';

const deg = Math.PI / 180;

export const FOIL = {
  minEntry: 3.5,            // m/s: wolniejszy wjazd do wody = powrót bezpieczeństwa jak dawniej
  stallSpeed: 2.6,          // m/s: poniżej skrzydło przestaje nieść
  cruise: 5.5,              // m/s: średnia prędkość przy pompowaniu w idealnym rytmie
  entryCap: 1.25,           // × cruise: szybszy wjazd jest przycinany
  exitSpeed: 3.0,           // m/s: od tej prędkości wjazd na niski brzeg zachowuje pęd
  exitKeep: 0.8,            // część prędkości po wjeździe na brzeg
  levelRate: 1.5,           // m/s: tempo, w jakim lustro pod deską dochodzi do poziomu tafli (baseny różnią się o 0,25 m)
  maxBank: 0.35,            // m: najwyższy brzeg, na który da się wjechać
  exitReach: 1.5, exitInset: 0.1,   // m: przy wjeździe foil pokonuje od razu stopień brzegu (krawężnik) w tym zasięgu i staje tyle za licem
  cornerReach: 1.0,         // m: niski ląd, za którym w tej odległości na kursie znów jest woda, to ząbek brzegu — foil przelatuje nad nim
  dry: { step: 0.25, reach: 8, ring: 0.75, flatNy: 0.999, level: 0.02, up: 0.5 },   // powrót po upadku: szukanie suchego, płaskiego miejsca (krok, zasięg, promień kręgu, płaskość, różnica wysokości w kręgu, zakres sondy)
  radius: 0.25, height: 1.7,   // bryła do sweepBody
  headroom: 1.6,            // m: najniższy prześwit pomostu nad taflą, pod którym foil przepływa (niższy spód zatrzymuje jak brzeg)
  rideH: 0.585,
  hLow: 0.18, hSpeed: 0.30, hPump: 0.17,   // m: wysokość docelowa = hLow + hSpeed·(prędkość względem przelotowej) + hPump·(energia pompowania)              // m: wysokość deski nad wodą bez trymu
  hMin: 0.33, hMax: 0.85,   // m: bezpieczne pasmo (wskaźnik HUD)
  breachH: 0.91,            // m: powyżej skrzydło wychodzi z wody
  touchH: 0.05,             // m: poniżej deska siada na wodzie
  entryH: 0.10, entryHv: 1.2,  // m i m/s: start tuż nad wodą, skrzydło wynosi deskę
  trimUp: 0.35, trimDown: 0.47,   // m: zmiana wysokości docelowej przy pełnym wychyleniu w tył / w przód
  pump: {
    period: 0.75,           // s: naturalny rytm
    tol: 0.13,              // s: okno pełnej jakości wokół period
    spam: 0.45,             // × period: szybsze stuknięcia to klepanie (qSpam)
    qSpam: 0.05, qLate: 0.55, lateAt: 2.0,   // jakość klepania; jakość spóźnionego pompnięcia od lateAt × period
    good: 0.85, ok: 0.40,   // progi ocen: zielona / żółta / czerwona
    bob: 0.9, rise: 0.75, liftGain: 0.5, liftTau: 1.0,   // m/s w górę za dobre pompnięcie; przyrost i zanik (s) energii pompowania
                  // m/s: każde pompnięcie wciska deskę w dół, sprężyna skrzydła oddaje
    pitch: 5 * deg,         // rad: kiwnięcie nosa przy pompnięciu
    spamKick: 0.55,         // m/s: klepanie rozhuśtuje wysokość (na przemian góra / dół)
    pulseT: 0.32,           // s: czas ugięcia kolan po stuknięciu (dla animacji)
  },
  drag: { tau: 7.5 },       // s: stała czasowa wytracania prędkości (impuls pompnięcia = cruise · period / tau)
  lift: {
    omega: 7, zeta: 0.6,    // sprężyna wysokości
    fade: 0.8,              // × stallSpeed: przy tej prędkości siły nośnej już nie ma
    sinkG: 3.2,             // m/s²: opadanie bez siły nośnej
    breachT: 0.35, breachG: 6, breachKeep: 0.88,   // wyjście skrzydła z wody: czas bez nośności, opadanie, strata prędkości
    pitchTrim: 7 * deg, pitchTau: 0.12,
  },
  roll: {
    max: 42 * deg,          // rad: większy przechył = upadek
    lean: 24 * deg,         // rad: przechył przy pełnym wychyleniu sterowania
    tau: 0.22,              // s: nadążanie przechyłu za sterowaniem
    wob0: 2 * deg, wobGrow: 0.1 * deg, wobMax: 5 * deg,   // chwianie: start, przyrost na sekundę, limit
    wobBad: 5 * deg,       // rad: dodatkowe chwianie przy pełnym „złym rytmie”
    badGain: 0.5, badDecay: 2.5,   // przyrost złego rytmu na pompnięcie (× (1 − jakość)) i czas zaniku, s
    f1: 0.31, f2: 0.83,     // Hz: dwie składowe chwiania
    minRadius: 6,           // m: najciaśniejszy skręt przy prędkości cruise
  },
  edge: { margin: 14, turn: 1.8, drift: 1.5, wallTurn: 4, escHold: 1.0 },   // prąd przy granicy mapy: pas, obrót rad/s, znoszenie × cruise; obrót przy ścianie strefy rad/s i czas trzymania kierunku ucieczki, s
  splashT: 1.1, sinkDepth: -0.45, sinkRate: 1.3,   // upadek: czas do powrotu, głębokość i tempo zanurzania
  points: { perM: 10, bonusAt: 200 },   // punkty triku: perM · m · (1 + m / bonusAt)
};

// Mnożnik tempa jazdy: z parametrów pojazdu po applyTempo (tylko odczyt).
export function foilTempo(P) {
  const base = VEHICLES.skateboard.drive.cruise, c = P && P.drive ? P.drive.cruise : NaN;
  return c > 0 && Number.isFinite(c) ? c / base : 1;
}

// Impuls prędkości jednego idealnego pompnięcia przy tempie 1 (wynika z cruise, period i tau).
export const pumpDv = (F = FOIL) => F.cruise * F.pump.period / F.drag.tau;

// Punkty triku „Pump Foil” za dystans bez dotknięcia wody.
export function foilPoints(dist, F = FOIL) {
  const d = Math.max(0, Number.isFinite(dist) ? dist : 0);
  return Math.round(F.points.perM * d * (1 + d / F.points.bonusAt));
}
