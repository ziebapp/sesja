// Tabela trików BMX — ATRAPA (zadanie 1 z docs/koncept/bmx-projekt-szkic.md, pkt 9.2).
// Ma kształt, który rozumie dzisiejszy automat deski (tricks.js): przyciski i kierunki z pkt 4.2 dają już
// rowerowe nazwy, a napisy przycisków są z pkt 4.1. Pola rowerowe (channel, profile, minHop, minAirLeft,
// variants, naming, lineEnd, fakieLineHold) czekają na automat rowerowy (zadanie 9); do tego czasu:
//  - roll / yaw obracają tym, co jest narysowane (dziś deską), tylko żeby trik było widać;
//  - grind wybierany jest jak na desce (C, D, U, „do krawędzi”), a strona z krawędzi deski: toe bez przedrostka,
//    heel → „Opposite”; pełny wybór siedmiu wariantów robi fizyka pegów (zadanie 7) z P.grind.variants.
// Kierunek przy puszczeniu hopa (flick, jak flip w przycisku skoku na desce): ← → barspin w tę stronę,
// ↑ x-up, ↓ tailwhip w ulubioną stronę, skosy w dół tailwhip w lewo / prawo; skosy w górę i samo puszczenie
// to zwykły bunny hop. Skrót F (dirs) zostaje jak w pkt 4.2. Bez triku z drugiego stuknięcia i bez powerslide'u.

export const BMX_TRICKS = {
  // napisy przycisków: dotyk i ściąga w menu
  buttons: { jump: 'Hop', flip: 'Bary', grab: 'Styl', grind: 'Pegi' },
  air: [
    { id: 'barspin',   name: 'Barspin',   button: 'flip', dirs: ['C'],      flick: 'R',  type: 'flip', time: 0.36, roll: 0, yaw: 360,  channel: 'bars',  turns: 1,  minHop: 0.25 },
    { id: 'barspinL',  name: 'Barspin',   button: 'flip', dirs: [],         flick: 'L',  type: 'flip', time: 0.36, roll: 0, yaw: -360, channel: 'bars',  turns: -1, minHop: 0.25 },
    { id: 'xUp',       name: 'X-up',      button: 'flip', dirs: ['U'],      flick: 'U',  type: 'flip', time: 0.36, roll: 0, yaw: 0,    channel: 'bars',  turns: 0.5, profile: 'outBack' },
    { id: 'tailwhipL', name: 'Tailwhip',  button: 'flip', dirs: ['L'],      flick: 'DL', type: 'flip', time: 0.55, roll: 0, yaw: 360,  channel: 'frame', turns: 1,  minAirLeft: 0.50 },
    { id: 'tailwhipR', name: 'Tailwhip',  button: 'flip', dirs: ['R'],      flick: 'DR', type: 'flip', time: 0.55, roll: 0, yaw: -360, channel: 'frame', turns: -1, minAirLeft: 0.50 },
    { id: 'tailwhip',  name: 'Tailwhip',  button: 'flip', dirs: ['D'],      flick: 'D',  type: 'flip', time: 0.55, roll: 0, yaw: 360,  channel: 'frame', turns: 1,  minAirLeft: 0.50, side: 'favourite' },
    { id: 'noFooter',  name: 'No-Footer', button: 'grab', dirs: ['C'],      type: 'grab', minAirLeft: 0.35 },
    { id: 'noHander',  name: 'No-Hander', button: 'grab', dirs: ['U'],      type: 'grab', minAirLeft: 0.40 },
    { id: 'tabletop',  name: 'Tabletop',  button: 'grab', dirs: ['L', 'R'], type: 'grab', minAirLeft: 0.45 },
    { id: 'turndown',  name: 'Turndown',  button: 'grab', dirs: ['D'],      type: 'grab', minAirLeft: 0.55 },
  ],
  grind: {
    C:      { id: 'doublePeg', name: 'Double Peg', contact: 'both',  lockYaw: 0 },
    D:      { id: 'icepick',   name: 'Icepick',    contact: 'back',  lockYaw: 0 },
    U:      { id: 'toothpick', name: 'Toothpick',  contact: 'front', lockYaw: 0 },
    toward: { id: 'feeble',    name: 'Feeble',     contact: 'back',  lockYaw: 0 },
  },
  // wariant z P.grind.variants → nazwa i to, co dotyka krawędzi (dla zadania 9)
  variants: {
    doublePeg: { name: 'Double Peg', contact: 'both' },
    icepick:   { name: 'Icepick',    contact: 'back' },
    toothpick: { name: 'Toothpick',  contact: 'front' },
    feeble:    { name: 'Feeble',     contact: 'backTyre' },
    smith:     { name: 'Smith',      contact: 'frontTyre' },
    crooked:   { name: 'Crooked',    contact: 'cross' },
    lucE:      { name: 'Luc-E',      contact: 'backPedal' },
  },
  sidePrefix: { toe: '', heel: 'Opposite' },
  // [rampy] stalle na copingu rampy: pegi, toothpick, icepick (sloty jak w tabeli deski)
  lip: {
    low:  { id: 'pegStall',       name: 'Double Peg Stall', contact: 'both' },
    mid:  { id: 'fufanu',         name: 'Fufanu',           contact: 'back' },
    high: { id: 'disaster',       name: 'Disaster',         contact: 'both' },
    U:    { id: 'toothpickStall', name: 'Toothpick Stall',  contact: 'front' },
    D:    { id: 'icepickStall',   name: 'Icepick Stall',    contact: 'back' },
    side: { id: 'abubaca',        name: 'Abubaca',          contact: 'back' },
  },
  manual: {
    back: { id: 'manual',     name: 'Manual' },
    nose: { id: 'noseManual', name: 'Nose Manual' },
  },
  slide: null,             // rower nie robi powerslide'u (landing.powerslide: false w VEHICLES.bmx)
  naming: { bareHop: 'Bunny Hop', spins: 'plain', opposite: 'Opposite', fakie: 'Fakie', halfCab: 'Half Cab', fullCab: 'Full Cab' },
  timing: {
    dirWait: 0.05,
    preBuffer: 0.10,       // rower dolicza pop.pullT (zadanie 4)
    lockUntil: 0.9,
    tapWindow: 0.25,       // automat deski czyta to pole; w tabeli roweru nie ma triku z drugiego stuknięcia
    grabMinAirLeft: 0.35,  // dzisiejszy automat ma jeden próg na wszystkie trzymane; minAirLeft na trik od zadania 9
    grabIn: 0.15, grabMinHold: 0.10, grabOut: 0.15,
    manualName: 0.3,
    slideMinT: 0.1, slideMinSpeed: 2,   // jak wyżej: pola automatu deski, bez znaczenia przy slide: null
    lineEnd: 1.0,          // s toczenia bez nowej pozycji kończy linię
    fakieLineHold: 2.5,    // s w fakie
  },
};
