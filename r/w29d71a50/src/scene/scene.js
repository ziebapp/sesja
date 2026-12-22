// Scena: mocne ciepłe słońce 30° nad horyzontem, chłodne cienie, niebo z chmurami, mgła, cienie i poziomy jakości.
// Wartości palety i model jasności: palette.js.
import * as THREE from 'three';
import { LIGHT, SKY, sunDirection, bounceDirection, hexToRgb, srgbToLinear } from './palette.js';
import { SHADE } from './sun-shade.js';

export { LIGHT, sunDirection };

export const QUALITY = {
  low: { shadow: 0, maxPixelRatio: 1 },
  medium: { shadow: 1024, maxPixelRatio: 1.5 },
  high: { shadow: 2048, maxPixelRatio: 2 },
};
const ORDER = ['low', 'medium', 'high'];
const AUTO = { windowMs: 3000, limitMs: 22 };
const SUN_DIST = 200;          // m od celu do światła; zakres cienia mieści cały słup budynków
const SHADOW_DEPTH = 400;      // m, far kamery cienia
const SKY_RADIUS = 1000;        // m; niebo rysuje się na płaszczyźnie far, promień tylko obejmuje kamerę

export function resolveQuality(q, isTouch) {
  if (QUALITY[q]) return q;
  return isTouch ? 'medium' : 'high';
}

export function lowerQuality(q) {
  return ORDER[Math.max(0, ORDER.indexOf(q) - 1)];
}

export function pixelRatioFor(q, dpr) {
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.min(d, QUALITY[q].maxPixelRatio);
}

// Pomiar trybu auto: średni czas klatki z pierwszych 3 s; zwraca niższy poziom raz albo null.
// Odstęp po pierwszej klatce (kompilacja shaderów) nie wchodzi do średniej.
export function createAutoMeter(level) {
  let start = null, last = null, sum = 0, n = 0, done = false;
  return {
    tick(now) {
      if (done) return null;
      if (last === null || start === null) { if (last !== null) start = now; last = now; return null; }
      sum += now - last; n++; last = now;
      if (now - start < AUTO.windowMs) return null;
      done = true;
      return n > 0 && sum / n > AUTO.limitMs && level !== 'low' ? lowerQuality(level) : null;
    },
  };
}

function isTouchDevice() {
  return (navigator.maxTouchPoints || 0) > 0 || matchMedia('(pointer: coarse)').matches;
}

// Niebo: gradient wysokości (ciepły horyzont = mgła → rozbielony błękit → czysty błękit), miękkie chmury
// z szumu na płaszczyźnie nad kamerą (jaśniejsze od strony słońca, chłodny spód), poświata i tarcza słońca.
// Kolory liniowe, potem mapowanie tonów jak reszta sceny.
const linHex = (h) => new THREE.Vector3(...hexToRgb(h).map(srgbToLinear));
function createSky(dir) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHorizon: { value: linHex(SKY.horizon) }, uMid: { value: linHex(SKY.mid) }, uZenith: { value: linHex(SKY.zenith) },
      uGlow: { value: linHex(SKY.glow) }, uSun: { value: linHex(SKY.sun).multiplyScalar(SKY.sunBoost) },
      uCloudLit: { value: linHex(SKY.cloudLit) }, uCloudShade: { value: linHex(SKY.cloudShade) },
      uSunDir: { value: dir.clone() }, uSunCos: { value: Math.cos(SKY.sunSizeDeg / 2 * Math.PI / 180) },
      uGlowPower: { value: SKY.glowPower }, uCover: { value: SKY.cloudCover }, uScale: { value: SKY.cloudScale },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = wp.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w;   // na płaszczyźnie far
      }`,
    fragmentShader: `
      uniform vec3 uHorizon, uMid, uZenith, uGlow, uSun, uSunDir, uCloudLit, uCloudShade;
      uniform float uSunCos, uGlowPower, uCover, uScale;
      varying vec3 vDir;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float a = 0.5, s = 0.0;
        for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; }
        return s / 0.9375;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        // kamera ridera widzi niebo do ok. 15° nad horyzontem, więc błękit zaczyna się nisko
        vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.07, h));
        c = mix(c, uZenith, smoothstep(0.05, 0.45, h));
        float mu = max(dot(d, uSunDir), 0.0);
        // chmury: rzut kierunku na płaszczyznę; przy horyzoncie rzedną i giną w mgle
        vec2 p = d.xz / (h + 0.12) * uScale;
        float n = fbm(p + vec2(3.7, 1.9));
        float cov = smoothstep(1.0 - uCover - 0.08, 1.0 - uCover + 0.24, n);
        // światło chmury: jaśniej, gdzie w stronę słońca chmura jest cieńsza
        vec2 sd = normalize(uSunDir.xz + vec2(1e-4)) * 0.22;
        float thick = fbm(p + sd + vec2(3.7, 1.9));
        float lit = clamp(0.62 + 1.6 * (n - thick) + 0.3 * (1.0 - cov), 0.0, 1.0);
        vec3 cloud = mix(uCloudShade, uCloudLit, lit) + uGlow * 0.5 * pow(mu, 6.0);
        c = mix(c, cloud, cov * smoothstep(0.01, 0.08, h) * 0.95);
        float g = pow(mu, uGlowPower) * (1.0 - 0.4 * smoothstep(0.0, 0.5, h));
        c = mix(c, uGlow, 0.55 * g) + uGlow * 0.9 * pow(mu, 64.0);
        float disk = smoothstep(uSunCos - 0.00004, uSunCos + 0.00004, dot(d, uSunDir));
        c = mix(c, uSun, disk * (1.0 - 0.6 * cov));
        if (d.y < 0.0) c = uHorizon;    // pod horyzontem tylko mgła
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 24, 12), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  // kula zawsze wokół kamery
  mesh.onBeforeRender = (r, s, cam) => { mesh.position.copy(cam.position); mesh.updateMatrixWorld(); };
  return mesh;
}

export function createScene(canvas, quality = 'auto') {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = LIGHT.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(LIGHT.fog.color);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(LIGHT.fog.color, LIGHT.fog.density);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2000);

  const dir = new THREE.Vector3(...sunDirection());
  scene.add(new THREE.HemisphereLight(LIGHT.hemi.sky, LIGHT.hemi.ground, LIGHT.hemi.intensity));
  const sun = new THREE.DirectionalLight(LIGHT.sun.color, LIGHT.sun.intensity);
  const half = LIGHT.shadow.size / 2;
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.5, far: SHADOW_DEPTH });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = LIGHT.shadow.bias;
  sun.shadow.normalBias = LIGHT.shadow.normalBias;
  scene.add(sun, sun.target);
  // odbite ciepłe światło od nasłonecznionych fasad: bez cienia, tylko rozjaśnia strony odwrócone od słońca
  const bounce = new THREE.DirectionalLight(LIGHT.bounce.color, LIGHT.bounce.intensity);
  bounce.position.set(...bounceDirection());
  scene.add(bounce);

  scene.add(createSky(dir));

  // Baza przestrzeni światła do przyciągania celu cienia do siatki tekseli (bez migotania przy ruchu).
  const lightRight = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
  const lightUp = dir.clone().cross(lightRight).normalize();
  const tmp = new THREE.Vector3();

  const api = { renderer, scene, camera, quality: 'high', setQuality, resize, render, shadowFollow, onQuality: null };

  let requested = quality;
  let meter = null;
  function setQuality(q) {
    requested = q;
    const level = resolveQuality(q, isTouchDevice());
    meter = q === 'auto' || !QUALITY[q] ? createAutoMeter(level) : null;
    apply(level);
    return level;
  }

  function apply(level) {
    const cfg = QUALITY[level];
    const shadows = cfg.shadow > 0;
    if (renderer.shadowMap.enabled !== shadows) {
      // włączenie albo wyłączenie cieni zmienia shadery materiałów
      scene.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) m.needsUpdate = true;
      });
    }
    renderer.shadowMap.enabled = shadows;
    SHADE.uShadowNear.value.z = shadows ? 1 : 0;   // bez mapy cieni cień budynków bierze w całości mapa światła
    sun.castShadow = shadows;
    if (shadows && sun.shadow.mapSize.x !== cfg.shadow) {
      sun.shadow.mapSize.set(cfg.shadow, cfg.shadow);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    renderer.setPixelRatio(pixelRatioFor(level, window.devicePixelRatio));
    api.quality = level;
    resize();
    if (api.onQuality) api.onQuality(level);
  }

  function resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function shadowFollow(x, z) {
    // cel przyciągnięty do tekseli mapy cieni w płaszczyźnie prostopadłej do światła
    const texel = LIGHT.shadow.size / Math.max(1, sun.shadow.mapSize.x);
    tmp.set(x, 0, z);
    const a = Math.round(tmp.dot(lightRight) / texel) * texel;
    const b = Math.round(tmp.dot(lightUp) / texel) * texel;
    const c = tmp.dot(dir);
    sun.target.position.copy(lightRight).multiplyScalar(a)
      .addScaledVector(lightUp, b).addScaledVector(dir, c);
    sun.target.updateMatrixWorld();
    sun.position.copy(sun.target.position).addScaledVector(dir, SUN_DIST);
    SHADE.uShadowNear.value.x = x; SHADE.uShadowNear.value.y = z;
  }

  // Utrata kontekstu WebGL (telefon, sterownik): komunikat i wstrzymanie rysowania.
  let lost = false;
  const note = document.createElement('div');
  note.textContent = 'Wznawiam grafikę…';
  note.style.cssText = 'position:fixed;inset:0;display:none;align-items:center;justify-content:center;'
    + 'font:16px system-ui,sans-serif;color:#fff;background:rgba(20,16,12,.6);z-index:10';
  document.body.append(note);
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    note.style.display = 'flex';
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    note.style.display = 'none';
    apply(api.quality);
  });

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  function render() {
    if (lost) return;
    if (meter) {
      const down = meter.tick(performance.now());
      if (down) { meter = null; apply(down); }
    }
    renderer.render(scene, camera);
  }

  setQuality(requested);
  shadowFollow(0, 0);
  return api;
}
