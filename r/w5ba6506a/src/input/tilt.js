// Balans telefonem: przechył urządzenia (DeviceOrientationEvent) → sterowanie −1..1 dla trybu pump foil (x, y)
// oraz dla balansu manuala i grinda (bx, by: ta sama skala, szersza martwa strefa balDead).
// Część czysta (wektor grawitacji, kąty względem ekranu, kalibracja, martwa strefa, filtr) nie dotyka
// przeglądarki; createTiltInput dostaje okno jako parametr (w testach atrapę). Czas przychodzi z zewnątrz.
//
// Kąty liczone są z wektora „w dół” w układzie urządzenia, nie wprost z beta/gamma, więc działają tak samo,
// gdy telefon leży płasko i gdy jest trzymany prawie pionowo, w pionie i w poziomie (screen.orientation.angle).
//   roll  > 0: prawa krawędź ekranu niżej,
//   pitch > 0: górna krawędź ekranu odchylona od gracza (telefon „w przód”).
// Poziom zerowy to ułożenie telefonu w chwili kalibracji (wejście na wodę).

const RAD = Math.PI / 180;

export const TILT_SENS = ['low', 'medium', 'high'];
export const TILT_SENS_DEFAULT = 'medium';
export const TILT = {
  full: { low: 32, medium: 22, high: 14 },   // stopnie przechyłu dające pełne wychylenie
  pitchScale: 1.2,                           // przód–tył wymaga nieco większego ruchu niż boki
  dead: 2.5,                                 // stopnie martwej strefy
  balDead: 4,                                // stopnie martwej strefy balansu manuala i grinda (drżenie ręki nie rusza znacznika)
  tau: 0.07,                                 // s: filtr dolnoprzepustowy
  timeout: 1500,                             // ms bez danych po starcie nasłuchu = brak czujnika
  stuckDt: 1 / 60,                           // s: odstęp próbek przyjmowany, gdy znacznik czasu zdarzeń stoi w miejscu
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapDeg = a => a - 360 * Math.round(a / 360);
const fin = v => typeof v === 'number' && Number.isFinite(v);

// Wektor „w dół” w układzie urządzenia (x w prawo, y ku górze urządzenia, z z ekranu) z kątów beta, gamma (stopnie).
export function downVector(beta, gamma, out = [0, 0, 0]) {
  const b = beta * RAD, g = gamma * RAD;
  out[0] = Math.sin(g) * Math.cos(b);
  out[1] = -Math.sin(b);
  out[2] = -Math.cos(g) * Math.cos(b);
  return out;
}

// Kąty ułożenia względem ekranu obróconego o angle (0, 90, 180, 270): roll = o ile prawa krawędź ekranu
// jest poniżej poziomu, pitch = obrót wokół poziomej osi ekranu (0 = płasko, ekran do góry). Stopnie.
export function screenAngles(d, angle = 0, out = { roll: 0, pitch: 0 }) {
  const a = (Math.round((fin(angle) ? angle : 0) / 90) % 4 + 4) % 4;
  // osie ekranu w układzie urządzenia: w prawo (rx, ry) i w górę (ux, uy)
  const rx = a === 0 ? 1 : a === 2 ? -1 : 0, ry = a === 1 ? -1 : a === 3 ? 1 : 0;
  const ux = a === 1 ? 1 : a === 3 ? -1 : 0, uy = a === 0 ? 1 : a === 2 ? -1 : 0;
  out.roll = Math.asin(clamp(d[0] * rx + d[1] * ry, -1, 1)) / RAD;
  out.pitch = Math.atan2(d[0] * ux + d[1] * uy, -d[2]) / RAD;
  return out;
}

// Stopnie → −1..1: martwa strefa, potem liniowo do pełnego wychylenia przy `full` stopniach.
export function shapeTilt(degrees, full, dead = TILT.dead) {
  if (!fin(degrees) || !(full > dead)) return 0;
  const a = Math.abs(degrees);
  if (a <= dead) return 0;
  return Math.sign(degrees) * Math.min(1, (a - dead) / (full - dead));
}

export function createTiltState(sens = TILT_SENS_DEFAULT) {
  return { sens, x: 0, y: 0, bx: 0, by: 0, rollDeg: 0, pitchDeg: 0, zero: null, needZero: true, t: null, samples: 0, angle: 0,
    _d: [0, 0, 0], _a: { roll: 0, pitch: 0 } };
}

// Następna próbka (albo ostatnia, jeśli już jest) staje się poziomem zerowym.
export function calibrateTilt(S) {
  S.needZero = true; S.x = 0; S.y = 0; S.bx = 0; S.by = 0; S.t = null;
}

// Jedna próbka czujnika. tMs: czas zdarzenia w ms (do filtra). Zwraca S; S.x = przechył w prawo, S.y = w przód
// (foil); S.bx, S.by to samo z martwą strefą balDead (manual i grind).
export function feedTilt(S, beta, gamma, angle, tMs, C = TILT) {
  if (!fin(beta) || !fin(gamma)) return S;
  const a = screenAngles(downVector(beta, gamma, S._d), angle, S._a);
  // obrót ekranu zmienia osie: poziom zerowy trzeba złapać od nowa
  if (S.needZero || !S.zero || S.angle !== angle) {
    S.zero = { roll: a.roll, pitch: a.pitch };
    S.needZero = false; S.angle = angle; S.x = 0; S.y = 0; S.bx = 0; S.by = 0; S.t = null;
  }
  S.rollDeg = a.roll - S.zero.roll;
  S.pitchDeg = wrapDeg(a.pitch - S.zero.pitch);
  const full = C.full[S.sens] ?? C.full[TILT_SENS_DEFAULT];
  const tx = shapeTilt(S.rollDeg, full, C.dead), ty = shapeTilt(S.pitchDeg, full * C.pitchScale, C.dead);
  // znacznik czasu, który nie rośnie (zepsuta przeglądarka), nie może zamrozić filtra: liczy się wtedy typowy odstęp próbek
  let dt = S.t !== null && fin(tMs) ? (tMs - S.t) / 1000 : Infinity;
  if (!(dt > 0)) dt = C.stuckDt ?? 1 / 60;
  const k = dt === Infinity ? 1 : 1 - Math.exp(-dt / C.tau);
  S.x += (tx - S.x) * k; S.y += (ty - S.y) * k;
  const bDead = C.balDead ?? C.dead;
  S.bx += (shapeTilt(S.rollDeg, full, bDead) - S.bx) * k; S.by += (shapeTilt(S.pitchDeg, full * C.pitchScale, bDead) - S.by) * k;
  if (fin(tMs)) S.t = tMs;
  S.samples++;
  return S;
}

// --- zgoda i nasłuch --------------------------------------------------------------------------
// Stany: 'idle' (jeszcze nie sprawdzano) → 'prompt' (iOS: trzeba zapytać z gestu) | 'listening' (bez pytania,
// czekamy na pierwszą próbkę) → 'granted' (są dane) | 'denied' | 'unavailable' (brak API albo czujnika).
// win: { DeviceOrientationEvent, addEventListener, removeEventListener, screen, setTimeout, clearTimeout }.
export function createTiltInput(win, { sens = TILT_SENS_DEFAULT, onState = null, now = null } = {}) {
  const S = createTiltState(sens);
  const api = { state: 'idle', tilt: S, check, request, calibrate: () => calibrateTilt(S), setSens, active, dispose };
  let listening = false, timer = 0;
  const DOE = win && win.DeviceOrientationEvent;

  function set(state) {
    if (api.state === state) return;
    api.state = state;
    if (onState) onState(state);
  }
  function angle() {
    const so = win.screen && win.screen.orientation;
    if (so && fin(so.angle)) return so.angle;
    return fin(win.orientation) ? ((win.orientation % 360) + 360) % 360 : 0;   // starszy Safari
  }
  function onEvent(e) {
    if (!fin(e.beta) || !fin(e.gamma)) return;
    const t = now ? now() : e.timeStamp;
    feedTilt(S, e.beta, e.gamma, angle(), t);
    if (api.state === 'listening') { win.clearTimeout(timer); set('granted'); }
  }
  function listen() {
    if (listening) return;
    listening = true;
    win.addEventListener('deviceorientation', onEvent);
  }
  function startListening() {
    listen();
    set('listening');
    timer = win.setTimeout(() => { if (api.state === 'listening') { stop(); set('unavailable'); } }, TILT.timeout);
  }
  function stop() {
    if (!listening) return;
    listening = false;
    win.removeEventListener('deviceorientation', onEvent);
  }

  // Sprawdzenie bez gestu: brak API → unavailable; iOS → prompt; reszta zaczyna słuchać od razu.
  function check() {
    if (api.state !== 'idle') return api.state;
    if (!DOE) set('unavailable');
    else if (typeof DOE.requestPermission === 'function') set('prompt');
    else startListening();
    return api.state;
  }
  // Wołane z obsługi gestu (dotknięcie przycisku „Włącz”). Zwraca obietnicę stanu końcowego zgody.
  // Wyjątek albo odrzucona obietnica to nie odmowa gracza: system nie pokazał okna (np. dotknięcie nie było
  // gestem). Stan zostaje 'prompt' i następne wywołanie pyta jeszcze raz; 'denied' daje tylko odpowiedź systemu.
  function request() {
    if (api.state === 'idle') check();
    if (api.state !== 'prompt') return Promise.resolve(api.state);
    let p;
    try { p = DOE.requestPermission(); } catch { p = Promise.reject(new Error('requestPermission')); }
    return Promise.resolve(p).then((res) => {
      if (res === 'granted') startListening(); else set('denied');
      return api.state;
    }, () => api.state);
  }
  function setSens(v) { S.sens = TILT_SENS.includes(v) ? v : TILT_SENS_DEFAULT; }
  function active() { return api.state === 'granted'; }
  function dispose() { stop(); if (win && win.clearTimeout) win.clearTimeout(timer); }
  return api;
}
