// Tryb pump foila: deska na wodzie zamienia się w foil. Czysta fizyka: bez three.js, zegara i losowości.
// Stan w rider.foil: wysokość h nad wodą, prędkość pionowa hv, przechył roll (+ w prawo), pochylenie pitch
// (+ nos w górę), czas od ostatniego pompnięcia, dystans. Świat tylko przez probeGround / sweepBody
// i identyfikator nawierzchni pod riderem. Wszystkie liczby: src/vehicles/foil.js.
import { DT, G, Surface } from '../vehicles/params.js';
import { FOIL, foilTempo, pumpDv } from '../vehicles/foil.js';
import { setMode, respawnAtLastSafe } from './ride.js';

const EPS = 1e-9;
const TWO_PI = 2 * Math.PI;
const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
const beyond = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
const dry = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const paramsOf = P => (P && P.foil && typeof P.foil === 'object' ? P.foil : FOIL);
// Lustro wody pod (x, z). Na mapie z terenem sonda podłoża trafia w dno (pole wysokości schodzi pod wodą o `bed`),
// a deska pływa po tafli: jej poziom podaje świat (world.waterLevel). Na mapie płaskiej taflą jest samo podłoże (y).
const sheetY = (world, x, z, y) => { const w = world && world.waterLevel ? world.waterLevel(x, z) : null; return w === null || !Number.isFinite(w) ? y : w; };
// Stok, który na mapie z terenem liczy się jeszcze jako płaski (rider na nim nie rusza sam: hill.staticSlope).
const HILL_FLAT = 0.06;
// Sonda prześwitu pod pomostem startuje tyle nad taflą (ponad dnem przy samym brzegu, które leży tuż pod taflą albo równo z nią).
const HEAD_FROM = 0.1;

// Jakość pompnięcia 0..1 z czasu od poprzedniego (s). Pełna w oknie period ± tol; klepanie prawie nic nie daje.
export function pumpQuality(tau, F = FOIL) {
  const p = F.pump, T = p.period, lo = p.spam * T, a = T - p.tol, b = T + p.tol, late = p.lateAt * T;
  if (!(tau >= 0)) return p.qLate;
  if (tau < lo) return p.qSpam;
  if (tau < a) return p.qSpam + (1 - p.qSpam) * (tau - lo) / (a - lo);
  if (tau <= b) return 1;
  if (tau < late) return 1 + (p.qLate - 1) * (tau - b) / (late - b);
  return p.qLate;
}

export function pumpGrade(q, F = FOIL) {
  return q >= F.pump.good ? 'good' : q >= F.pump.ok ? 'ok' : 'bad';
}

// Czy rider, który właśnie dotknął wody, wchodzi w tryb foil (inaczej zostaje dawny powrót bezpieczeństwa).
export function foilEntry(rider, P) {
  if (P && P.foil === false) return false;                       // pojazd bez foila
  if (rider.mode !== 'ground' && rider.mode !== 'manual') return false;   // gleba, lot, grind: nie
  if (rider.surface !== Surface.WATER) return false;
  if (rider.carryId !== null && rider.carryId !== undefined) return false;
  const v = Math.hypot(rider.vx, rider.vz);
  return Number.isFinite(v) && v >= paramsOf(P).minEntry * foilTempo(P) - EPS;
}

export function createFoilState() {
  return { active: false, state: 'off', t: 0, h: 0, hv: 0, roll: 0, pitch: 0, pitchKick: 0, waterY: 0, level: 0,
    pumpAge: Infinity, pumps: 0, lastQ: 0, lastGrade: '', pulse: 0, bad: 0, wob: 0, breachT: 0, dist: 0,
    current: 0, splashT: 0, cause: null, trim: 0, esc: 0, escT: 0 };
}

export function enterFoil(rider, P, world = null) {
  const F = paramsOf(P), k = foilTempo(P);
  const f = rider.foil || (rider.foil = createFoilState());
  Object.assign(f, createFoilState());
  const v = Math.min(Math.hypot(rider.vx, rider.vz), F.cruise * F.entryCap * k);
  f.active = true; f.state = 'ride';
  f.waterY = sheetY(world, rider.x, rider.z, rider.y);
  f.level = f.waterY;
  f.h = F.entryH; f.hv = F.entryHv;
  rider.yaw = Math.atan2(rider.vx, rider.vz);                    // nos w kierunku jazdy (także z fakie)
  rider.travelSign = 1;
  rider.speed = v;
  rider.vx = v * Math.sin(rider.yaw); rider.vz = v * Math.cos(rider.yaw); rider.vy = f.hv;
  rider.groundY = f.waterY; rider.y = f.waterY + f.h;
  rider.nx = 0; rider.ny = 1; rider.nz = 0;
  rider.lean = 0; rider.pushPhase = -1; rider.crouchT = 0; rider.stumbleT = 0; rider.bal = 0;
  setMode(rider, 'foil');
  rider.events.push({ type: 'foilStart', speed: v });
}

function fall(rider, f, F, cause) {
  f.state = 'splash'; f.splashT = F.splashT; f.cause = cause;
  rider.events.push({ type: 'foilFall', cause, dist: f.dist });
}

// Pewne miejsce powrotu po upadku: ostatnie bezpieczne bywa na skarpie kilka centymetrów od wody (rider stacza się
// z powrotem i wpada w pętlę powrotów). Cofamy się od niego — najpierw za plecy, potem w pozostałych kierunkach — aż
// podłoże jest suche i płaskie, a krąg wokół też suchy i na tej samej wysokości. Rider staje przodem od wody.
// null: nic pewnego w zasięgu (zostaje stare miejsce).
function dryPoint(world, s, F) {
  const D = F.dry;
  const hilly = !!world.hilly;
  if (!hilly) return drySearch(world, s, D, D.flatNy, D.level, false);
  // teren: „płasko” znaczy stok, na którym rider nie rusza sam (wysokości liczone ponad pole terenu: stok niesie poziom);
  // na stromym brzegu takiego miejsca w zasięgu nie ma — wtedy pierwsze suche miejsce na skarpie, z dala od tafli
  // (rider po powrocie stoi, dopóki gracz nie ruszy)
  return drySearch(world, s, D, Math.min(D.flatNy, 1 / Math.sqrt(1 + HILL_FLAT * HILL_FLAT) - 1e-4), D.level + HILL_FLAT * D.ring, true)
    || drySearch(world, s, D, BANK_NY, BANK_LEVEL, true)
    || dryNearest(world, s, D, BANK_NY, BANK_LEVEL)
    || dryNearest(world, s, D, 0, Infinity);
}
const BANK_NY = 0.9, BANK_LEVEL = 0.4;   // skarpa do ok. 48 %: różnica wysokości w kręgu D.ring
// Ostatnia deska ratunku na terenie: stroma skarpa pod przyczółkiem, róg mapy, siatka podłoża odstająca od pola
// wysokości — sonda o wąskim zakresie nie trafia tam w podłoże. Szukamy najbliższego suchego miejsca po wierzchu
// podłoża (groundLevel), coraz dalej i we wszystkich kierunkach; najpierw na łagodnym stoku, na końcu jakiegokolwiek
// suchego z suchym kręgiem. Zasięg FAR × D.reach.
const FAR = 4, FAR_DIRS = 16;
function dryNearest(world, s, D, flatNy, level) {
  for (let d = D.step; d <= D.reach * FAR + EPS; d += D.step) {
    for (let k = 0; k < FAR_DIRS; k++) {
      const a = s.yaw + Math.PI + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2 * Math.PI / FAR_DIRS;
      const x = s.x + Math.sin(a) * d, z = s.z + Math.cos(a) * d;
      if (!world.groundLevel(x, z, dry) || dry.surface === Surface.WATER || dry.ny < flatNy) continue;
      const y = dry.y, surface = dry.surface;
      let ok = true;
      for (let i = 0; i < 8 && ok; i++) {
        const b = i * Math.PI / 4;
        ok = world.groundLevel(x + D.ring * Math.sin(b), z + D.ring * Math.cos(b), dry) && dry.surface !== Surface.WATER && Math.abs(dry.y - y) < level;
      }
      if (ok) return { x, y, z, yaw: wrap(a), surface };
    }
  }
  return null;
}
function drySearch(world, s, D, flatNy, level, hilly) {
  const rel = (x, z) => (hilly ? world.terrainY(x, z) - world.terrainY(s.x, s.z) : 0);
  for (let k = 0; k < 8; k++) {
    const a = s.yaw + Math.PI + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 4;   // tył, ±45°, ±90°, ±135°, przód
    const ux = Math.sin(a), uz = Math.cos(a);
    for (let d = 0; d <= D.reach + EPS; d += D.step) {
      const x = s.x + ux * d, z = s.z + uz * d;
      if (!world.probeGround(x, s.y + rel(x, z), z, D.up, D.up, dry) || dry.surface === Surface.WATER || dry.ny < flatNy) continue;
      const y = dry.y, surface = dry.surface;
      let ok = true;
      for (let i = 0; i < 8 && ok; i++) {
        const b = i * Math.PI / 4;
        ok = world.probeGround(x + D.ring * Math.sin(b), y, z + D.ring * Math.cos(b), level + 0.28, level + 0.28, dry)
          && dry.surface !== Surface.WATER && Math.abs(dry.y - y) < level;
      }
      if (ok) return { x, y, z, yaw: wrap(d > EPS ? a : s.yaw + Math.PI), surface };
    }
  }
  return null;
}

// Zwykły powrót z wody na mapie z terenem (za wolny wjazd, rower): ostatnie bezpieczne miejsce leży zwykle na skarpie
// tuż przy tafli, więc — jak po upadku z foila — przenosimy je na najbliższe suche i prawie płaskie.
export function dryLastSafe(rider, world, P) {
  if (!world.hilly) return;
  const safe = dryPoint(world, rider.lastSafe, paramsOf(P));
  if (safe) rider.lastSafe = safe;
}

function stepSplash(rider, f, F, world, dt) {
  rider.speed *= Math.exp(-dt / 0.25);
  // dopływa jeszcze kawałek, ale tylko po wodzie (przy brzegu zostaje w miejscu)
  const nx = rider.x + rider.speed * Math.sin(rider.yaw) * dt, nz = rider.z + rider.speed * Math.cos(rider.yaw) * dt;
  if (world.probeGround(nx, f.waterY, nz, F.maxBank + 0.6, 1, ground) && ground.surface === Surface.WATER) { rider.x = nx; rider.z = nz; }
  else rider.speed = 0;
  f.h = Math.max(F.sinkDepth, f.h - F.sinkRate * dt);
  f.hv = 0;
  f.roll += (clamp(f.roll * 1.6, -1.2, 1.2) - f.roll) * Math.min(1, dt / 0.2);   // przewraca się dalej w stronę upadku
  rider.y = f.waterY + f.h;
  rider.vx = rider.speed * Math.sin(rider.yaw); rider.vz = rider.speed * Math.cos(rider.yaw); rider.vy = 0;
  f.splashT -= dt;
  if (f.splashT <= EPS) {
    f.active = false; f.state = 'off';
    const safe = dryPoint(world, rider.lastSafe, F);              // najbliższy pewny brzeg: suchy, płaski, przodem od wody
    if (safe) rider.lastSafe = safe;
    respawnAtLastSafe(rider);
    rider.events.push({ type: 'bail', cause: 'water' });
  }
}

// Wjazd na brzeg. Tuż za linią wody bywa jeszcze krawężnik (lico odsunięte od granicy nawierzchni): foil
// wjeżdża od razu na stopień do maxBank w zasięgu exitReach, żeby deska nie odbiła się od niego z powrotem do wody.
function exitToLand(rider, f, F, g, k, world) {
  const clean = rider.speed >= F.exitSpeed * k - EPS;
  const v = clean ? rider.speed * F.exitKeep : 0;
  if (clean) {
    // krawężnik na kursie (także pod ostrym kątem): stanie na jego wierzchu tuż za licem
    const ux = Math.sin(rider.yaw), uz = Math.cos(rider.yaw), R = F.exitReach;
    if (world.sweepBody(rider.x, g.y, rider.z, rider.x + ux * R, rider.z + uz * R, F.radius, F.height, hit)
        && hit.stepHeight > EPS && g.y + hit.stepHeight - f.waterY <= F.maxBank + EPS) {
      const px = rider.x + ux * R * hit.t - hit.nx * (F.radius + F.exitInset), pz = rider.z + uz * R * hit.t - hit.nz * (F.radius + F.exitInset);
      if (world.probeGround(px, g.y + hit.stepHeight, pz, 0.05, 0.05, beyond) && beyond.surface !== Surface.WATER) {
        rider.x = px; rider.z = pz;
        g = beyond;
      }
    }
  }
  f.active = false; f.state = 'off';
  rider.y = g.y; rider.groundY = g.y; rider.surface = g.surface;
  rider.nx = g.nx; rider.ny = g.ny; rider.nz = g.nz;
  rider.speed = v; rider.travelSign = 1;
  rider.vx = v * Math.sin(rider.yaw); rider.vz = v * Math.cos(rider.yaw); rider.vy = 0;
  rider.lean = 0; rider.pushPhase = -1; rider.crouchT = 0;
  if (!clean) rider.pushHold = true;
  setMode(rider, 'ground');
  rider.safeT = 0;   // bezpieczne miejsce zapisze zwykły zapis co 0,5 s, gdy rider naprawdę jedzie po lądzie (nie punkt na linii wody)
  rider.events.push({ type: 'foilExit', clean, dist: f.dist, speed: v });
}

// Prąd przy granicy mapy: s 0..1 (1 na samej granicy) i kierunek do środka.
function edgeCurrent(world, x, z, margin, out) {
  const b = world.bounds;
  out.s = 0; out.nx = 0; out.nz = 0;
  if (!b) return out;
  const d = [x - b[0], b[2] - x, z - b[1], b[3] - z];
  let nx = 0, nz = 0, s = 0;
  const add = (dist, ax, az) => {
    const w = clamp01(1 - dist / margin);
    if (w > 0) { nx += ax * w; nz += az * w; if (w > s) s = w; }
  };
  add(d[0], 1, 0); add(d[1], -1, 0); add(d[2], 0, 1); add(d[3], 0, -1);
  const l = Math.hypot(nx, nz);
  if (s > 0 && l > EPS) { out.s = s; out.nx = nx / l; out.nz = nz / l; }
  return out;
}
const cur = { s: 0, nx: 0, nz: 0 };

function turnToward(yaw, tx, tz, maxTurn) {
  const diff = wrap(Math.atan2(tx, tz) - yaw);
  return yaw + clamp(diff, -maxTurn, maxTurn);
}

// Najbliższy kursowi z ośmiu kierunków świata, w którym w zasięgu cornerReach jest woda i w który da się ruszyć
// (bez wysokiej przeszkody na pierwszych centymetrach). Normalnej trafienia nie używamy: gdy bryła już zachodzi na
// ścianę strefy, sweepBody podaje tylko odwrócony kierunek ruchu. Zwraca różnicę kąta albo NaN, gdy takiego nie ma.
// Wybrany kierunek trzyma się przez edge.escHold s (f.esc, f.escT), póki jest dobry: bez tego na granicy dwóch
// kierunków deska drgała w miejscu.
const hit2 = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
function escapeOk(world, rider, f, F, a) {
  const sx = Math.sin(a), sz = Math.cos(a);
  if (!world.probeGround(rider.x + sx * F.cornerReach, f.waterY, rider.z + sz * F.cornerReach, F.maxBank + 0.6, 1, beyond)
      || beyond.surface !== Surface.WATER) return false;
  return !(world.sweepBody(rider.x, f.waterY, rider.z, rider.x + sx * F.radius, rider.z + sz * F.radius, F.radius, F.height, hit2)
    && hit2.stepHeight > F.maxBank + EPS);
}
function waterTurn(world, rider, f, F, yaw) {
  if (f.escT > 0 && escapeOk(world, rider, f, F, f.esc)) return wrap(f.esc - yaw);
  let best = NaN, bestAbs = Infinity;
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, diff = wrap(a - yaw);
    if (Math.abs(diff) < bestAbs && escapeOk(world, rider, f, F, a)) { best = diff; bestAbs = Math.abs(diff); f.esc = a; }
  }
  f.escT = Number.isFinite(best) ? F.edge.escHold : 0;
  return best;
}

export function stepFoil(rider, input, world, P, dt = DT) {
  const F = paramsOf(P), f = rider.foil, k = foilTempo(P);
  f.t += dt;
  rider.crouchT = 0;
  if (f.state === 'splash') { stepSplash(rider, f, F, world, dt); return; }
  const pp = F.pump, L = F.lift, R = F.roll;
  const stall = F.stallSpeed * k;
  let v = rider.speed;

  // pompowanie: impuls prędkości skalowany jakością rytmu, bujnięcie wysokości i nosa
  f.pumpAge += dt;
  if (f.escT > 0) f.escT -= dt;
  f.pulse = Math.max(0, f.pulse - dt / pp.pulseT);
  f.bad *= Math.exp(-dt / R.badDecay);
  if (input.pressed.jump) {
    const tau = f.pumpAge, q = pumpQuality(tau, F);
    const rate = Number.isFinite(tau) ? Math.min(1, tau / pp.period) : 1;   // szybsze stukanie nie daje więcej na sekundę
    v += pumpDv(F) * k * q * rate;
    f.pumps++;
    f.lastQ = q; f.lastGrade = pumpGrade(q, F);
    f.pumpAge = 0; f.pulse = 1;
    f.bad = clamp01(f.bad + R.badGain * (1 - q));
    if (tau < pp.spam * pp.period) f.hv += (f.pumps % 2 ? 1 : -1) * pp.spamKick;   // klepanie rozhuśtuje deskę
    else { f.hv += pp.rise * q - pp.bob * 0.3; f.lift = Math.min(1, (f.lift || 0) + pp.liftGain * q); }   // dobre pompnięcie wynosi deskę, słabe prawie nic
    f.pitchKick = pp.pitch * (0.4 + 0.6 * (1 - q)) + pp.pitch * 0.6;
    rider.events.push({ type: 'foilPump', q, grade: f.lastGrade });
  }
  v *= Math.exp(-dt / F.drag.tau);

  // przechył: nadąża za sterowaniem, chwianie rośnie z czasem i ze złym rytmem
  const amp = Math.min(R.wobMax, R.wob0 + R.wobGrow * f.t) + R.wobBad * f.bad;
  f.wob = amp * (0.6 * Math.sin(TWO_PI * R.f1 * f.t + 0.7) + 0.4 * Math.sin(TWO_PI * R.f2 * f.t + 2.1));
  const steer = clamp(Number.isFinite(input.steer) ? input.steer : 0, -1, 1);
  f.roll += (steer * R.lean + f.wob - f.roll) * Math.min(1, dt / R.tau);
  if (Math.abs(f.roll) > R.max) { rider.speed = v; fall(rider, f, F, 'roll'); return; }

  // skręt z przechyłu; promień przy cruise nie mniejszy niż minRadius (przyspieszenie boczne rośnie z k² jak w tempie)
  const vRef = Math.max(v, stall * 0.5);
  let omega = G * k * k * Math.tan(f.roll) / vRef;
  const omegaMax = (F.cruise * k) * (F.cruise * k) / (R.minRadius * vRef);
  omega = clamp(omega, -omegaMax, omegaMax);
  rider.yaw -= omega * dt;

  // prąd przy granicy mapy: obraca nos do środka i znosi; granicy nie da się przekroczyć
  edgeCurrent(world, rider.x, rider.z, F.edge.margin, cur);
  f.current = cur.s;
  let driftX = 0, driftZ = 0;
  if (cur.s > 0) {
    rider.yaw = turnToward(rider.yaw, cur.nx, cur.nz, F.edge.turn * cur.s * dt);
    const d = F.edge.drift * F.cruise * k * cur.s * cur.s;
    driftX = cur.nx * d; driftZ = cur.nz * d;
  }
  rider.yaw = wrap(rider.yaw);
  const yawIn = rider.yaw;

  // ruch z kontrolą przeszkód
  const ux = Math.sin(rider.yaw), uz = Math.cos(rider.yaw);
  const dx = (ux * v + driftX) * dt, dz = (uz * v + driftZ) * dt, len = Math.hypot(dx, dz);
  let nx = rider.x + dx, nz = rider.z + dz;
  let slide = NaN;                                               // kierunek, w którym prąd znosi deskę od przeszkody
  if (len > EPS && world.sweepBody(rider.x, f.waterY, rider.z, nx, nz, F.radius, F.height, hit)
      && hit.stepHeight > F.maxBank + EPS) {
    const mx = dx / len, mz = dz / len;
    nx = rider.x + dx * hit.t; nz = rider.z + dz * hit.t;
    // za przeszkodą dalej woda (albo nic): to granica strefy na rzece, prąd zawraca; inaczej wysoki brzeg albo ściana
    const bx = nx + mx * (F.radius + 0.6), bz = nz + mz * (F.radius + 0.6);
    const open = !world.probeGround(bx, f.waterY, bz, F.maxBank + 0.6, 1, beyond) || beyond.surface === Surface.WATER;
    if (!open) {
      rider.x = nx; rider.z = nz; rider.speed = 0;
      fall(rider, f, F, 'bank');
      return;
    }
    const hnx = hit.nx, hnz = hit.nz, turn = F.edge.wallTurn * dt;
    const away = waterTurn(world, rider, f, F, yawIn);   // najbliższy wolny kierunek, w którym jest woda
    if (Number.isFinite(away)) { rider.yaw = wrap(yawIn + clamp(away, -turn, turn)); slide = yawIn + away; }
    else {
      const into = -(ux * hnx + uz * hnz);
      let tx = ux + into * hnx, tz = uz + into * hnz;          // styczna do granicy
      if (Math.hypot(tx, tz) < 0.2) { tx = hnx; tz = hnz; }
      else { tx += hnx * 0.5; tz += hnz * 0.5; }               // lekko do środka
      rider.yaw = wrap(turnToward(rider.yaw, tx, tz, turn));
    }
    f.current = 1;
  }

  // co jest pod deską
  let level = NaN;
  let found = world.probeGround(nx, f.waterY, nz, F.maxBank + 0.6, 1, ground);
  if (!found) {
    // poza siatką mapy: zawraca ku najbliższemu wolnemu kierunkowi, w którym jest woda (liczone od kursu sprzed obrotu
    // przy przeszkodzie: w rogu strefy oba obroty znosiły się i deska stała w miejscu)
    if (!Number.isFinite(slide)) {
      const away = waterTurn(world, rider, f, F, yawIn), turn = F.edge.wallTurn * dt;
      rider.yaw = wrap(yawIn + (Number.isFinite(away) ? clamp(away, -turn, turn) : turn));
      if (Number.isFinite(away)) slide = yawIn + away;
    }
    f.current = 1;
    nx = rider.x; nz = rider.z;
  }
  if (Number.isFinite(slide)) {
    // zatrzymana przez granicę: prąd znosi deskę w wolnym kierunku (inaczej chwianie kursu trzyma ją przy ścianie w miejscu)
    const d = len * Math.max(0.3, Math.cos(slide - yawIn));
    const qx = rider.x + Math.sin(slide) * d, qz = rider.z + Math.cos(slide) * d;
    if (world.probeGround(qx, f.waterY, qz, F.maxBank + 0.6, 1, beyond) && beyond.surface === Surface.WATER) {
      nx = qx; nz = qz; found = true;
      ground.y = beyond.y; ground.surface = Surface.WATER;
    }
  }
  if (!found) {
    // stoi w miejscu
  } else if (ground.surface !== Surface.WATER && ground.y - f.waterY <= F.maxBank + EPS
      && world.probeGround(nx + ux * F.cornerReach, f.waterY, nz + uz * F.cornerReach, F.maxBank + 0.6, 1, beyond)
      && beyond.surface === Surface.WATER) {
    // ząbek linii brzegowej (narożnik komórki rastra): tuż za nim znowu woda, deska przelatuje nad nim
  } else if (ground.surface !== Surface.WATER) {
    const bank = ground.y - f.waterY;
    rider.speed = v;
    if (bank <= F.maxBank + EPS) {
      // za wolno na wjazd, a brzeg pochyły: rider nie staje na skarpie (stoczyłby się do wody), deska siada przed brzegiem
      if (v < F.exitSpeed * k - EPS && ground.ny < (world.hilly ? Math.min(F.dry.flatNy, 1 / Math.sqrt(1 + HILL_FLAT * HILL_FLAT) - 1e-4) : F.dry.flatNy)) { rider.speed = 0; fall(rider, f, F, 'stall'); return; }
      rider.x = nx; rider.z = nz; exitToLand(rider, f, F, ground, k, world); return;
    }
    rider.speed = 0;
    fall(rider, f, F, 'bank');
    return;
  } else {
    // tafla sąsiedniego basenu leży na innym poziomie (f.level: poziom tafli z poprzedniego kroku): próg większy
    // niż maxBank (kaskada, w górę albo w dół) zatrzymuje jak brzeg, mniejszy lustro pokonuje płynnie (levelRate)
    level = sheetY(world, nx, nz, ground.y);
    if (Math.abs(level - f.level) > F.maxBank + EPS) { rider.speed = 0; fall(rider, f, F, 'bank'); return; }
    // pomost nad wodą: przejazd pod spodem tylko tam, gdzie prześwit nad taflą mieści ridera na maszcie (F.headroom)
    // (sonda rusza znad dna: mielizna tuż nad taflą to nie pomost)
    const from = Math.max(level, ground.y) + HEAD_FROM;
    if (F.headroom > 0 && world.raycast && from < level + F.headroom && world.raycast(nx, from, nz, 0, 1, 0, level + F.headroom - from) !== null) { rider.speed = 0; fall(rider, f, F, 'deck'); return; }
    f.level = level;
  }
  if (found && Number.isFinite(level)) f.waterY += clamp(level - f.waterY, -F.levelRate * dt, F.levelRate * dt);
  f.dist += Math.hypot(nx - rider.x, nz - rider.z);
  rider.x = nx; rider.z = nz;

  // wysokość: sprężyna skrzydła wokół wysokości z trymu; bez prędkości i po wyjściu skrzydła z wody opada
  const trimIn = clamp(Number.isFinite(input.lean) ? input.lean : 0, -1, 1);   // + w przód: niżej
  f.trim = trimIn;
  f.lift = (f.lift || 0) * Math.exp(-dt / pp.liftTau);
  const sp = clamp01((v - stall) / Math.max(0.01, F.cruise * k - stall));   // 0 przy przeciągnięciu, 1 przy prędkości przelotowej
  const base = F.hLow + F.hSpeed * sp + F.hPump * f.lift;   // wysokość z energii: słabe pompowanie = nisko nad wodą
  const target = Math.min(F.breachH - 0.03, base - (trimIn > 0 ? trimIn * F.trimDown : trimIn * F.trimUp * 0.6));
  let lift = clamp01((v - L.fade * stall) / ((1 - L.fade) * stall));
  let sink = L.sinkG;
  if (f.breachT > 0) { f.breachT -= dt; lift = 0; sink = L.breachG; }
  f.hv += (lift * L.omega * L.omega * (target - f.h) - (1 - lift) * sink - 2 * L.zeta * L.omega * (0.3 + 0.7 * lift) * f.hv) * dt;
  f.h += f.hv * dt;
  f.pitchKick *= Math.exp(-dt / 0.18);
  const kick = Number.isFinite(f.pumpAge) ? f.pitchKick * Math.sin(TWO_PI * f.pumpAge / 0.36) : 0;   // przed pierwszym pompnięciem pumpAge = ∞
  const pitchT = -trimIn * L.pitchTrim + clamp(f.hv * 0.12, -0.2, 0.2) + kick;
  f.pitch += (pitchT - f.pitch) * Math.min(1, dt / L.pitchTau);
  if (f.h > F.breachH && f.breachT <= 0) {
    f.breachT = L.breachT;
    v *= L.breachKeep;
    rider.events.push({ type: 'foilBreach' });
  }

  rider.speed = v;
  rider.vx = v * ux; rider.vz = v * uz; rider.vy = f.hv;
  rider.y = f.waterY + f.h; rider.groundY = f.waterY;
  rider.surface = Surface.WATER;
  if (f.h <= F.touchH) fall(rider, f, F, v >= stall ? 'touchdown' : 'stall');
}

// Zaczep w ride.js (po kroku trybu): prowadzi tryb foil i wejście w niego. true = krok obsłużony tutaj
// (bez wybicia, kontroli wody i zapisu bezpiecznego miejsca).
export function foilHook(rider, input, world, P) {
  if (rider.mode === 'foil') {
    if (!rider.foil || !rider.foil.active) { rider.foil = rider.foil || createFoilState(); enterFoil(rider, P, world); }
    stepFoil(rider, input, world, P, DT);
    return true;
  }
  if (!foilEntry(rider, P)) return false;
  enterFoil(rider, P, world);
  return true;
}
