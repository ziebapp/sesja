// Nawierzchnie miejsc z fotografii właściciela w shaderze podłoża (build.js): alejki parku z szarej kostki
// granitowej układanej w łuki (nawierzchnia `cobbles`) i trawnik parku z pasami po kosiarce i plamami.
// Kolory w sRGB (shader podłoża zamienia je na liniowe na końcu). Wymaga sesjaNoise, sesjaH21, sesjaFade.
import { glslVec3 } from '../scene/palette.js';

const rgb = (h) => glslVec3([((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]);
// kostka: szerokość pola łuków, promień łuku, wymiar kostki (m)
export const SETT = { field: 1.5, radius: 1.05, stone: 0.105, grey: 0x8b8c8e, warm: 0x9a8c7c, dark: 0x6c6d70 };
export const LAWN = { stripe: 0.55 };

export const GLSL_PLACES_GROUND = `
uniform vec4 uLawn;                                   // prostokąt parku (minX, minZ, maxX, maxZ); zera: brak
const vec3 SETT_GREY = ${rgb(SETT.grey)};
const vec3 SETT_WARM = ${rgb(SETT.warm)};
const vec3 SETT_DARK = ${rgb(SETT.dark)};
// Kostka granitowa w łuki: pola szerokości ${SETT.field} m, w każdym rzędy kostek po łukach o promieniu ${SETT.radius} m.
vec3 sesjaSett(vec2 xz, float mpp) {
  float W = ${SETT.field.toFixed(2)}, R = ${SETT.radius.toFixed(2)}, D = ${SETT.stone.toFixed(3)};
  float col = floor(xz.x / W);
  float x = xz.x - (col + 0.5) * W;
  float v = (xz.y + R - sqrt(max(R * R - x * x, 0.0))) / D;
  float row = floor(v);
  float u = R * asin(clamp(x / R, -1.0, 1.0)) / D + 0.5 * mod(row, 2.0);
  vec2 f = vec2(fract(u), fract(v)); vec2 id = vec2(floor(u) + col * 37.0, row);
  float k = sesjaFade(mpp / 0.06);
  float tone = sesjaH21(id + 0.37);
  vec3 c = mix(SETT_GREY, SETT_WARM, step(0.8, sesjaH21(id + 3.1))) * (0.8 + 0.3 * tone);
  c = mix(c, SETT_DARK, step(0.93, sesjaH21(id + 7.7)) * 0.6);
  float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  c *= 0.88 + 0.16 * smoothstep(0.08, 0.4, e);                        // wypukła kostka
  c *= 1.0 - 0.5 * (1.0 - smoothstep(0.03, 0.1 + mpp / D, e));         // fuga z piaskiem
  vec3 far = SETT_GREY * 0.86;
  far *= 1.0 - 0.07 * (1.0 - smoothstep(0.0, 0.3, abs(fract(v * 0.2) - 0.5))) * (1.0 - smoothstep(0.1, 0.45, mpp));   // z dala: rytm łuków
  return mix(far, c, k) * (0.9 + 0.16 * sesjaNoise(xz * 0.4 + 3.0));
}
// Trawnik parku: pasy po kosiarce, przesuszone i ciemniejsze plamy, jaśniejszy brzeg przy alejce nie jest potrzebny.
vec3 sesjaLawn(vec3 g, vec2 xz, float mpp) {
  if (xz.x < uLawn.x || xz.y < uLawn.y || xz.x > uLawn.z || xz.y > uLawn.w) return g;
  vec2 r = vec2(0.98 * xz.x + 0.2 * xz.y, -0.2 * xz.x + 0.98 * xz.y);
  float st = smoothstep(0.42, 0.58, abs(fract(r.y / ${(2 * LAWN.stripe).toFixed(2)}) - 0.5) * 2.0);
  g *= mix(1.0, mix(0.955, 1.045, st), 1.0 - smoothstep(0.12, 0.5, mpp));
  g = mix(g, g * vec3(1.2, 1.1, 0.7), 0.5 * smoothstep(0.55, 0.85, sesjaNoise(xz * 0.09 + 9.0)));
  g = mix(g, g * vec3(0.7, 0.88, 0.68), 0.5 * smoothstep(0.58, 0.8, sesjaNoise(xz * 0.23 + 41.0)));
  return g;
}
`;
