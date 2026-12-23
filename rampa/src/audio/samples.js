// Próbki dźwięku (assets/dzwiek/*.m4a, manifest.json): toczenie, grind, wybicie, lądowanie, gleba.
// Wczytywane i dekodowane dopiero po odblokowaniu dźwięku (pierwszy gest), gra na nie nie czeka.
// Dopóki próbki danego dźwięku nie ma (jeszcze się wczytuje, 404, błąd dekodowania), metody zwracają
// false i sfx.js gra dotychczasową syntezę. Krzywe głośności i wysokości są czyste i testowane osobno.
import { Surface, RIDE_CLASS, RideClass, EDGE_MATERIALS } from '../vehicles/params.js';
import { mulberry32, fnv1a } from '../core/rng.js';

export const ASSET_BASE = new URL('../../assets/dzwiek/', import.meta.url);
export const MAX_VOICES = 8;         // najwięcej uderzeń naraz; dziewiąte zabiera głos najstarszemu
export const HEAVY_LANDING = 4.2;    // m/s w dół: od tej prędkości ciężka próbka lądowania (zeskok z ok. 0,9 m)
const V_REF = 7;                     // m/s, prędkość odniesienia krzywych (≈ vCap)
const SMOOTH = 0.04;                 // s, wygładzanie pętli
const FADE_IN = 0.03, FADE_OUT = 0.08;
const PITCH_SPREAD = 0.06;           // ±6 % wysokości uderzeń
const LOG_MAX = 300;
export const TYRE_GAIN = 0.45;       // opona roweru na gładkiej pętli toczenia: ciszej niż kółka deski

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const abs = v => (Number.isFinite(v) ? Math.abs(v) : 0);

// Zwolnione tempo: pętle lekko w dół (skala 0,5 → 0,875), nigdy w górę.
export const slowRate = (timeScale = 1) => 1 - 0.25 * (1 - clamp(Number.isFinite(timeScale) ? timeScale : 1, 0, 1));

// Toczenie: wysokość 0,75–1,5 i głośność z prędkością; przy wolnej jeździe lekki filtr dolnoprzepustowy.
export function rollParams(speed, timeScale = 1) {
  const v = abs(speed), n = clamp(v / V_REF, 0, 1);
  return {
    rate: (0.75 + 0.75 * n) * slowRate(timeScale),
    gain: v < 0.05 ? 0 : Math.pow(n, 0.6),
    cutoff: 1800 + 14200 * clamp(v / 3.5, 0, 1),
  };
}

// Udział szorstkiej pętli wg materiału z mapy pod kołami (jazda dalej liczy wszystko jak gładki beton).
// null: po tym się nie toczy (trawa, schody, woda).
const ROUGH = { [Surface.ASPHALT]: 0, [Surface.SLABS]: 0.15, [Surface.YARD]: 0.25, [Surface.PAVERS]: 0.4,
  [Surface.SETT]: 0.7, [Surface.COBBLES]: 1, [Surface.OSB]: 0.5 };
export function roughMix(surface) {
  const cls = RIDE_CLASS[surface];
  if (cls !== RideClass.CONCRETE && cls !== RideClass.OSB) return null;
  return ROUGH[surface] ?? 0;
}
// [rampy] Stalowa rampa (rider.metal): te same pętle toczenia, ale prawie sama szorstka, odtwarzana wolniej
// (niżej) i przycięta filtrem — głuchy, pusty łoskot blachy zamiast szumu betonu.
export const METAL_ROLL = { mix: 0.9, rate: 0.62, cutoff: 2400, gain: 1.25 };
export function metalRoll(p) {
  return { rate: p.rate * METAL_ROLL.rate, gain: Math.min(1, p.gain * METAL_ROLL.gain), cutoff: Math.min(p.cutoff, METAL_ROLL.cutoff) };
}
// Przenikanie o równej mocy między gładką a szorstką pętlą.
export const crossfade = mix => ({ smooth: Math.cos(clamp(mix, 0, 1) * Math.PI / 2), rough: Math.sin(clamp(mix, 0, 1) * Math.PI / 2) });

// Pętla grinda: ślizg deską (boardslide) i drewniana krawędź → drewno; stal → stal; granit i beton → kamień.
export function grindLoop(mat, kind = 'grind') {
  if (kind === 'slide') return 'slide_wood';
  const name = EDGE_MATERIALS[mat];
  if (name === 'steel') return 'grind_steel';
  if (name === 'wood') return 'slide_wood';
  return 'grind_stone';
}
export function grindParams(speed, timeScale = 1) {
  const v = abs(speed);
  return { rate: (0.85 + 0.45 * clamp(v / V_REF, 0, 1)) * slowRate(timeScale), gain: Math.min(1, 0.3 + v / 6) };
}

// Wybicie: głośność z wysokością ollie (0,12–0,5 m).
export const popGain = h => clamp(0.45 + 0.55 * abs(h) / 0.5, 0.45, 1);
// Lądowanie: głośność z prędkością uderzenia; powyżej progu ciężka próbka.
export function landShot(vy) {
  const v = abs(vy);
  return { name: v >= HEAVY_LANDING ? 'land_heavy' : 'land_light', gain: clamp(0.35 + 0.65 * v / 6, 0.35, 1) };
}
export const kerbGain = speed => clamp(0.4 + 0.6 * abs(speed) / 4, 0.4, 1);
// Inni gracze: 1/(1 + d/6), cisza powyżej 45 m.
export const distanceGain = d => (!(d >= 0) || d > 45 ? 0 : 1 / (1 + d / 6));
// Wariant inny niż poprzedni (przy dwóch: na zmianę), z losowym startem.
export function pickVariant(count, last, rand) {
  if (count <= 1) return 0;
  const i = Math.min(count - 1, Math.floor(rand() * count));
  return i === last ? (i + 1) % count : i;
}
// Cisza na początku zdekodowanej próbki (dekoder AAC bywa, że zostawia rozbieg): gdzie zaczyna się dźwięk.
export function leadIn(data, rate, threshold = 0.02) {
  const n = Math.min(data.length, Math.round(rate * 0.1));
  for (let i = 0; i < n; i++) if (Math.abs(data[i]) >= threshold) return Math.max(0, i / rate - 0.001);
  return 0;
}

const VARIANTS = { pop: ['pop_1', 'pop_2'] };

export function createSampleBank({ ctx, out, base = ASSET_BASE, fetchImpl, rand = mulberry32(fnv1a('samples')) } = {}) {
  const sounds = new Map();          // nazwa → { buffer, gain, kind, loopStart, loopEnd, lead }
  const failed = [];
  const voices = [];                 // uderzenia: { src, g, name, t0, end }
  const log = [];
  const last = {};                   // ostatni wariant na grupę
  let state = 'idle';                // idle | loading | ready | failed
  let roll = null;                   // { smooth, rough, filter, gain } po wczytaniu obu pętli
  let grind = null;                  // { name, src, level, env }
  let skid = null;
  let rollOn = false;
  const view = { roll: { gain: 0, rate: 1, mix: 0, cutoff: 0 }, grind: { name: null, gain: 0, rate: 1 } };

  const note = (ev, name, extra) => {
    log.push({ t: +ctx.currentTime.toFixed(3), ev, name, ...extra });
    if (log.length > LOG_MAX) log.shift();
  };
  const has = name => sounds.has(name);

  function decode(bytes) {
    return new Promise((res, rej) => {
      const p = ctx.decodeAudioData(bytes, res, rej);     // starsze Safari: tylko wywołania zwrotne
      if (p && typeof p.then === 'function') p.then(res, rej);
    });
  }
  async function loadOne(name, entry) {
    const res = await fetchImpl(new URL(entry.file, base));
    if (!res.ok) throw new Error(`${entry.file}: ${res.status}`);
    const buffer = await decode(await res.arrayBuffer());
    const s = { buffer, kind: entry.kind, gain: Number.isFinite(entry.gain) ? entry.gain : 1, lead: 0 };
    if (entry.kind === 'loop') {
      // punkty pętli z manifestu, przycięte do faktycznej długości po dekodowaniu
      s.loopStart = clamp(entry.loopStart || 0, 0, buffer.duration);
      s.loopEnd = clamp(entry.loopEnd || buffer.duration, s.loopStart, buffer.duration);
    } else if (typeof buffer.getChannelData === 'function') {
      s.lead = leadIn(buffer.getChannelData(0), buffer.sampleRate);
    }
    sounds.set(name, s);
  }

  function loopSource(name, offset = 0) {
    const s = sounds.get(name);
    const src = ctx.createBufferSource();
    src.buffer = s.buffer; src.loop = true; src.loopStart = s.loopStart; src.loopEnd = s.loopEnd;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(g);
    src.start(0, s.loopStart + offset * (s.loopEnd - s.loopStart));
    return { src, g, base: s.gain };
  }
  function buildRoll() {
    const names = ['roll_smooth', 'roll_rough'].filter(has);
    if (!names.length) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 16000; filter.Q.value = 0.5;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    filter.connect(gain).connect(out);
    roll = { filter, gain, smooth: null, rough: null };
    for (const n of names) {
      const v = loopSource(n, rand());
      v.g.connect(filter);
      roll[n === 'roll_smooth' ? 'smooth' : 'rough'] = v;
    }
  }

  function stopGrind() {
    if (!grind) return;
    const t = ctx.currentTime;
    grind.env.gain.cancelScheduledValues(t);
    grind.env.gain.setValueAtTime(grind.env.gain.value, t);
    grind.env.gain.linearRampToValueAtTime(0, t + FADE_OUT);
    grind.src.stop(t + FADE_OUT + 0.02);
    note('loopStop', grind.name);
    grind = null;
    view.grind = { name: null, gain: 0, rate: 1 };
  }
  function startGrind(name) {
    const v = loopSource(name, rand());
    const env = ctx.createGain();
    const t = ctx.currentTime;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + FADE_IN);
    v.g.connect(env).connect(out);
    grind = { name, src: v.src, level: v.g, env, base: v.base };
    note('loopStart', name);
  }

  function prune(t) {
    for (let i = voices.length - 1; i >= 0; i--) if (voices[i].end <= t) voices.splice(i, 1);
  }
  function release(v, fade) {
    const t = ctx.currentTime;
    v.g.gain.setTargetAtTime(0, t, fade / 3);
    v.src.stop(t + fade + 0.02);
    v.end = t;
  }
  // Uderzenie: wysokość ±6 %, głośność = bazowa z manifestu × gain. Zwraca głos albo null, gdy próbki nie ma.
  function play(name, { gain = 1, rate = 1, vary = true } = {}) {
    const s = sounds.get(name);
    if (!s || s.kind !== 'shot') return null;
    const t = ctx.currentTime;
    prune(t);
    while (voices.length >= MAX_VOICES) {
      const old = voices.shift();
      release(old, 0.015);
      note('steal', old.name);
    }
    const r = rate * (vary ? 1 + (rand() * 2 - 1) * PITCH_SPREAD : 1);
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    src.playbackRate.value = r;
    const g = ctx.createGain();
    g.gain.value = s.gain * gain;
    src.connect(g).connect(out);
    src.start(t, s.lead);
    const v = { src, g, name, t0: t, end: t + (s.buffer.duration - s.lead) / r };
    voices.push(v);
    note('shot', name, { gain: +(s.gain * gain).toFixed(3), rate: +r.toFixed(3) });
    return v;
  }
  function variant(group) {
    const names = VARIANTS[group].filter(has);
    if (!names.length) return null;
    last[group] = pickVariant(names.length, last[group], rand);
    return names[last[group]];
  }

  return {
    has,
    state: () => state,
    // Pobranie manifestu i wszystkich próbek; każda osobno, błąd jednej nie zabiera pozostałych.
    async load() {
      if (state !== 'idle') return state;
      state = 'loading';
      try {
        fetchImpl = fetchImpl || globalThis.fetch.bind(globalThis);
        const res = await fetchImpl(new URL('manifest.json', base));
        if (!res.ok) throw new Error(`manifest.json: ${res.status}`);
        const manifest = await res.json();
        await Promise.all(Object.entries(manifest.sounds || {}).map(([name, entry]) =>
          loadOne(name, entry).catch((err) => { failed.push(`${name}: ${err && err.message || err}`); })));
        buildRoll();
        state = sounds.size ? 'ready' : 'failed';
      } catch (err) {
        failed.push(String(err && err.message || err));
        state = 'failed';
      }
      note('loaded', state, { count: sounds.size });
      return state;
    },
    // Pętle co klatkę. Zwraca, które z nich grają próbki (resztę gra synteza w sfx.js).
    // s: { mode, speed, surface, mat, kind, timeScale, tyre } albo null (pauza). tyre: opona roweru — sama gładka
    // pętla, ciszej (TYRE_GAIN), bez szorstkiej domieszki.
    update(s) {
      const handled = { roll: !!roll, grind: false };
      const t = ctx.currentTime;
      const mode = s ? s.mode : null;
      if (roll) {
        const tyre = !!(s && s.tyre);
        let mix = mode === 'ground' || mode === 'manual' ? roughMix(s.surface) : null;
        const metal = !!(s && s.metal) && mix !== null;       // [rampy] blacha rampy
        if (tyre && mix !== null && roll.smooth && !metal) mix = 0;
        if (metal) mix = METAL_ROLL.mix;
        let p = rollParams(mix === null ? 0 : s.speed, s ? s.timeScale : 1);
        if (metal) p = metalRoll(p);
        const level = mix === null ? 0 : p.gain * (tyre ? TYRE_GAIN : 1);
        let x = crossfade(mix || 0);
        if (!roll.rough) x = { smooth: 1, rough: 0 };
        if (!roll.smooth) x = { smooth: 0, rough: 1 };
        roll.gain.gain.setTargetAtTime(level, t, SMOOTH);
        for (const key of ['smooth', 'rough']) {
          const v = roll[key];
          if (!v) continue;
          v.g.gain.setTargetAtTime(v.base * x[key], t, SMOOTH);
          if (level > 0) v.src.playbackRate.setTargetAtTime(p.rate, t, SMOOTH);
        }
        if (level > 0) roll.filter.frequency.setTargetAtTime(p.cutoff, t, SMOOTH);
        if (level > 0 !== rollOn) { rollOn = level > 0; note(rollOn ? 'rollOn' : 'rollOff', 'roll'); }
        view.roll = { gain: level, rate: p.rate, mix: mix || 0, cutoff: p.cutoff, tyre };
      }
      const want = mode === 'grind' ? grindLoop(s.mat, s.kind) : null;
      const name = want && has(want) ? want : want && has('grind_stone') ? 'grind_stone' : null;
      if (grind && grind.name !== name) stopGrind();
      if (name) {
        if (!grind) startGrind(name);
        const p = grindParams(s.speed, s.timeScale);
        grind.level.gain.setTargetAtTime(grind.base * p.gain, t, SMOOTH);
        grind.src.playbackRate.setTargetAtTime(p.rate, t, SMOOTH);
        view.grind = { name, gain: p.gain, rate: p.rate };
        handled.grind = true;
      }
      return handled;
    },
    // Karta w tle: pętle do zera od razu (update nie jest wołane).
    silence() {
      if (roll) {
        roll.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
        if (rollOn) { rollOn = false; note('rollOff', 'roll'); }
        view.roll.gain = 0;
      }
      stopGrind();
      if (skid) { release(skid, FADE_OUT); skid = null; }
    },
    play,
    pop(h) { const n = variant('pop'); return !!(n && play(n, { gain: popGain(h) })); },
    land(vy) { const s = landShot(vy); const n = has(s.name) ? s.name : has('land_light') ? 'land_light' : null; return !!(n && play(n, { gain: s.gain })); },
    catchBoard() { return !!play('catch'); },
    push() { return !!play('push', { gain: 0.8 + 0.2 * rand() }); },
    kerb(speed) { return !!play('kerb', { gain: kerbGain(speed) }); },
    bail() { return !!play('bail'); },
    thud(gain = 1, rate = 1) { return !!play('thud', { gain, rate }); },
    skidStart(speed) {
      if (skid) release(skid, 0.02);
      skid = play('skid', { gain: clamp(0.4 + 0.6 * abs(speed) / V_REF, 0.4, 1) });
      return !!skid;
    },
    skidEnd() {
      if (!skid) return false;
      if (skid.end > ctx.currentTime) { release(skid, FADE_OUT); note('shotStop', 'skid'); }
      skid = null;
      return true;
    },
    debug: () => ({
      state, loaded: [...sounds.keys()], failed: failed.slice(), voices: voices.filter(v => v.end > ctx.currentTime).length,
      durations: Object.fromEntries([...sounds].map(([n, s]) => [n, +s.buffer.duration.toFixed(3)])),
      leads: Object.fromEntries([...sounds].filter(([, s]) => s.kind === 'shot').map(([n, s]) => [n, +s.lead.toFixed(4)])),
      roll: { ...view.roll }, grind: { ...view.grind }, log: log.slice(),
    }),
  };
}
