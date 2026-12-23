// Linia kombo: pozycje z lotu, grindów i manuali, koniec linii, najlepsza linia sesji.
// Czyta zdarzenia fizyki i trików po stepTricks w tym samym kroku. Bez three.js i API przeglądarki.
import { DT } from '../vehicles/params.js';
import { airName, lineText } from './naming.js';

const LINE_END_STEPS = Math.round(1.0 / DT);   // 1,0 s toczenia bez nowej pozycji

export function createCombo() {
  return {
    items: [],              // { name, join, kind: 'air'|'grind'|'manual'|'slide' }
    events: [],
    best: null,             // { count, distinct, text }
    groundSteps: 0,         // kroki w trybie ground od ostatniej pozycji
    tricks: [],             // nazwy trików ukończonych w bieżącym locie
    inFlight: false,
    fromGrind: false,       // lot zaczął się na krawędzi
  };
}

function push(C, name, kind, join) {
  C.items.push({ name, kind, join: C.items.length ? join : '' });
  C.groundSteps = 0;
}

function resetFlight(C) { C.tricks.length = 0; C.fromGrind = false; }

// Pozycja lotu przy lądowaniu albo wejściu w grind; null, gdy lot nie był wybity.
function flightName(C, rider, spinDeg) {
  const popped = C.inFlight && (rider.airPopped || C.tricks.length > 0);
  if (!popped) return null;
  const name = airName({
    spinDeg, stanceSign: rider.stanceSign, fakie: rider.airFakie, flipName: C.tricks.join(' '),
  });
  return C.fromGrind ? `${name} out` : name;
}

function endLine(C, reason) {
  if (!C.items.length) return;
  const count = C.items.length;
  const text = lineText(C.items);
  let isBest = false;
  if (reason === 'clean') {
    const distinct = new Set(C.items.map(i => i.name)).size;
    const b = C.best;
    if (!b || count > b.count || (count === b.count && distinct > b.distinct)) {
      C.best = { count, distinct, text };
      isBest = true;
    }
  }
  C.events.push({ type: 'lineEnd', reason, count, text, isBest });
  C.items = [];
  C.groundSteps = 0;
}

// Przerwanie linii bez zaliczenia (przeniesienie z mapy): pozycje przepadają, najlepsza linia się nie zmienia.
// Zwraca zdarzenie lineEnd do wysłania albo null, gdy linii nie było.
export function cancelLine(C) {
  const had = C.items.length > 0;
  const event = had ? { type: 'lineEnd', reason: 'cancel', count: C.items.length, text: lineText(C.items), isBest: false } : null;
  C.items = [];
  C.events.length = 0;
  C.groundSteps = 0;
  C.inFlight = false;
  resetFlight(C);
  return event;
}

export function stepCombo(C, rider, T, dt) {
  C.events.length = 0;
  const before = C.items.length;

  for (const e of T.events) if (e.type === 'trickDone' && e.kind === 'air') C.tricks.push(e.name);

  const bail = rider.events.some(e => e.type === 'bail');
  if (bail) {
    endLine(C, 'bail');
    resetFlight(C);
  } else {
    const gs = rider.events.find(e => e.type === 'grindStart');
    const land = rider.events.find(e => e.type === 'land' && e.clean);
    const grindName = T.events.find(e => e.type === 'grindNamed');
    const manualName = T.events.find(e => e.type === 'manualNamed');
    const lastKind = () => C.items.length ? C.items[C.items.length - 1].kind : null;

    if (gs) {
      const air = flightName(C, rider, gs.spinDeg);
      if (grindName) {
        // Lot bez wybicia albo goły Ollie nie daje pozycji lotu, ale sam grind zawsze jest pozycją.
        const withAir = air !== null && air !== 'Ollie';
        if (withAir) push(C, air, 'air', ' + ');
        push(C, grindName.name, 'grind', withAir ? ' to ' : ' + ');
      }
      resetFlight(C);
    } else if (land) {
      const air = flightName(C, rider, land.spinDeg);
      if (air !== null) push(C, air, 'air', ' + ');
      resetFlight(C);
    }
    if (manualName) {
      const k = lastKind();
      push(C, manualName.name, 'manual', k === 'air' || k === 'grind' ? ' to ' : ' + ');
    }
    // powerslide po lądowaniu bokiem: pozycja w linii (po locie „to”), nie kończy kombo
    const slide = T.events.find(e => e.type === 'trickDone' && e.kind === 'slide');
    if (slide) push(C, slide.name, 'slide', lastKind() === 'air' ? ' to ' : ' + ');
    if (rider.events.some(e => e.type === 'grindEnd')) C.fromGrind = true;

    C.inFlight = rider.mode === 'air';
    if (rider.mode === 'ground' || rider.mode === 'manual') C.fromGrind = false;
    if (!C.inFlight && !gs && !land) C.tricks.length = 0;

    if (C.items.length > before) C.events.push({ type: 'lineUpdate', text: lineText(C.items), count: C.items.length });
    else if (C.items.length && rider.mode === 'ground') {
      if (++C.groundSteps >= LINE_END_STEPS) endLine(C, 'clean');
    } else C.groundSteps = 0;
    return;
  }
  C.inFlight = false;
  C.fromGrind = false;
}
