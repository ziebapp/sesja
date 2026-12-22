// Powerslide po lądowaniu bokiem: deska szura w poprzek kierunku jazdy, hamuje i obraca się do osi jazdy
// w stronę wskazaną drążkiem. Wszystkie liczby strojenia pochodzą z P (src/vehicles/params.js).
import { enterAir, setMode, startBail } from './ride.js';
import { probeUp, classifyContact } from './ride-ground.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const RAD2DEG = 180 / Math.PI;

const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

// Wejście z lądowania: heading — kierunek jazdy (rzut na podłoże), speed — prędkość pozioma, turn — wychylenie
// drążka w chwili przyziemienia (znak wybiera stronę obrotu: jak w skręcie i w locie, turn > 0 zmniejsza yaw).
// Koniec obrotu to nos na osi jazdy (dalej przodem) albo tył na osi jazdy (dalej tyłem, switch) — to, do czego
// obrót w wybraną stronę dojdzie.
export function startSlide(r, heading, speed, turn) {
  setMode(r, 'powerslide');
  r.slideHeading = heading;
  r.slideTurn = turn > 0 ? -1 : 1;                       // znak zmiany yaw
  r.speed = speed;
  r.vx = speed * Math.sin(heading); r.vz = speed * Math.cos(heading);
  r.vy = -(r.nx * r.vx + r.nz * r.vz) / r.ny;
  r.lean = 0; r.pushPhase = -1;
  const a = wrapAngle(r.yaw - heading);                  // nos względem kierunku jazdy
  r.events.push({ type: 'slideStart', dir: turn > 0 ? 'right' : 'left', toSwitch: a * r.slideTurn > 0,
    angleDeg: Math.abs(a) * RAD2DEG, speed });
}

function endSlide(r, reason) {
  r.events.push({ type: 'slideEnd', reason, speed: r.speed, t: r.modeT });
}

// Powrót do jazdy: deska na osi `yaw` z kierunkiem travelSign, prędkość wzdłuż deski.
// Dociągnięcie deski do osi (reszta obrotu) nie przeskakuje na ekranie: rysowane odchylenie r.landYaw zanika
// w landing.alignT, tak jak po czystym lądowaniu pod kątem.
function rideOn(r, yaw, travelSign, speed, P) {
  setMode(r, 'ground');
  const off = wrapAngle(r.yaw - yaw);
  r.landYaw = off; r.landYaw0 = off; r.landYawT = Math.abs(off) > EPS ? P.landing.alignT : 0;
  r.yaw = yaw; r.travelSign = travelSign; r.speed = speed;
  r.vx = speed * travelSign * Math.sin(yaw); r.vz = speed * travelSign * Math.cos(yaw);
  r.vy = -(r.nx * r.vx + r.nz * r.vz) / r.ny;
}

// Zatrzymanie na przeszkodzie albo zbyt stromym podłożu: rider stoi, samo odpychanie czeka na ruch gracza,
// a styk jest zapamiętany (deska obraca się za drążkiem w miejscu, jak po zatrzymaniu w jeździe).
function stopAt(r, nx, nz, vn, P) {
  const C = P.collide;
  r.speed = 0;
  endSlide(r, 'contact');
  if (vn > C.stumbleSpeed) { r.stumbleT = C.stumbleT; r.events.push({ type: 'stumble', speed: vn }); }
  const a = wrapAngle(r.yaw - r.slideHeading);
  rideOn(r, r.yaw, Math.abs(a) <= Math.PI / 2 ? 1 : -1, 0, P);
  r.pushHold = true;
  r.contactT = C.contactT; r.contactNx = nx; r.contactNz = nz;
}

// Krok powerslide'u: hamowanie landing.slideDecel po prostej w kierunku jazdy, obrót deski landing.slideYawRate.
// Koniec: deska bliżej niż slideAlign od osi jazdy (dociągnięcie i dalej jazda), prędkość poniżej slideMinSpeed
// (toczy się wolno tak, jak stoi deska), przeszkoda (zasady kontaktu: krawężnik i wolne uderzenie zatrzymują,
// otarcie ukosem — koniec „glance” — zostawia jazdę wzdłuż przeszkody z vt·wallKeep,
// szybkie czołowe w wysoką przeszkodę to gleba collision) albo utrata podłoża (lot). Drążek, pchanie, hamulec,
// grind, manual i wybicie w trakcie nie działają.
export function stepSlide(r, input, world, P, dt) {
  const { landing: L, collide: C } = P;
  const ux = Math.sin(r.slideHeading), uz = Math.cos(r.slideHeading);
  const v = Math.max(0, r.speed - L.slideDecel * dt);
  r.speed = v;
  r.vx = v * ux; r.vz = v * uz;

  let x1 = r.x + r.vx * dt, z1 = r.z + r.vz * dt, lip = 0;
  if (world.sweepBody(r.x, r.y, r.z, x1, z1, C.radius, C.height, hit)) {
    if (hit.stepHeight <= C.rollUp + EPS) lip = Math.max(0, hit.stepHeight);
    else {
      const nx = hit.nx, nz = hit.nz;
      const vn = -(r.vx * nx + r.vz * nz);
      if (vn > 0) {
        r.x += (x1 - r.x) * hit.t; r.z += (z1 - r.z) * hit.t;
        const tx = r.vx + vn * nx, tz = r.vz + vn * nz;
        const vt = Math.hypot(tx, tz);
        const kind = classifyContact(C, vn, vt, hit.stepHeight);
        if (kind === 'bail') {
          endSlide(r, 'bail');
          startBail(r, 'collision');
          return;
        }
        if (kind === 'slide' && vt > EPS) {
          // otarcie ukosem: jak w jeździe zostaje składowa wzdłuż przeszkody (× wallKeep), deska staje wzdłuż niej
          const th = Math.atan2(tx, tz);
          const front = Math.abs(wrapAngle(r.yaw - th)) <= Math.PI / 2;
          r.speed = vt * C.wallKeep;
          endSlide(r, 'glance');
          if (vn > C.stumbleSpeed) { r.stumbleT = C.stumbleT; r.events.push({ type: 'stumble', speed: vn }); }
          rideOn(r, front ? th : th + Math.PI, front ? 1 : -1, r.speed, P);
          r.contactT = C.contactT; r.contactNx = nx; r.contactNz = nz;
          return;
        }
        stopAt(r, nx, nz, vn, P);
        return;
      }
    }
  }
  const d = Math.hypot(x1 - r.x, z1 - r.z);
  if (!world.probeGround(x1, r.y, z1, Math.max(probeUp(C, d), lip + EPS), C.groundReach, ground)) {
    r.x = x1; r.z = z1;
    endSlide(r, 'drop');
    enterAir(r);
    return;
  }
  if (ground.ny < C.minNy) {
    const h = Math.hypot(ground.nx, ground.nz) || 1;
    stopAt(r, ground.nx / h, ground.nz / h, 0, P);
    return;
  }
  r.x = x1; r.z = z1; r.y = ground.y; r.groundY = ground.y;
  r.nx = ground.nx; r.ny = ground.ny; r.nz = ground.nz; r.surface = ground.surface;
  r.vy = -(r.nx * r.vx + r.nz * r.vz) / r.ny;

  r.yaw += r.slideTurn * L.slideYawRate * dt;
  const a = wrapAngle(r.yaw - r.slideHeading);
  const front = Math.abs(a) <= Math.PI / 2;
  if (Math.min(Math.abs(a), Math.PI - Math.abs(a)) <= L.slideAlign + EPS) {
    endSlide(r, 'aligned');
    rideOn(r, front ? r.slideHeading : r.slideHeading + Math.PI, front ? 1 : -1, v, P);
    return;
  }
  if (v < L.slideMinSpeed) {
    endSlide(r, 'slow');
    rideOn(r, r.yaw, front ? 1 : -1, v * Math.abs(Math.cos(a)), P);
  }
}
