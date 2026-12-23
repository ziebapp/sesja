// Kamera podążająca za riderem. Czysta logika, bez three.js i API przeglądarki.
// Kierunek jazdy: z (vx, vz) przy speed > minSpeed, poniżej z yaw i travelSign;
// w locie bez prędkości kierunek się nie zmienia (obrót deski nie kręci kamerą).
// Cztery ustawienia (spec, rozdz. 22 „kamera filmera”): filmer (domyślna: kadr szerokiej z delikatnym rybim
// okiem), klasyczna, szeroka (bez zniekształcenia) i rybie oko (mocne).
import { lensParams } from './lens.js';

export const CAM = {
  back: 4.2,          // m za riderem (w poziomie)
  up: 1.9,            // m nad riderem
  lookUp: 0.9,        // cel nad deską
  tau: 0.35,          // s, stała wygładzania obrotu i powrotu dystansu
  minSpeed: 0.5,      // m/s, poniżej kierunek z yaw
  fov: 55,            // pionowy kąt widzenia
  fovPortrait: 75,    // przy aspect < 1
  minDist: 1.5,       // m, najkrótszy dystans po skróceniu przez przeszkodę
  wallGap: 0.2,       // m odstępu od trafionej przeszkody wzdłuż promienia
  lens: 0,            // połowa kąta po przekątnej dla rybiego oka (0 = zwykły obraz)
};

export const CAM_MODE_NAMES = ['filmer', 'classic', 'wide', 'fisheye'];

// Kamera filmera: nisko, blisko i szeroko. Zamiast stałego celu tryb podaje `feet` — wysokość ekranu
// (0 = góra, 1 = dół), na której mają stać stopy ridera; pochylenie kamery jest z tego liczone w każdej klatce
// z rzeczywistego położenia kamery (także po skróceniu dystansu przed ścianą i po uniesieniu nad próg),
// dla każdej proporcji ekranu i każdego obiektywu. W poziomie wychodzi lekkie spojrzenie w górę (nad riderem
// fasady i niebo), a rider zostaje nad linią triku i poza przyciskami dotykowymi. W pionie (telefon) przyciski
// zajmują dół ekranu, więc kamera stoi wyżej i dalej, a stopy są nad podpisem triku (PORTRAIT_HUD).
const FISHEYE = {
  ...CAM, back: 2.5, up: 0.6, feet: 0.74, minDist: 0.9, wallGap: 0.5,
  // połowa kąta po przekątnej rośnie z proporcją ekranu (66° + 4,5°·aspect, w granicach 68–76°),
  // żeby na szerokim ekranie rider nie wypełnił całej wysokości kadru
  lens: 66, lensPerAspect: 4.5, lensMin: 68, lensMax: 76,
  portrait: { back: 3.0, up: 1.45, feet: 0.55 },
};
export const CAM_MODES = {
  classic: CAM,
  wide: {
    ...CAM, back: 3.0, up: 0.95, feet: 0.72, fov: 76, fovPortrait: 92, minDist: 1.0, wallGap: 0.4,
    portrait: { back: 3.5, up: 1.6, feet: 0.55 },
  },
  // Filmer (domyślna): tor i kadr szerokiej, a na obraz lekka beczka — ok. 1/3 zniekształcenia rybiego oka
  // (połowa kąta po przekątnej 50° + 5°·aspect, w granicach 52–61°; rybie oko 68–76°). Narożniki widzą tyle,
  // co szeroka, środek jest powiększony ok. 1,4×, więc kamera stoi o pół metra dalej. lensSoft: lżejsza
  // winieta, bez aberracji, małe nadpróbkowanie (scene.js, LENS_SOFT).
  filmer: {
    ...CAM, back: 3.0, up: 0.95, feet: 0.72, minDist: 1.0, wallGap: 0.4,   // bliżej ridera (uwaga gracza 22.12)
    lens: 50, lensPerAspect: 5, lensMin: 52, lensMax: 61, lensSoft: true,
    portrait: { back: 3.2, up: 1.5, feet: 0.55 },
  },
  fisheye: FISHEYE,
  // Rybie oko na średniej jakości (telefon): węższy obiektyw powiększa środek kadru ok. 1,5–1,6× zamiast 2×,
  // więc bufor ograniczony do pixelRatio 1,5 zostaje ostry; kamera stoi odrobinę dalej i wyżej.
  fisheyeLite: {
    ...FISHEYE, back: 3.1, up: 0.85,
    lens: 57, lensPerAspect: 2.8, lensMin: 58, lensMax: 63,
  },
};

// Sylwetka ridera w kadrze: głowa (headY nad podstawą) nie wychodzi ponad `headTop` wysokości ekranu,
// nawet gdy ściana za plecami skraca dystans — kamera idzie wtedy w górę i patrzy bardziej z góry.
export const FRAME = { headY: 1.8, headTop: 0.05, tauUp: 0.08, ceilGap: 0.25, rayFrom: 0.6 };

// Telefon w pionie: podpis triku i linia kombo stoją w pasie między deską a przyciskami (styles.css,
// reguły body.touch-on w max-aspect-ratio:1/1). Stopy ridera muszą wypaść co najmniej `clear` px nad dołem.
export const PORTRAIT_HUD = { trickBottom: 300, lineTop: 292, clear: 360 };
export function portraitFeetLimit(height, safeBottom = 0) {
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  if (!h) return 1;
  return Math.max(0.3, Math.min(1, (h - (safeBottom || 0) - PORTRAIT_HUD.clear) / h));
}

// Obiektyw i kąt kamery dla trybu i proporcji ekranu: { fov (pionowy kąt kamery sceny), lens (0 albo połowa
// kąta po przekątnej) }.
export function camOptics(mode, aspect) {
  const M = CAM_MODES[mode] || CAM;
  const portrait = aspect < 1;
  const lens = !M.lens ? 0 : Math.min(M.lensMax, Math.max(M.lensMin, M.lens + M.lensPerAspect * aspect));
  if (lens > 0) return { lens, fov: lensParams(aspect, lens).fov };
  return { lens: 0, fov: portrait ? M.fovPortrait : M.fov };
}

// Kąt (rad) poniżej osi kamery, pod którym punkt wypada na wysokości ekranu `frac` (0 = góra, 1 = dół).
export function angleAtScreen(frac, mode, aspect) {
  const o = camOptics(mode, aspect), r = 2 * frac - 1;
  if (o.lens > 0) return 2 * Math.atan(r * lensParams(aspect, o.lens).kOut);
  return Math.atan(r * Math.tan(o.fov * Math.PI / 360));
}

// Wysokość ekranu (0..1), na której wypada punkt pod kątem `a` (rad) poniżej osi kamery.
export function screenAtAngle(a, mode, aspect) {
  const o = camOptics(mode, aspect);
  const r = o.lens > 0 ? Math.tan(a / 2) / lensParams(aspect, o.lens).kOut : Math.tan(a) / Math.tan(o.fov * Math.PI / 360);
  return (r + 1) / 2;
}

// Skala środka kadru: połowy wysokości ekranu na jednostkę tangensa kąta (ile ekranu zajmuje 1 m z 1 m).
export function screenScale(mode, aspect) {
  const o = camOptics(mode, aspect);
  return o.lens > 0 ? 1 / (2 * lensParams(aspect, o.lens).kOut) : 1 / Math.tan(o.fov * Math.PI / 360);
}

// Geometria toru kamery: { back, up, lookUp, feet } dla trybu i proporcji. `feet` to wysokość ekranu, na której
// stoją stopy (klasyczna: wynika z jej stałego celu), nie niżej niż feetMax; lookUp to cel przy pełnym dystansie.
export function camGeometry(mode, aspect, feetMax = 1) {
  const M = CAM_MODES[mode] || CAM;
  const G = aspect < 1 && M.portrait ? M.portrait : M;
  const drop = Math.atan(G.up / G.back);     // stopy leżą tyle poniżej poziomu
  const own = G.feet > 0 ? G.feet : screenAtAngle(drop - Math.atan((G.up - G.lookUp) / G.back), mode, aspect);
  const lim = feetMax > 0 && feetMax < own;
  const feet = lim ? feetMax : own;
  if (!lim && !(G.feet > 0)) return { back: G.back, up: G.up, lookUp: G.lookUp, feet };
  // stopy mają wypaść `a` poniżej osi → oś pochylona o różnicę
  const pitchUp = angleAtScreen(feet, mode, aspect) - drop;
  return { back: G.back, up: G.up, lookUp: G.up + G.back * Math.tan(pitchUp), feet };
}

// Najmniejsza wysokość kamery nad podstawą ridera, z której przy dystansie d sylwetka o wysokości H mieści się
// w kącie `span` (rad) między stopami a górną granicą kadru; 0, gdy mieści się z każdej wysokości.
export function fitHeight(d, span, H = FRAME.headY) {
  if (!(span > 0.05) || span >= 1.5) return 0;
  const disc = H * H / 4 - d * d + H * d / Math.tan(span);
  return disc > 0 ? H / 2 + Math.sqrt(disc) : 0;
}

// Odstępy kamery od podłoża i od ścian z boku (wszystkie tryby).
export const CLEAR = {
  ground: 0.32,       // m nad podłożem pod kamerą
  side: 0.45,         // m od ściany z lewej i prawej (dochodzi płynnie)
  sideHard: 0.15,     // m: poniżej tego kamera odsuwa się od razu
  sideLow: 0.45,      // m poniżej kamery: druga para sond (murek, donica niższa od linii wzroku)
  tauSide: 0.06,      // s, wygładzanie odsuwania od ściany
  probeUp: 0.3,       // m nad linią wzroku, skąd sonda szuka podłoża w dół
};

// Żuraw: gdy próg (szczyt schodów, murek, ławka) zasłania kamerze deskę, kamera unosi się, aż ją zobaczy.
export const CRANE = {
  feet: 0.03,         // m nad podstawą ridera: punkt, który ma być widać (deska, nie łydki)
  head: 1.6,          // m: jeśli z najwyższego położenia nie widać nawet głowy, to ściana, nie próg — bez żurawia
  max: 1.8,           // m, najwyższe uniesienie
  margin: 0.35,       // m zapasu nad wysokością, z której deskę ledwo widać
  tauUp: 0.08,        // s, wygładzanie w górę, gdy próg dopiero nadchodzi (w dół: tau trybu)
  tauBlocked: 0.04,   // s, gdy deska już jest zasłonięta
  ahead: 0.15,        // s: żuraw sprawdza też miejsce, w którym rider będzie za chwilę
  aheadDrop: 0.35,    // m, o ile najwyżej niżej może być to miejsce (dalej to już lot)
};

// Obiektyw (filmer, rybie oko) wymaga przejścia po całym ekranie: na najniższej jakości albo bez wsparcia wraca
// „szeroka” bez zniekształcenia; rybie oko na średniej działa z węższym obiektywem (fisheyeLite).
// Wynik to klucz CAM_MODES.
export function effectiveCamMode(mode, quality, lensSupported = true) {
  const m = CAM_MODE_NAMES.includes(mode) ? mode : 'filmer';
  if ((m === 'fisheye' || m === 'filmer') && (quality === 'low' || !lensSupported)) return 'wide';
  if (m === 'fisheye' && quality !== 'high') return 'fisheyeLite';
  return m;
}

// [rampy] Na rampie kamera stoi z boku, nieruchomo co do kierunku (nie obraca się, gdy rider wraca tyłem), i odsuwa się
// back razy dalej (wysokość rośnie tak samo, więc stopy zostają na swojej wysokości ekranu): widać obie ściany, a drążek
// działa w układzie ekranu (physics/ride-ramp.js, stickOnRamp). Dojście do tej odległości wygładzone przez tau.
export const RAMP_VIEW = { back: 1.5, tau: 0.6 };

const TAU2 = Math.PI * 2;
const wrap = (a) => a - TAU2 * Math.floor((a + Math.PI) / TAU2);

export function createFollowCam() {
  return {
    init: false,
    mode: null,
    feetMax: 1,       // górna granica wysokości ekranu dla stóp (telefon w pionie: portraitFeetLimit)
    heading: 0,       // wygładzony kierunek, z którego patrzy kamera (przód = (sin, cos))
    dist: CAM.back,   // bieżący dystans poziomy
    fit: 0,           // m, uniesienie przy skróconym dystansie, żeby głowa została w kadrze
    lift: 0,          // m, o ile kamera jest uniesiona nad swój tor przez podłoże
    crane: 0,         // m, uniesienie nad próg zasłaniający deskę
    craneRaw: 0,      // m, ostatnio znaleziona wysokość, z której deskę ledwo widać (start następnego szukania)
    craneAhead: 0,    // to samo dla miejsca, w którym rider będzie za chwilę
    side: 0,          // m, odsunięcie w bok od ściany (+ w prawo)
    rampK: 1,         // [rampy] mnożnik odległości i wysokości toru na rampie (RAMP_VIEW)
    pipe: null,       // [rampy] rampa, na której kamera ostatnio widziała ridera
    // head, feet: wysokość ekranu (0..1) głowy i stóp ridera; scale: połowy wysokości ekranu na 1 m przy riderze
    view: { px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, fov: CAM.fov, lens: 0, lensSoft: false, head: 0.3, feet: 0.7, scale: 0.3 },
  };
}

function travelHeading(cam, r) {
  // [rampy] na rampie analitycznej kamera patrzy z boku, w poprzek rampy (z tej strony, z której już jest):
  // kierunek jazdy odwraca się na każdej ścianie, a z boku widać cały łuk i lot nad copingiem
  if (r.ramp && r.ramp.pipe) { const a = r.ramp.pipe.rot + Math.PI / 2; return Math.cos(a - (cam.init ? cam.heading : a)) >= 0 ? a : a + Math.PI; }
  if (r.speed > CAM.minSpeed && Number.isFinite(r.vx) && Number.isFinite(r.vz)) return Math.atan2(r.vx, r.vz);
  if (r.mode === 'air' || !Number.isFinite(r.yaw)) return cam.init ? cam.heading : 0;
  return r.travelSign < 0 ? r.yaw + Math.PI : r.yaw;
}

const hitOf = (world, ox, oy, oz, dx, dy, dz, len) => {
  const h = world && world.raycast ? world.raycast(ox, oy, oz, dx, dy, dz, len) : null;
  return h != null && Number.isFinite(h) ? h : null;
};
const nearer = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));

// Czy z kamery (cx, cy, cz) widać punkt (fx, fy, fz).
function seen(world, fx, fy, fz, cx, cy, cz) {
  const ex = cx - fx, ey = cy - fy, ez = cz - fz, el = Math.hypot(ex, ey, ez);
  return el < 0.2 || hitOf(world, fx, fy, fz, ex, ey, ez, el - 0.05) === null;
}

// Najmniejsze uniesienie kamery (cx, cy, cz), z którego widać punkt (fx, fy, fz); out.blocked: czy teraz go nie
// widać, out.raw: znaleziona wysokość bez zapasu (−1: nie ma takiej). Szukanie to połowienie przedziału, który
// zaczyna od `guess` (wynik z poprzedniej klatki): najwyżej 5 promieni, a gdy ostatnio nic nie znalazło — 3.
const craneOut = { need: 0, raw: 0, blocked: false };
function craneNeed(world, fx, fy, fz, cx, cy, cz, headY, guess) {
  const o = craneOut;
  o.need = 0; o.raw = 0; o.blocked = false;
  if (seen(world, fx, fy, fz, cx, cy, cz)) return o;
  o.blocked = true;
  const at = (l) => seen(world, fx, fy, fz, cx, cy + l, cz);
  const g = Math.min(CRANE.max, guess);
  let lo = 0, hi = 0, n = 3;
  if (g > 0.05 && g < CRANE.max - 0.05) {
    n = 2;
    if (at(g)) hi = g; else { lo = g; if (at(CRANE.max)) hi = CRANE.max; }
  } else if (at(CRANE.max)) hi = CRANE.max;
  if (hi > 0) {
    for (; n > 0 && hi - lo > 0.08; n--) { const m = (lo + hi) / 2; if (at(m)) hi = m; else lo = m; }
    o.raw = hi; o.need = Math.min(CRANE.max + CRANE.margin, hi + CRANE.margin);
  } else {
    o.raw = -1;
    if (seen(world, fx, headY, fz, cx, cy + CRANE.max, cz)) o.need = CRANE.max;   // próg za wysoki: tyle, ile się da
  }
  return o;
}

// at: położenie, za którym idzie kamera — w grze interpolowane między krokami fizyki (to samo, w którym
// rysowany jest model), żeby nierówna liczba kroków na klatkę nie szarpała obrazem. Bez niego: rider.
// mode: klucz CAM_MODES (już po effectiveCamMode).
export function stepFollowCam(cam, rider, world, dt, aspect, at = rider, mode = 'classic') {
  const v = cam.view;
  const x = at.x, y = at.y, z = at.z;
  if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return v;

  const M = CAM_MODES[mode] || CAM;
  const G0 = camGeometry(mode, aspect, cam.feetMax), feet = G0.feet;
  const wantK = rider.ramp && rider.ramp.pipe ? RAMP_VIEW.back : 1;
  // [rampy] rider postawiony na rampie (mapa, znacznik, powrót): stoi, więc kamera od razu staje z boku — bez sekundy
  // obrotu zza pleców, w której drążek (liczony już w układzie widoku z boku) nie zgadzał się z ekranem
  const pipeNow = (rider.ramp && rider.ramp.pipe) || null;
  const snap = !!pipeNow && pipeNow !== cam.pipe && !(rider.speed > 0.3);
  cam.pipe = pipeNow;
  cam.rampK = cam.init && !snap ? cam.rampK + (wantK - cam.rampK) * (1 - Math.exp(-Math.max(0, dt) / RAMP_VIEW.tau)) : wantK;
  if (Math.abs(cam.rampK - wantK) < 1e-4) cam.rampK = wantK;
  const back = G0.back * cam.rampK, up = G0.up * cam.rampK, lookUp = G0.lookUp * cam.rampK;
  if (cam.mode !== mode) {
    // zmiana trybu: dystans w proporcji do nowego toru, bez dojeżdżania przez pół sekundy
    if (cam.init && cam.mode) cam.dist = cam.dist / (cam.back || back) * back;
    cam.mode = mode;
  }
  cam.back = back;

  const want = travelHeading(cam, rider);
  const step = Math.max(0, dt);
  const k = cam.init ? 1 - Math.exp(-step / M.tau) : 1;
  const ease = (tau) => (cam.init ? 1 - Math.exp(-step / tau) : 1);
  cam.heading = wrap(cam.heading + wrap(want - cam.heading) * (snap ? 1 : k));

  // promień od celu do pożądanej pozycji kamery
  const sx = Math.sin(cam.heading), sz = Math.cos(cam.heading);
  // (początek na wysokości celu, ale nie przy ziemi: przy kamerze patrzącej z góry cel schodzi pod deskę)
  const aim = Math.max(FRAME.rayFrom, lookUp);
  const dx = -sx * back, dy = up - aim, dz = -sz * back;
  const len = Math.hypot(dx, dy, dz);
  let allowed = back;
  const hit = hitOf(world, x, y + aim, z, dx, dy, dz, len);
  if (hit !== null) allowed = Math.max(M.minDist, Math.min(back, (hit - M.wallGap) * (back / len)));
  // przybliżenie od razu, oddalanie z wygładzeniem
  cam.dist = !cam.init || allowed < cam.dist ? Math.min(allowed, back) : Math.min(back, cam.dist + (allowed - cam.dist) * k);

  // skrócenie w poziomie; wysokość toru zostaje, a gdy z bliska sylwetka nie mieści się w kadrze — rośnie
  const f = cam.dist / back;
  let px = x + dx * f, py = y + up, pz = z + dz * f;
  const aFeet = angleAtScreen(feet, mode, aspect);
  const span = aFeet - angleAtScreen(FRAME.headTop, mode, aspect);
  let fit = cam.dist < back - 1e-6 ? Math.max(0, fitHeight(cam.dist, span) - up) : 0;
  if (fit > 0) {
    const hc = hitOf(world, px, py, pz, 0, 1, 0, fit + FRAME.ceilGap);    // strop, podcień
    if (hc !== null) fit = Math.max(0, hc - FRAME.ceilGap);
  }
  cam.fit += (fit - cam.fit) * ease(fit > cam.fit ? FRAME.tauUp : M.tau);
  if (cam.fit < 1e-4 && fit === 0) cam.fit = 0;
  py += cam.fit;

  // ściana z boku (jazda wzdłuż muru): kamera odsuwa się od niej, żeby szeroki kadr nie zajrzał za ścianę;
  // sondy na wysokości kamery i niżej (murek, donica)
  const rx = sz, rz = -sx;   // w prawo od kierunku patrzenia
  const lowY = Math.max(y + 0.25, py - CLEAR.sideLow);
  const hl = nearer(hitOf(world, px, py, pz, -rx, 0, -rz, CLEAR.side), hitOf(world, px, lowY, pz, -rx, 0, -rz, CLEAR.side));
  const hr = nearer(hitOf(world, px, py, pz, rx, 0, rz, CLEAR.side), hitOf(world, px, lowY, pz, rx, 0, rz, CLEAR.side));
  let side = 0, hard = 0;
  if (hl !== null && hr !== null) side = hard = (hl - hr) / 2;      // ciasne przejście: środek
  else if (hl !== null) { side = CLEAR.side - hl; hard = Math.max(0, CLEAR.sideHard - hl); }
  else if (hr !== null) { side = -(CLEAR.side - hr); hard = -Math.max(0, CLEAR.sideHard - hr); }
  // dojście płynne (bez skoku przy wnękach), ale nigdy bliżej ściany niż twardy odstęp
  cam.side = cam.init ? cam.side + (side - cam.side) * ease(Math.abs(side) > Math.abs(cam.side) ? CLEAR.tauSide : M.tau) : side;
  if (hard > 0 && cam.side < hard) cam.side = hard;
  else if (hard < 0 && cam.side > hard) cam.side = hard;
  px += rx * cam.side; pz += rz * cam.side;

  // próg między kamerą a deską: najmniejsze uniesienie, z którego widać deskę — teraz i tam, gdzie rider
  // będzie za chwilę (zjazd ze schodów: kamera rusza w górę, zanim próg zasłoni kółka)
  const now = craneNeed(world, x, y + CRANE.feet, z, px, py, pz, y + CRANE.head, cam.craneRaw);
  let crane = now.need, raw = now.raw;
  const blocked = now.blocked;
  if (rider.speed > CAM.minSpeed && Number.isFinite(rider.vx) && Number.isFinite(rider.vz)) {
    const ax = rider.vx * CRANE.ahead, az = rider.vz * CRANE.ahead;
    let ay = null;
    if (rider.mode === 'air') ay = Number.isFinite(rider.vy) ? rider.vy * CRANE.ahead : 0;
    else {
      const top = 0.6, hg = hitOf(world, x + ax, y + top, z + az, 0, -1, 0, top + CRANE.aheadDrop);
      if (hg === null) ay = -CRANE.aheadDrop;
      else if (hg > 0.3) ay = top - hg;       // bliżej: ściana albo wysoki próg przed riderem, nie zjazd
    }
    // (gdy już teraz próg jest za wysoki na żuraw, drugie szukanie nic nie da)
    if (ay !== null && ay < -0.02 && raw >= 0) {
      const nx = craneNeed(world, x + ax, y + ay + CRANE.feet, z + az, px + ax, py + ay, pz + az, y + ay + CRANE.head, cam.craneAhead);
      cam.craneAhead = nx.raw;
      if (nx.need > crane) crane = nx.need;
    }
  }
  cam.craneRaw = raw;
  cam.crane += (crane - cam.crane) * ease(crane > cam.crane ? (blocked ? CRANE.tauBlocked : CRANE.tauUp) : M.tau);
  py += cam.crane;

  // podłoże pod kamerą (schody, skarpa, krawężnik za riderem): kamera unosi się nad nie
  const top = Math.max(py, y + aim) + CLEAR.probeUp;
  const hd = hitOf(world, px, top, pz, 0, -1, 0, top - py + CLEAR.ground);
  const lift = hd !== null ? Math.max(0, top - hd + CLEAR.ground - py) : 0;
  cam.lift = !cam.init || lift > cam.lift ? lift : cam.lift + (lift - cam.lift) * k;
  py += cam.lift;
  cam.init = true;

  // cel z rzeczywistego położenia kamery: stopy zostają na swojej wysokości ekranu przy każdym dystansie
  const horiz = Math.max(0.05, Math.hypot(px - x, pz - z));
  const pitch = Math.max(-1.4, Math.min(1.4, aFeet - Math.atan2(py - y, horiz)));
  v.tx = x; v.ty = py + horiz * Math.tan(pitch); v.tz = z;
  v.px = px; v.py = py; v.pz = pz;
  const o = camOptics(mode, aspect);
  v.lens = o.lens; v.fov = o.fov; v.lensSoft = !!M.lensSoft;
  v.feet = screenAtAngle(Math.atan2(py - y, horiz) + pitch, mode, aspect);
  v.head = screenAtAngle(Math.atan2(py - y - FRAME.headY, horiz) + pitch, mode, aspect);
  v.scale = screenScale(mode, aspect) / Math.hypot(horiz, py - y - FRAME.headY / 2);
  return v;
}
