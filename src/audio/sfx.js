// Efekty dźwiękowe generowane w Web Audio, bez plików: toczenie, grind, wybicie,
// lądowanie, gleba, stuk ławki. Kontekst audio powstaje w unlock() (pierwszy gest gracza);
// ten sam kontekst dostaje odtwarzacz muzyki (player.attach). Losowość szumu z core/rng.
import { Surface, EDGE_MATERIALS } from '../vehicles/params.js';
import { mulberry32, fnv1a } from '../core/rng.js';

const NOISE_SECONDS = 2;
const SMOOTH = 0.04;               // s, stała wygładzania głośności i filtrów pętli
const MAX_TICKS = 3;               // najwięcej stuków na jedną klatkę (po długiej klatce)
const SILENT_CAUSES = new Set(['outOfBounds', 'water']);   // powrót bezpieczeństwa, nie gleba

// Toczenie: pasmo szumu i stuk łączeń zależnie od nawierzchni. Czyste, testowalne.
export function rollVoice(speed, surface) {
  const v = Math.max(0, Number.isFinite(speed) ? Math.abs(speed) : 0);
  const rise = Math.min(1, v / 7);           // głośność rośnie z prędkością do ~vCap
  const voice = { freq: 300 + 90 * v, q: 1.2, level: 0.32 * rise, tick: 0, tickKind: null };
  switch (surface) {
    case Surface.SLABS:
    case Surface.PAVERS:
      voice.tick = v / 0.2; voice.tickKind = 'clack'; break;
    case Surface.SETT:
    case Surface.COBBLES:
      voice.freq = 0.55 * (300 + 90 * v); voice.level = 0.5 * rise; break;
    case Surface.OSB:
      voice.freq = 200 + 60 * v; voice.q = 0.9; voice.level = 0.36 * rise;
      voice.tick = v / 1.25; voice.tickKind = 'thump'; break;
    case Surface.ASPHALT:
    case Surface.YARD:
      break;
    default:                                  // trawa, schody, woda: bez toczenia
      voice.level = 0; voice.tick = 0; voice.tickKind = null;
  }
  if (v < 0.05) { voice.level = 0; voice.tick = 0; }
  return voice;
}

// Grind: stal ostro (2,5 kHz, dobroć 8), granit i beton 900 Hz, drewno 500 Hz.
const GRIND = [
  { freq: 2500, q: 8 },     // steel
  { freq: 900, q: 3 },      // granite
  { freq: 500, q: 3 },      // wood
  { freq: 900, q: 3 },      // concrete
];
export function grindVoice(speed, mat) {
  const v = Math.max(0, Number.isFinite(speed) ? Math.abs(speed) : 0);
  const g = GRIND[mat] || GRIND[EDGE_MATERIALS.indexOf('concrete')];
  return { freq: g.freq, q: g.q, level: 0.45 * Math.min(1, 0.25 + v / 6) };
}

// Czy to zdarzenie może uruchomić dźwięk: bez aktywacji użytkownika (Escape, klawisz z modyfikatorem)
// przeglądarka i tak nie wystartuje kontekstu, tylko wypisze ostrzeżenie. Brak API: próbujemy.
export function gestureUnlocksAudio(nav) {
  const ua = nav && nav.userActivation;
  return !ua || !!ua.isActive;
}

export function createSfx(bus, getRider, { AudioContextClass } = {}) {
  let ctx = null, master = null, noise = null;
  let roll = null, grind = null;            // { src, filter, gain }
  let volume = 0.8;
  let grindMat = 0, tickPhase = 0;
  const rand = mulberry32(fnv1a('sfx'));
  const shots = { pop: 0, land: 0, bail: 0, grind: 0, carry: 0, denied: 0, tick: 0 };

  const live = () => !!ctx && ctx.state === 'running';

  function loopVoice(offset) {
    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start(0, offset);
    return { src, filter, gain };
  }

  function build() {
    const AC = AudioContextClass || globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * NOISE_SECONDS), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
    roll = loopVoice(0);
    grind = loopVoice(NOISE_SECONDS / 2);
    // iOS: przerwanie (telefon, Siri) zostawia stan „interrupted”; wznowienie przy powrocie
    ctx.onstatechange = () => { if (ctx.state === 'interrupted') ctx.resume().catch(() => {}); };
    return true;
  }

  // Uderzenie: sinus z opadającą wysokością i wykładniczym wygaszeniem.
  function hit(freq, dur, level) {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(freq * 1.5, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + Math.min(0.03, dur / 3));
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // Krótki szum przez filtr z wygaszeniem; scrape: liniowe wygaszenie (szuranie).
  function burst(dur, level, type, freq, q = 1, scrape = false) {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    if (scrape) g.gain.linearRampToValueAtTime(0, t + dur);
    else g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t, rand() * (NOISE_SECONDS - 0.5));
    src.stop(t + dur + 0.02);
  }

  function tick(kind, level) {
    shots.tick++;
    if (kind === 'thump') { hit(70, 0.07, 0.9 * level); burst(0.05, 0.6 * level, 'lowpass', 400); }
    else burst(0.018, 0.9 * level, 'highpass', 1800);
  }

  const on = (type, fn) => bus.on(type, (e) => { if (live()) fn(e || {}); });
  on('pop', () => { shots.pop++; burst(0.06, 0.55, 'highpass', 1500); hit(180, 0.1, 0.6); });
  on('land', () => { shots.land++; hit(90, 0.12, 0.85); burst(0.1, 0.35, 'lowpass', 1200); });
  on('bail', (e) => {
    if (SILENT_CAUSES.has(e.cause)) return;
    shots.bail++;
    hit(65, 0.22, 0.9);
    burst(0.4, 0.4, 'bandpass', 700, 0.8, true);
  });
  on('grindStart', (e) => {
    shots.grind++;
    grindMat = Number.isInteger(e.mat) ? e.mat : 0;
    const g = GRIND[grindMat] || GRIND[0];
    burst(0.04, 0.35, 'bandpass', g.freq, 2);
  });
  on('carryPickup', () => { shots.carry++; hit(140, 0.09, 0.55); });
  on('carryPlace', () => { shots.carry++; hit(140, 0.09, 0.55); });
  on('carryDenied', () => { shots.denied++; hit(90, 0.04, 0.2); });

  function setLoop(voice, level, freq, q) {
    const t = ctx.currentTime;
    voice.gain.gain.setTargetAtTime(level, t, SMOOTH);
    if (freq) voice.filter.frequency.setTargetAtTime(freq, t, SMOOTH);
    if (q) voice.filter.Q.setTargetAtTime(q, t, SMOOTH);
  }

  const levels = { roll: 0, grind: 0 };   // ostatnie wartości docelowe (do podglądu)

  return {
    // Woła się z obsługi gestu (pointerup, keydown) i przy powrocie karty: tworzy albo wznawia kontekst.
    unlock() {
      if (!ctx && !build()) return null;
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      return ctx;
    },
    setVolume(v) {
      volume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
      if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
    },
    // getRider() zwraca null w pauzie: wtedy cisza.
    update(dt) {
      if (!ctx) return;
      const r = getRider();
      const mode = r ? r.mode : null;
      const speed = r ? Math.abs(r.speed) : 0;
      let rv = null;
      if (mode === 'ground' || mode === 'manual') rv = rollVoice(speed, r.surface);
      levels.roll = rv ? rv.level : 0;
      setLoop(roll, levels.roll, rv && rv.level > 0 ? rv.freq : 0, rv ? rv.q : 0);
      const gv = mode === 'grind' ? grindVoice(speed, grindMat) : null;
      levels.grind = gv ? gv.level : 0;
      setLoop(grind, levels.grind, gv ? gv.freq : 0, gv ? gv.q : 0);
      if (rv && rv.tick > 0 && live()) {
        tickPhase += rv.tick * Math.max(0, dt);
        let n = 0;
        while (tickPhase >= 1) { tickPhase -= 1; if (n++ < MAX_TICKS) tick(rv.tickKind, rv.level); }
      } else tickPhase = 0;
    },
    // Karta w tle: requestAnimationFrame staje, więc update nie ściszy pętli — toczenie i grind do zera od razu.
    silence() {
      if (!ctx) return;
      levels.roll = 0; levels.grind = 0;
      setLoop(roll, 0, 0, 0);
      setLoop(grind, 0, 0, 0);
      tickPhase = 0;
    },
    // Do podglądu (?debug): stan kontekstu, węzły i licznik odpalonych efektów.
    debug: () => ({
      state: ctx ? ctx.state : 'none', volume, levels: { ...levels }, shots: { ...shots },
      rollGain: roll ? roll.gain.gain.value : 0, grindGain: grind ? grind.gain.gain.value : 0,
      masterGain: master ? master.gain.value : 0,
    }),
    context: () => ctx,
  };
}
