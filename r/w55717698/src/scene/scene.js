// Scena: mocne ciepłe słońce 30° nad horyzontem, chłodne cienie, niebo z chmurami, mgła, cienie i poziomy jakości.
// Wartości palety i model jasności: palette.js.
import * as THREE from 'three';
import { LIGHT, SKY, GRADE_GLSL, sunDirection, bounceDirection, hexToRgb, srgbToLinear } from './palette.js';
import { SHADE } from './sun-shade.js';
import { lensParams, lensSupersample } from './lens.js';
import { viewSize } from './viewport.js';

// Gradacja filmowa bez dodatkowego przejścia: własne mapowanie tonów = ACES + łagodna krzywa S (palette.js).
// Podmiana fragmentu biblioteki musi nastąpić, zanim skompiluje się pierwszy shader.
export function patchToneMapping(chunk) {
  const out = chunk.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `${GRADE_GLSL}\nvec3 CustomToneMapping( vec3 color ) { return sesjaGrade( ACESFilmicToneMapping( color ) ); }`);
  // po aktualizacji three.js wiersz może wyglądać inaczej: bez tej kontroli gra rysowałaby się bez mapowania tonów
  if (!out.includes('sesjaGrade( ACESFilmicToneMapping') || !out.includes('vec3 ACESFilmicToneMapping')) {
    throw new Error('Sesja: nie udało się podmienić CustomToneMapping w three.js (tonemapping_pars_fragment)');
  }
  return out;
}
if (!THREE.ShaderChunk.tonemapping_pars_fragment.includes('sesjaGrade')) {
  THREE.ShaderChunk.tonemapping_pars_fragment = patchToneMapping(THREE.ShaderChunk.tonemapping_pars_fragment);
}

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
      uEdge: { value: new THREE.Vector2(...SKY.cloudEdge) }, uBand: { value: SKY.horizonBand },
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
      uniform float uSunCos, uGlowPower, uCover, uScale, uBand;
      uniform vec2 uEdge;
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
        // kamera ridera widzi niebo do ok. 15° nad horyzontem: ciepły pas sięga ok. 9°, wyżej błękit
        vec3 c = mix(uHorizon, uMid, smoothstep(0.0, uBand, h));
        c = mix(c, uZenith, smoothstep(uBand * 0.6, 0.5, h));
        float mu = max(dot(d, uSunDir), 0.0);
        // chmury: rzut kierunku na płaszczyznę; przy horyzoncie rzedną i giną w mgle
        vec2 p = d.xz / (h + 0.12) * uScale;
        float n = fbm(p + vec2(3.7, 1.9));
        float cov = smoothstep(1.0 - uCover - uEdge.x, 1.0 - uCover + uEdge.y, n);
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

// Rybie oko: jedno przejście po całym ekranie. Scena rysuje się zwykle (szerokim kątem, z wygładzaniem
// krawędzi i mapowaniem tonów), gotowa klatka jest kopiowana do tekstury, a jeden trójkąt na cały ekran
// rysuje ją z powrotem przez odwzorowanie stereograficzne (lens.js) z miękką winietą i śladem aberracji.
// Kolory są już ekranowe, więc przejście niczego nie mapuje — obraz ma te same barwy co w innych kamerach.
// Środek kadru jest powiększany, więc przejście lekko wyostrza (maska nieostrości z 4 sąsiednich tekseli
// źródła, wygaszana ku brzegom, gdzie obraz jest pomniejszany). Aberracja (2 dodatkowe odczyty) tylko na
// wysokiej jakości. Uwaga dla przyszłych zrzutów i nagrań z płótna: winieta zwykłych kamer to nakładka CSS
// (.vignette) i nie ma jej w obrazie płótna; winieta rybiego oka jest w obrazie.
export const LENS = { vignette: 0.42, vignetteFrom: 0.52, aberration: 0.006, sharpen: 0.45, superHigh: 1.8, superMedium: 1.4 };
// Delikatny obiektyw kamery „Filmer”: lżejsza winieta, bez aberracji, małe nadpróbkowanie (środek kadru jest
// powiększany tylko ok. 1,4×) — domyślna kamera nie może kosztować tyle wypełnienia co pełne rybie oko.
export const LENS_SOFT = { vignette: 0.24, vignetteFrom: 0.5, sharpen: 0.4, superHigh: 1.3, superMedium: 1.15 };
function createLensPass() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tFrame: { value: null }, uAspect: { value: 1 }, uKOut: { value: 0 }, uTanSrc: { value: 1 }, uRD: { value: 1 },
      uVig: { value: new THREE.Vector2(LENS.vignette, LENS.vignetteFrom) }, uCa: { value: LENS.aberration },
      uTexel: { value: new THREE.Vector2(1, 1) }, uSharp: { value: LENS.sharpen },
    },
    defines: {},
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tFrame;
      uniform float uAspect, uKOut, uTanSrc, uRD, uCa, uSharp;
      uniform vec2 uVig, uTexel;
      varying vec2 vUv;
      void main() {
        vec2 a = vec2(uAspect, 1.0);
        vec2 p = (vUv * 2.0 - 1.0) * a;
        float r = length(p), t = r * uKOut;
        // promień źródła = tan(2·atan(t)) / tanSrc; skala względem promienia ekranu
        float s = 2.0 * uKOut / ((1.0 - t * t) * uTanSrc);
        vec2 q = p * s / a * 0.5;
        float e = r / uRD;
        vec2 uv = q + 0.5;
        vec3 m = texture2D(tFrame, uv).rgb, c = m;
        #ifdef LENS_CA
        float ca = uCa * e * e;
        c.r = texture2D(tFrame, q * (1.0 + ca) + 0.5).r;
        c.b = texture2D(tFrame, q * (1.0 - ca) + 0.5).b;
        #endif
        vec3 n = texture2D(tFrame, uv + vec2(uTexel.x, 0.0)).rgb + texture2D(tFrame, uv - vec2(uTexel.x, 0.0)).rgb
          + texture2D(tFrame, uv + vec2(0.0, uTexel.y)).rgb + texture2D(tFrame, uv - vec2(0.0, uTexel.y)).rgb;
        c = clamp(c + uSharp * (1.0 - smoothstep(0.45, 0.9, e)) * (m - 0.25 * n), 0.0, 1.0);
        c *= 1.0 - uVig.x * smoothstep(uVig.y, 1.0, e);
        gl_FragColor = vec4(c, 1.0);
      }`,
    depthTest: false, depthWrite: false, toneMapped: false, fog: false,
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, camera: new THREE.Camera(), material, texture: null };
}

export function createScene(canvas, quality = 'auto') {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.CustomToneMapping;   // ACES + gradacja, patrz wyżej
  renderer.info.autoReset = false;                   // klatka rybiego oka to dwa wywołania render(): licznik zeruje render()
  renderer.toneMappingExposure = LIGHT.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(LIGHT.fog.color);
  // balustrady liczą na alphaToCoverage; gdy kontekst odmówił wielopróbkowania, shader stali przechodzi na dithering
  const gl = renderer.getContext();
  SHADE.uMsaa.value = gl.getParameter(gl.SAMPLES) > 0 ? 1 : 0;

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

  const api = { renderer, scene, camera, quality: 'high', lensSupported: true, lensDiag: 0, setQuality, setLens, resize, render, shadowFollow, onQuality: null,
    size: { w: 1, h: 1, aspect: 1 },     // pole płótna w px CSS: z niego liczą się też rzuty na ekran (HUD, podpisy graczy)
    onResize: null };

  // Lekka winieta dla każdej kamery i jakości: nakładka CSS nad płótnem, pod interfejsem (zero wywołań rysowania).
  const vignette = document.createElement('div');
  vignette.className = 'vignette';
  canvas.after(vignette);

  // Rybie oko: przejście powstaje przy pierwszym włączeniu.
  const lens = { diag: 0, soft: false, pass: null, size: new THREE.Vector2() };
  // diagDeg: połowa kąta po przekątnej (0 = bez obiektywu); soft: delikatny obiektyw kamery „Filmer”
  function setLens(diagDeg, soft = false) {
    const d = diagDeg > 0 && api.lensSupported ? diagDeg : 0;
    soft = d > 0 && !!soft;
    if (d === lens.diag && soft === lens.soft) return;
    const on = d > 0 && lens.diag === 0;
    lens.diag = d; lens.soft = soft; api.lensDiag = d;
    if (d > 0 && !lens.pass) lens.pass = createLensPass();
    vignette.classList.toggle('lens', d > 0);   // winietę rybiego oka robi przejście
    // rybie oko kosztuje więcej wypełnienia: w trybie auto pomiar rusza od nowa, żeby wolny telefon spadł
    // na niską jakość (a z nią na szeroką kamerę), zamiast się zacinać
    if (on && auto && api.quality !== 'low') meter = createAutoMeter(api.quality);
    apply(api.quality);
  }

  let requested = quality;
  let meter = null, auto = false;
  function setQuality(q) {
    requested = q;
    const level = resolveQuality(q, isTouchDevice());
    auto = q === 'auto' || !QUALITY[q];
    meter = auto ? createAutoMeter(level) : null;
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
    // rybie oko powiększa środek kadru: większy bufor oddaje mu ostrość
    const pr = pixelRatioFor(level, window.devicePixelRatio);
    const L = lens.soft ? LENS_SOFT : LENS;
    renderer.setPixelRatio(pr * (lens.diag > 0 ? lensSupersample(pr, lensParams(1, lens.diag).centerScale, { max: level === 'high' ? L.superHigh : L.superMedium }) : 1));
    if (lens.pass) {
      const m = lens.pass.material, ca = level === 'high' && !lens.soft;
      m.uniforms.uVig.value.set(L.vignette, L.vignetteFrom); m.uniforms.uSharp.value = L.sharpen;
      if (!!m.defines.LENS_CA !== ca) { if (ca) m.defines.LENS_CA = 1; else delete m.defines.LENS_CA; m.needsUpdate = true; }
    }
    api.quality = level;
    resize();
    if (api.onQuality) api.onQuality(level);
  }

  // Bufor i proporcje kamery z rzeczywistego pola płótna na stronie (nie z okna: na telefonie z paskiem
  // przeglądarki wysokość okna i płótna się różnią i obraz wychodził rozciągnięty w pionie). Przejście rybiego
  // oka i jego tekstura biorą rozmiar z bufora i z camera.aspect, więc idą za tym samym polem.
  function resize() {
    const v = viewSize(canvas, window, api.size);
    renderer.setSize(v.w, v.h, false);
    if (camera.aspect !== v.aspect) {
      camera.aspect = v.aspect;
      camera.updateProjectionMatrix();
    }
    if (api.onResize) api.onResize(v);
  }

  // y: wysokość podłoża pod riderem (teren); rzut mapy cieni jest wyśrodkowany na tym punkcie
  function shadowFollow(x, z, y = 0) {
    // cel przyciągnięty do tekseli mapy cieni w płaszczyźnie prostopadłej do światła
    const texel = LIGHT.shadow.size / Math.max(1, sun.shadow.mapSize.x);
    tmp.set(x, y, z);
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
    // tekstura z kopią klatki należała do utraconego kontekstu: przejście zbuduje ją od nowa
    if (lens.pass && lens.pass.texture) { lens.pass.texture.dispose(); lens.pass.texture = null; }
    apply(api.quality);
  });

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  // pasek przeglądarki chowa się i wraca bez zdarzenia resize okna: pilnuje tego visualViewport i samo płótno
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(canvas);

  function render() {
    if (lost) return;
    if (meter) {
      const down = meter.tick(performance.now());
      if (down) { meter = null; apply(down); }
    }
    renderer.info.reset();
    renderer.render(scene, camera);
    if (lens.diag > 0) {
      const pass = lens.pass, size = renderer.getDrawingBufferSize(lens.size);
      if (!pass.texture || pass.texture.image.width !== size.x || pass.texture.image.height !== size.y) {
        if (pass.texture) pass.texture.dispose();
        pass.texture = new THREE.FramebufferTexture(size.x, size.y);
        pass.texture.minFilter = pass.texture.magFilter = THREE.LinearFilter;
        pass.material.uniforms.tFrame.value = pass.texture;
        pass.material.uniforms.uTexel.value.set(1 / size.x, 1 / size.y);
      }
      const p = lensParams(camera.aspect, lens.diag), u = pass.material.uniforms;
      u.uAspect.value = camera.aspect; u.uKOut.value = p.kOut; u.uTanSrc.value = p.tanSrc; u.uRD.value = p.rD;
      renderer.copyFramebufferToTexture(pass.texture);
      renderer.render(pass.scene, pass.camera);
    }
  }

  setQuality(requested);
  shadowFollow(0, 0);
  return api;
}
