// Wybicie, lot, lądowanie i gleba. Wszystkie liczby strojenia pochodzą z P (src/vehicles/params.js).
import { G, Surface } from '../vehicles/params.js';
import { enterAir, setMode, startBail } from './ride.js';
import { probeUp, classifyContact, borderSpeed } from './ride-ground.js';
import { chooseStandPoint } from './standup.js';
import { startSlide } from './ride-slide.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const RAD2DEG = 180 / Math.PI;

const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

// Czy w tym kroku puszczenie jump może wybić: z ziemi, manuala, grinda albo w oknie coyote po utracie podłoża.
export function canPop(r, P) {
  if (r.mode === 'ground' || r.mode === 'manual' || r.mode === 'grind') return true;
  return r.mode === 'air' && !r.airPopped && r.airT <= P.pop.coyote + EPS;
}

// Wybicie: wysokość z przykucnięcia i prędkości, vy = √(2G·h).
export function pop(r, world, P) {
  const { pop: p } = P;
  const c = Math.min(1, r.crouchT / p.crouchFull);
  let h = (p.hMin + (p.hMax - p.hMin) * c) * (p.standFactor + (1 - p.standFactor) * Math.min(1, r.speed / p.speedRef));
  if (r.mode === 'grind') h *= p.grindScale;
  // z ziemi i manuala: plus prędkość pionowa jazdy pod górę po pochyłości (zjazd i płaskie: 0)
  const vySlope = r.mode === 'ground' || r.mode === 'manual' ? Math.max(0, -(r.nx * r.vx + r.nz * r.vz) / r.ny) : 0;
  const coyote = r.mode === 'air';
  enterAir(r);                     // coyote: wejście w lot od nowa (airT, airYaw)
  if (coyote) r.modeT = 0;
  r.airPopped = true;
  r.vy = vySlope + Math.sqrt(2 * G * h);
  r.events.push({ type: 'pop', h });
  updateAirLeft(r, world, P);
}

// Szacowany czas do lądowania; groundY z próbki w dół do air.probeDown (bez podłoża: y − probeDown).
function updateAirLeft(r, world, P) {
  if (world.probeGround(r.x, r.y, r.z, 0, P.air.probeDown, ground)) r.groundY = ground.y;
  else r.groundY = r.y - P.air.probeDown;
  const d = Math.max(0, r.vy * r.vy + 2 * G * (r.y - r.groundY));
  r.airLeft = Math.max(0, (r.vy + Math.sqrt(d)) / G);
}

// Prędkość w trybie ground z speed, yaw i travelSign, pionowa wzdłuż podłoża.
function setGroundVelocity(r) {
  r.vx = r.speed * r.travelSign * Math.sin(r.yaw);
  r.vz = r.speed * r.travelSign * Math.cos(r.yaw);
  r.vy = -(r.nx * r.vx + r.nz * r.vz) / r.ny;
}

// Ile prędkości zostaje po czystym lądowaniu pod kątem d (rad, 0..cleanAngle) do kierunku jazdy: do freeAngle
// wszystko, dalej gładko (smoothstep) do 1 − angleLoss przy cleanAngle. Monotoniczne. L = P.landing.
export function landingKeep(L, d) {
  const t = Math.max(0, Math.min(1, (d - L.freeAngle) / (L.cleanAngle - L.freeAngle)));
  return 1 - L.angleLoss * t * t * (3 - 2 * t);
}

// Przyziemienie. turn: wychylenie skrętu w tym kroku (drążek, strzałki, przyciski obrotu), −1..1.
function land(r, g, vy, P, turn = 0) {
  const { landing: L, collide: C } = P;
  r.y = g.y; r.groundY = g.y;
  r.nx = g.nx; r.ny = g.ny; r.nz = g.nz;
  r.surface = g.surface;
  const speed = Math.hypot(r.vx, r.vz);
  const heading = Math.atan2(r.vx, r.vz);
  const fwd = r.travelSign > 0 ? r.yaw : r.yaw + Math.PI;     // kierunek jazdy deski przed lądowaniem

  // Prędkość 3D rzutowana na płaszczyznę podłoża: składowa normalna znika w uderzeniu, styczna zostaje
  // (na płaskim to po prostu prędkość pozioma). Dalej liczy się rzut poziomy tej stycznej.
  const vn = r.vx * g.nx + vy * g.ny + r.vz * g.nz;
  const px = r.vx - vn * g.nx, pz = r.vz - vn * g.nz;
  const pSpeed = Math.hypot(px, pz);
  const pHeading = pSpeed > EPS ? Math.atan2(px, pz) : heading;
  const pRaw = Math.abs(wrapAngle(fwd - pHeading));             // δ: 0..π
  const pDelta = pRaw > Math.PI / 2 ? Math.PI - pRaw : pRaw;    // złożony do 0..90°

  // Kąt liczy się tylko, gdy jest kierunek jazdy: powyżej landing.minSpeed (przed i po rzucie na podłoże).
  // Wolniej (ollie w miejscu, pionowy zeskok na stok bokiem) nie ma ani gleby, ani powerslide'u.
  const angled = speed > L.minSpeed && pSpeed > L.minSpeed;
  const sideways = angled && pRaw > L.cleanAngle + EPS && pRaw <= L.slideMax + EPS;
  const slide = sideways && L.powerslide !== false && Math.abs(turn) > L.slideSteer;

  let cause = null;
  // po zjeździe ze slajdu z końca krawędzi lądowanie bokiem to nie błąd gracza: deska dociąga się do osi jazdy
  // (krótki lot, w którym nie zdążyła sama dojść); gleba zostaje za strome podłoże, niedokończony trik i twarde lądowanie
  if (g.ny < C.minNy || (sideways && !slide && !r.slideExit)) cause = 'angle';
  else if (r.trickLock) cause = 'unfinished';
  else if (-vn > L.maxVy && g.surface !== Surface.WATER) cause = 'hardLanding';   // składowa w głąb podłoża; woda przyjmuje skok z wysoka (z mostu): foil albo zwykły powrót z wody
  if (cause) {
    r.vy = 0;
    startBail(r, cause);
    return;
  }

  const spinDeg = r.airYaw * RAD2DEG;
  if (slide) {
    // lot zaliczony (zdarzenie land dla trików), dalej deska szura bokiem
    r.events.push({ type: 'land', clean: true, slide: true, spinDeg, vy });
    startSlide(r, pHeading, pSpeed * L.loss, turn);
    return;
  }

  // Kierunek jazdy istnieje tylko przy prędkości > 0: odwrócenie travelSign (jazda tyłem po obrocie).
  if (pSpeed > EPS && pRaw > Math.PI / 2) r.travelSign = -r.travelSign;
  if (angled) {
    // deska wraca na oś jazdy: fizyka od razu (kierunek jazdy się nie zmienia), rysowane odchylenie r.landYaw
    // zanika w landing.alignT (step w ride.js), więc na ekranie deska dociąga się płynnie
    const target = r.travelSign > 0 ? pHeading : pHeading + Math.PI;
    const off = wrapAngle(r.yaw - target);
    r.yaw -= off;
    r.landYaw = off; r.landYaw0 = off; r.landYawT = L.alignT;
    r.speed = pSpeed * L.loss * landingKeep(L, pDelta);
  } else {
    // bez kierunku jazdy yaw zostaje, liczy się składowa wzdłuż deski
    r.speed = pSpeed * Math.cos(pDelta) * L.loss;
  }
  setMode(r, 'ground');
  setGroundVelocity(r);
  r.events.push({ type: 'land', clean: true, spinDeg, vy });
}

// Ruch poziomy (dx, dz) z przeszkodami. W powietrzu: składowa normalna zerowana, lądowanie na zahaczonej krawędzi albo gleba collision;
// w glebie: zatrzymanie na styku. Zwraca nowe [x, z] w tablicy `out`.
function moveHorizontal(r, world, P, dx, dz, onHit, out) {
  const { collide: C } = P;
  let x1 = r.x + dx, z1 = r.z + dz;
  if (world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit) && hit.stepHeight > C.stepUp + EPS) {
    const t = hit.t, nx = hit.nx, nz = hit.nz;
    r.x += dx * t; r.z += dz * t;
    if (!onHit(nx, nz)) { out[0] = r.x; out[1] = r.z; return; }
    // reszta kroku bez składowej w głąb przeszkody
    let sx = dx * (1 - t), sz = dz * (1 - t);
    const into = sx * nx + sz * nz;
    if (into < 0) { sx -= into * nx; sz -= into * nz; }
    x1 = r.x + sx; z1 = r.z + sz;
    if (world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit) && hit.stepHeight > C.stepUp + EPS) {
      x1 = r.x + sx * hit.t; z1 = r.z + sz * hit.t;
    }
  }
  out[0] = x1; out[1] = z1;
}

const pos = [0, 0];

export function stepAir(r, input, world, P, dt) {
  const { air, collide: C } = P;
  r.airT += dt;
  // obrót z gałki/strzałek i z osobnych przycisków (Q/E, LB/RB) razem, najwyżej pełna prędkość obrotu
  // Rower (air.steerSpin): strzałka albo gałka trzymana przy wybiciu albo przy wciśnięciu przycisku triku wybiera trik
  // (kierunek barów), więc nie obraca roweru — co najmniej przez lockAfterPress i dopóki nie wróci do środka.
  // Osobne przyciski obrotu (Q/E, LB/RB) działają zawsze. Na ekranie dotykowym trik wybiera palec na przycisku
  // Hop (input.jumpBySource), więc gałka trzymana przy wybiciu od razu obraca rower. Dotyk nie ma też osobnych
  // przycisków obrotu (input.stickSpin): wciśnięcie Stylu nie blokuje tam gałki — wybiera ona wariant triku i obraca naraz.
  let steer = input.steer;
  if (air.steerSpin) {
    const held = Math.abs(steer) > EPS;
    if (((input.pressed.flip || input.pressed.grab) && !input.stickSpin) || (r.airPopped && r.airT <= dt + EPS && held && !input.jumpBySource)) {
      r.spinLock = true; r.spinLockT = air.steerSpin.lockAfterPress;
    } else if (r.spinLock) {
      r.spinLockT = Math.max(0, r.spinLockT - dt);
      if (r.spinLockT <= 0 && !held) r.spinLock = false;
    }
    if (r.spinLock) steer = 0;
  }
  const turn = Math.max(-1, Math.min(1, steer + (input.spin || 0)));
  // po zjeździe ze slajdu kierunek wybiera też drążek przód–tył (oś balansu slajdu), gdy skręt jest w środku:
  // w przód nos, w tył ogon na kierunek lotu — obrót w tę stronę, w którą jest bliżej
  let exitTurn = turn;
  if (r.slideExit && Math.abs(turn) <= P.landing.slideSteer && Math.abs(input.lean) > P.landing.slideSteer
      && Math.hypot(r.vx, r.vz) > EPS) {
    const a = wrapAngle(r.yaw - Math.atan2(r.vx, r.vz));
    exitTurn = Math.sign(input.lean) * (a < 0 ? -1 : 1);
  }
  // drążek w środku po zjeździe ze slajdu: deska sama dochodzi do kierunku lotu — bliższym końcem, przy równych
  // nosem (to nie obrót-trik: airYaw bez zmian)
  if (r.slideExit && Math.abs(exitTurn) <= P.landing.slideSteer) {
    exitTurn = 0;
    if (Math.hypot(r.vx, r.vz) > EPS) {
      const a = wrapAngle(r.yaw - Math.atan2(r.vx, r.vz));
      const off = Math.abs(a) <= Math.PI / 2 + EPS ? -a : wrapAngle(Math.PI - a);
      r.yaw += Math.sign(off) * Math.min(Math.abs(off), air.yawRate * dt);
    }
  }
  let dyaw = (r.slideExit ? exitTurn : turn) * air.yawRate * dt;
  if (r.slideExit && dyaw !== 0 && Math.hypot(r.vx, r.vz) > EPS) {
    // po zjeździe ze slajdu drążek dociąga deskę do osi jazdy (nosem albo tyłem), ale jej nie przekręca
    const a = wrapAngle(r.yaw - Math.atan2(r.vx, r.vz));                 // nos względem kierunku lotu
    const toAxis = dyaw > 0 ? (a >= 0 ? a : a + Math.PI) : (a <= 0 ? -a : Math.PI - a);   // droga do osi w stronę obrotu
    if (Math.abs(dyaw) > toAxis) dyaw = Math.sign(dyaw) * toAxis;
  }
  r.yaw -= dyaw;
  r.airYaw -= dyaw;
  if (r.airAlign !== 0) {
    // po zejściu z krawędzi w bok deska sama dochodzi do kierunku lotu (to nie obrót-trik: airYaw bez zmian)
    const da = Math.sign(r.airAlign) * Math.min(Math.abs(r.airAlign), air.yawRate * dt);
    r.yaw += da; r.airAlign -= da;
    if (Math.abs(r.airAlign) < EPS) r.airAlign = 0;
  }

  const yPrev = r.y, xPrev = r.x, zPrev = r.z;
  const yNew = yPrev + r.vy * dt - 0.5 * G * dt * dt;
  const vyNew = r.vy - G * dt;

  // granica mapy: lot w jej stronę zwalnia tak samo jak jazda (ride-ground.js)
  if (P.hill) {
    const vh = Math.hypot(r.vx, r.vz);
    if (vh > EPS) {
      const k = borderSpeed(world, r.x, r.z, r.vx / vh, r.vz / vh, vh, P, dt) / vh;
      if (k < 1) { r.vx *= k; r.vz *= k; }
    }
  }

  const wantsGrind = input.held.grind || input.grindBufT <= P.grind.buffer + EPS;
  let bailed = false, clipped = false, clipX = 0, clipZ = 0;
  moveHorizontal(r, world, P, r.vx * dt, r.vz * dt, (nx, nz) => {
    const vn = -(r.vx * nx + r.vz * nz);                 // prędkość w głąb przeszkody
    if (vn <= 0) return true;
    // zahaczona przy opadaniu krawędź najwyżej airClip nad stopami: rider trafia na wierzch (lądowanie),
    // clipInset za krawędzią; ground zostaje wypełnione wierzchem. Nie przy trzymanym grindzie: wtedy gracz
    // celuje w krawędź i rider zostaje przy licu, żeby tryStartGrind mógł ją złapać.
    const sh = hit.stepHeight;
    if (vyNew <= 0 && sh <= C.airClip + EPS && !wantsGrind) {
      const cx = r.x - nx * (C.radius + C.clipInset), cz = r.z - nz * (C.radius + C.clipInset);
      if (world.probeGround(cx, yPrev, cz, sh + EPS, 0, ground) && ground.ny >= C.minNy) {
        clipX = cx; clipZ = cz;
        clipped = true;
        return false;
      }
    }
    const tx = r.vx + vn * nx, tz = r.vz + vn * nz;      // składowa styczna
    if (classifyContact(C, vn, Math.hypot(tx, tz), sh) === 'bail') { bailed = true; return false; }
    // ślizg po przeszkodzie: deska obraca się razem z kierunkiem lotu (bez wpływu na airYaw)
    const h0 = Math.atan2(r.vx, r.vz);
    r.vx = tx; r.vz = tz;
    if (Math.hypot(tx, tz) > EPS) r.yaw += wrapAngle(Math.atan2(tx, tz) - h0);
    return true;
  }, pos);
  if (clipped) {
    r.x = clipX; r.z = clipZ;
    land(r, ground, vyNew, P, exitTurn);
    return;
  }
  r.x = pos[0]; r.z = pos[1];
  if (bailed) {
    r.y = yNew; r.vy = vyNew;
    clampToGround(r, world, P);
    startBail(r, 'collision');
    return;
  }
  r.speed = Math.hypot(r.vx, r.vz);

  // lądowanie: podłoże między poprzednią a nową wysokością; w górę jak w jeździe po ziemi (probeUp), przy
  // wznoszeniu co najmniej yNew − yPrev. Wznoszący się rider ląduje tylko na podłożu powyżej yPrev
  // (np. łuk rampy rosnący szybciej niż lot); zawsze tylko gdy inaczej znalazłby się pod powierzchnią.
  // Teren: pod chodnikiem nie ma jezdni, a najniższy promień przeszkód biegnie 5 cm nad stopami — rider opadający
  // ze stopami tuż pod wierzchem krawężnika mija jego lico i jest pod chodnikiem. Przy opadaniu sonda sięga więc
  // w górę o wysokość krawężnika z zapasem (world.underLift) i rider ląduje na wierzchu.
  const kerbUp = world.hilly && vyNew <= 0 && world.underLift > 0 ? world.underLift : 0;
  const up = Math.max(probeUp(C, Math.hypot(r.x - xPrev, r.z - zPrev)), yNew - yPrev, kerbUp);
  if (world.probeGround(r.x, yPrev, r.z, up, Math.max(0, yPrev - yNew), ground)
      && (vyNew <= 0 || ground.y > yPrev + EPS) && ground.y >= yNew - EPS) {
    land(r, ground, vyNew, P, exitTurn);
    return;
  }
  r.y = yNew; r.vy = vyNew;
  updateAirLeft(r, world, P);
}

// Po glebie rider nie zostaje pod podłożem: y dociągane do najwyższego podłoża w oknie bail.clampUp w górę.
function clampToGround(r, world, P) {
  if (!world.probeGround(r.x, r.y, r.z, P.bail.clampUp, 0, ground) || ground.y < r.y) return false;
  r.y = ground.y; r.vy = 0; r.groundY = ground.y;
  r.nx = ground.nx; r.ny = ground.ny; r.nz = ground.nz;
  r.surface = ground.surface;
  return true;
}

// Koniec gleby: rider stoi w (x, y, z) twarzą w kierunku jazdy sprzed gleby; samo odpychanie czeka na ruch gracza.
function recover(r, x, y, z, yaw) {
  r.x = x; r.y = y; r.z = z; r.yaw = yaw; r.groundY = y;
  setMode(r, 'ground');
  r.speed = 0; r.vx = 0; r.vy = 0; r.vz = 0; r.travelSign = 1;
  r.lean = 0; r.pushPhase = -1; r.trickLock = false;
  r.wallAlignT = 0; r.contactT = 0; r.standT = -1;
  r.pushHold = true;
  r.events.push({ type: 'recover' });
}

const stand = { x: 0, y: 0, z: 0, dist: 0 };

// Wstawanie: od r.standT przez bail.getUp położenie i kierunek przechodzą płynnie (smoothstep) z miejsca, w którym
// rider leży, do miejsca wybranego przez chooseStandPoint — obok przeszkody, na poziomie najazdu (albo, gdy tam miejsca brak, na podłożu do poziomu, na którym leży). Bez wolnego
// miejsca w zasięgu wstaje tam, gdzie leży.
function stepGetUp(r, world, P, dt) {
  const B = P.bail;
  if (r.standT < 0) {
    r.standT = r.modeT - dt;
    r.vx = 0; r.vy = 0; r.vz = 0; r.speed = 0;
    r.standFromX = r.x; r.standFromY = r.y; r.standFromZ = r.z; r.standFromYaw = r.yaw;
    r.standX = r.x; r.standY = r.y; r.standZ = r.z;
    r.standYaw = r.yaw + wrapAngle(Math.atan2(r.bailDirX, r.bailDirZ) - r.yaw);
    // najpierw poziom najazdu; gdy leży wyżej (najazd z jezdni, gleba na chodniku) i na dole nie ma miejsca,
    // drugi przebieg dopuszcza podłoże do poziomu, na którym leży — wierzch przeszkody odpada w obu
    // teren: poziom najazdu przeniesiony po stoku do miejsca, w którym rider leży
    const rideY = world.hilly ? world.terrainY(r.x, r.z) + r.rideRel : r.rideY;
    const lo = Math.min(rideY, r.y), hi = Math.max(rideY, r.y);
    if (chooseStandPoint(world, P, r, r.bailDirX, r.bailDirZ, lo, stand)
        || (hi > lo + P.standUp.riseTol && chooseStandPoint(world, P, r, r.bailDirX, r.bailDirZ, hi, stand))) {
      r.standX = stand.x; r.standY = stand.y; r.standZ = stand.z;
    }
  }
  const k = Math.min(1, (r.modeT - r.standT) / B.getUp);
  if (k >= 1 - EPS) {
    recover(r, r.standX, r.standY, r.standZ, r.standYaw);
    // podłoże miejsca wstawania (normalna, nawierzchnia); bez niego zostaje ostatnie znane
    if (world.probeGround(r.x, r.y, r.z, P.collide.stepUp, P.collide.groundReach, ground)) {
      r.nx = ground.nx; r.ny = ground.ny; r.nz = ground.nz; r.surface = ground.surface;
    }
    return;
  }
  const s = k * k * (3 - 2 * k);
  r.x = r.standFromX + (r.standX - r.standFromX) * s;
  r.y = r.standFromY + (r.standY - r.standFromY) * s;
  r.z = r.standFromZ + (r.standZ - r.standFromZ) * s;
  r.yaw = r.standFromYaw + (r.standYaw - r.standFromYaw) * s;
  r.groundY = r.y;
}

// Gleba: poślizg z opóźnieniem slideDecel, grawitacja; ostatnie bail.getUp to wstawanie (stepGetUp). Wstawanie
// zaczyna się w bail.time − getUp, jeśli rider już leży bez ruchu, a najpóźniej w bail.time.
export function stepBail(r, input, world, P, dt) {
  const { bail: B, collide: C } = P;
  if (r.standT >= 0 || r.modeT >= B.time - EPS
      || (r.modeT >= B.time - B.getUp - EPS && r.vy === 0 && Math.hypot(r.vx, r.vz) <= EPS)) {
    stepGetUp(r, world, P, dt);
    return;
  }
  const h = Math.hypot(r.vx, r.vz);
  const v = Math.max(0, h - B.slideDecel * dt);
  if (h > EPS) { r.vx *= v / h; r.vz *= v / h; } else { r.vx = 0; r.vz = 0; }
  moveHorizontal(r, world, P, r.vx * dt, r.vz * dt, () => { r.vx = 0; r.vz = 0; return false; }, pos);
  r.x = pos[0]; r.z = pos[1];
  r.speed = Math.hypot(r.vx, r.vz);

  const yPrev = r.y;
  const yNew = yPrev + r.vy * dt - 0.5 * G * dt * dt;
  if (world.probeGround(r.x, yPrev, r.z, B.clampUp, Math.max(C.groundReach, yPrev - yNew), ground)
      && ground.y >= yNew - EPS) {
    r.y = ground.y; r.vy = 0; r.groundY = ground.y;
    r.nx = ground.nx; r.ny = ground.ny; r.nz = ground.nz;
    r.surface = ground.surface;
  } else {
    r.y = yNew; r.vy -= G * dt;
  }
}
