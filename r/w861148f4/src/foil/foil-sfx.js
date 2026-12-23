// Dźwięk pump foila: syk wody zależny od prędkości, świst pompnięcia, plusk. Osobny mały głos WebAudio
// na kontekście modułu sfx (sfx.context()); głośność z ustawienia efektów. Bez kontekstu (przed gestem) cisza.
const NOISE_SECONDS = 1.5;

export function createFoilSfx(getContext, getVolume) {
  let ctx = null, noise = null, out = null, hiss = null;

  function ready() {
    const c = getContext ? getContext() : null;
    if (!c) return false;
    if (c === ctx) return true;
    ctx = c;
    const len = Math.floor(ctx.sampleRate * NOISE_SECONDS);
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let s = 22222;
    for (let i = 0; i < len; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; }
    out = ctx.createGain(); out.gain.value = 1; out.connect(ctx.destination);
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 1200; filter.Q.value = 0.6;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(out);
    src.start();
    hiss = { filter, gain };
    return true;
  }
  const vol = () => { const v = getVolume ? getVolume() : 1; return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0; };

  function burst(dur, level, type, f0, f1, q = 0.8) {
    const t = ctx.currentTime, src = ctx.createBufferSource(); src.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, t); g.gain.linearRampToValueAtTime(level * vol(), t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t, 0.1); src.stop(t + dur + 0.03);
  }

  return {
    // speed m/s albo 0 (pauza, brak foila): syk rośnie i jaśnieje z prędkością
    update(speed, cut = true) {
      if (!ready()) return;
      const v = Math.max(0, Number.isFinite(speed) ? speed : 0), t = ctx.currentTime;
      hiss.gain.gain.setTargetAtTime(vol() * (cut ? 0.11 : 0.03) * Math.min(1, v / 8), t, 0.08);
      hiss.filter.frequency.setTargetAtTime(700 + 260 * v, t, 0.08);
    },
    pump(q = 1) { if (ready()) burst(0.24, 0.10 + 0.16 * q, 'bandpass', 420, 2300); },
    splash(power = 1) {
      if (!ready()) return;
      burst(0.55 + 0.3 * power, 0.5 * power, 'lowpass', 3200, 500);
      const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
      g.gain.setValueAtTime(0.5 * power * vol(), t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.26);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.3);
    },
    silence() { if (ctx && hiss) hiss.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.03); },
  };
}
