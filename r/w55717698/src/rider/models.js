// Model ridera ze sprzętem dla wybranego sprzętu: deska (rider.js) albo BMX (bike-rider.js).
// main.js przebudowuje model przy każdej zmianie sprzętu; zdalni riderzy (net/remotes.js) przy zmianie numeru sprzętu.
import { createRiderModel } from './rider.js';
import { createBikeRiderModel } from './bike-rider.js';

const FACTORY = { skateboard: createRiderModel, bmx: createBikeRiderModel };

export function createModelFor(vehicleId, opts) {
  return (FACTORY[vehicleId] || createRiderModel)(opts);
}
