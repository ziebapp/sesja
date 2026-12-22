// Skręt: kształt wychylenia, narastanie wejścia cyfrowego i limit prędkości kątowej. Czyste funkcje;
// wszystkie liczby strojenia pochodzą z P.steer (src/vehicles/params.js). Wspólne dla klawiatury, pada i dotyku.

const clamp1 = v => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);

// Kształt wychylenia: do deadZone zero, dalej sign·t^expo (t: reszta drogi drążka 0..1). Małe ruchy drążka dają
// mały skręt, pełne wychylenie pełny.
export function shapeSteer(x, S) {
  const v = clamp1(x), a = Math.abs(v);
  if (a <= S.deadZone) return 0;
  return Math.sign(v) * Math.pow((a - S.deadZone) / (1 - S.deadZone), S.expo);
}

const digital = v => v === 0 || v === 1 || v === -1;

// Polecenie skrętu w tym kroku. st: stan { steerCmd, steerIn } (rider). Wejście analogowe: shapeSteer od razu.
// Wejście cyfrowe (dwa kolejne odczyty z {−1, 0, 1}: klawisze, puszczony drążek) nie skacze: narasta liniowo
// przez keyRamp do ±1 i wraca do zera przez keyRelease.
export function stepSteerCmd(st, x, S, dt) {
  const v = clamp1(x);
  const wasDigital = digital(st.steerIn);
  st.steerIn = v;
  if (!(digital(v) && wasDigital)) { st.steerCmd = shapeSteer(v, S); return st.steerCmd; }
  const cur = st.steerCmd;
  // od zera w stronę wciśniętego klawisza rampa keyRamp; powrót do zera (także przed zmianą strony) keyRelease
  const away = v !== 0 && cur * v >= 0;
  const rate = dt / (away ? S.keyRamp : S.keyRelease);
  st.steerCmd = cur + Math.max(-rate, Math.min(rate, v - cur));
  return st.steerCmd;
}

// Największa prędkość kątowa skrętu (pełne wychylenie) przy prędkości v; sens: czułość z ustawień.
// Opis progów przy P.steer w params.js.
export function steerOmegaLimit(S, v, sens = 1) {
  if (!(v > 0)) return 0;
  const ride = Math.min(v / S.rMin, S.aLatMax / v);
  let w;
  if (v <= S.tightBelow) w = S.omegaMax;
  else if (v >= S.tightBelow + S.tightBlend) w = ride;
  else {
    const t = (v - S.tightBelow) / S.tightBlend, s = t * t * (3 - 2 * t);
    w = S.omegaMax + (ride - S.omegaMax) * s;
  }
  return w * Math.min(1, v / S.lowSpeed) * sens;
}

// Pochylenie goni polecenie: w skręt ze stałą leanTau, do środka z leanTauBack (pierwszy rząd, bez przerzutu).
export function stepLean(lean, cmd, S, dt) {
  const into = Math.abs(cmd) > Math.abs(lean) && cmd * lean >= 0;
  return lean + (cmd - lean) * (1 - Math.exp(-dt / (into ? S.leanTau : S.leanTauBack)));
}
