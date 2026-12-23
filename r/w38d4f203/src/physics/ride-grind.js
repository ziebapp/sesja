// Grind i manual z modelem balansu. Wszystkie liczby strojenia pochodzą z P (src/vehicles/params.js).
import { EDGE_MU, G, Surface } from '../vehicles/params.js';
import { enterAir, setMode, startBail } from './ride.js';
import { stepGround } from './ride-ground.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const RAD2DEG = 180 / Math.PI;

const edge = { edgeId: -1, u: 0, px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, dist: 0, length: 0, type: '', mat: 0 };
const pt = { px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0 };
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
const hit = { t: 0, nx: 0, nz: 0, stepHeight: 0 };
const near = { edgeId: -1, u: 0, px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, dist: 0, length: 0, type: '', mat: 0 };

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
const sgn = v => (v < 0 ? -1 : 1);

// Balans: b̈ = λ²·s(b) + u − damp·ḃ, λ = (lambda0 + lambdaGrow·modeT)·balanceAssist·ramp·ease; co kickPeriod impuls kick.
// ramp: początek grinda prawie stabilny (grindRamp), manual 1.
// Łatwy balans (P.balance): ease spowalnia narastanie przechyłu; w strefie bezpiecznej |b| < safe przechył rośnie
// tylko ×inner (s(b) = inner·b, dalej s rośnie jak b, bez skoku na granicy); damp tłumi rozpędzony znacznik, żeby
// spóźniona kontra nie przerzucała go na drugą stronę. Szarpnięcie idzie w stronę przechyłu (kickToward: przy
// znaczniku dokładnie w środku losowo), więc kto nie kontruje, przewraca się po kilku sekundach, a kto kontruje
// z opóźnieniem, nie dostaje ciosu w plecy. Bez tych pól (stare zestawy parametrów) zostaje dawny wzór.
function stepBalance(r, B, u, P, dt, ramp = 1) {
  const Q = P.balance;
  const lambda = (B.lambda0 + B.lambdaGrow * r.modeT) * P.balanceAssist * ramp * (Q.ease ?? 1);
  r.kickT += dt;
  if (r.kickT >= Q.kickPeriod - EPS) {
    r.kickT -= Q.kickPeriod;
    const roll = r.rng() < 0.5 ? -1 : 1;
    r.balVel += (Q.kickToward && r.bal !== 0 ? sgn(r.bal) : roll) * Q.kick;
  }
  const safe = Q.safe ?? 0, inner = Q.inner ?? 1, a = Math.abs(r.bal);
  const lean = a > safe ? sgn(r.bal) * (a - safe * (1 - inner)) : r.bal * inner;
  r.balVel += (lambda * lambda * lean + u - (Q.damp ?? 0) * r.balVel) * dt;
  r.bal += r.balVel * dt;
}

// Wejście balansu: drążek i przechył telefonu (input.tiltX / tiltY, −1..1; bez czujnika 0). Drążek wychylony
// ponad balance.stickWins wygrywa sam; inaczej oba się sumują.
function balanceIn(stick, tilt, P) {
  const t = Number.isFinite(tilt) ? tilt : 0;
  if (t === 0 || Math.abs(stick) > (P.balance.stickWins ?? 0)) return stick;
  const v = stick + t;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function resetBalance(r, bal0) {
  r.bal = bal0; r.balVel = 0; r.kickT = 0;
}

// Mnożnik λ w grindzie po czasie t od wejścia: od stableLambda liniowo do 1 w stableT.
export function grindRamp(g, t) {
  return g.stableLambda + (1 - g.stableLambda) * Math.max(0, Math.min(1, t / g.stableT));
}

// ---------------------------------------------------------------- grind

const SLIDES = new Set(['boardslide', 'lipslide', 'noseslide', 'tailslide']);

// Odmiana grinda z ustawienia deski przy przyziemieniu. Czysta funkcja, g = P.grind.
//   alpha — kąt nosa deski względem kierunku jazdy po krawędzi (rad; > 0: nos w lewo od kierunku jazdy),
//   stick — drążek przód–tył (> 0 w przód), fromLeft — rider nadleciał z lewej strony krawędzi (patrząc w kierunku jazdy).
// Zwraca { id, family: 'along' | 'angled' | 'slide', yawOff } — yawOff: kąt nosa do kierunku jazdy trzymany w grindzie.
//   do alongAngle (także tyłem): 50-50; drążek w tył 5-0, w przód nosegrind; deska równo z krawędzią
//   do angledAngle: tylny truck na krawędzi, prowadzący koniec deski po stronie najazdu → smith, po drugiej → feeble;
//     drążek w przód → crooked (przedni truck); deska zostaje pod swoim kątem
//   dalej (deska w poprzek): nos przeszedł nad krawędzią na drugą stronę → boardslide, został po stronie najazdu
//     (nad krawędzią przeszedł tył) → lipslide; drążek w przód → noseslide, w tył → tailslide; deska równo w poprzek
export function grindVariant(g, alpha, stick, fromLeft) {
  const a = wrapAngle(alpha), abs = Math.abs(a);
  const beta = abs > Math.PI / 2 ? Math.PI - abs : abs;
  const fwd = stick >= g.variantStick, back = stick <= -g.variantStick;
  if (beta <= g.alongAngle + EPS) {
    return { id: back ? 'fiveO' : fwd ? 'nosegrind' : 'fiftyFifty', family: 'along', yawOff: abs > Math.PI / 2 ? Math.PI : 0 };
  }
  if (beta <= g.angledAngle + EPS) {
    const leadLeft = Math.sin(2 * a) > 0;                 // prowadzący koniec deski (nos, a tyłem ogon) wychylony w lewo
    return { id: fwd ? 'crooked' : leadLeft === fromLeft ? 'smith' : 'feeble', family: 'angled', yawOff: a };
  }
  const noseLeft = a > 0;
  return { id: fwd ? 'noseslide' : back ? 'tailslide' : noseLeft === fromLeft ? 'lipslide' : 'boardslide', family: 'slide',
    yawOff: noseLeft ? Math.PI / 2 : -Math.PI / 2 };
}

const vertical = d => (d.includes('U') ? 1 : d.includes('D') ? -1 : 0);

// Wysokość krawędzi nad podłożem obok niej: większy z uskoków po obu stronach (sondy heightProbe w bok).
// Strona bez podłoża w zasięgu sondy (skraj mapy) się nie liczy; bez podłoża po obu stronach 0.
function edgeHeight(world, P, e, rx, rz) {
  const off = P.grind.heightProbe;
  let h = 0;
  for (const s of [1, -1]) {
    if (!world.probeGround(e.px + rx * off * s, e.py, e.pz + rz * off * s, P.collide.stepUp, P.air.probeDown, ground)) continue;
    h = Math.max(h, e.py - ground.y);
  }
  return h;
}

// Zasięg łapania krawędzi w poziomie: grind.dist (z tempa), z trzymanym Grind ×holdWiden.
export function grindReach(g, held) {
  return g.dist * (held ? g.holdWiden : 1);
}

// Wejście w grind z lotu; sprawdzane przed ruchem w kroku air. Zwraca true, gdy rider wszedł w grind.
// Z przyciskiem (trzymany albo w buforze) jak dotąd; z P.autoGrind także samo, gdy opadający rider trafia w okno
// krawędzi (warunki przy P.grind w params.js).
export function tryStartGrind(r, input, world, P) {
  const g = P.grind;
  const forced = input.held.grind || input.grindBufT <= g.buffer + EPS;
  if (!forced && !P.autoGrind) return false;
  if (r.vy > g.maxVy + EPS) return false;
  const hs = Math.hypot(r.vx, r.vz);
  if (hs < g.minSpeed - EPS) return false;
  const reach = grindReach(g, input.held.grind);
  if (!world.nearestGrindEdge(r.x, r.y, r.z, reach, edge)) return false;
  if (edge.dist > reach + EPS) return false;
  if (edge.py < r.y - g.below - EPS || edge.py > r.y + g.above + EPS) return false;

  const th = Math.hypot(edge.tx, edge.tz);
  if (th < EPS) return false;                                  // krawędź pionowa
  const cosA = Math.max(-1, Math.min(1, (r.vx * edge.tx + r.vz * edge.tz) / (hs * th)));
  const raw = Math.acos(cosA);
  const theta = raw > Math.PI / 2 ? Math.PI - raw : raw;       // złożony do 0..90°
  const edgeDir = raw > Math.PI / 2 ? -1 : 1;
  // na końcu krawędzi, przodem do wylotu: nie ma czego grindować
  if (edgeDir > 0 ? edge.u >= edge.length - EPS : edge.u <= EPS) return false;

  // kierunek jazdy po krawędzi (poziomo) i prawa strona: dla ruchu na +z to −x
  const dx = edgeDir * edge.tx / th, dz = edgeDir * edge.tz / th;
  const rx = -dz, rz = dx;

  const sameEdge = edge.edgeId === r.lastEdgeId && r.lastEdgeT < g.sameEdgeT - EPS;
  // z przyciskiem: jak dotąd; po zejściu w bok (stuknięcie Grind zostaje w buforze) ta sama krawędź chwilę nie łapie
  let ok = forced && theta <= g.maxAngle + EPS && !(sameEdge && r.lastEdgeBy === 'stepOff');
  let auto = false;
  if (!ok && P.autoGrind) {
    auto = r.vy <= EPS && theta <= g.autoAngle + EPS && !r.trickLock && !sameEdge
      && hs * Math.cos(theta) >= g.minSpeed - EPS
      && (r.airPopped || edge.py <= r.y + g.below + EPS)
      && edgeHeight(world, P, edge, rx, rz) >= g.autoMinHeight - EPS;
    ok = auto;
  }
  if (!ok) return false;

  const rightness = (edge.px - r.x) * rx + (edge.pz - r.z) * rz;   // > 0: krawędź po prawej
  const lateral = r.vx * rx + r.vz * rz;                          // > 0: lot w prawo
  const sideSign = sgn(rightness) * r.stanceSign * r.travelSign;
  // strona najazdu: z położenia względem krawędzi, a dokładnie nad nią — z kierunku lotu w bok
  const fromLeft = Math.abs(rightness) > EPS ? rightness > 0 : lateral >= 0;

  const dist0 = Math.min(1, edge.dist / g.dist), ang0 = Math.min(1, theta / g.maxAngle);
  const balSide = sgn(rightness) * g.balOffset * dist0 + sgn(lateral) * g.balAngle * ang0;

  // odmiana z kąta deski do krawędzi; deska zostaje pod tym kątem (50-50 i slajdy dociągnięte do 0° / 90°)
  const heading = Math.atan2(dx, dz);
  const stick = Math.abs(input.lean) >= g.variantStick ? input.lean : (forced ? vertical(input.grindDir || 'C') : 0);
  // rower (angleVariants: false): bez odmian z kąta — równo z krawędzią, przodem albo tyłem jak leciał;
  // nazwę wybiera tabela trików z kierunku (przycisk) albo z drążka przód–tył (samo łapanie: pole dir zdarzenia)
  const variant = g.angleVariants === false
    ? { id: null, family: 'along', yawOff: Math.abs(wrapAngle(r.yaw - heading)) > Math.PI / 2 ? Math.PI : 0 }
    : grindVariant(g, r.yaw - heading, stick, fromLeft);
  r.yaw += wrapAngle(heading + variant.yawOff - r.yaw);
  const slide = variant.family === 'slide';
  // slajd balansuje przód–tył: przechył w bok krawędzi przeliczony na oś deski (nos w prawo: w przód = w prawo)
  const noseRight = Math.sin(r.yaw) * rx + Math.cos(r.yaw) * rz;
  const bal0 = slide ? balSide * sgn(noseRight) : balSide;
  const spinDeg = r.airYaw * RAD2DEG;

  setMode(r, 'grind');
  r.edgeId = edge.edgeId; r.edgeU = edge.u; r.edgeDir = edgeDir;
  r.edgeLen = edge.length; r.edgeMat = edge.mat;
  r.snapX = r.x - edge.px; r.snapY = r.y - edge.py; r.snapZ = r.z - edge.pz;
  r.snapT = Math.max(g.snapT, Math.hypot(r.snapX, r.snapY, r.snapZ) / g.snapSpeed);
  r.speed = hs * Math.cos(theta);
  r.vx = r.speed * edgeDir * edge.tx; r.vz = r.speed * edgeDir * edge.tz; r.vy = 0;
  r.pushPhase = -1;
  r.grindVariant = variant.id; r.grindSlide = slide; r.balAxis = slide ? 'fore' : 'side';
  r.grindFromLeft = fromLeft;
  r.stepOffT = 0; r.stepOffSign = 0; r.stepOffArmed = false;
  r.airAlign = 0; r.slideExit = false;
  resetBalance(r, bal0);
  r.events.push({ type: 'grindStart', edgeId: edge.edgeId, edgeType: edge.type, mat: edge.mat,
    side: sideSign > 0 ? 'toe' : 'heel', spinDeg, variant: variant.id, auto, balAxis: r.balAxis,
    dir: stick > 0 ? 'U' : stick < 0 ? 'D' : 'C',
    angleDeg: wrapAngle(variant.yawOff) * RAD2DEG });
  return true;
}

function endGrind(r, reason) {
  r.events.push({ type: 'grindEnd', reason });
  r.lastEdgeId = r.edgeId; r.lastEdgeT = 0; r.lastEdgeBy = reason;
  r.edgeId = -1;
  r.bal = 0; r.balVel = 0;
  r.balAxis = 'side'; r.grindSlide = false;
}

// Zejście z krawędzi w lot z prędkością wzdłuż stycznej (vy = speed·ty·edgeDir). Ze slajdu deska wychodzi
// w poprzek (r.slideExit): w locie sama dochodzi do kierunku lotu (bliższym końcem, przy równych nosem), a drążek
// może wybrać koniec i dociąga ją najwyżej do osi jazdy (stepAir); lądowanie po takim zjeździe nie kończy się
// glebą za kąt (land w ride-air.js).
function leaveEdge(r, reason) {
  const slide = r.grindSlide;
  r.vx = r.speed * r.edgeDir * pt.tx;
  r.vz = r.speed * r.edgeDir * pt.tz;
  r.vy = r.speed * r.edgeDir * pt.ty;
  endGrind(r, reason);
  enterAir(r);
  r.slideExit = slide;
  r.speed = Math.hypot(r.vx, r.vz);
}

// Deska idzie za styczną łamanej: yaw obraca się o zmianę poziomego kierunku stycznej od (tx0, tz0) do pt
// (kąt deski do krawędzi jak przy wejściu).
function followTangent(r, tx0, tz0) {
  if (Math.hypot(tx0, tz0) > EPS && Math.hypot(pt.tx, pt.tz) > EPS) {
    r.yaw += wrapAngle(Math.atan2(pt.tx, pt.tz) - Math.atan2(tx0, tz0));
  }
}

// Czy z punktu krawędzi pt da się zejść w bok (side: +1 w prawo od kierunku jazdy): za bryłą ridera plus
// stepOffClear jest podłoże do jazdy (niżej albo wierzch murka) i po drodze nie ma ściany ani oparcia; to samo
// dalej, do przewidywanego miejsca przyziemienia (lot z podskokiem stepOffHop nad tym uskokiem): bez ściany
// po drodze i bez wody na końcu. Zwraca uskok do podłoża obok (m, ≥ 0) albo −1.
let dropRel = 0;
const HILL_DROP_TOL = 0.06;   // m: na terenie siatka podłoża odchodzi od pola wysokości; mniejsza różnica uskoków to „równe”
function stepOffDrop(r, world, P, side) {
  const g = P.grind, C = P.collide;
  const th = Math.hypot(pt.tx, pt.tz);
  if (th < EPS) return -1;
  const rx = -r.edgeDir * pt.tz / th * side, rz = r.edgeDir * pt.tx / th * side;
  const d = C.radius + g.stepOffClear;
  const tx = pt.px + rx * d, tz = pt.pz + rz * d;
  if (world.sweepBody(pt.px, pt.py, pt.pz, tx, tz, C.radius, C.height, hit) && hit.stepHeight > C.stepUp + EPS) return -1;
  if (!world.probeGround(tx, pt.py, tz, C.stepUp, P.air.probeDown, ground)) return -1;
  if (ground.ny < C.minNy || ground.surface === Surface.WATER) return -1;
  const drop = Math.max(0, pt.py - ground.y);
  // teren: uskok do porównania stron liczony ponad pole wysokości (sam stok w poprzek krawędzi nie robi „otwartej strony”)
  dropRel = world.hilly ? drop + world.terrainY(tx, tz) - world.terrainY(pt.px, pt.pz) : drop;
  const airT = (g.stepOffHop + Math.sqrt(g.stepOffHop * g.stepOffHop + 2 * G * drop)) / G;
  const along = Math.sqrt(Math.max(0, r.speed * r.speed - g.stepOffSpeed * g.stepOffSpeed)) * airT / th;
  const side1 = Math.max(d, g.stepOffSpeed * airT);
  const lx = pt.px + rx * side1 + r.edgeDir * pt.tx * along, lz = pt.pz + rz * side1 + r.edgeDir * pt.tz * along;
  if (world.sweepBody(tx, pt.py, tz, lx, lz, C.radius, C.height, hit) && hit.stepHeight > C.stepUp + EPS) return -1;
  if (world.probeGround(lx, pt.py, lz, C.stepUp, P.air.probeDown, ground) && ground.surface === Surface.WATER) return -1;
  return drop;
}

// Zejście z krawędzi w bok bez gleby: stepOffSpeed w bok i podskok stepOffHop (bryła ridera mija lico murka,
// zanim stopy zejdą poniżej wierzchu); prędkość pozioma zostaje ta sama — składowa wzdłuż krawędzi maleje o tyle,
// ile poszło w bok. Deska dociąga się w locie do kierunku lotu (r.airAlign). side: +1 w prawo od kierunku jazdy.
function stepOff(r, P, side) {
  const g = P.grind;
  const th = Math.hypot(pt.tx, pt.tz);
  const rx = -r.edgeDir * pt.tz / th * side, rz = r.edgeDir * pt.tx / th * side;
  const along = Math.sqrt(Math.max(0, r.speed * r.speed - g.stepOffSpeed * g.stepOffSpeed));
  r.x = pt.px; r.y = pt.py; r.z = pt.pz;
  r.vx = along * r.edgeDir * pt.tx + rx * g.stepOffSpeed;
  r.vz = along * r.edgeDir * pt.tz + rz * g.stepOffSpeed;
  r.vy = r.speed * r.edgeDir * pt.ty + g.stepOffHop;
  endGrind(r, 'stepOff');
  enterAir(r);
  r.speed = Math.hypot(r.vx, r.vz);
  // nos (albo tył, co bliżej) na kierunek lotu
  const off = wrapAngle(Math.atan2(r.vx, r.vz) - r.yaw);
  r.airAlign = Math.abs(off) <= Math.PI / 2 ? off : wrapAngle(off + Math.PI);
  r.events.push({ type: 'stepOff', side: side > 0 ? 'right' : 'left' });
}

// Zejście w bok na życzenie gracza. Zwraca true, gdy rider zszedł.
//   stuknięcie Grind (po stepOffMinT): na otwartą stronę — tam, gdzie uskok jest większy; przy równych (rail)
//     na stronę, z której rider nadleciał;
//   drążek balansu od stepOffSteer trzymany dłużej niż stepOffHold w stronę przechyłu (nie kontra balansu):
//     w tę stronę, o ile jest tam miejsce. Liczy się dopiero wychylenie zaczęte w grindzie: drążek trzymany
//     od najazdu (wybór odmiany, dojazd skrętem) nie zrzuca, dopóki raz nie wróci poniżej stepOffSteer.
// Poniżej stepOffSpeed zejścia nie ma (nie ma z czego wziąć prędkości w bok; grind i tak zaraz kończy się sam).
function tryStepOff(r, input, world, P, axisIn, dt) {
  const g = P.grind;
  const s = Math.abs(axisIn) >= g.stepOffSteer ? Math.sign(axisIn) : 0;
  if (s === 0) r.stepOffArmed = true;
  if (r.stepOffArmed && s !== 0 && s === r.stepOffSign && axisIn * r.bal > -g.stepOffSlack) r.stepOffT += dt;
  else { r.stepOffSign = r.stepOffArmed ? s : 0; r.stepOffT = 0; }
  if (r.speed < g.stepOffSpeed) return false;

  const tap = input.pressed.grind && r.modeT >= g.stepOffMinT - EPS;
  const hold = s !== 0 && r.stepOffT > g.stepOffHold + EPS;
  if (!tap && !hold) return false;
  if (tap) {
    const right = stepOffDrop(r, world, P, 1), relR = dropRel, left = stepOffDrop(r, world, P, -1), relL = dropRel;
    if (right < 0 && left < 0) return false;
    let side;
    if (Math.abs(relR - relL) > P.collide.stepUp + (world.hilly ? HILL_DROP_TOL : 0) && right >= 0 && left >= 0) side = relR > relL ? 1 : -1;
    else if (right >= 0 && left >= 0) side = r.grindFromLeft ? -1 : 1;
    else side = right >= 0 ? 1 : -1;
    stepOff(r, P, side);
    return true;
  }
  // kierunek drążka w układzie deski → strona krawędzi: oś boczna to prawo od nosa, oś przód–tył to nos
  const th = Math.hypot(pt.tx, pt.tz);
  if (th < EPS) return false;
  const rx = -r.edgeDir * pt.tz / th, rz = r.edgeDir * pt.tx / th;       // prawo od kierunku jazdy
  const ax = r.balAxis === 'fore' ? Math.sin(r.yaw) : -Math.cos(r.yaw);
  const az = r.balAxis === 'fore' ? Math.cos(r.yaw) : Math.sin(r.yaw);
  const side = sgn((ax * rx + az * rz) * s);
  if (stepOffDrop(r, world, P, side) < 0) return false;
  stepOff(r, P, side);
  return true;
}

export function stepGrind(r, input, world, P, dt) {
  const g = P.grind;

  const axisIn = r.balAxis === 'fore' ? input.lean : input.steer;
  // przechył telefonu kontruje balans, ale nie zrzuca z krawędzi (zejście w bok czyta sam drążek)
  const balIn = balanceIn(axisIn, r.balAxis === 'fore' ? input.tiltY : input.tiltX, P);
  stepBalance(r, g, g.inputK * balIn, P, dt, grindRamp(g, r.modeT));
  if (Math.abs(r.bal) >= 1) {
    endGrind(r, 'bail');
    startBail(r, 'balance');
    return;
  }

  // tarcie krawędzi (slajd: ×slideMu) i stok; push i brake nie działają
  // krawędź zamknięta (donica, pierścień) zawija u za szwem; otwarta nie wychodzi tu poza 0..edgeLen
  if (!world.edgePointAt(r.edgeId, r.edgeU, pt)) world.edgePointAt(r.edgeId, Math.min(r.edgeLen, Math.max(0, r.edgeU)), pt);
  const mu = EDGE_MU[r.edgeMat] * (r.grindSlide ? g.slideMu : 1);
  r.speed -= (mu * G + G * pt.ty * r.edgeDir) * dt;
  if (r.speed < g.exitSpeed) {
    r.speed = Math.max(0, r.speed);
    leaveEdge(r, 'slow');
    return;
  }
  if (tryStepOff(r, input, world, P, axisIn, dt)) return;

  const tx0 = pt.tx, tz0 = pt.tz;
  const u = r.edgeU + r.speed * r.edgeDir * dt;
  if (!world.edgePointAt(r.edgeId, u, pt)) {
    // wylot za koniec: koniec krawędzi plus reszta drogi po stycznej
    const uEnd = r.edgeDir > 0 ? r.edgeLen : 0;
    world.edgePointAt(r.edgeId, uEnd, pt);
    followTangent(r, tx0, tz0);
    const over = Math.abs(u - uEnd);
    r.x = pt.px + pt.tx * r.edgeDir * over;
    r.y = pt.py + pt.ty * r.edgeDir * over;
    r.z = pt.pz + pt.tz * r.edgeDir * over;
    r.edgeU = uEnd;
    leaveEdge(r, 'end');
    return;
  }
  r.edgeU = u;
  followTangent(r, tx0, tz0);
  // zatrzask: odsunięcie z chwili wejścia maleje liniowo do zera w r.snapT
  const k = Math.max(0, 1 - r.modeT / (r.snapT || g.snapT));
  r.x = pt.px + r.snapX * k;
  r.y = pt.py + r.snapY * k;
  r.z = pt.pz + r.snapZ * k;
  r.vx = r.speed * r.edgeDir * pt.tx;
  r.vy = r.speed * r.edgeDir * pt.ty;
  r.vz = r.speed * r.edgeDir * pt.tz;
  r.groundY = r.y;
}

// Zjazd z podłoża w lot bez wybicia (koniec murka, krawężnik): krawędź, z której rider właśnie zjechał,
// zapamiętana jak po zejściu z grinda — samo łapanie pomija ją przez grind.sameEdgeT.
export function noteRollOff(r, world, P) {
  if (!P.autoGrind || !world.nearestGrindEdge(r.x, r.y, r.z, P.grind.dist, near)) return;
  r.lastEdgeId = near.edgeId; r.lastEdgeT = 0; r.lastEdgeBy = 'rollOff';
}

// ---------------------------------------------------------------- manual

export function startManual(r, nose, P) {
  setMode(r, 'manual');
  r.manualNose = nose;
  r.pushPhase = -1;
  r.manualCmdAge = Infinity;
  resetBalance(r, P.manual.bal0);
  r.events.push({ type: 'manualStart', nose });
}

// Wejście z jazdy po ziemi na komendę manuala.
export function tryStartManual(r, input, P) {
  if (!input.manualCmd || r.speed < P.manual.minEntry - EPS) return false;
  startManual(r, input.manualCmd === 'nose', P);
  return true;
}

// Wejście przy czystym lądowaniu, jeśli komenda padła w ciągu landWindow.
export function tryManualOnLanding(r, P) {
  if (r.mode !== 'ground' || r.manualCmdAge > P.manual.landWindow + EPS) return false;
  if (!r.events.some(e => e.type === 'land' && e.clean)) return false;
  if (r.speed < P.manual.minEntry - EPS) return false;
  startManual(r, r.manualCmdNose, P);
  return true;
}

function endManual(r, reason) {
  r.events.push({ type: 'manualEnd', reason });
  r.bal = 0; r.balVel = 0;
}

export function exitManualOnPop(r) {
  if (r.mode === 'manual') endManual(r, 'pop');
  else if (r.mode === 'grind') endGrind(r, 'pop');
}

// Wejście dla jazdy w manualu: skręt ×steerScale, bez push i brake (tylko opory toczenia i powietrza).
const manualInput = { steer: 0, steerK: 1, lean: 0, push: 0, brake: 0, held: null };

export function stepManual(r, input, world, P, dt) {
  const M = P.manual;
  manualInput.steer = input.steer * M.steerScale;
  manualInput.steerK = M.steerScale;
  manualInput.lean = input.lean;
  manualInput.held = input.held;
  stepGround(r, manualInput, world, P, dt);
  if (r.mode === 'bail') { endManual(r, 'bail'); return; }      // zderzenie ze ścianą
  if (r.mode === 'air') { endManual(r, 'drop'); return; }

  // pochylenie w przód opuszcza nos (w nose manualu podnosi tył, więc znak odwrotny)
  const noseSign = r.manualNose ? -1 : 1;
  stepBalance(r, M, -M.inputK * balanceIn(input.lean, input.tiltY, P) * noseSign, P, dt);
  if (r.bal >= 1) {
    endManual(r, 'bail');
    startBail(r, 'balance');
    return;
  }
  if (r.bal <= -1) {
    endManual(r, 'drop');
    setMode(r, 'ground');
    return;
  }
  if (r.speed < M.minSpeed - EPS) {
    endManual(r, 'slow');
    setMode(r, 'ground');
  }
}
