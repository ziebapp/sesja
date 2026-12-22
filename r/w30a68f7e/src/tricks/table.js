// Tabela trików deskorolki, etap 1. Obroty deski w stopniach dla regular (stanceSign = 1).
// air: flip (czas w s, roll = przechył, yaw = odchylenie) i chwyt; dirs to kierunki po rzucie
// skosów na składową poziomą. grind: wybór według składowej pionowej grindDir; L/R w stronę
// krawędzi → toward, od krawędzi → jak C. Przedrostek strony z sidePrefix.

export const SKATEBOARD_TRICKS = {
  air: [
    { id: 'kickflip', name: 'Kickflip',     button: 'flip', dirs: ['C', 'L'], type: 'flip', time: 0.40, roll: 360,  yaw: 0 },
    { id: 'heelflip', name: 'Heelflip',     button: 'flip', dirs: ['R'],      type: 'flip', time: 0.40, roll: -360, yaw: 0 },
    { id: 'popShove', name: 'Pop Shove-it', button: 'flip', dirs: ['D'],      type: 'flip', time: 0.35, roll: 0,    yaw: -180 },
    { id: 'fsShove',  name: 'FS Shove-it',  button: 'flip', dirs: ['U'],      type: 'flip', time: 0.35, roll: 0,    yaw: 180 },
    { id: 'indy',     name: 'Indy',         button: 'grab', dirs: ['C', 'R'], type: 'grab' },
    { id: 'melon',    name: 'Melon',        button: 'grab', dirs: ['L'],      type: 'grab' },
    { id: 'nosegrab', name: 'Nosegrab',     button: 'grab', dirs: ['U'],      type: 'grab' },
    { id: 'tailgrab', name: 'Tailgrab',     button: 'grab', dirs: ['D'],      type: 'grab' },
  ],
  grind: {
    C:      { id: 'fiftyFifty', name: '50-50',     contact: 'both',  lockYaw: 0 },
    D:      { id: 'fiveO',      name: '5-0',       contact: 'back',  lockYaw: 0 },
    U:      { id: 'nosegrind',  name: 'Nosegrind', contact: 'front', lockYaw: 0 },
    toward: { id: 'boardslide', name: 'Boardslide', contact: 'deck', lockYaw: 90 },
  },
  sidePrefix: { toe: 'FS', heel: 'BS' },
  manual: {
    back: { id: 'manual',     name: 'Manual' },
    nose: { id: 'noseManual', name: 'Nose Manual' },
  },
  timing: {
    dirWait: 0.05,       // s: wciśnięcie z C czeka na kierunek
    preBuffer: 0.10,     // s: wciśnięcie przed wybiciem startuje przy wybiciu
    lockUntil: 0.9,      // postęp flipa, od którego poza jest dociągnięta i trik zaliczony
    grabMinAirLeft: 0.40,
    grabIn: 0.15, grabMinHold: 0.10, grabOut: 0.15,
    manualName: 0.3,     // s manuala do nazwania
  },
};
