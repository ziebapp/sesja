// Wspólne uniformy i kod GLSL cienia słońca z mapy światła (lightmap.js) dla materiałów mapy.
// Mapa cieni three.js obejmuje tylko okolicę ridera; dalej (i wszędzie na `low`) słońce gasi mapa światła.
// Blisko ridera, gdy mapa cieni działa, cień budynków z mapy światła wygasa, żeby krawędź cienia była ostra.
import * as THREE from 'three';
import { LIGHT } from './palette.js';
import { LM } from './lightmap.js';

// Te same obiekty uniformów trafiają do każdego materiału: zmiana wartości działa wszędzie.
// UWAGA: to jeden zestaw na stronę (singleton modułu). Gra ma jedną mapę naraz; setLightmap przy budowie
// kolejnej mapy przepina wszystkie materiały na nową teksturę i zwalnia poprzednią. Przy usuwaniu mapy
// ze sceny trzeba wywołać releaseLightmap (robi to dispose() z buildMapMeshes).
export const SHADE = {
  uLm: { value: null },
  uLmMin: { value: new THREE.Vector2(0, 0) },
  uLmInv: { value: new THREE.Vector2(1, 1) },
  // x, z: środek mapy cieni (rider); z: 1, gdy mapa cieni jest włączona
  uShadowNear: { value: new THREE.Vector3(0, 0, 0) },
  // 1, gdy bufor ramki ma wielopróbkowanie (alphaToCoverage balustrad działa); 0: dithering (scene.js)
  uMsaa: { value: 1 },
  // teren: wysokość podłoża (m) jako tekstura R16F, żeby bryła cienia z mapy światła stała na terenie
  uHt: { value: null },
  uHtMin: { value: new THREE.Vector2(0, 0) },
  uHtInv: { value: new THREE.Vector2(1, 1) },
  // obszary mapy (prostokąty stref i łączników, minX, minZ, maxX, maxZ) do mgły przy granicy
  uEdge: { value: [new THREE.Vector4(-1e6, -1e6, 1e6, 1e6), new THREE.Vector4(0, 0, -1, -1), new THREE.Vector4(0, 0, -1, -1), new THREE.Vector4(0, 0, -1, -1)] },
};

// Promień (m), w którym cień budynków bierze mapa cieni: wygaszanie mapy światła od NEAR[0] do NEAR[1].
// Rzut ortograficzny mapy cieni (bok size, środek w riderze) pokrywa na podłożu prostokąt size w poprzek
// kierunku słońca i size / sin(elewacji) wzdłuż, więc koło o promieniu < size / 2 mieści się w nim zawsze.
// Zapas (size · 0,04 = 2 m) zostaje na przyciąganie celu do tekseli i rozmycie krawędzi; pilnuje tego test.
export const NEAR = [LIGHT.shadow.size * 0.36, LIGHT.shadow.size * 0.46];
// Najmniejsza odległość (m) od ridera do brzegu obszaru mapy cieni na podłożu.
export function shadowMapReach(size = LIGHT.shadow.size, elevationDeg = LIGHT.sun.elevationDeg) {
  return Math.min(size / 2, size / 2 / Math.sin(elevationDeg * Math.PI / 180));
}

const f = (x) => x.toFixed(4);
const H_SPAN = LM.heightMax + LM.heightOff;

export const GLSL_SHADE = `
uniform sampler2D uLm;
uniform vec2 uLmMin;
uniform vec2 uLmInv;
uniform vec3 uShadowNear;
uniform float uMsaa;
uniform sampler2D uHt;
uniform vec2 uHtMin;
uniform vec2 uHtInv;
vec4 sesjaLm(vec2 xz) { return texture2D(uLm, (xz - uLmMin) * uLmInv); }
uniform vec4 uEdge[4];
// Odległość (m) od granicy mapy do punktu w jej wnętrzu (ujemna poza mapą).
float sesjaEdge(vec2 xz) {
  float d = -1e6;
  for (int i = 0; i < 4; i++) { vec4 r = uEdge[i]; d = max(d, min(min(xz.x - r.x, r.z - xz.x), min(xz.y - r.y, r.w - xz.y))); }
  return d;
}
// Wysokość terenu pod punktem (0 na mapie płaskiej).
float sesjaGroundY(vec2 xz) { return texture2D(uHt, (xz - uHtMin) * uHtInv).r; }
// 1 daleko od ridera (albo bez mapy cieni), 0 tam, gdzie cień budynków daje mapa cieni
float sesjaFar(vec2 xz) { return mix(1.0, smoothstep(${f(NEAR[0])}, ${f(NEAR[1])}, distance(xz, uShadowNear.xy)), uShadowNear.z); }
// Widoczność słońca (0..1) w punkcie nad podłożem: bryła cienia budynków z kanału B.
float sesjaSunAt(vec3 wp) {
  float s = sesjaLm(wp.xz).b * ${f(H_SPAN)} - ${f(LM.heightOff)};
  return 1.0 - (1.0 - smoothstep(s - 0.35, s - 0.05, wp.y - sesjaGroundY(wp.xz))) * sesjaFar(wp.xz);
}
// Widoczność słońca na podłożu: pokrycie cienia budynków (R) i małej architektury z drzewami (G).
// mpp: metry na piksel — z daleka krawędź mięknie zamiast migotać.
float sesjaSunGround(vec4 lm, vec2 xz, float mpp) {
  float w = clamp(mpp * ${f(0.6 / LM.texel)}, 0.06, 0.45);
  float a = smoothstep(0.5 - w, 0.5 + w, lm.r) * sesjaFar(xz);
  // G: bryły obiektów i plamy koron, ten sam próg; odrobinę miększa krawędź niż przy budynkach
  float wg = max(w, 0.1);
  float b = smoothstep(0.5 - wg, 0.5 + wg, lm.g) * 0.94;
  return 1.0 - max(a, b);
}
`;

export function shadeUniforms(shader) {
  for (const k of Object.keys(SHADE)) shader.uniforms[k] = SHADE[k];
}

// Mgła siatek mapy: zaczyna się LIGHT.fog.start metrów od kamery i gęstnieje przy granicy mapy.
// Shader musi mieć vSesjaW (położenie w świecie) i GLSL_SHADE.
export function patchFog(shader) {
  const F = LIGHT.fog;
  shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
    float sesjaFogD = max(0.0, vFogDepth - ${f(F.start)});
    float sesjaFogF = 1.0 - exp(-${(F.mapDensity * F.mapDensity).toExponential(4)} * sesjaFogD * sesjaFogD);
    sesjaFogF = max(sesjaFogF, ${f(F.edgeMax)} * (1.0 - smoothstep(0.0, ${f(F.edge)}, sesjaEdge(vSesjaW.xz))));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, sesjaFogF);
  #endif`);
}

// Obszary mapy dla mgły przy granicy: prostokąty stref i łączników (łącznik wydłużony w głąb stref,
// żeby jego wylot nie był granicą).
export function setEdge(map) {
  const rects = (map.zones || []).map((z) => z.rect.slice());
  for (const l of map.links || []) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < l.poly.length; i += 2) { x0 = Math.min(x0, l.poly[i]); x1 = Math.max(x1, l.poly[i]); z0 = Math.min(z0, l.poly[i + 1]); z1 = Math.max(z1, l.poly[i + 1]); }
    const along = Math.abs(l.axis[2] - l.axis[0]) >= Math.abs(l.axis[3] - l.axis[1]), pad = 4 * LIGHT.fog.edge;
    rects.push(along ? [x0 - pad, z0, x1 + pad, z1] : [x0, z0 - pad, x1, z1 + pad]);
  }
  SHADE.uEdge.value.forEach((v, i) => { const r = rects[i]; if (r) v.set(r[0], r[1], r[2], r[3]); else v.set(0, 0, -1, -1); });
  if (!rects.length) SHADE.uEdge.value[0].set(-1e6, -1e6, 1e6, 1e6);
}

// Dokłada do materiału Lambert (obiekty, drzewa) gaszenie słońca w bryle cienia budynków.
// Wywoływane z onBeforeCompile; vertex dostaje położenie w świecie (także dla instancji).
export function patchShade(shader) {
  shadeUniforms(shader);
  shader.vertexShader = 'varying vec3 vSesjaW;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
    vec4 sesjaWp = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      sesjaWp = instanceMatrix * sesjaWp;
    #endif
    vSesjaW = (modelMatrix * sesjaWp).xyz;`);
  shader.fragmentShader = 'varying vec3 vSesjaW;\n' + GLSL_SHADE + shader.fragmentShader.replace('#include <lights_fragment_end>',
    '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= sesjaSunAt(vSesjaW);');
  patchFog(shader);
}

// Tekstura mapy światła i jej prostokąt w świecie; zwraca teksturę (do zwolnienia i testów).
export function setLightmap(lm) {
  const tex = new THREE.DataTexture(lm.data, lm.w, lm.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  if (SHADE.uLm.value && SHADE.uLm.value !== tex) SHADE.uLm.value.dispose();
  SHADE.uLm.value = tex;
  SHADE.uLmMin.value.set(lm.rect[0], lm.rect[1]);
  SHADE.uLmInv.value.set(1 / (lm.rect[2] - lm.rect[0]), 1 / (lm.rect[3] - lm.rect[1]));
  return tex;
}

// Tekstura wysokości terenu z pola wysokości (height.js); pole płaskie: jeden teksel 0.
export function setHeightTexture(H) {
  const flat = !H || H.flat, w = flat ? 1 : H.cols, h = flat ? 1 : H.rows;
  const data = new Uint16Array(w * h);
  if (!flat) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = THREE.DataUtils.toHalfFloat(H.node(i, j));
  const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.HalfFloatType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  if (SHADE.uHt.value && SHADE.uHt.value !== tex) SHADE.uHt.value.dispose();
  SHADE.uHt.value = tex;
  if (flat) { SHADE.uHtMin.value.set(0, 0); SHADE.uHtInv.value.set(1, 1); }
  else {
    SHADE.uHtMin.value.set(H.x0 - H.cell / 2, H.z0 - H.cell / 2);
    SHADE.uHtInv.value.set(1 / (w * H.cell), 1 / (h * H.cell));
  }
  return tex;
}

// Zwalnia teksturę mapy światła (usuwanie mapy ze sceny). Materiały zostają bez cienia z mapy światła.
export function releaseLightmap(tex) {
  if (tex) tex.dispose();
  if (SHADE.uLm.value === tex) SHADE.uLm.value = null;
}
