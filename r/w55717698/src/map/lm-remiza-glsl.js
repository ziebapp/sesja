// Rysunek ścian dawnej remizy strażackiej (lata 1926–27) w shaderze budynków: tryby rodzaju EXTRA (lm-glsl.js).
// Plik bez importów z landmarks.js (jest wstawiany do jego shadera przed sesjaExtra).
import { hexToRgb, srgbToLinear, glslVec3 } from '../scene/palette.js';

const gl = (h) => glslVec3(hexToRgb(h).map(srgbToLinear));

export const REMIZA_LOOK = { wall: 0xf3f0e8, red: 0xb2412e, door: 0x5a2a22, plinth: 0x8d8a84, frame: 0xfbfaf6 };
// podział ściany (m): cokół, parter z bramami, czerwony pas, piętro, gzyms pod okapem
export const REMIZA = { plinth: 0.45, band0: 3.75, band1: 4.2, sill: 4.85, win: 1.45, cornice: 0.3, bay: 3.7, arch: 1.25, spring: 1.75, storey: 3.3 };

export const GLSL_REMIZA = `
const vec3 RZ_RED = ${gl(REMIZA_LOOK.red)};
const vec3 RZ_DOOR = ${gl(REMIZA_LOOK.door)};
const vec3 RZ_PLINTH = ${gl(REMIZA_LOOK.plinth)};
const vec3 RZ_FRAME = ${gl(REMIZA_LOOK.frame)};
// okno prostokątne z białą ramą i szprosem: x od osi, y od parapetu
vec3 sesjaRzWindow(vec3 wall, float x, float y, float hw, float hh, vec2 cell, float mpp) {
  if (abs(x) > hw + 0.09 || y < -0.09 || y > hh + 0.09) return wall;
  if (abs(x) > hw || y < 0.0 || y > hh) return RZ_FRAME * (y < 0.0 ? 0.78 : 1.0);
  float bar = sesjaFade(mpp / 0.05);
  if (bar > 0.0 && (abs(x) < 0.022 || abs(y - hh * 0.62) < 0.022)) return mix(RZ_FRAME * 0.8, RZ_FRAME, bar);
  return sesjaGlass(cell, y / hh, 0.45);
}
vec3 sesjaRemiza(vec3 base, vec4 b, vec3 k, vec3 wp, float mpp) {
  float mode = k.y, seed = k.z;
  float u = b.x, v = b.y, L = abs(b.z), H = abs(b.w);
  vec3 wall = sesjaPlaster(base, vec2(u, v), seed);
  if (mode > 17.5) {
    // wieża: biały trzon, na każdej kondygnacji para wąskich okien, czerwona linia pod galerią; H < 0: nadstawka nad galerią
    if (b.w < 0.0) {
      if (v < 0.25 || v > H - 0.2) return RZ_RED * (v < 0.12 ? 0.8 : 1.0);
      return sesjaRzWindow(wall, u - L * 0.5, v - 0.75, L * 0.2, H - 1.45, vec2(7.0, 3.0) + seed, mpp);
    }
    if (v < ${REMIZA.plinth.toFixed(2)}) return RZ_PLINTH * (0.9 + 0.12 * sesjaNoise(vec2(u * 3.0, v * 9.0)));
    if (v > H - 0.5) return v > H - 0.16 ? RZ_FRAME : RZ_RED * (v > H - 0.42 ? 1.0 : 0.82);
    if (abs(u - L * 0.5) > L * 0.5 - 0.32) return wall * 1.04;                       // lizeny narożne
    float st = ${REMIZA.storey.toFixed(2)}, fi = floor(v / st), fy = v - fi * st;
    if (fi < 0.5) {
      // przyziemie wieży: łukowe wejście
      float d = sesjaArch(u - L * 0.5, v - ${REMIZA.plinth.toFixed(2)}, 0.75, 1.75);
      if (d < 0.0) return RZ_DOOR * (0.75 + 0.35 * step(0.06, abs(fract((u - L * 0.5) / 0.5) - 0.5)));
      return d < 0.16 ? RZ_FRAME : wall;
    }
    if (fy > st - 0.12) return wall * 0.9;                                            // gzymsik kondygnacji
    float x = abs(u - L * 0.5) - L * 0.17;
    return sesjaRzWindow(wall, x, fy - 1.05, 0.34, 1.3, vec2(fi, step(L * 0.5, u)) + seed * 9.0, mpp);
  }
  // skrzydło: b.z < 0 to ściana od podwórza (bez bram), b.z > 0 fasada od ulicy
  bool street = b.z > 0.0;
  if (v < ${REMIZA.plinth.toFixed(2)}) return RZ_PLINTH * (0.9 + 0.12 * sesjaNoise(vec2(u * 3.0, v * 9.0))) * (v > ${(REMIZA.plinth - 0.05).toFixed(2)} ? 1.15 : 1.0);
  if (v > H - ${REMIZA.cornice.toFixed(2)}) return v > H - 0.1 ? RZ_FRAME * 0.9 : RZ_RED * 0.92;
  float nb = max(1.0, floor(L / ${REMIZA.bay.toFixed(2)} + 0.5)), bw = L / nb;
  float bi = min(floor(u / bw), nb - 1.0), x = u - (bi + 0.5) * bw;
  if (v > ${REMIZA.band0.toFixed(2)} && v < ${REMIZA.band1.toFixed(2)}) {
    // czerwony pas międzykondygnacyjny z białą listwą
    return abs(v - ${((REMIZA.band0 + REMIZA.band1) / 2).toFixed(3)}) > 0.17 ? RZ_FRAME * 0.92 : RZ_RED * (0.92 + 0.1 * sesjaNoise(vec2(u * 0.8, 3.0)));
  }
  if (v >= ${REMIZA.band1.toFixed(2)}) {
    // piętro: biały tynk, czerwone lizeny między przęsłami, w przęśle para okien
    if (abs(abs(x) - bw * 0.5) < 0.2) return RZ_RED * (0.9 + 0.1 * sesjaNoise(vec2(u * 5.0, v * 2.0)));
    float px = abs(x) - min(0.62, bw * 0.2);
    return sesjaRzWindow(wall, px, v - ${REMIZA.sill.toFixed(2)}, 0.4, ${REMIZA.win.toFixed(2)}, vec2(bi * 2.0 + step(0.0, x), 11.0) + seed * 13.0, mpp);
  }
  if (!street) {
    // od podwórza: zwykłe okna parteru
    return sesjaRzWindow(wall, x, v - 1.35, min(0.6, bw * 0.22), 1.5, vec2(bi, 5.0) + seed * 7.0, mpp);
  }
  // parter od ulicy: łukowa brama garażowa w białym obramieniu, górą przeszklona
  float hw = min(${REMIZA.arch.toFixed(2)}, bw * 0.5 - 0.42), y = v - ${REMIZA.plinth.toFixed(2)};
  float d = sesjaArch(x, y + 0.45, hw, ${(REMIZA.spring + 0.45).toFixed(2)});
  if (d < 0.0) {
    float top = ${REMIZA.spring.toFixed(2)};
    if (y > top - 0.55) {
      // przeszklenie: szprosy promieniste w łuku i pionowe poniżej
      float bars = y > top ? abs(fract(atan(x, y - top) / 0.5236 + 0.5) - 0.5) * 0.5236 * length(vec2(x, y - top)) : abs(fract(x / 0.42 + 0.5) - 0.5) * 0.42;
      if ((bars < 0.025 || abs(y - top) < 0.03) && mpp < 0.08) return RZ_FRAME * 0.9;
      return sesjaGlass(vec2(bi, 21.0) + seed * 5.0, 0.7, 0.5);
    }
    // skrzydła bramy: płyciny
    float panel = step(0.07, abs(fract(x / (hw * 0.5) + 0.5) - 0.5)) * step(0.1, abs(fract(y / 0.62) - 0.5));
    return RZ_DOOR * (0.78 + 0.3 * panel) * (abs(x) < 0.02 ? 0.6 : 1.0);
  }
  if (d < 0.2) return RZ_FRAME * (d > 0.16 ? 0.8 : 1.02);                          // białe obramienie bramy
  return wall;
}
`;
