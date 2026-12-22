// Automat trików: flipy i chwyty w locie, nazwy grindów i manuali, poza deski.
// Wywoływany po step() fizyki w tym samym kroku. Bez three.js i API przeglądarki.

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const DIR_FIELD = { flip: 'flipDir', grab: 'grabDir' };
const BUTTONS = ['flip', 'grab'];

export function createTricks(table) {
  return {
    table,
    events: [],
    pose: { boardRoll: 0, boardYaw: 0, grab: 0, grabId: null, lockYaw: 0, contact: null },
    active: null,                         // { entry, t, holdEnd }
    pending: { flip: null, grab: null },  // { t, dir0, air }
    grind: null,                          // poza grinda: { contact, lockYaw }
    manual: null,                         // { t, nose, named }
  };
}

// Skos → składowa pozioma (flip, chwyt) albo pionowa (grind).
const horizontal = d => (d.includes('L') ? 'L' : d.includes('R') ? 'R' : d);
const vertical = d => (d.includes('U') ? 'U' : d.includes('D') ? 'D' : d);

function clearAirPose(pose) {
  pose.boardRoll = 0; pose.boardYaw = 0; pose.grab = 0; pose.grabId = null;
}

// Przerwanie wszystkiego, co trwa (przeniesienie z mapy): trik w locie, buforowane wciśnięcia, poza grinda i manuala.
export function resetTricks(T) {
  T.active = null;
  T.pending.flip = null; T.pending.grab = null;
  T.grind = null; T.manual = null;
  T.events.length = 0;
  clearAirPose(T.pose);
  T.pose.lockYaw = 0; T.pose.contact = null;
}

function flipProgress(a) { return a.t / a.entry.time; }

function emitDone(T, entry) {
  T.events.push({ type: 'trickDone', id: entry.id, name: entry.name, kind: 'air' });
}

function setFlipPose(T, a, stanceSign) {
  const tm = T.table.timing;
  const p = flipProgress(a);
  const k = p >= tm.lockUntil - EPS ? 1 : p;         // od 0,9 poza dociągnięta
  T.pose.boardRoll = a.entry.roll * k * stanceSign + 0;   // + 0: bez −0
  T.pose.boardYaw = a.entry.yaw * k * stanceSign + 0;
}

function grabWeight(T, a) {
  const tm = T.table.timing;
  if (a.holdEnd !== null) return Math.max(0, 1 - (a.t - a.holdEnd) / tm.grabOut);
  return Math.min(1, a.t / tm.grabIn);
}

function advanceActive(T, input, r, dt) {
  const a = T.active;
  const tm = T.table.timing;
  a.t += dt;
  if (a.entry.type === 'flip') {
    setFlipPose(T, a, r.stanceSign);
    if (flipProgress(a) >= 1 - EPS) { emitDone(T, a.entry); T.active = null; }
    return;
  }
  if (a.holdEnd === null && !input.held.grab && a.t >= tm.grabIn + tm.grabMinHold - EPS) a.holdEnd = a.t;
  if (a.holdEnd !== null && a.t >= a.holdEnd + tm.grabOut - EPS) {
    T.pose.grab = 0; T.pose.grabId = null;
    emitDone(T, a.entry);
    T.active = null;
    return;
  }
  T.pose.grab = grabWeight(T, a);
}

function tryStart(T, button, dir, r) {
  if (T.active) return;                                  // jeden trik naraz
  const d = horizontal(dir);
  const entry = T.table.air.find(e => e.button === button && e.dirs.includes(d));
  if (!entry) return;
  if (entry.type === 'grab' && r.airLeft < T.table.timing.grabMinAirLeft - EPS) return;
  T.active = { entry, t: 0, holdEnd: null };
  clearAirPose(T.pose);
  if (entry.type === 'grab') T.pose.grabId = entry.id;
  T.events.push({ type: 'trickStart', id: entry.id });
}

function nameGrind(T, e, input, r) {
  const { grind, sidePrefix } = T.table;
  const v = vertical(input.grindDir);
  let entry;
  if (v === 'U' || v === 'D') entry = grind[v];
  else if (v === 'L' || v === 'R') {
    const edgeRight = (e.side === 'toe') === (r.stanceSign * r.travelSign > 0);
    entry = (v === 'R') === edgeRight ? grind.toward : grind.C;
  } else entry = grind.C;
  T.grind = { contact: entry.contact, lockYaw: entry.lockYaw };
  T.events.push({ type: 'grindNamed', id: entry.id, name: `${sidePrefix[e.side]} ${entry.name}`, kind: 'grind' });
}

export function stepTricks(T, input, r, dt) {
  const tm = T.table.timing;
  T.events.length = 0;
  // lądowanie z wybiciem w tym samym kroku też kończy lot
  const airborne = r.mode === 'air' && !r.events.some(e => e.type === 'land');

  // koniec lotu: flip od 0,9 zaliczony, reszta skasowana
  if (!airborne) {
    const a = T.active;
    if (a && a.entry.type === 'flip' && flipProgress(a) >= tm.lockUntil - EPS) emitDone(T, a.entry);
    T.active = null;
    clearAirPose(T.pose);
  } else if (T.active) {
    advanceActive(T, input, r, dt);
  }

  // grind: nazwa w chwili wejścia, poza do końca grinda
  for (const e of r.events) if (e.type === 'grindStart') nameGrind(T, e, input, r);
  if (r.mode !== 'grind') T.grind = null;
  T.pose.contact = T.grind ? T.grind.contact : null;
  T.pose.lockYaw = T.grind ? T.grind.lockYaw : 0;

  // manual: nazwa po manualName sekund
  const ms = r.events.find(e => e.type === 'manualStart');
  if (ms) T.manual = { t: 0, nose: ms.nose, named: false };
  else if (T.manual && r.mode === 'manual') {
    T.manual.t += dt;
    if (!T.manual.named && T.manual.t >= tm.manualName - EPS) {
      T.manual.named = true;
      const m = T.table.manual[T.manual.nose ? 'nose' : 'back'];
      T.events.push({ type: 'manualNamed', name: m.name, kind: 'manual' });
    }
  }
  if (r.mode !== 'manual') T.manual = null;

  // wciśnięcia: z C czekają dirWait na kierunek; przed wybiciem ważne preBuffer
  for (const b of BUTTONS) {
    if (input.pressed[b]) T.pending[b] = { t: 0, dir0: input[DIR_FIELD[b]], air: airborne };
    else if (T.pending[b]) T.pending[b].t += dt;
    const p = T.pending[b];
    if (!p) continue;
    if (!airborne) p.air = false;
    if (!p.air && p.t > tm.preBuffer + EPS) { T.pending[b] = null; continue; }
    if (airborne && (p.dir0 !== 'C' || p.t >= tm.dirWait - EPS)) {
      T.pending[b] = null;
      tryStart(T, b, input[DIR_FIELD[b]], r);
    }
  }

  const a = T.active;
  r.trickLock = !!a && (a.entry.type === 'grab' || flipProgress(a) < tm.lockUntil - EPS);
}
