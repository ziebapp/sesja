// Efekty dźwiękowe: toczenie, grind, wybicie, lądowanie, gleba, stuk ławki. Kontekst audio powstaje
// w unlock() (pierwszy gest gracza); ten sam kontekst dostaje odtwarzacz muzyki (player.attach).
// Źródłem dźwięku są próbki z assets/dzwiek (samples.js), pobierane po odblokowaniu; dopóki którejś nie ma
// (wczytywanie, błąd), ten dźwięk gra synteza Web Audio z tego pliku. Losowość szumu z core/rng.
import { RIDE_CLASS, RideClass, EDGE_MATERIALS } from '../vehicles/params.js';
import { mulberry32, fnv1a } from '../core/rng.js';
import { SKATEBOARD_TRICKS } from '../tricks/table.js';
import { createSampleBank, TYRE_GAIN } from './samples.js';

const NOISE_SECONDS = 2;
const SMOOTH = 0.04;               // s, stała wygładzania głośności i filtrów pętli
const MAX_TICKS = 3;               // najwięcej stuków na jedną klatkę (po długiej klatce)
const SILENT_CAUSES = new Set(['outOfBounds', 'water']);   // powrót bezpieczeństwa, nie gleba
const FLIPS = new Set(SKATEBOARD_TRICKS.air.filter(t => t.type === 'flip').map(t => t.id));   // złapanie deski po obrocie

// Toczenie: pasmo szumu zależnie od klasy jazdy nawierzchni; stuk łączeń tylko na OSB. Czyste, testowalne.
export function rollVoice(speed, surface) {
  const v = Math.max(0, Number.isFinite(speed) ? Math.abs(speed) : 0);
  const rise = Math.min(1, v / 7);           // głośność rośnie z prędkością do ~vCap
  const voice = { freq: 300 + 90 * v, q: 1.2, level: 0.32 * rise, tick: 0, tickKind: null };
  // klasa jazdy, nie materiał z mapy: cały twardy grunt to gładki beton (sam szum, bez stuku łączeń)
  switch (RIDE_CLASS[surface]) {
    case RideClass.OSB:
      voice.freq = 200 + 60 * v; voice.q = 0.9; voice.level = 0.36 * rise;
      voice.tick = v / 1.25; voice.tickKind = 'thump'; break;
    case RideClass.CONCRETE:
      break;
    default:                                  // trawa, schody, woda: bez toczenia
      voice.level = 0; voice.tick = 0; voice.tickKind = null;
  }
  if (v < 0.05) { voice.level = 0; voice.tick = 0; }
  return voice;
}

// [rampy] Stalowa blacha rampy (synteza, gdy nie ma próbek): niższe, rezonujące pasmo i stuk łączeń arkuszy co 1,25 m.
export function metalVoice(voice, speed) {
  const v = Math.max(0, Number.isFinite(speed) ? Math.abs(speed) : 0);
  if (!(voice.level > 0)) return voice;
  return { freq: 140 + 35 * v, q: 2.6, level: Math.min(0.5, voice.level * 1.2), tick: v / 1.25, tickKind: 'thump' };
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

// samples: false wyłącza próbki; { base, fetchImpl } podmienia adres i pobieranie (testy).
export function createSfx(bus, getRider, { AudioContextClass, samples } = {}) {
  let ctx = null, master = null, noise = null;
  let bank = null;                          // próbki (samples.js); null do odblokowania i bez decodeAudioData
  let roll = null, grind = null;            // { src, filter, gain }
  let volume = 0.8;
  let grindMat = 0, grindKind = 'grind', tickPhase = 0, pushPrev = -1;
  let bike = false;                         // sprzęt z oponami (BMX): cichsze toczenie, bez trzasku ogona i szurnięcia butem
  const rand = mulberry32(fnv1a('sfx'));
  const shots = { pop: 0, land: 0, bail: 0, grind: 0, carry: 0, denied: 0, tick: 0, catch: 0, push: 0, kerb: 0, skid: 0 };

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
    // próbki: pobranie w tle, bez czekania; do tego czasu i po błędzie gra synteza
    if (samples !== false && typeof ctx.decodeAudioData === 'function') {
      bank = createSampleBank({ ctx, out: master, rand, ...(samples || {}) });
      bank.load().catch(() => {});
    }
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
  // Każde zdarzenie: najpierw próbka; gdy jej nie ma (zwraca false), synteza.
  // rower: bunny hop nie ma trzasku ogona o beton — słychać dopiero lądowanie
  on('pop', (e) => { if (bike) return; shots.pop++; if (bank && bank.pop(e.h)) return; burst(0.06, 0.55, 'highpass', 1500); hit(180, 0.1, 0.6); });
  on('land', (e) => { shots.land++; if (bank && bank.land(e.vy)) return; hit(90, 0.12, 0.85); burst(0.1, 0.35, 'lowpass', 1200); });
  on('bail', (e) => {
    if (SILENT_CAUSES.has(e.cause)) return;
    shots.bail++;
    if (bank) bank.skidEnd();
    if (bank && bank.bail()) return;
    hit(65, 0.22, 0.9);
    burst(0.4, 0.4, 'bandpass', 700, 0.8, true);
  });
  on('grindStart', (e) => {
    shots.grind++;
    grindMat = Number.isInteger(e.mat) ? e.mat : 0;
    grindKind = 'grind';
    if (bank && bank.kerb(1.5)) return;       // wejście trucków na krawędź: krótki stuk
    const g = GRIND[grindMat] || GRIND[0];
    burst(0.04, 0.35, 'bandpass', g.freq, 2);
  });
  // nazwany grind przychodzi po grindStart: boardslide to ślizg deską (inna pętla niż trucki)
  on('grindNamed', (e) => { grindKind = e.id === 'boardslide' ? 'slide' : 'grind'; });
  on('trickDone', (e) => { if (FLIPS.has(e.id) && bank && bank.catchBoard()) shots.catch++; });
  // zdarzenia, które fizyka może, ale nie musi nadawać: potknięcie o krawężnik, powerslide
  on('stumble', (e) => { if (bank && bank.kerb(e.speed)) shots.kerb++; });
  on('slideStart', (e) => { if (bank && bank.skidStart(e.speed)) shots.skid++; });
  on('slideEnd', () => { if (bank) bank.skidEnd(); });
  on('carryPickup', () => { shots.carry++; if (bank && bank.thud(0.5, 1.25)) return; hit(140, 0.09, 0.55); });
  on('carryPlace', () => { shots.carry++; if (bank && bank.thud(1, 1)) return; hit(140, 0.09, 0.55); });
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
    // Sprzęt (vehicles/ids.js): 'bmx' jedzie na oponach.
    setVehicle(id) { bike = id === 'bmx'; },
    // getRider() zwraca null w pauzie: wtedy cisza.
    update(dt) {
      if (!ctx) return;
      const r = getRider();
      const mode = r ? r.mode : null;
      const speed = r ? Math.abs(r.speed) : 0;
      let rv = null;
      if (mode === 'ground' || mode === 'manual') rv = rollVoice(speed, r.surface);
      if (rv && r.metal) rv = metalVoice(rv, speed);   // [rampy]
      if (rv && bike) { rv.level *= TYRE_GAIN; rv.tick = 0; }
      levels.roll = rv ? rv.level : 0;
      const gv = mode === 'grind' ? grindVoice(speed, grindMat) : null;
      levels.grind = gv ? gv.level : 0;
      // pętle z próbek, gdy są wczytane; wtedy szum syntezy tej pętli milczy
      const sampled = bank ? bank.update(r ? { mode, speed, surface: r.surface, metal: !!r.metal, mat: grindMat, kind: grindKind, tyre: bike } : null) : null;
      setLoop(roll, sampled && sampled.roll ? 0 : levels.roll, rv && rv.level > 0 ? rv.freq : 0, rv ? rv.q : 0);
      setLoop(grind, sampled && sampled.grind ? 0 : levels.grind, gv ? gv.freq : 0, gv ? gv.q : 0);
      // początek pchnięcia: faza odepchnięcia startuje od zera (szurnięcie butem); synteza tego nie miała
      const phase = r && mode === 'ground' && Number.isFinite(r.pushPhase) ? r.pushPhase : -1;
      if (!bike && phase >= 0 && (pushPrev < 0 || phase < pushPrev) && live() && bank && bank.push()) shots.push++;
      pushPrev = phase;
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
      if (bank) bank.silence();
    },
    // Do podglądu (?debug): stan kontekstu, węzły i licznik odpalonych efektów.
    debug: () => ({
      state: ctx ? ctx.state : 'none', volume, bike, levels: { ...levels }, shots: { ...shots },
      rollGain: roll ? roll.gain.gain.value : 0, grindGain: grind ? grind.gain.gain.value : 0,
      masterGain: master ? master.gain.value : 0,
      samples: bank ? bank.debug() : null,
    }),
    context: () => ctx,
  };
}
