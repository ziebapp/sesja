// Trik „Pump Foil”: dystans przepłynięty bez dotknięcia wody. Łącznik między zdarzeniami fizyki (foilExit)
// a linią kombo i HUD-em — bez zmian w src/tricks: pozycja trafia do combo.items tak, jak robi to combo.js,
// a napisy idą istniejącymi zdarzeniami szyny (trickDone, lineUpdate). Bez three.js i API przeglądarki.
// Zalicza tylko czysty wjazd na brzeg (z prędkością); upadek kończy linię zwykłym zdarzeniem bail.
import { lineText } from '../tricks/naming.js';
import { FOIL, foilPoints } from '../vehicles/foil.js';

export const FOIL_TRICK = { id: 'pumpFoil', name: 'Pump Foil', minDist: 10 };

export const foilTrickName = dist => `${FOIL_TRICK.name} ${Math.round(dist)} m`;

export function createFoilTrick({ bus, combo, F = FOIL }) {
  const state = { best: 0, last: null };
  bus.on('foilExit', (e) => {
    if (!e || !e.clean || !(e.dist >= FOIL_TRICK.minDist)) return;
    const name = foilTrickName(e.dist), points = foilPoints(e.dist, F);
    combo.items.push({ name, kind: 'foil', join: combo.items.length ? ' + ' : '' });
    combo.groundSteps = 0;                    // linia trwa dalej: sekunda jazdy po lądzie ją zamyka
    state.last = { name, dist: e.dist, points };
    if (e.dist > state.best) state.best = e.dist;
    bus.emit('trickDone', { type: 'trickDone', id: FOIL_TRICK.id, name, kind: 'foil', points, dist: e.dist });
    bus.emit('lineUpdate', { type: 'lineUpdate', text: lineText(combo.items), count: combo.items.length });
  });
  return state;
}
