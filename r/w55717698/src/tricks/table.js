// Tabela trików deskorolki. Obroty deski w stopniach dla regular (stanceSign = 1); goofy to lustro
// (kąty × stanceSign, kierunki lewo/prawo zamienione), więc kickflip zawsze leci w stronę pięt.
// air:
//   flick — kierunek przy puszczeniu skoku (palec przesunięty na przycisku Skok, strzałka albo gałka
//           wciśnięta w przysiadzie); trik startuje razem z wybiciem,
//   dirs  — kierunki skrótu „flip teraz” (F / X) w locie; chwyty: skosy rzutowane na poziom,
//   tap   — drugie stuknięcie skoku tuż po wybiciu (timing.tapWindow),
//   time  — czas obrotu w s; obrót kończy się na timing.lockUntil tego czasu, reszta to złapanie deski,
//   roll  — obrót wokół osi podłużnej (kickflip < 0: krawędź od pięt idzie w dół),
//   yaw   — obrót wokół pionu (backside shove-it < 0: ogon idzie za plecy),
//   pitch — chwilowe uniesienie nosa w połowie triku (hardflip: deska przechodzi pionowo między nogami),
//   wrap  — obrót wokół osi poprzecznej przez tylną stopę (impossible),
//   pts   — punkty za trudność.
// grind: wybór według składowej pionowej grindDir; L/R w stronę krawędzi → toward, od krawędzi → jak C.
// Przedrostek strony z sidePrefix. Gdy fizyka podaje odmianę (grindStart.variant, z kąta deski do krawędzi),
// nazwa i poza idą z wpisu o tym id.

export const SKATEBOARD_TRICKS = {
  air: [
    { id: 'kickflip',   name: 'Kickflip',        button: 'flip', dirs: ['C', 'L'], flick: 'L',  type: 'flip', time: 0.40, roll: -360, yaw: 0,    pts: 100 },
    { id: 'heelflip',   name: 'Heelflip',        button: 'flip', dirs: ['R'],      flick: 'R',  type: 'flip', time: 0.40, roll: 360,  yaw: 0,    pts: 110 },
    { id: 'popShove',   name: 'Pop Shove-it',    button: 'flip', dirs: ['D'],      flick: 'D',  type: 'flip', time: 0.35, roll: 0,    yaw: -180, pts: 80 },
    { id: 'fsShove',    name: 'FS Shove-it',     button: 'flip', dirs: ['U'],      tap: true,   type: 'flip', time: 0.35, roll: 0,    yaw: 180,  pts: 90 },
    { id: 'impossible', name: 'Impossible',      button: 'flip', dirs: [],         flick: 'U',  type: 'flip', time: 0.50, roll: 0,    yaw: 0,    wrap: 360, pts: 250 },
    { id: 'varialKick', name: 'Varial Kickflip', button: 'flip', dirs: ['DL'],     flick: 'DL', type: 'flip', time: 0.45, roll: -360, yaw: -180, pts: 180 },
    { id: 'hardflip',   name: 'Hardflip',        button: 'flip', dirs: ['DR'],     flick: 'DR', type: 'flip', time: 0.50, roll: -360, yaw: 180,  pitch: 55, pts: 260 },
    { id: 'treFlip',    name: '360 Flip',        button: 'flip', dirs: ['UL'],     flick: 'UL', type: 'flip', time: 0.50, roll: -360, yaw: -360, pts: 280 },
    { id: 'laserFlip',  name: 'Laser Flip',      button: 'flip', dirs: ['UR'],     flick: 'UR', type: 'flip', time: 0.55, roll: 360,  yaw: 360,  pts: 300 },
    { id: 'indy',     name: 'Indy',     button: 'grab', dirs: ['C', 'R'], type: 'grab', pts: 120 },
    { id: 'melon',    name: 'Melon',    button: 'grab', dirs: ['L'],      type: 'grab', pts: 120 },
    { id: 'nosegrab', name: 'Nosegrab', button: 'grab', dirs: ['U'],      type: 'grab', pts: 130 },
    { id: 'tailgrab', name: 'Tailgrab', button: 'grab', dirs: ['D'],      type: 'grab', pts: 130 },
  ],
  grind: {
    C:      { id: 'fiftyFifty', name: '50-50',     contact: 'both',  lockYaw: 0 },
    D:      { id: 'fiveO',      name: '5-0',       contact: 'back',  lockYaw: 0 },
    U:      { id: 'nosegrind',  name: 'Nosegrind', contact: 'front', lockYaw: 0 },
    toward: { id: 'boardslide', name: 'Boardslide', contact: 'deck', lockYaw: 90 },
    // odmiany wybierane przez fizykę z kąta deski do krawędzi (grindStart.variant = id): kąt niesie yaw ridera,
    // więc lockYaw 0. C/D/U/toward wyżej zostają dla zdarzeń bez odmiany (wybór drążkiem przy wciśnięciu Grind).
    lipslide:  { id: 'lipslide',  name: 'Lipslide',  contact: 'deck',  lockYaw: 0 },
    smith:     { id: 'smith',     name: 'Smith',     contact: 'back',  lockYaw: 0 },
    feeble:    { id: 'feeble',    name: 'Feeble',    contact: 'back',  lockYaw: 0 },
    crooked:   { id: 'crooked',   name: 'Crooked',   contact: 'front', lockYaw: 0 },
    noseslide: { id: 'noseslide', name: 'Noseslide', contact: 'front', lockYaw: 0 },
    tailslide: { id: 'tailslide', name: 'Tailslide', contact: 'back',  lockYaw: 0 },
  },
  sidePrefix: { toe: 'FS', heel: 'BS' },
  // [rampy] stalle na copingu rampy (physics/ride-ramp.js, lipDecision): slot z prędkości najazdu (low / mid / high)
  // albo z drążka przy trzymanym Grindzie (U, D, side). Wyjście przodem / tyłem: lipExit w params-ramp.js.
  lip: {
    low:  { id: 'rockFakie', name: 'Rock to Fakie', contact: 'deck' },
    mid:  { id: 'axleStall', name: 'Axle Stall',    contact: 'both' },
    high: { id: 'disaster',  name: 'Disaster',      contact: 'deck' },
    U:    { id: 'noseStall', name: 'Nose Stall',    contact: 'front' },
    D:    { id: 'tailStall', name: 'Tail Stall',    contact: 'back' },
    side: { id: 'rockRoll',  name: 'Rock and Roll', contact: 'deck' },
  },
  manual: {
    back: { id: 'manual',     name: 'Manual' },
    nose: { id: 'noseManual', name: 'Nose Manual' },
  },
  // powerslide po lądowaniu bokiem (fizyka: slideEnd): pozycja w linii, gdy skończył się jazdą dalej
  slide: { id: 'powerslide', name: 'Powerslide' },
  timing: {
    dirWait: 0.05,       // s: wciśnięcie z C czeka na kierunek
    preBuffer: 0.10,     // s: wciśnięcie przed wybiciem startuje przy wybiciu
    lockUntil: 0.9,      // postęp flipa, od którego deska jest obrócona do końca i trik zaliczony
    tapWindow: 0.25,     // s po wybiciu: drugie stuknięcie skoku daje trik z tap
    grabMinAirLeft: 0.40,
    grabIn: 0.15, grabMinHold: 0.10, grabOut: 0.15,
    manualName: 0.3,     // s manuala do nazwania
    slideMinT: 0.1, slideMinSpeed: 2,   // powerslide liczy się jako trik od tego czasu szurania i prędkości wejścia
  },
};

export const FLICK_DIRS = ['U', 'UR', 'R', 'DR', 'D', 'DL', 'L', 'UL'];

// Lustro lewo/prawo kierunku ('UL' ↔ 'UR'); goofy czyta tabelę przez lustro.
export function mirrorDir(dir) {
  return dir.replace(/[LR]/, c => (c === 'L' ? 'R' : 'L'));
}
const forStance = (dir, stanceSign) => (stanceSign < 0 ? mirrorDir(dir) : dir);

// Trik dla kierunku przy puszczeniu skoku (kierunek ekranowy, stanceSign ridera) albo null.
export function flickEntry(table, dir, stanceSign = 1) {
  if (!dir || dir === 'C') return null;
  const d = forStance(dir, stanceSign);
  return table.air.find(e => e.flick === d) || null;
}

// Trik skrótu „flip teraz” (pełne 8 kierunków i C) albo null.
export function flipEntry(table, dir, stanceSign = 1) {
  const d = forStance(dir || 'C', stanceSign);
  return table.air.find(e => e.button === 'flip' && e.dirs.includes(d)) || null;
}

// Trik drugiego stuknięcia skoku.
export function tapEntry(table) {
  return table.air.find(e => e.tap) || null;
}

// Mapa kierunek → nazwa triku dla podpowiedzi (pierścień pod palcem, ściąga).
export function flickMap(table, stanceSign = 1) {
  const out = {};
  for (const d of FLICK_DIRS) { const e = flickEntry(table, d, stanceSign); out[d] = e ? e.name : ''; }
  return out;
}

// Tabela BMX (atrapa do czasu automatu rowerowego) mieszka w osobnym pliku.
export { BMX_TRICKS } from './table-bmx.js';
