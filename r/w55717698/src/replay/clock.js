// Zegar odtwarzania ujęć: trzy ujęcia po kolei (twarde cięcie), potem od początku. Czas nagrania płynie 1×,
// a w ujęciach z boku i od dołu zwalnia do SLOW.scale od wybicia do lądowania (łagodne wejście i wyjście).
// Czysta logika: czas nagrania = czas symulacji z rejestratora.

export const SHOTS = ['side', 'low', 'follow'];
export const SHOT_NAMES = { side: 'Z boku', low: 'Od dołu', follow: 'Za riderem' };
export const SLOW = { scale: 0.35, ramp: 0.18, shots: ['side', 'low'] };
export const LOW_RANGE = { pre: 0.8, post: 0.8, noFlight: 3.0 };

const smooth = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const hasFlight = m => Number.isFinite(m.t0) && Number.isFinite(m.landT) && m.landT > m.t0;

// Zakres czasu nagrania pokazywany w ujęciu: [a, b].
export function shotRange(m, shot) {
  const a = m.seg ? Math.max(m.segT0, m.seg.t0) : m.segT0, b = m.seg ? Math.min(m.segT1, m.seg.t1) : m.segT1;
  if (shot !== 'low') return [a, b];
  if (!hasFlight(m)) return [Math.max(a, b - LOW_RANGE.noFlight), b];
  return [Math.max(a, m.t0 - LOW_RANGE.pre), Math.min(b, m.landT + LOW_RANGE.post)];
}

// Prędkość odtwarzania (czas nagrania na sekundę rzeczywistą) w chwili t nagrania.
export function speedAt(m, shot, t) {
  if (!SLOW.shots.includes(shot) || !hasFlight(m)) return 1;
  const w = smooth((t - (m.t0 - SLOW.ramp)) / SLOW.ramp) * (1 - smooth((t - m.landT) / SLOW.ramp));
  return 1 - (1 - SLOW.scale) * w;
}

// Czas nagrania po dt sekund rzeczywistych od chwili t (całkowanie małymi krokami).
export function advance(m, shot, t, dt) {
  let left = Math.max(0, dt);
  while (left > 1e-9) {
    const h = Math.min(left, 1 / 240);
    t += speedAt(m, shot, t) * h;
    left -= h;
  }
  return t;
}

// Tabela ujęcia: czas rzeczywisty od początku ujęcia w równych odstępach czasu nagrania.
function table(m, shot, n = 96) {
  const [a, b] = shotRange(m, shot), real = new Float64Array(n + 1), step = (b - a) / n;
  for (let i = 0; i < n; i++) {
    let s = 0;
    const sub = 8;
    for (let k = 0; k < sub; k++) s += 1 / speedAt(m, shot, a + step * (i + (k + 0.5) / sub));
    real[i + 1] = real[i] + step * s / sub;
  }
  return { a, b, n, real, dur: real[n] };
}
const realAt = (T, t) => {
  const u = Math.min(T.n, Math.max(0, (t - T.a) / (T.b - T.a || 1) * T.n)), i = Math.min(T.n - 1, Math.floor(u));
  return T.real[i] + (T.real[i + 1] - T.real[i]) * (u - i);
};
const recAt = (T, real) => {
  const r = Math.min(T.dur, Math.max(0, real));
  let lo = 0, hi = T.n;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T.real[mid] <= r) lo = mid; else hi = mid; }
  const span = T.real[lo + 1] - T.real[lo];
  return T.a + (T.b - T.a) * (lo + (span > 0 ? (r - T.real[lo]) / span : 0)) / T.n;
};

export function shotDuration(m, shot) { return table(m, shot).dur; }

// Głowica odtwarzania momentu `m`.
export function createPlayhead(m) {
  const tabs = SHOTS.map(s => table(m, s));
  const total = tabs.reduce((s, T) => s + T.dur, 0);
  const ph = {
    m, shot: 0, t: tabs[0].a, playing: true, loops: 0, total,
    get name() { return SHOTS[ph.shot]; },
    // Krok o dt sekund rzeczywistych; zwraca true, gdy nastąpiło cięcie na kolejne ujęcie.
    step(dt) {
      if (!ph.playing || !(dt > 0)) return false;
      ph.t = advance(m, SHOTS[ph.shot], ph.t, dt);
      if (ph.t < tabs[ph.shot].b) return false;
      ph.shot++;
      if (ph.shot >= SHOTS.length) { ph.shot = 0; ph.loops++; }
      ph.t = tabs[ph.shot].a;
      return true;
    },
    // Początek ujęcia i (dir ±1: sąsiednie; z zawijaniem).
    cut(i) {
      ph.shot = ((i % SHOTS.length) + SHOTS.length) % SHOTS.length;
      ph.t = tabs[ph.shot].a;
    },
    // Położenie na pasku 0..1 (trzy ujęcia po kolei, szerokość według czasu trwania) i przewinięcie.
    position() {
      let before = 0;
      for (let i = 0; i < ph.shot; i++) before += tabs[i].dur;
      return total > 0 ? (before + realAt(tabs[ph.shot], ph.t)) / total : 0;
    },
    seek(frac) {
      let r = Math.min(1, Math.max(0, frac)) * total;
      for (let i = 0; i < tabs.length; i++) {
        if (r <= tabs[i].dur || i === tabs.length - 1) { ph.shot = i; ph.t = Math.min(tabs[i].b - 1e-6, recAt(tabs[i], r)); return; }
        r -= tabs[i].dur;
      }
    },
    range: i => [tabs[i].a, tabs[i].b],
    // Granice ujęć na pasku (0..1): [koniec 1., koniec 2.].
    marks() { return [tabs[0].dur / total, (tabs[0].dur + tabs[1].dur) / total]; },
  };
  return ph;
}
