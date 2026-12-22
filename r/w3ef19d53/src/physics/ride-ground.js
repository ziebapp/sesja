// Jazda po ziemi: odpychanie, opory, skręt, stok, progi i kolizje ze ścianami.
// Wszystkie liczby strojenia pochodzą z P (src/vehicles/params.js).
import { rideCrr, G } from '../vehicles/params.js';
import { enterAir, startBail } from './ride.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const PUSH_THRESHOLD = 0.5;    // „push > 0,5” z formuły odepchnięcia

const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

// Okno sondy podłoża w górę dla poziomego przesunięcia d: stepUp + d·tan(najbardziej stroma jazda),
// tan z collide.minNy = √(1 − minNy²)/minNy. Wspólne dla jazdy i lądowania (ride-air.js).
export function probeUp(C, d) {
  return C.stepUp + d * Math.sqrt(1 - C.minNy * C.minNy) / C.minNy + EPS;
}

// Cel odpychania w tym kroku: ↑ (push > 0,5) pcha do vCap; samo odpychanie (P.autoPush) w trybie ground
// bez hamowania i bez przykucnięcia pcha do drive.cruise (nie zaraz po powrocie bezpieczeństwa: r.pushHold);
// inaczej 0 (bez pchania).
function pushTarget(r, input, P) {
  if (input.push > PUSH_THRESHOLD) return P.drive.vCap;
  if (P.autoPush && !r.pushHold && r.mode === 'ground' && !(input.brake > 0) && r.speed < P.drive.cruise) return P.drive.cruise;
  return 0;
}

// Pchnięcie trwa pełne strokeT od startu; jego limit prędkości (r.pushCap) ustala się przy starcie
// i rośnie do vCap, gdy w trakcie wciśnięto ↑ — puszczenie ↑ nie ucina zaczętego pchnięcia.
function updatePush(r, input, P, dt) {
  const drive = P.drive;
  if (input.held.jump) { r.pushPhase = -1; return 0; }
  if (r.pushPhase < 0) {
    const target = pushTarget(r, input, P);
    if (!target) return 0;
    r.pushPhase = 0;
    r.pushCap = target;
  } else if (input.push > PUSH_THRESHOLD) {
    r.pushCap = drive.vCap;
  }
  // pchnięcie rozłożone równo na strokeT, łącznie pushDv·(1 − (v/vCap)³)
  let a = 0;
  if (r.pushPhase * drive.periodT < drive.strokeT - EPS) {
    const f = Math.max(0, 1 - (r.speed / drive.vCap) ** 3);
    a = drive.pushDv / drive.strokeT * f;
  }
  r.pushPhase += dt / drive.periodT;
  if (r.pushPhase >= 1 - EPS) {
    const target = pushTarget(r, input, P);
    r.pushPhase = target ? 0 : -1;
    if (target) r.pushCap = target;
  }
  return a;
}

// Reakcja na przeszkodę o poziomej normalnej (nx, nz) skierowanej do ridera.
// impact: zderzenie w tym kroku (strata wallKeep); bez niego to ślizg po już dotykanej ścianie.
// steer: przy zderzeniu dokładnie na wprost (brak składowej stycznej) deska obraca się za skrętem gracza,
// inaczej rider dociśnięty do ściany nie miałby jak od niej odjechać (ω jazdy przy v = 0 to 0).
function collide(r, nx, nz, impact, P, dt, steerIn = 0) {
  const { collide: C } = P;
  const vn = -(r.vx * nx + r.vz * nz);                 // prędkość w głąb przeszkody
  if (vn > C.bailNormalSpeed) {
    startBail(r, 'collision');
    return;
  }
  if (vn <= 0) return;                                  // odjazd od przeszkody
  const tx = r.vx + vn * nx, tz = r.vz + vn * nz;       // składowa styczna
  const vt = Math.hypot(tx, tz);
  r.speed = vt * (impact ? C.wallKeep : 1);
  if (vt > EPS) {
    // nos (z uwzględnieniem kierunku jazdy) obraca się do stycznej
    const target = Math.atan2(tx * r.travelSign, tz * r.travelSign);
    const diff = wrapAngle(target - r.yaw);
    const maxTurn = C.wallTurn * dt;
    r.yaw += Math.max(-maxTurn, Math.min(maxTurn, diff));
  } else if (steerIn) {
    r.yaw -= Math.max(-1, Math.min(1, steerIn)) * P.steer.omegaMax * dt;
  }
}

function setVelocity(r) {
  r.vx = r.speed * r.travelSign * Math.sin(r.yaw);
  r.vz = r.speed * r.travelSign * Math.cos(r.yaw);
  r.vy = -(r.nx * r.vx + r.nz * r.vz) / r.ny;           // prędkość pionowa wzdłuż podłoża
}

export function stepGround(r, input, world, P, dt) {
  const { drive, roll, steer, collide: C } = P;

  // pochylenie goni steer, skręt ograniczony przyspieszeniem bocznym
  r.lean += (input.steer - r.lean) * (1 - Math.exp(-dt / steer.leanTau));
  const v0 = r.speed;
  // poniżej lowSpeed ω maleje liniowo do zera: deska bez prędkości nie kręci się w miejscu
  const omega = r.lean * Math.min(steer.omegaMax, steer.aLatMax / v0) * Math.min(1, v0 / steer.lowSpeed);
  r.yaw -= omega * dt;

  // stok: wzdłuż podłoża a = −G·sin θ; speed to składowa pozioma (|v| = speed/cos θ), więc na niej
  // −G·sin θ·cos θ = −G·rise/(1 + rise²) — wtedy na stałym nachyleniu energia się zgadza
  const dx = r.travelSign * Math.sin(r.yaw), dz = r.travelSign * Math.cos(r.yaw);
  const rise = -(r.nx * dx + r.nz * dz) / r.ny;
  const aSlope = -G * rise / (1 + rise * rise);

  // odepchnięcie nigdy nie wynosi powyżej vCap; pchnięcie zaczęte samoczynnie (bez ↑) nie powyżej
  // drive.cruise. Limit należy do pchnięcia (r.pushCap), nie do bieżącego stanu klawisza.
  const aPush = updatePush(r, input, P, dt);
  const dvPush = Math.min(aPush * dt, Math.max(0, (r.pushCap ?? drive.vCap) - v0));
  const aRes = rideCrr(r.surface) * G + roll.kAero * v0 * v0 + roll.kOver * Math.max(0, v0 - drive.vCap)
    + drive.brake * input.brake + steer.scrub * v0 * Math.abs(omega);

  let v = v0 + dvPush + aSlope * dt;
  const dec = aRes * dt;
  v = v >= 0 ? Math.max(0, v - dec) : Math.min(0, v + dec);   // opór działa do zera, nie odwraca
  if (v < 0) { r.travelSign = -r.travelSign; v = -v; }        // stok stacza wstecz
  if (input.brake > 0 && v < drive.stopSpeed) v = 0;
  r.speed = v;
  setVelocity(r);

  // ruch poziomy; przeszkoda wyższa niż stepUp zatrzymuje na styku, reszta kroku to ślizg po stycznej
  const xs = r.x, zs = r.z;
  let x1 = r.x + r.vx * dt, z1 = r.z + r.vz * dt;
  if (world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit) && hit.stepHeight > C.stepUp + EPS) {
    const t = hit.t;
    r.x += (x1 - r.x) * t; r.z += (z1 - r.z) * t;
    const nx = hit.nx, nz = hit.nz;
    collide(r, nx, nz, t > EPS, P, dt, input.steer);
    if (r.mode !== 'ground') return;
    setVelocity(r);
    // reszta kroku: prędkość po zderzeniu bez składowej normalnej
    let sx = r.vx * (1 - t) * dt, sz = r.vz * (1 - t) * dt;
    const into = sx * nx + sz * nz;
    if (into < 0) { sx -= into * nx; sz -= into * nz; }
    x1 = r.x + sx; z1 = r.z + sz;
    if (world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit) && hit.stepHeight > C.stepUp + EPS) {
      x1 = r.x + sx * hit.t; z1 = r.z + sz * hit.t;
      // ślizg też zablokowany (wklęsły narożnik): prędkość nie większa niż faktycznie przebyta droga / dt
      r.speed = Math.min(r.speed, Math.hypot(x1 - xs, z1 - zs) / dt);
      setVelocity(r);
    }
  }

  // podłoże pod kołami: w górę próg stepUp plus wzniesienie najbardziej stromego podłoża do jazdy (minNy)
  // na poziomej drodze tego kroku, w dół groundReach
  if (!world.probeGround(x1, r.y, z1, probeUp(C, Math.hypot(x1 - r.x, z1 - r.z)), C.groundReach, ground)) {
    r.x = x1; r.z = z1;
    setVelocity(r);
    enterAir(r);
    return;
  }
  if (ground.ny < C.minNy) {
    // podłoże za strome to ściana: rider zostaje, prędkość w głąb zbocza znika
    const h = Math.hypot(ground.nx, ground.nz);
    if (h > EPS) collide(r, ground.nx / h, ground.nz / h, false, P, dt, input.steer);
    if (r.mode === 'ground') setVelocity(r);
    return;
  }
  r.x = x1; r.z = z1; r.y = ground.y;
  r.groundY = ground.y;
  const tilted = Math.abs(ground.nx - r.nx) + Math.abs(ground.ny - r.ny) + Math.abs(ground.nz - r.nz) > EPS;
  r.nx = ground.nx; r.ny = ground.ny; r.nz = ground.nz;
  r.surface = ground.surface;
  if (tilted) projectOntoPlane(r);
  setVelocity(r);
}

// Zmiana nachylenia podłoża: kierunek prędkości rzutowany na nową płaszczyznę (wzdłuż podłoża w kierunku
// jazdy), długość wektora 3D bez zmian — speed (składowa pozioma) taka, by setVelocity dało tę długość.
function projectOntoPlane(r) {
  const len = Math.hypot(r.vx, r.vy, r.vz);
  const dx = r.travelSign * Math.sin(r.yaw), dz = r.travelSign * Math.cos(r.yaw);
  const rise = -(r.nx * dx + r.nz * dz) / r.ny;
  r.speed = len / Math.sqrt(1 + rise * rise);
}
