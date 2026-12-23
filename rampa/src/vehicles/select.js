// Wybór sprzętu: zestaw (parametry, tabela trików, napisy przycisków) i przebudowa stanu gry po zmianie
// w ustawieniach, bez przeładowania strony. Bez DOM i three.js; model i napisy na ekranie podmienia main.js.
import { VEHICLES, STEER_SENS } from './params.js';
import { applyTempo } from './tempo.js';
import { RAMP } from './params-ramp.js';   // [rampy]
import { VEHICLE_IDS, VEHICLE_DEFAULT, VEHICLE_TEXT, vehicleIndex } from './ids.js';
import { SKATEBOARD_TRICKS, BMX_TRICKS } from '../tricks/table.js';
import { createRider } from '../physics/ride.js';
import { cancelCarry } from '../physics/carry.js';
import { cancelLine } from '../tricks/combo.js';
import { resetTricks } from '../tricks/tricks.js';
import { swapBestLine } from '../tricks/best-lines.js';

const TABLES = { skateboard: SKATEBOARD_TRICKS, bmx: BMX_TRICKS };
// Napisy przycisków deski (dotyk); tabela sprzętu może mieć własne w `buttons`.
const BUTTONS = { jump: 'Skok', flip: 'Flip', grab: 'Grab', grind: 'Grind' };

export const knownVehicle = id => (VEHICLE_IDS.includes(id) && VEHICLES[id] ? id : VEHICLE_DEFAULT);

export function vehicleKit(id) {
  const vid = knownVehicle(id);
  const table = TABLES[vid];
  return { id: vid, index: vehicleIndex(vid), text: VEHICLE_TEXT[vid], base: VEHICLES[vid], table,
    buttons: { ...BUTTONS, ...table.buttons } };
}

// Wpisuje parametry sprzętu do tego samego obiektu P (pętla gry i menu trzymają do niego odwołanie):
// kopia grup z VEHICLES, ustawienia gracza (ułatwienie balansu, samo odpychanie, czułość skrętu, automatyczne grindy) i tempo jazdy.
export function fillParams(P, id, settings = {}) {
  const base = VEHICLES[knownVehicle(id)];
  for (const k of Object.keys(P)) delete P[k];
  Object.assign(P, applyTempo(base, settings.tempo));
  if (settings.balanceAssist !== undefined) P.balanceAssist = settings.balanceAssist;
  if (settings.autoPush !== undefined) P.autoPush = settings.autoPush;
  if (STEER_SENS[settings.steerSens] !== undefined) P.steerSens = STEER_SENS[settings.steerSens];   // czułość skrętu: deska i rower
  if (settings.autoGrind !== undefined) P.autoGrind = settings.autoGrind;                           // samo łapanie krawędzi: deska i pegi
  // [rampy] strojenie jazdy po rampie i auto-pompowanie (domyślnie włączone)
  P.ramp = RAMP[knownVehicle(id)];
  P.autoPump = settings.autoPump !== false;
  return P;
}

// Zmiana sprzętu w trakcie gry. Obiekty rider, tricks i combo zostają te same (trzyma je pętla, mapa, sieć),
// zmienia się ich zawartość:
//  - niesiona ławka wraca na miejsce (zwracane w `droppedBench`),
//  - rider budowany od nowa: stoi (prędkość 0, tryb ground) tam, gdzie był; z lotu, grinda i gleby wraca
//    na ostatnie bezpieczne miejsce (nie zawisa w powietrzu). Znacznik sesji i noga zostają,
//  - linia kombo kończy się bez zaliczenia (`event` do HUD), najlepsza linia przełącza się na nowy sprzęt,
//  - automat trików dostaje tabelę nowego sprzętu.
export function switchVehicle(S, id, settings = {}) {
  const { P, rider, tricks, combo, carry = null, world = null, best = null } = S;
  const kit = vehicleKit(id);
  const from = S.vehicle ?? null;
  let droppedBench = null;
  if (carry && carry.state === 'carrying') { droppedBench = carry.id; cancelCarry(carry, rider, world); }

  fillParams(P, kit.id, settings);

  const grounded = rider.mode === 'ground' || rider.mode === 'manual';
  const at = grounded ? rider : rider.lastSafe;
  const fresh = createRider(P, { x: at.x, y: at.y, z: at.z, yaw: at.yaw, stanceSign: rider.stanceSign });
  fresh.surface = (grounded ? rider.surface : at.surface) ?? 0;
  fresh.lastSafe.surface = fresh.surface;
  fresh.marker = rider.marker;
  fresh.pushHold = true;                 // stoi; samo odpychanie czeka na ruch gracza
  fresh.vehicle = kit.index;             // numer sprzętu do migawki sieciowej
  Object.assign(rider, fresh);

  const event = cancelLine(combo);
  if (best) swapBestLine(best, combo, from, kit.id);
  tricks.table = kit.table;
  resetTricks(tricks);

  S.vehicle = kit.id;
  return { kit, event, droppedBench, moved: !grounded };
}
