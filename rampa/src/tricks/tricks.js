// Automat trików: flipy i chwyty w locie, nazwy grindów i manuali, poza deski.
// Wywoływany po step() fizyki w tym samym kroku. Bez three.js i API przeglądarki.

import { flickEntry, flipEntry, tapEntry } from './table.js';

const EPS = 1e-9;              // tolerancja porównań zmiennoprzecinkowych, nie strojenie
const DIR_FIELD = { flip: 'flipDir', grab: 'grabDir' };
const BUTTONS = ['flip', 'grab'];

export function createTricks(table) {
  return {
    table,
    events: [],
    // boardFlip: obrót wokół osi poprzecznej (nos w górę, stopnie); wrap 1 = wokół tylnej stopy (impossible)
    pose: { boardRoll: 0, boardYaw: 0, boardFlip: 0, wrap: 0, grab: 0, grabId: null, lockYaw: 0, contact: null },
    active: null,                         // { entry, t, holdEnd }
    pending: { flip: null, grab: null },  // { t, dir0, air }
    grind: null,                          // poza grinda: { contact, lockYaw }
    manual: null,                         // { t, nose, named }
    slideV: 0,                            // prędkość wejścia w trwający powerslide
  };
}

// Skos → składowa pozioma (chwyt) albo pionowa (grind).
const horizontal = d => (d.includes('L') ? 'L' : d.includes('R') ? 'R' : d);
const vertical = d => (d.includes('U') ? 'U' : d.includes('D') ? 'D' : d);

function clearAirPose(pose) {
  pose.boardRoll = 0; pose.boardYaw = 0; pose.boardFlip = 0; pose.wrap = 0; pose.grab = 0; pose.grabId = null;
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

// Obrót deski: stałe tempo do lockUntil czasu triku, potem deska jest już w końcowym położeniu (stopy ją łapią).
function setFlipPose(T, a, stanceSign) {
  const tm = T.table.timing, e = a.entry;
  const k = Math.min(1, flipProgress(a) / tm.lockUntil + EPS);
  const done = k >= 1 - EPS;
  T.pose.boardRoll = (done ? e.roll : e.roll * k) * stanceSign + 0;   // + 0: bez −0
  T.pose.boardYaw = (done ? e.yaw : e.yaw * k) * stanceSign + 0;
  T.pose.boardFlip = e.wrap ? (done ? e.wrap : e.wrap * k) : done ? 0 : (e.pitch || 0) * Math.sin(Math.PI * k);
  T.pose.wrap = e.wrap && !done ? 1 : 0;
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

function startEntry(T, entry, r) {
  if (T.active || !entry) return false;                  // jeden trik naraz
  if (entry.type === 'grab' && r.airLeft < T.table.timing.grabMinAirLeft - EPS) return false;
  T.active = { entry, t: 0, holdEnd: null };
  clearAirPose(T.pose);
  if (entry.type === 'grab') T.pose.grabId = entry.id;
  T.events.push({ type: 'trickStart', id: entry.id });
  return true;
}

function tryStart(T, button, dir, r) {
  if (button === 'flip') return startEntry(T, flipEntry(T.table, dir, r.stanceSign), r);
  const d = horizontal(dir);
  return startEntry(T, T.table.air.find(e => e.button === button && e.dirs.includes(d)), r);
}

function nameGrind(T, e, input, r) {
  const { grind, sidePrefix } = T.table;
  // [rampy] stall na copingu rampy: nazwa ze slotu tabeli (lip), bez przedrostka strony
  if (e.lip) {
    const s = T.table.lip && T.table.lip[e.lip];
    if (!s) return;
    T.grind = { contact: s.contact, lockYaw: 0 };
    T.events.push({ type: 'grindNamed', id: s.id, name: s.name, kind: 'grind' });
    return;
  }
  // samo łapanie (bez przycisku): kierunek z drążka przód–tył w chwili wejścia, nie z dawnego wciśnięcia Grind
  const v = vertical(e.auto ? (e.dir || 'C') : input.grindDir);
  // odmiana z fizyki (kąt deski do krawędzi): kąt jest już w yaw ridera, poza nie dokłada obrotu
  const byId = e.variant ? Object.values(grind).find(g => g.id === e.variant) : null;
  let entry;
  if (byId) {
    T.grind = { contact: byId.contact, lockYaw: 0 };
    T.events.push({ type: 'grindNamed', id: byId.id, name: `${sidePrefix[e.side]} ${byId.name}`, kind: 'grind' });
    return;
  }
  if (v === 'U' || v === 'D') entry = grind[v];
  else if (v === 'L' || v === 'R') {
    const edgeRight = (e.side === 'toe') === (r.stanceSign * r.travelSign > 0);
    entry = (v === 'R') === edgeRight ? grind.toward : grind.C;
  } else entry = grind.C;
  T.grind = { contact: entry.contact, lockYaw: entry.lockYaw };
  T.events.push({ type: 'grindNamed', id: entry.id, name: `${sidePrefix[e.side]} ${entry.name}`.trim(), kind: 'grind' });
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

  // powerslide: trik zaliczony, gdy szuranie skończyło się jazdą (deska na osi albo wytracona prędkość),
  // nie na przeszkodzie, glebą ani zjazdem z krawędzi; ledwie zaczęte szuranie (slideMinT, slideMinSpeed) się nie liczy
  const ss = r.events.find(e => e.type === 'slideStart');
  if (ss) T.slideV = ss.speed;
  const se = r.events.find(e => e.type === 'slideEnd');
  if (se && T.table.slide && (se.reason === 'aligned' || se.reason === 'slow')
      && se.t >= tm.slideMinT - EPS && (T.slideV ?? 0) >= tm.slideMinSpeed - EPS) {
    T.events.push({ type: 'trickDone', id: T.table.slide.id, name: T.table.slide.name, kind: 'slide' });
  }

  // flip w przycisku skoku: kierunek przy puszczeniu startuje trik razem z wybiciem;
  // drugie stuknięcie skoku tuż po wybiciu to trik z tap (FS Shove-it)
  if (airborne && r.airPopped) {
    if (input.released.jump && r.events.some(e => e.type === 'pop')) startEntry(T, flickEntry(T.table, input.jumpDir, r.stanceSign), r);
    else if (input.pressed.jump && r.airT <= tm.tapWindow + EPS) startEntry(T, tapEntry(T.table), r);
  }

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
  r.trickSlow = r.trickLock;             // zwolnione tempo (core/timescale.js): tak długo, jak trik trwa
}
