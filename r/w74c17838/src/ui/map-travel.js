// Przeniesienie z dużej mapy: łączy wybór miejsca (map-arrival.js) ze stanem gry. Bez DOM i bez three.js;
// świat, rider i reszta stanu przychodzą z zewnątrz.
import { createObstacleIndex, arrivalPose, freePointNear } from './map-arrival.js';
import { besidePose } from './crew-arrival.js';   // [znajdź]
import { placeRider } from '../physics/ride.js';
import { onDeck } from '../map/shore.js';
import { BRIDGE } from '../map/furniture.js';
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

  // [znajdź] Pomosty (teren): raster pod pomostem to woda, a balustrad nie ma w indeksie przeszkód. Przy graczu stojącym
  // na pomoście miejscem jest sam pomost — płyta bez pasa przy balustradzie i bez końców; przy graczu pod mostem albo
  // obok niego pomost miejscem nie jest (rider stanąłby piętro wyżej). ty: wysokość gracza.
  const DECK = { rail: BRIDGE.railIn + 0.45, end: 0.5, near: 1.2 };
  const bridges = world.hilly ? map.bridges || [] : [];
  const deckAt = (x, z) => bridges.find(b => onDeck(b, x, z)) || null;
  const deckY = (b, x, z) => b.y + (b.sl ? b.sl[1] : 0) * ((x - b.p[0]) * Math.sin(b.rot || 0) + (z - b.p[1]) * Math.cos(b.rot || 0));
  function crewIndex(tx, tz, ty) {
    const base = idx();
    if (!bridges.length) return base;
    const tb = deckAt(tx, tz), on = tb && Number.isFinite(ty) && Math.abs(ty - deckY(tb, tx, tz)) <= DECK.near ? tb : null;
    return {
      ...base,
      ground(x, z) {
        const b = deckAt(x, z);
        if (!b) return base.ground(x, z);
        return b === on && onDeck(b, x, z, -DECK.end, b.kind === 'rail' ? -DECK.end : -DECK.rail) ? 'hard' : null;
      },
    };
  }
  // równość na pomoście liczy się ponad płaszczyznę płyty (pod nią pole wysokości ma dno rzeki)
  const crewBase = baseY ? (x, z) => { const b = deckAt(x, z); return b ? deckY(b, x, z) : baseY(x, z); } : null;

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
    // [znajdź] Miejsce 2–3 m obok gracza stojącego w (x, z), twarzą do niego (crew-arrival.js); null, gdy w zasięgu
    // nie ma gdzie stanąć. Strona, z której przyjeżdżamy: ta, po której rider jest teraz.
    // y: wysokość gracza (teren: czy stoi na pomoście, czy pod nim); miejsce nigdy nie leży w wodzie ani na balustradzie.
    poseBeside(x, z, y = NaN) {
      return grounded(besidePose(crewIndex(x, z, y), x, z, { fromX: rider.x, fromZ: rider.z, groundY, baseY: crewBase, wet }));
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
