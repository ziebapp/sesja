// Przeniesienie z dużej mapy: łączy wybór miejsca (map-arrival.js) ze stanem gry. Bez DOM i bez three.js;
// świat, rider i reszta stanu przychodzą z zewnątrz.
import { createObstacleIndex, arrivalPose, freePointNear } from './map-arrival.js';
import { placeRider } from '../physics/ride.js';
import { Surface } from '../vehicles/params.js';
import { cancelCarry } from '../physics/carry.js';
import { cancelLine } from '../tricks/combo.js';
import { resetTricks } from '../tricks/tricks.js';

export const TRAVEL_TEXT = Object.freeze({
  bail: 'Najpierw wstań po glebie',
  none: 'Tu nie ma gdzie stanąć',
  marker: 'Znacznik ustawiony',
});

// Okno sondy podłoża: jezdnia (0) i chodnik (kerbH) z zapasem; wyżej są już blaty murków i podesty.
const PROBE = { y: 0.3, up: 0.3, down: 0.5 };

// world: probeGround, getObject, setObjectHeld (map/world.js). emit(event): zdarzenia do HUD.
// onMoved(): po przeniesieniu (pętla gry wyrównuje interpolację). onCarryDrop(id): ławka wróciła na miejsce.
export function createMapTravel({
  map, world, rider, carry = null, combo = null, tricks = null, timeScale = null, cam = null,
  emit = () => {}, onMoved = () => {}, onCarryDrop = () => {}, onMarker = () => {},
}) {
  const g = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
  let index = null;
  const idx = () => index || (index = createObstacleIndex(map, { getObject: id => world.getObject(id) }));
  // podłoże pod punktem: świat z groundLevel (teren) pyta o najwyższe podłoże; atrapy świata — sonda jak dotąd
  const probe = (x, z) => (world.groundLevel ? world.groundLevel(x, z, g) : world.probeGround(x, PROBE.y, z, PROBE.up, PROBE.down, g));
  const groundY = (x, z) => (probe(x, z) ? g.y : NaN);
  groundY.ny = (x, z) => (probe(x, z) ? g.ny : NaN);
  // teren: brzeg, który raster nazywa trawą, a który leży pod taflą, jest wodą (world.surfaceOn) — nie miejscem dla ridera
  const wet = world.hilly ? (x, z) => probe(x, z) && g.surface === Surface.WATER : null;
  const baseY = world.hilly && world.terrainY ? (x, z) => world.terrainY(x, z) : null;

  function grounded(p) {
    if (!p || !probe(p.x, p.z)) return null;
    return { ...p, y: g.y, surface: g.surface };
  }

  const api = {
    // Miejsce przed obiektem mapy (id) albo null.
    poseForObject(id) {
      const obj = id == null ? null : world.getObject(id);
      return obj ? grounded(arrivalPose(idx(), obj, { groundY, baseY })) : null;
    },
    // Miejsce w punkcie wskazanym na mapie: sam punkt, gdy jest wolny, inaczej najbliższy wolny. Kierunek ridera zostaje.
    poseAt(x, z) {
      const p = freePointNear(idx(), x, z, { groundY, baseY, wet });
      return p ? grounded({ ...p, yaw: Number.isFinite(rider.yaw) ? rider.yaw : 0, aim: null, pass: 0 }) : null;
    },
    // Powód odmowy przeniesienia albo null.
    blocked: () => (rider.mode === 'bail' ? TRAVEL_TEXT.bail : null),
    // Przenosi ridera: { ok, message }.
    go(pose) {
      if (!pose || ![pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite)) return { ok: false, message: TRAVEL_TEXT.none };
      const why = api.blocked();
      if (why) return { ok: false, message: why };
      if (carry && carry.state === 'carrying') {
        const id = carry.id;
        cancelCarry(carry, rider, world);
        onCarryDrop(id);
      }
      placeRider(rider, pose);
      if (combo) { const e = cancelLine(combo); if (e) emit(e); }
      if (tricks) resetTricks(tricks);
      if (timeScale) { timeScale.scale = 1; timeScale.drop = false; }
      if (cam) cam.init = false;       // kamera od razu za riderem, bez długiego obrotu
      onMoved();
      return { ok: true, message: '' };
    },
    // Znacznik sesji w miejscu pose: powrót (R) stawia tam ridera stojącego.
    mark(pose) {
      if (!pose || ![pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite)) return { ok: false, message: TRAVEL_TEXT.none };
      rider.marker = { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, speed: 0, travelSign: 1, surface: pose.surface ?? 0, nx: 0, ny: 1, nz: 0 };
      onMarker();
      return { ok: true, message: TRAVEL_TEXT.marker };
    },
  };
  return api;
}
