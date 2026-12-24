// Jazda po ziemi: odpychanie, opory, skręt, stok, progi i kontakt z przeszkodami (krawężnik zatrzymuje,
// ściana wywraca tylko przy mocnym uderzeniu na wprost).
// Wszystkie liczby strojenia pochodzą z P (src/vehicles/params.js).
import { rideCrr, G } from '../vehicles/params.js';
import { enterAir, startBail } from './ride.js';
import { steerOmegaLimit, stepLean } from './steer.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const PUSH_THRESHOLD = 0.5;    // „push > 0,5” z formuły odepchnięcia
const STEEP_TOL = 0.02;        // ułamek prędkości: mniejsza składowa w głąb stromego podłoża to już ślizg wzdłuż niego
const STEEP_DOWN = 0.2;        // ułamek prędkości: większa składowa w dół stromego podłoża to zjazd po nim, nie najazd na ścianę
const STEEP_STUCK = 0.1;       // s: tyle ślizg wzdłuż stromego podłoża może stać w miejscu, zanim rider się zatrzyma
const BORDER_RATE = 1.6;       // 1/s: przed granicą mapy prędkość w jej stronę najwyżej tyle × odległość (3 m: 4,8 m/s, 1 m: 1,6 m/s)
const BORDER_CREEP = 1.0;      // m/s: z taką prędkością rider dojeżdża do samej granicy (zatrzymuje go ściana domeny)
const BORDER_BRAKE = 60;       // m/s²: najmocniejsze hamowanie przed granicą (gdy rider wpada w pas z boku albo w locie)

// Granica mapy: prędkość pozioma v w kierunku (ux, uz) po kroku dt — na ostatnich metrach przed granicą
// (world.borderAhead) maleje liniowo z odległością, tak by dojechać do niej prawie bez prędkości. Wspólne
// dla jazdy i lotu (ride-air.js): kto wskakuje w pas przy granicy, też zwalnia, zamiast uderzyć w ścianę domeny.
export function borderSpeed(world, x, z, ux, uz, v, P, dt) {
  if (!world.borderAhead || !(v > 0)) return v;
  const d = world.borderAhead(x, z, ux, uz);
  if (!(d < Infinity)) return v;
  const vMax = Math.max(BORDER_CREEP, Math.max(0, d - P.collide.radius) * BORDER_RATE);
  return v > vMax ? Math.max(vMax, v - BORDER_BRAKE * dt) : v;
}
const TANGENT_TOL = 1e-6;      // sinus kąta, poniżej którego ruch jest styczny do przeszkody (tolerancja liczbowa)

const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

// Okno sondy podłoża w górę dla poziomego przesunięcia d: stepUp + d·tan(najbardziej stroma jazda),
// tan z collide.minNy = √(1 − minNy²)/minNy. Wspólne dla jazdy i lądowania (ride-air.js).
export function probeUp(C, d) {
  return C.stepUp + d * Math.sqrt(1 - C.minNy * C.minNy) / C.minNy + EPS;
}

// Cel odpychania w tym kroku: ↑ (push > 0,5) pcha do vCap; samo odpychanie (P.autoPush) w trybie ground
// bez hamowania i bez przykucnięcia pcha do drive.cruise (nie zaraz po powrocie bezpieczeństwa ani po zatrzymaniu
// na przeszkodzie: r.pushHold; nie w trakcie potknięcia: r.stumbleT); inaczej 0 (bez pchania).
// W pełnym skręcie (hardTurn) samo odpychanie pcha najwyżej do steer.tightBelow: rider zawraca ciasno,
// zamiast rozpędzić się jednym pchnięciem poza pasmo ciasnego skrętu.
const hardTurn = (r, P) => Math.abs(r.steerCmd) >= P.steer.tightLock - EPS;
function pushTarget(r, input, P) {
  if (input.push > PUSH_THRESHOLD) return P.drive.vCap;
  if (P.autoPush && !r.pushHold && !(r.stumbleT > 0) && r.mode === 'ground' && !(input.brake > 0)) {
    const target = hardTurn(r, P) ? Math.min(P.drive.cruise, P.steer.tightBelow) : P.drive.cruise;
    if (r.speed < target) return target;
  }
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
  } else if (P.autoPush && hardTurn(r, P)) {
    // pełny skręt w trakcie samoczynnego pchnięcia: dalej nie rozpędza ponad pasmo ciasnego skrętu
    r.pushCap = Math.min(r.pushCap, Math.max(r.speed, P.steer.tightBelow));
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

// Rodzaj kontaktu z przeszkodą: vn — prędkość w głąb przeszkody, vt — składowa styczna, stepHeight — wysokość
// przeszkody nad podłożem (stopami) ridera (Infinity = ściana). Czysta funkcja, C = P.collide.
//   rollUp — próg do C.rollUp: przejazd ze stratą C.rollKeep, bez zatrzymania
//   bail   — tylko przeszkoda wyższa niż C.lowObstacle, uderzona szybciej niż C.bailNormalSpeed w głąb
//            i bliżej niż C.bailAngle od normalnej
//   stop   — uderzenie bardziej na wprost niż wzdłuż, po którym zostaje mniej niż C.stopBelow: rider stoi
//   slide  — reszta: składowa w głąb znika, jazda wzdłuż przeszkody (także odjazd od niej, vn ≤ 0)
export function classifyContact(C, vn, vt, stepHeight) {
  if (!(vn > 0)) return 'slide';
  if (stepHeight <= C.rollUp + EPS) return 'rollUp';
  if (stepHeight > C.lowObstacle + EPS && vn > C.bailNormalSpeed + EPS
      && vn > Math.cos(C.bailAngle) * Math.hypot(vn, vt)) return 'bail';
  return vn > vt && vt * C.wallKeep < C.stopBelow ? 'stop' : 'slide';
}

// Reakcja na przeszkodę o poziomej normalnej (nx, nz) skierowanej do ridera i wysokości stepHeight.
// impact: zderzenie w tym kroku (strata wallKeep); bez niego to ślizg po już dotykanej przeszkodzie —
// prędkość zostaje, dopóki nos (wallTurn) obraca się do stycznej, a znika tylko przy jeździe bardziej w głąb niż wzdłuż.
// Samo t > 0 ze sweepBody nie oznacza nowego uderzenia: świat mierzy styk wzdłuż promienia jazdy, więc przy
// obracającym się nosie ta sama ściana wraca z t > 0. Styk z przeszkodą o tej samej normalnej (do C.contactAngle)
// w czasie C.contactT od poprzedniego (r.contactT, r.contactNx/Nz) to dalszy ciąg tego samego kontaktu.
function collide(r, nx, nz, impact, P, dt, stepHeight = Infinity) {
  const { collide: C } = P;
  const vn = -(r.vx * nx + r.vz * nz);                 // prędkość w głąb przeszkody
  if (vn <= 0) return;                                  // odjazd od przeszkody
  const same = r.contactT > 0 && nx * r.contactNx + nz * r.contactNz >= Math.cos(C.contactAngle);
  if (same) impact = false;
  r.contactT = C.contactT; r.contactNx = nx; r.contactNz = nz;
  const tx = r.vx + vn * nx, tz = r.vz + vn * nz;       // składowa styczna
  const vt = Math.hypot(tx, tz);
  const kind = classifyContact(C, vn, vt, stepHeight);
  if (kind === 'bail' && !same) {                       // gleba tylko z nowego uderzenia, nie z trwającego styku
    startBail(r, 'collision');
    return;
  }
  // po uderzeniu prędkość jest już styczna, ale nos dochodzi do stycznej stopniowo (wallTurn): do tego czasu
  // (r.wallAlignT) dalszy styk tylko obraca nos — nie zabiera prędkości drugi raz i nie liczy się jako nowe uderzenie
  const aligning = !impact && r.wallAlignT > 0;
  if (!aligning) {
    if (impact) r.speed = vt * C.wallKeep;
    else if (vn > vt) r.speed = vt;
    if (vn > C.stumbleSpeed) {
      r.stumbleT = C.stumbleT;
      r.events.push({ type: 'stumble', speed: vn });
    }
    if (kind === 'stop') {
      // stoi przy przeszkodzie: samo odpychanie nie wpycha go w nią z powrotem, czeka na ruch gracza
      r.pushHold = true;
      r.pushPhase = -1;
    }
  }
  // nos (z uwzględnieniem kierunku jazdy) obraca się do stycznej: po uderzeniu i w ślizgu, poniżej steer.lowSpeed
  // coraz słabiej; przy dociskaniu bardziej na wprost niż wzdłuż zostaje, jak jest. Stojącą deską obraca gracz
  // (pivot), a ciągnięcie nosa z powrotem do stycznej więziłoby go w narożniku i w klinie między przeszkodami.
  // Tak samo po uderzeniu, które zatrzymuje (stop): nos zostaje, a o stronie odjazdu decyduje drążek gracza.
  if (vt > EPS && (impact ? kind !== 'stop' : aligning || vt >= vn)) {
    const target = Math.atan2(tx * r.travelSign, tz * r.travelSign);
    const diff = wrapAngle(target - r.yaw);
    const maxTurn = C.wallTurn * dt * Math.min(1, Math.hypot(vn, vt) / P.steer.lowSpeed);
    r.yaw += Math.max(-maxTurn, Math.min(maxTurn, diff));
    if (impact) r.wallAlignT = Math.max(0, Math.abs(diff) - maxTurn) / C.wallTurn + dt;
  }
}

// Rider dociśnięty do przeszkody (ściana na wprost, narożnik, słupek) nie ma prędkości, a ω jazdy przy v = 0
// to 0: bez tego nie miałby jak od niej odjechać. Przy styku deska obraca się więc za skrętem gracza w miejscu,
// tym mocniej, im mniej zostało prędkości (dopełnienie czynnika lowSpeed ze skrętu w jeździe).
function pivot(r, steerIn, P, dt) {
  if (!steerIn || r.mode !== 'ground') return;
  const k = 1 - Math.min(1, r.speed / P.steer.lowSpeed);
  r.yaw -= Math.max(-1, Math.min(1, steerIn)) * P.steer.omegaMax * k * dt;
}

function setVelocity(r) {
  r.vx = r.speed * r.travelSign * Math.sin(r.yaw);
  r.vz = r.speed * r.travelSign * Math.cos(r.yaw);
  r.vy = -(r.nx * r.vx + r.nz * r.vz) / r.ny;           // prędkość pionowa wzdłuż podłoża
}

export function stepGround(r, input, world, P, dt) {
  const { drive, roll, steer, collide: C } = P;
  if (r.wallAlignT > 0) r.wallAlignT = Math.max(0, r.wallAlignT - dt);
  // pamięć styku wygasa tylko w ruchu: rider stojący przy przeszkodzie dalej jej dotyka
  if (r.contactT > 0 && r.speed > EPS) r.contactT = Math.max(0, r.contactT - dt);

  // pochylenie goni polecenie skrętu (r.steerCmd: wychylenie po kształtowaniu, liczone w step()); w manualu
  // skalowane przez input.steerK. Limit prędkości kątowej zależy od prędkości (steerOmegaLimit) i czułości.
  r.lean = stepLean(r.lean, r.steerCmd * (input.steerK ?? 1), steer, dt);
  const v0 = r.speed;
  const omega = r.lean * steerOmegaLimit(steer, v0, P.steerSens ?? 1);
  r.yaw -= omega * dt;

  // stok: wzdłuż podłoża a = −G·sin θ; speed to składowa pozioma (|v| = speed/cos θ), więc na niej
  // −G·sin θ·cos θ = −G·rise/(1 + rise²) — wtedy na stałym nachyleniu energia się zgadza
  const dx = r.travelSign * Math.sin(r.yaw), dz = r.travelSign * Math.cos(r.yaw);
  const rise = -(r.nx * dx + r.nz * dz) / r.ny;
  let aSlope = -G * rise / (1 + rise * rise);

  // odepchnięcie nigdy nie wynosi powyżej vCap; pchnięcie zaczęte samoczynnie (bez ↑) nie powyżej
  // drive.cruise. Limit należy do pchnięcia (r.pushCap), nie do bieżącego stanu klawisza.
  const aPush = updatePush(r, input, P, dt);
  const dvPush = Math.min(aPush * dt, Math.max(0, (r.pushCap ?? drive.vCap) - v0));

  // górki (P.hill): podjazd z odpychaniem jest łatwy, zjazd ma gładki limit, stojąca deska nie pełznie
  const hill = P.hill;
  const pushing = r.pushPhase >= 0;                     // trwa pchnięcie albo przerwa między pchnięciami (↑ lub samo odpychanie)
  let holds = false;
  if (hill) {
    if (aSlope < 0 && pushing) aSlope *= 1 - hill.climbAssist;
    else if (aSlope > 0 && roll.vHill > 0) aSlope *= Math.max(0, Math.min(1, (roll.vHill - v0) / (roll.vHill * hill.capBlend)));
    // tarcie spoczynkowe: łagodny stok, hamulec, oczekiwanie na ruch gracza i odpychanie nie puszczają deski w dół
    holds = Math.abs(rise) <= hill.staticSlope + TANGENT_TOL || input.brake > 0 || r.pushHold || pushing;
    if (holds && v0 === 0 && !(dvPush > 0)) aSlope = 0;
  }
  // hamulec na zjeździe znosi też składową grawitacji: droga hamowania nie rośnie ze stokiem
  const aBrake = (drive.brake + (hill ? Math.max(0, aSlope) : 0)) * input.brake;
  const aRes = rideCrr(r.surface) * G + roll.kAero * v0 * v0 + roll.kOver * Math.max(0, v0 - drive.vCap)
    + aBrake + steer.scrub * v0 * Math.abs(omega);

  let v = v0 + dvPush + aSlope * dt;
  const dec = aRes * dt;
  v = v >= 0 ? Math.max(0, v - dec) : Math.min(0, v + dec);   // opór działa do zera, nie odwraca
  if (v < 0 && holds) v = 0;                                  // zatrzymana pod górę zostaje (nie stacza się)
  if (v < 0) { r.travelSign = -r.travelSign; v = -v; }        // stok stacza wstecz
  if (input.brake > 0 && v < drive.stopSpeed) v = 0;
  // granica mapy: na ostatnich metrach jazda w jej stronę zwalnia tak, by dojechać do niej prawie bez prędkości
  if (hill) v = borderSpeed(world, r.x, r.z, r.travelSign * Math.sin(r.yaw), r.travelSign * Math.cos(r.yaw), v, P, dt);
  r.speed = v;
  setVelocity(r);

  // ruch poziomy; przeszkoda wyższa niż rollUp zatrzymuje na styku, reszta kroku to ślizg po stycznej;
  // niższy próg się przejeżdża (sonda podłoża niżej sięga wtedy w górę co najmniej na jego wysokość)
  const xs = r.x, zs = r.z;
  // trwający styk: sweepBody mierzy wzdłuż promienia jazdy, więc przy jeździe prawie równoległej do lica nie widzi
  // przeszkody i środek ridera podpełzałby pod nią (aż na wierzch krawężnika). Dopóki styk jest pamiętany,
  // krótka sonda prostopadle do lica (C.contactProbe) pilnuje, by ruch w jego stronę zamienił się w ślizg.
  if (r.contactT > 0 && r.speed > EPS && -(r.vx * r.contactNx + r.vz * r.contactNz) > 0
      && world.sweepBody(r.x, r.y, r.z, r.x - r.contactNx * C.contactProbe, r.z - r.contactNz * C.contactProbe,
        C.radius, C.height, hit) && hit.t <= EPS && hit.stepHeight > C.rollUp + EPS) {
    const nx = hit.nx, nz = hit.nz;
    collide(r, nx, nz, false, P, dt, hit.stepHeight);
    if (r.mode !== 'ground') return;
    setVelocity(r);
    const into = r.vx * nx + r.vz * nz;
    if (into < 0) { r.vx -= into * nx; r.vz -= into * nz; }
  }
  let x1 = r.x + r.vx * dt, z1 = r.z + r.vz * dt;
  let lip = 0;
  const swept = world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit);
  if (swept && hit.stepHeight <= C.rollUp + EPS) lip = Math.max(0, hit.stepHeight);
  if (swept && hit.stepHeight > C.rollUp + EPS) {
    const t = hit.t;
    r.x += (x1 - r.x) * t; r.z += (z1 - r.z) * t;
    const nx = hit.nx, nz = hit.nz;
    collide(r, nx, nz, t > EPS, P, dt, hit.stepHeight);
    if (r.mode !== 'ground') return;
    setVelocity(r);
    // reszta kroku: prędkość po zderzeniu bez składowej normalnej
    let sx = r.vx * (1 - t) * dt, sz = r.vz * (1 - t) * dt;
    const into = sx * nx + sz * nz;
    if (into < 0) { sx -= into * nx; sz -= into * nz; }
    x1 = r.x + sx; z1 = r.z + sz;
    // drugie trafienie blokuje tylko wtedy, gdy ślizg naprawdę w nie wjeżdża: ta sama przeszkoda (np. słupek
    // dotykany po stycznej) zgłasza styk z błędu zaokrągleń i bez tego rider stałby przy niej na zawsze
    if (world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit) && hit.stepHeight > C.rollUp + EPS
        && sx * hit.nx + sz * hit.nz < -TANGENT_TOL * Math.hypot(sx, sz)) {
      x1 = r.x + sx * hit.t; z1 = r.z + sz * hit.t;
      // ślizg też zablokowany (wklęsły narożnik): prędkość nie większa niż faktycznie przebyta droga / dt
      r.speed = Math.min(r.speed, Math.hypot(x1 - xs, z1 - zs) / dt);
      // zaklinowany między dwiema przeszkodami: samo odpychanie czeka na ruch gracza
      if (r.speed < drive.stopSpeed) { r.pushHold = true; r.pushPhase = -1; }
    }
    pivot(r, input.steer, P, dt);
    setVelocity(r);
  } else if (r.contactT > 0) {
    // stoi przy przeszkodzie (bez ruchu sweepBody nic nie zgłasza) albo właśnie od niej odjeżdża: deska dalej
    // obraca się za drążkiem w miejscu, także bez pchania
    pivot(r, input.steer, P, dt);
    setVelocity(r);
  }

  // podłoże pod kołami: w górę próg stepUp plus wzniesienie najbardziej stromego podłoża do jazdy (minNy)
  // na poziomej drodze tego kroku, w dół groundReach
  // na zjeździe podłoże opada na drodze kroku o d·spadek bieżącego stoku: sonda sięga o tyle niżej, żeby szybki
  // zjazd po stromym stoku nie odrywał deski (na płaskim zostaje samo groundReach: zjazd z krawężnika to dalej lot)
  const d = Math.hypot(x1 - r.x, z1 - r.z);
  if (!world.probeGround(x1, r.y, z1, Math.max(probeUp(C, d), lip + EPS), C.groundReach + d * Math.max(0, -rise), ground)) {
    r.x = x1; r.z = z1;
    setVelocity(r);
    enterAir(r);
    return;
  }
  // podłoże za strome to ściana tylko pod górę i w poprzek: zjazd w dół stromej ścianki (trójkąt siatki skarpy nad
  // wodą, załamanie stoku) to dalej jazda — rider nie staje w miejscu przed spadkiem, którym właśnie zjeżdża
  const downhill = ground.ny < C.minNy && ground.y <= r.y + EPS
    && r.vx * ground.nx + r.vz * ground.nz > STEEP_DOWN * r.speed * Math.hypot(ground.nx, ground.nz);
  if (ground.ny < C.minNy && !downhill) {
    // rider zostaje, prędkość w głąb zbocza znika
    const h = Math.hypot(ground.nx, ground.nz);
    if (h > EPS) collide(r, ground.nx / h, ground.nz / h, false, P, dt);
    if (r.mode !== 'ground') return;
    setVelocity(r);
    // prędkość już nie wchodzi w zbocze, a krok dalej wciąż trafia w strome podłoże (wąska drzazga siatki terenu:
    // jej poziomica nie biegnie wzdłuż jej boku, więc ślizg po stycznej nie ma dokąd pójść): po STEEP_STUCK
    // sekundach rider staje jak zaklinowany między przeszkodami, zamiast wisieć w miejscu z prędkością jazdy,
    // i odpychanie czeka na ruch gracza. Na długiej skarpie ślizg rusza po kilku krokach obracania nosa.
    const sliding = h <= EPS || -(r.vx * ground.nx + r.vz * ground.nz) / h <= STEEP_TOL * r.speed;
    r.steepT = sliding ? (r.steepT || 0) + dt : 0;
    if (r.steepT > STEEP_STUCK || r.speed < drive.stopSpeed) {
      r.speed = 0;
      r.pushHold = true; r.pushPhase = -1;
    }
    pivot(r, input.steer, P, dt);
    setVelocity(r);
    return;
  }
  // próg (pionowy uskok w górę ponad to, co daje nachylenie starego i nowego podłoża na drodze d) wyższy niż
  // stepUp kosztuje rollKeep prędkości
  const mx = d > EPS ? (x1 - r.x) / d : 0, mz = d > EPS ? (z1 - r.z) / d : 0;
  const slopeRise = d * Math.max(0, -(r.nx * mx + r.nz * mz) / r.ny, -(ground.nx * mx + ground.nz * mz) / ground.ny);
  const overLip = ground.y - r.y - slopeRise > C.stepUp + EPS;
  r.x = x1; r.z = z1; r.y = ground.y;
  r.steepT = 0;
  r.groundY = ground.y;
  const tilted = Math.abs(ground.nx - r.nx) + Math.abs(ground.ny - r.ny) + Math.abs(ground.nz - r.nz) > EPS;
  r.nx = ground.nx; r.ny = ground.ny; r.nz = ground.nz;
  r.surface = ground.surface;
  if (tilted) projectOntoPlane(r);
  if (overLip) r.speed *= C.rollKeep;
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
