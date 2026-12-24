// Stan ridera, rozdzielnia trybów i zdarzenia. Bez three.js i API przeglądarki.
import { DT, Surface } from '../vehicles/params.js';
import { mulberry32, fnv1a } from '../core/rng.js';
import { stepGround } from './ride-ground.js';
import { stepSteerCmd } from './steer.js';
import { stepAir, stepBail, canPop, pop } from './ride-air.js';
import { stepSlide } from './ride-slide.js';
import { stepRamp } from './ride-ramp.js';   // [rampy] rampa analityczna
import { tryStartGrind, stepGrind, noteRollOff, tryStartManual, stepManual, tryManualOnLanding, exitManualOnPop } from './ride-grind.js';
import { foilHook, dryLastSafe } from './ride-foil.js';   // FOIL: tryb pump foila na wodzie

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const BAIL_DIR_MIN = 1e-3;     // m/s: poniżej kierunek gleby bierze się z ustawienia deski (tolerancja liczbowa)

export function createRider(P, { x = 0, y = 0, z = 0, yaw = 0, speed = 0, stanceSign = 1 } = {}) {
  return {
    x, y, z,
    vx: speed * Math.sin(yaw), vy: 0, vz: speed * Math.cos(yaw),
    speed, yaw, travelSign: 1, stanceSign,
    mode: 'ground', modeT: 0,
    surface: 0, nx: 0, ny: 1, nz: 0, groundY: y,
    lean: 0, crouchT: 0, pushPhase: -1, pushCap: 0,
    steerCmd: 0, steerIn: 0,   // polecenie skrętu po kształtowaniu (steer.js) i ostatni surowy odczyt wychylenia
    pushHold: false,           // po powrocie bezpieczeństwa i po zatrzymaniu na przeszkodzie samo odpychanie czeka na ruch gracza
    wallAlignT: 0,             // > 0: nos po uderzeniu w przeszkodę jeszcze obraca się do stycznej
    contactT: 0, contactNx: 0, contactNz: 0,   // > 0: pamięć ostatniego styku z przeszkodą (normalna), by ten sam styk nie liczył się jako nowe uderzenie
    steepT: 0,                 // > 0: od tylu sekund ślizg wzdłuż stromego podłoża stoi w miejscu (ride-ground.js)
    stumbleT: 0,               // > 0: potknięcie po uderzeniu w przeszkodę bez gleby (dla animacji), maleje do 0
    landYaw: 0, landYaw0: 0, landYawT: 0,     // rysowane odchylenie deski po lądowaniu pod kątem: zanika w landing.alignT
    slideHeading: 0, slideTurn: 1,            // powerslide: kierunek jazdy i znak obrotu deski
    rideRel: 0,                // teren: rideY ponad pole wysokości w tamtym miejscu (poziom przenoszony po stoku)
    rideY: y,                  // poziom podłoża ostatniej jazdy (ground, manual): po glebie rider wstaje na nim, nie na przeszkodzie
    bailDirX: 0, bailDirZ: 1,  // kierunek jazdy w chwili gleby
    standT: -1, standX: 0, standY: 0, standZ: 0, standYaw: 0,          // wstawanie: start (modeT) i miejsce docelowe
    standFromX: 0, standFromY: 0, standFromZ: 0, standFromYaw: 0,
    airT: 0, airLeft: 0, airYaw: 0, airPopped: false, airFakie: false, coyoteT: 0,
    spinLock: false, spinLockT: 0,            // rower: strzałki wybierają trik, nie obracają (air.steerSpin)
    edgeId: -1, edgeU: 0, edgeDir: 1, edgeLen: 0, edgeMat: 0, snapX: 0, snapY: 0, snapZ: 0,
    bal: 0, balVel: 0, kickT: 0, manualNose: false, manualCmdAge: Infinity, manualCmdNose: false,
    // grind: odmiana z kąta deski (id z tabeli trików), slajd, oś balansu dla HUD-u i animacji ('side' | 'fore'),
    // strona najazdu, czas zatrzasku, licznik trzymanego drążka do zejścia w bok (uzbrojony po puszczeniu drążka w grindzie)
    grindVariant: null, grindSlide: false, balAxis: 'side', grindFromLeft: true, snapT: 0, stepOffT: 0, stepOffSign: 0, stepOffArmed: false,
    lastEdgeId: -1, lastEdgeT: Infinity, lastEdgeBy: null,   // krawędź, z której rider ostatnio zszedł (czas od zejścia, powód)
    airAlign: 0,               // rad: reszta obrotu deski do kierunku lotu po zejściu z krawędzi w bok
    slideExit: false,          // lot po zjeździe ze slajdu: deska sama dochodzi do kierunku lotu, drążek wybiera koniec
    rng: mulberry32(fnv1a('rider')),
    trickLock: false,
    marker: null,
    lastSafe: { x, y, z, yaw, surface: 0 },
    safeT: 0,
    events: [],
  };
}

export function setMode(rider, mode) {
  if (rider.mode === mode) return;
  rider.mode = mode;
  rider.modeT = 0;
}

// Wejście w lot (utrata podłoża albo wybicie; po wybiciu pop() ustawia airPopped).
export function enterAir(rider) {
  setMode(rider, 'air');
  rider.airT = 0;
  rider.airYaw = 0;
  rider.airPopped = false;
  rider.airAlign = 0; rider.slideExit = false;
  rider.airFakie = rider.travelSign < 0;
  rider.spinLock = false; rider.spinLockT = 0;
  rider.pushPhase = -1;
  rider.landYaw = 0; rider.landYawT = 0;
}

export function startBail(rider, cause) {
  setMode(rider, 'bail');
  rider.speed = Math.hypot(rider.vx, rider.vz);
  // kierunek jazdy sprzed gleby: w tę stronę rider patrzy po wstaniu, a miejsce wstawania szukane jest najpierw za nim
  if (rider.speed > BAIL_DIR_MIN) { rider.bailDirX = rider.vx / rider.speed; rider.bailDirZ = rider.vz / rider.speed; }
  else { rider.bailDirX = rider.travelSign * Math.sin(rider.yaw); rider.bailDirZ = rider.travelSign * Math.cos(rider.yaw); }
  rider.standT = -1;
  rider.pushPhase = -1;
  rider.stumbleT = 0;
  rider.landYaw = 0; rider.landYawT = 0;
  rider.events.push({ type: 'bail', cause });
}

// Znacznik sesji: pozycja, kierunek i prędkość. Tylko w trybie ground.
export function setMarker(rider) {
  if (rider.mode !== 'ground') return false;
  const { x, y, z, yaw, speed, travelSign, surface, nx, ny, nz } = rider;
  rider.marker = { x, y, z, yaw, speed, travelSign, surface, nx, ny, nz };
  return true;
}

function resetMotion(rider) {
  rider.lean = 0; rider.steerCmd = 0; rider.steerIn = 0; rider.crouchT = 0; rider.pushPhase = -1; rider.stumbleT = 0; rider.wallAlignT = 0; rider.contactT = 0;
  rider.airT = 0; rider.airLeft = 0; rider.airYaw = 0; rider.airPopped = false; rider.airFakie = false;
  rider.standT = -1; rider.landYaw = 0; rider.landYawT = 0;
  rider.airAlign = 0; rider.slideExit = false; rider.balAxis = 'side'; rider.grindSlide = false;
  rider.lastEdgeId = -1; rider.lastEdgeT = Infinity; rider.stepOffT = 0; rider.stepOffSign = 0; rider.stepOffArmed = false;
  rider.coyoteT = 0; rider.edgeId = -1; rider.bal = 0; rider.balVel = 0; rider.kickT = 0; rider.manualNose = false;
  rider.manualCmdAge = Infinity;
  rider.trickLock = false;
}

export function restoreMarker(rider) {
  const m = rider.marker;
  if (!m) return false;
  rider.x = m.x; rider.y = m.y; rider.z = m.z; rider.yaw = m.yaw;
  rider.speed = m.speed; rider.travelSign = m.travelSign;
  rider.surface = m.surface; rider.nx = m.nx; rider.ny = m.ny; rider.nz = m.nz; rider.groundY = m.y; rider.rideY = m.y;
  setMode(rider, 'ground');
  resetMotion(rider);
  rider.vx = m.speed * m.travelSign * Math.sin(m.yaw);
  rider.vz = m.speed * m.travelSign * Math.cos(m.yaw);
  rider.vy = -(m.nx * rider.vx + m.nz * rider.vz) / m.ny;
  return true;
}

// Powrót na ostatnie bezpieczne miejsce: stoi, tryb ground.
export function respawnAtLastSafe(rider) {
  const s = rider.lastSafe;
  rider.x = s.x; rider.y = s.y; rider.z = s.z; rider.yaw = s.yaw;
  rider.surface = s.surface ?? 0;
  rider.nx = 0; rider.ny = 1; rider.nz = 0; rider.groundY = s.y; rider.rideY = s.y;
  rider.speed = 0; rider.vx = 0; rider.vy = 0; rider.vz = 0; rider.travelSign = 1;
  setMode(rider, 'ground');
  resetMotion(rider);
  rider.safeT = 0;
  rider.pushHold = true;     // inaczej samo odpychanie wpycha ridera z powrotem do wody
}

// Przeniesienie w wybrane miejsce (duża mapa): stoi na ziemi przodem w yaw, a miejsce staje się ostatnim
// bezpiecznym. Zdarzenia z przerwanego kroku nie wracają.
export function placeRider(rider, { x, y, z, yaw, surface = 0 }) {
  rider.lastSafe = { x, y, z, yaw, surface };
  respawnAtLastSafe(rider);
  rider.events.length = 0;
}

const STATE_KEYS = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'speed', 'yaw'];

function safetyCause(rider, world, P) {
  const { safe } = P;
  if (!STATE_KEYS.every(k => Number.isFinite(rider[k]))) return 'outOfBounds';
  const [minX, minZ, maxX, maxZ] = world.bounds;
  // minY liczone od wysokości lastSafe: mapa nie podaje najniższego podłoża, a zjazd po stoku może zejść niżej
  if (rider.y < rider.lastSafe.y + safe.minY || rider.x < minX - safe.margin || rider.x > maxX + safe.margin
      || rider.z < minZ - safe.margin || rider.z > maxZ + safe.margin) return 'outOfBounds';
  if (rider.mode !== 'air' && rider.surface === Surface.WATER) return 'water';
  return null;
}

export function step(rider, input, world, P) {
  rider.events.length = 0;
  rider.modeT += DT;
  if (rider.stumbleT > 0) rider.stumbleT = Math.max(0, rider.stumbleT - DT);
  if (rider.landYawT > 0) {
    rider.landYawT = Math.max(0, rider.landYawT - DT);
    rider.landYaw = rider.landYawT > EPS ? rider.landYaw0 * rider.landYawT / P.landing.alignT : 0;
    if (rider.landYaw === 0) rider.landYawT = 0;
  }
  if (rider.pushHold && (input.steer || input.push > 0 || input.brake > 0 || input.held.jump)) rider.pushHold = false;
  stepSteerCmd(rider, input.steerRaw ?? input.steer, P.steer, DT);
  if (input.held.jump) rider.crouchT += DT;
  if (input.manualCmd) { rider.manualCmdAge = 0; rider.manualCmdNose = input.manualCmd === 'nose'; }
  else rider.manualCmdAge += DT;
  rider.lastEdgeT += DT;
  const mode0 = rider.mode;
  const onRamp = stepRamp(rider, input, world, P, DT);   // [rampy] na rampie analitycznej cały krok liczy ride-ramp.js
  if (!onRamp) switch (rider.mode) {
    case 'ground':
      if (tryStartManual(rider, input, P)) stepManual(rider, input, world, P, DT);
      else stepGround(rider, input, world, P, DT);
      break;
    case 'air':
      if (!tryStartGrind(rider, input, world, P)) {
        stepAir(rider, input, world, P, DT);
        tryManualOnLanding(rider, P);
      }
      break;
    case 'grind': stepGrind(rider, input, world, P, DT); break;
    case 'manual': stepManual(rider, input, world, P, DT); break;
    case 'powerslide': stepSlide(rider, input, world, P, DT); break;
    case 'bail': stepBail(rider, input, world, P, DT); break;
    default: break;
  }
  if (!onRamp && rider.mode === 'air' && (mode0 === 'ground' || mode0 === 'manual' || mode0 === 'powerslide')) noteRollOff(rider, world, P);
  if (foilHook(rider, input, world, P)) return;   // FOIL: woda z prędkością = pump foil (ride-foil.js)
  if (input.released.jump) {
    if (!onRamp && canPop(rider, P)) { exitManualOnPop(rider); pop(rider, world, P); }
    rider.crouchT = 0;
  }

  const cause = safetyCause(rider, world, P);
  if (cause) {
    if (cause === 'water') dryLastSafe(rider, world, P);   // teren: nie na skarpie przy samej tafli
    respawnAtLastSafe(rider);
    rider.events.push({ type: 'bail', cause });
    return;
  }
  if (rider.mode === 'ground' || rider.mode === 'manual') {
    rider.rideY = rider.y;
    if (world.hilly) rider.rideRel = rider.y - world.terrainY(rider.x, rider.z);
  }
  if (rider.mode === 'ground') {
    // zjazd po stromej ściance (ride-ground.js: w dół to nie ściana) nie jest bezpiecznym miejscem: powrót stawiałby
    // ridera na skarpie, z której sam zjeżdża do wody; czas do następnego zapisu liczy się od zjazdu z niej
    rider.safeT = rider.ny < P.collide.minNy ? 0 : rider.safeT + DT;
    if (rider.safeT >= P.safe.period - EPS) {
      const { x, y, z, yaw, surface } = rider;
      rider.lastSafe = { x, y, z, yaw, surface };
      rider.safeT = 0;
    }
  }
}
