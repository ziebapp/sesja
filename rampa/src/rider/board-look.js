// Wygląd deski: grafika na spodzie blatu (tekstura z assets/deski/), kolor kółek i trucków.
// Deska zostaje jedną siatką i jednym wywołaniem rysowania: części rozróżnia atrybut aPart
// (1 = spód blatu, 2 = kółka, 3 = trucki), a materiał dostaje trzy kolory i jedną teksturę.
// Tekstury wczytują się po starcie; do tego czasu — i gdy pliku nie ma — spód blatu to barwiona sklejka z kodu.
// Te same grafiki u kilku riderów to jedna tekstura (biblioteka liczy użycia i zwalnia nieużywane).
import * as THREE from 'three';
import { cleanSetup, deckFile, WHEELS, TRUCKS, DEFAULT_SETUP } from './decks.js';

export const PART = Object.freeze({ other: 0, deck: 1, wheel: 2, truck: 3 });

// Katalog grafik względem tego modułu: działa także, gdy gra leży w podfolderze.
const DECK_BASE = new URL('../../assets/deski/', import.meta.url).href;

// Jakość grafik: połowa wymiaru na najniższym poziomie, anizotropia według poziomu i karty.
const quality = { half: false, anisotropy: 4 };
const ANISO = { low: 2, medium: 4, high: 8 };
export function setDeckQuality(level, maxAnisotropy = 1) {
  quality.half = level === 'low';
  quality.anisotropy = Math.max(1, Math.min(ANISO[level] || ANISO.high, maxAnisotropy || 1));
  return { ...quality };
}
export const deckQuality = () => ({ ...quality });

function defaultLoad(url, ok, fail) {
  new THREE.TextureLoader().load(url, ok, undefined, fail);
}

// Biblioteka tekstur desek. load(url, ok(tekstura), fail()) można podstawić (testy).
// acquire(id, half) → obietnica tekstury albo null (deska bez grafiki, brak pliku); release(id, half) oddaje użycie.
export function createDeckLibrary({ load = defaultLoad, base = DECK_BASE } = {}) {
  const cache = new Map();                       // plik → { promise, tex, refs }
  return {
    acquire(id, half = quality.half) {
      const file = deckFile(id, half);
      if (!file) return Promise.resolve(null);
      let e = cache.get(file);
      if (!e) {
        e = { refs: 1, tex: null, promise: null };          // użycie liczone przed wczytaniem (wczytanie może skończyć się od razu)
        const entry = e;
        cache.set(file, e);
        e.promise = new Promise((resolve) => {
          let done = false;
          const fail = () => { if (done) return; done = true; if (cache.get(file) === entry) cache.delete(file); resolve(null); };
          try {
            load(base + file, (tex) => {
              if (done) return;
              done = true;
              tex.colorSpace = THREE.SRGBColorSpace;
              tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
              tex.generateMipmaps = true;
              tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
              tex.anisotropy = quality.anisotropy;
              tex.needsUpdate = true;
              entry.tex = tex;
              if (entry.refs <= 0) { tex.dispose(); if (cache.get(file) === entry) cache.delete(file); resolve(null); return; }
              resolve(tex);
            }, fail);
          } catch { fail(); }
        });
        return e.promise;
      }
      e.refs++;
      return e.promise;
    },
    release(id, half = quality.half) {
      const file = deckFile(id, half);
      const e = file && cache.get(file);
      if (!e) return;
      e.refs--;
      if (e.refs <= 0 && e.tex) { e.tex.dispose(); cache.delete(file); }
    },
    size: () => cache.size,
    refs(id, half = quality.half) { const e = cache.get(deckFile(id, half)); return e ? e.refs : 0; },
  };
}
export const deckLibrary = createDeckLibrary();

const lin = hex => new THREE.Color(hex);

// Dodatek do materiału deski (rider.js, fabricMaterial): uniformy i fragment shadera.
// setSetup(sprzęt) ustawia kolory od razu, a grafikę po wczytaniu; zwraca obietnicę → true, gdy grafika jest na desce.
export function createBoardLook({ library = deckLibrary } = {}) {
  const uniforms = {
    uDeckMap: { value: null }, uDeckOn: { value: 0 },
    uWheel: { value: lin(WHEELS[0].hex) }, uTruck: { value: lin(TRUCKS[0].hex) }, uMarble: { value: 0 },
  };
  let held = null, serial = 0;                  // held: { id, half } tekstury trzymanej w bibliotece
  const drop = () => { if (held) { library.release(held.id, held.half); held = null; } };
  const api = {
    key: 'board',
    uniforms,
    setup: { ...DEFAULT_SETUP },
    ready: Promise.resolve(false),
    patch(shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aPart;\nvarying float vPart;\nvarying vec2 vDeckUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart;\nvDeckUv = uv;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uDeckMap;
          uniform float uDeckOn;
          uniform vec3 uWheel;
          uniform vec3 uTruck;
          uniform float uMarble;
          varying float vPart;
          varying vec2 vDeckUv;`)
        .replace('// sesja-fabric-end', `
          if (vPart > 2.5) {
            vec3 tc = uTruck;
            if (uMarble > 0.5) {                                             // marmurek: jasne żyłki na ciemnym fiolecie
              float m = fabNoise(vRest * 95.0 + 4.0 * fabNoise(vRest * 31.0));
              tc = mix(uTruck * 0.3, uTruck * 1.6 + 0.1, smoothstep(0.32, 0.7, m));
            }
            diffuseColor.rgb *= tc;
          } else if (vPart > 1.5) {
            diffuseColor.rgb *= uWheel;
          } else if (vPart > 0.5 && uDeckOn > 0.5) {
            diffuseColor.rgb = texture2D(uDeckMap, vDeckUv).rgb;
          }`);
    },
    setSetup(value) {
      const s = cleanSetup(value);
      const deckChanged = !held || held.id !== s.deck;
      api.setup = s;
      uniforms.uWheel.value.set(WHEELS[s.wheels].hex);
      uniforms.uTruck.value.set(TRUCKS[s.trucks].hex);
      uniforms.uMarble.value = TRUCKS[s.trucks].marble ? 1 : 0;
      if (!deckChanged) return api.ready;
      const my = ++serial, half = quality.half;
      const before = held;
      held = { id: s.deck, half };
      api.ready = library.acquire(s.deck, half).then((tex) => {
        if (before) library.release(before.id, before.half);     // poprzednia grafika zostaje na desce, aż nowa się wczyta
        if (my !== serial) return false;                         // w międzyczasie wybrano inną deskę
        uniforms.uDeckMap.value = tex;
        uniforms.uDeckOn.value = tex ? 1 : 0;
        return !!tex;
      });
      return api.ready;
    },
    dispose() {
      serial++;
      drop();
      uniforms.uDeckMap.value = null;
      uniforms.uDeckOn.value = 0;
    },
  };
  return api;
}
