// Rysunek powierzchni brył z fotografii właściciela (wieże, budynek bramny, stadion, murek z kamienia polnego)
// w shaderze budynków: rodzaj 13 (KIND.EXTRA), tryb w aBld2.y, los w aBld2.z, wymiary w aBld.
// Plik bez importów z landmarks.js (jest wstawiany do jego shadera).
import { hexToRgb, srgbToLinear, glslVec3 } from '../scene/palette.js';
import { GLSL_RAMP, XR_MIN } from './ramp-look.js';   // [rampy] stara rampa, ścianka tenisowa, bramki do ręcznej
import { GLSL_REMIZA } from './lm-remiza-glsl.js';   // [miejsca] dawna remiza: tryby 17 i 18

const gl = (h) => glslVec3(hexToRgb(h).map(srgbToLinear));

// Tryby rodzaju EXTRA (aBld2.y). aBld = (u, v, L, H) w metrach, o ile opis nie mówi inaczej.
export const X = {
  LATTICE: 0,    // balustrada z prętów: (u, v, rozstaw prętów, wysokość); reszta wycięta
  TIER: 1,       // kondygnacja dzwonnicy: trzy łukowe przeźrocza z żaluzjami
  STAGE: 2,      // trzon wieży ratusza: tynk i boniowane naroża
  SEAM: 3,       // blacha na rąbek stojący: (u, v, rozstaw rąbków, 0)
  CLOCK: 4,      // tarcza zegara na ciemnej płycie: (x, y) w −1..1
  SHAFT: 5,      // trzon kampanili: lizeny, okno w opasce; L < 0: ściana z portalem
  OLDWALL: 7,    // trzon starej wieży ciśnień: ciemny tynk z ubytkami, okienka; H < 0: piętro zbiornika
  CORBEL: 8,     // fryz arkadkowy (machikuły) pod piętrem zbiornika
  GATE: 10,      // biała ściana budynku bramnego: okna z brązowymi okiennicami; L < 0: bez okien
  DOOR: 11,      // duże dwuskrzydłowe drzwi z nadświetlem: (x od osi, y od progu, pół szerokości, wysokość)
  SEATS: 12,     // rząd plastikowych krzesełek: (u wzdłuż, v, długość, 0)
  FIELDSTONE: 13, // mur z kamieni polnych w ciemnej zaprawie: (u, v, 0, H); H > 0: betonowa nakrywa u góry
  CONCRETE: 14,  // beton z odciskiem szalunku: (u, v, rozstaw żeber albo 0, 0)
  NET: 15,       // siatka bramki: (u, v, oczko, 0); reszta wycięta
  PANEL: 16,     // płot z płyt betonowych z ażurowym szczytem: (u, v, L, H)
  REMIZA: 17,    // [miejsca] skrzydło remizy: bramy łukowe, czerwony pas, piętro z lizenami; L < 0: ściana od podwórza
  REMIZA_TOWER: 18, // [miejsca] wieża remizy: (u, v, szerokość, wysokość trzonu); H < 0: nadstawka nad galerią
};

export const XLOOK = {
  louvre: 0x2e4a3b, iron: 0x17181a, clockRim: 0x6f5a3a, ink: 0x141416, shutter: 0x4a3122, oak: 0x4b3424,
  mortar: 0x2f2c29, stones: [0x8a857d, 0x9a8a78, 0x74716d, 0xa0907c, 0x8c6f62, 0x66635f],
  brick: 0x6c4a40, plinth: 0x77736b,
};

export const GLSL_EXTRA = `
const vec3 X_LOUVRE = ${gl(XLOOK.louvre)};
const vec3 X_INK = ${gl(XLOOK.ink)};
const vec3 X_RIM = ${gl(XLOOK.clockRim)};
const vec3 X_SHUTTER = ${gl(XLOOK.shutter)};
const vec3 X_OAK = ${gl(XLOOK.oak)};
const vec3 X_MORTAR = ${gl(XLOOK.mortar)};
const vec3 X_BRICK = ${gl(XLOOK.brick)};
const vec3 X_PLINTH = ${gl(XLOOK.plinth)};
vec3 sesjaStone(float h) {
  ${XLOOK.stones.map((c, i) => `if (h < ${((i + 1) / XLOOK.stones.length).toFixed(3)}) return ${gl(c)};`).join('\n  ')}
  return X_PLINTH;
}
// Mur z kamieni polnych: otoczaki różnej wielkości w ciemnej zaprawie; z daleka średni ton.
vec3 sesjaFieldstone(vec2 p, float mpp) {
  p += 0.05 * vec2(sesjaNoise(p * 9.0), sesjaNoise(p * 9.0 + 7.3));        // nieregularny obrys kamieni
  vec2 g = p / 0.17; vec2 ci = floor(g);
  float best = 9.0; vec2 bid = ci; float br = 0.4;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 id = ci + vec2(float(i), float(j));
    vec2 c = id + 0.5 + 0.36 * (vec2(sesjaH21(id + 1.7), sesjaH21(id + 9.2)) - 0.5);
    float r = 0.33 + 0.24 * sesjaH21(id + 4.4);
    float d = length((g - c) * vec2(0.86 + 0.3 * sesjaH21(id + 8.8), 1.1)) / r;
    if (d < best) { best = d; bid = id; br = r; }
  }
  float k = sesjaFade(mpp / 0.07);
  vec3 stone = sesjaStone(sesjaH21(bid + 2.3)) * (0.62 + 0.42 * sesjaH21(bid + 6.1));
  stone *= 1.0 - 0.45 * smoothstep(0.3, 1.0, best);                       // zaokrąglenie kamienia
  stone *= 0.92 + 0.14 * sesjaNoise(p * 31.0);
  float inStone = 1.0 - smoothstep(0.92, 1.04 + mpp * 3.0, best);
  vec3 near = mix(X_MORTAR * (0.85 + 0.3 * sesjaNoise(p * 17.0)), stone, inStone);
  return mix(sesjaStone(0.3) * 0.62, near, k);
}
// Ciemny, spatynowany tynk starej wieży: zacieki, ubytki z cegłą, plamy.
vec3 sesjaOldPlaster(vec3 base, vec2 p, float seed, float mpp) {
  float streak = sesjaNoise(vec2(p.x * 1.7 + seed * 11.0, p.y * 0.11));
  float cloud = 0.6 * sesjaNoise(p * 0.33 + seed * 5.0) + 0.4 * sesjaNoise(p * 1.3 + 3.0);
  vec3 c = base * (0.74 + 0.3 * cloud + 0.2 * streak);
  float hole = smoothstep(0.74, 0.8, 0.65 * sesjaNoise(p * 0.3 + seed * 23.0) + 0.35 * sesjaNoise(p * 1.7 + 8.0));
  vec2 bp = vec2(p.x / 0.27, p.y / 0.09); bp.x += 0.5 * mod(floor(bp.y), 2.0);
  vec2 bd = min(fract(bp), 1.0 - fract(bp)) * vec2(0.27, 0.09);
  float joint = (1.0 - smoothstep(0.006, 0.012 + mpp, min(bd.x, bd.y))) * sesjaFade(mpp / 0.09);
  vec3 brick = mix(X_BRICK * (0.6 + 0.35 * sesjaH21(floor(bp) + seed)), X_MORTAR * 1.5, 0.7 * joint);
  return mix(c, brick, hole * 0.7);
}
${GLSL_RAMP}
${GLSL_REMIZA}
vec3 sesjaExtra(vec3 base, vec4 b, vec3 k, vec3 wp, float mpp) {
  float mode = k.y, seed = k.z;
  if (mode > ${XR_MIN.toFixed(1)}) return sesjaRampLook(base, b, k, mpp);   // [rampy]
  if (mode > 16.5) return sesjaRemiza(base, b, k, wp, mpp);   // [miejsca]
  float u = b.x, v = b.y, L = b.z, H = b.w;
  if (mode < 0.5) {
    // balustrada: pręty co L, pochwyt i dolna listwa, w połowie wysokości rząd kółek
    float hw = max(0.014, 0.32 * mpp);
    float bar = abs(fract(u / L + 0.5) - 0.5) * L;
    float ring = abs(length(vec2(bar, v - H * 0.62)) - L * 0.36);
    bool rail = v > H - max(0.05, 0.7 * mpp) || v < max(0.04, 0.6 * mpp);
    // z daleka pręty są cieńsze niż piksel: zamiast pogrubiać je do pełnej ściany, zostaje co trzeci piksel
    if (mpp > L * 0.22) { if (!rail && sesjaH21(floor(gl_FragCoord.xy)) > 0.3) discard; return base; }
    if (!(rail || abs(bar - L * 0.5) < hw || (ring < hw * 0.8 && mpp < 0.05))) discard;
    return base;
  }
  if (mode < 1.5) {
    // kondygnacja dzwonnicy: lizeny narożne, trzy przeźrocza zamknięte łukiem, żaluzje, opaski, gzymsik podokienny
    vec3 wall = sesjaPlaster(base, vec2(u, v + wp.y * 0.0), seed);
    vec3 trim = base * 1.14, shade = base * 0.66;
    float x = u - L * 0.5, pil = 0.78;
    if (v < 0.42) return v > 0.34 ? shade : trim * (v < 0.1 ? 0.8 : 1.0);            // cokół kondygnacji
    if (v > H - 0.3) return shade * 1.1;
    if (abs(x) > L * 0.5 - pil) return wall * 1.07 * (abs(abs(x) - (L * 0.5 - pil)) < 0.05 ? 0.78 : 1.0);
    float bw = (L - 2.0 * pil) / 3.0, xi = clamp(floor((x + 1.5 * bw) / bw), 0.0, 2.0), xx = x - (xi - 1.0) * bw;
    float hw = bw * 0.27, sill = 1.15, hs = H - 1.5 - sill - hw;
    float d = sesjaArch(xx, v - sill, hw, hs);
    if (d < 0.0) {
      // żaluzje: ukośne listwy, jaśniejsza górna krawędź, cień pod łukiem
      float ph = fract((v - sill) / 0.3);
      float slat = smoothstep(0.0, 0.5, ph) * (1.0 - smoothstep(0.82, 0.9, ph));
      float deep = smoothstep(-0.02, -0.16, d);
      vec3 c = X_LOUVRE * (0.45 + 0.9 * slat) * mix(0.55, 1.0, deep);
      if (abs(xx) < 0.035) c = X_LOUVRE * 0.4;
      return mix(X_LOUVRE * 0.75, c, sesjaFade(mpp / 0.12));
    }
    if (d < 0.2) return trim * (d > 0.16 ? 0.74 : (d < 0.04 ? 0.8 : 1.0));           // opaska łuku
    float imp = v - (sill + hs);
    if (abs(xx) > hw && abs(imp) < 0.13) return trim * (imp < -0.06 ? 0.72 : 1.0);   // impost
    if (abs(abs(xx) - bw * 0.5) < 0.2 && v > sill - 0.05 && imp < 0.0) return trim * (abs(abs(xx) - bw * 0.5) > 0.16 ? 0.8 : 1.04);  // pilasterki
    if (v > sill - 0.3 && v < sill - 0.05) return trim * (v < sill - 0.24 ? 0.7 : 1.0);   // gzymsik podokienny
    if (v > H - 1.0 && v < H - 0.3) {
      float ax = fract(u / 0.5) - 0.5, ay = (v - (H - 1.0)) / 0.7;                    // fryz konsolkowy
      return (abs(ax) < 0.3 && ay < 0.62) ? wall * mix(1.0, 0.62, sesjaFade(mpp / 0.25)) : trim;
    }
    return wall;
  }
  if (mode < 2.5) {
    // trzon wieży ratusza: różowy tynk, białe boniowane naroża na przemian długie i krótkie
    vec3 wall = sesjaPlaster(base, vec2(u, v), seed) * (1.0 - 0.1 * smoothstep(1.2, 0.0, H - v));
    float e = min(u, L - u), row = floor(v / 0.46), fy = fract(v / 0.46);
    float w = mod(row, 2.0) < 0.5 ? 0.92 : 0.58;
    if (e < w) {
      float j = (1.0 - smoothstep(0.03, 0.05 + mpp / 0.46, min(fy, 1.0 - fy))) * sesjaFade(mpp / 0.2);
      float side = smoothstep(w - 0.05, w, e);
      return L_TRIM * (0.9 + 0.1 * sesjaH21(vec2(row, seed * 31.0 + step(u, L * 0.5)))) * (1.0 - 0.3 * j) * (1.0 - 0.22 * side);
    }
    if (e < w + 0.07) return wall * 0.8;
    return wall;
  }
  if (mode < 3.5) {
    // blacha na rąbek stojący: rąbki co L, poprzeczne łączenia arkuszy z przesunięciem, patyna i zacieki
    float col = floor(u / L), fx = fract(u / L);
    float kk = sesjaFade(mpp / (L * 0.5));
    float seamD = min(fx, 1.0 - fx) * L;
    float rib = 1.0 - smoothstep(0.012, 0.03 + mpp, seamD);
    float vv = v + 0.55 * mod(col, 2.0) + 0.3 * sesjaH21(vec2(col, seed));
    float cross = 1.0 - smoothstep(0.008, 0.02 + mpp, abs(fract(vv / 1.25) - 0.5) * 1.25);
    float tone = mix(0.5, sesjaH21(vec2(col, floor(vv / 1.25)) + seed * 7.0), kk);
    vec3 c = base * (0.8 + 0.3 * tone) * (0.88 + 0.2 * sesjaNoise(vec2(u * 1.3, v * 0.25) + seed * 9.0));
    c *= 1.0 - 0.3 * kk * rib * step(0.5, fx) - 0.16 * kk * cross;
    c += base * 0.22 * kk * rib * step(fx, 0.5);
    return c;
  }
  if (mode < 4.5) {
    // tarcza zegara: biała, brązowa obręcz, czarne cyfry (kreski godzin i kropki minut), wskazówki
    float r = length(b.xy);
    if (r > 1.0) return base * (r < 1.08 ? 0.6 : 1.0);
    if (r > 0.9) return X_RIM * (r > 0.96 ? 0.7 : 1.15);
    float a = atan(b.x, b.y) / 6.2831853;
    float hr = abs(fract(a * 12.0 + 0.5) - 0.5) / 12.0 * 6.2831853 * r;          // odległość łukowa od osi godziny
    float num = step(hr, 0.075) * step(0.6, r) * step(r, 0.83);
    float five = abs(fract(a * 60.0 + 0.5) - 0.5) / 60.0 * 6.2831853 * r;
    float dots = step(five, 0.02) * step(0.84, r) * step(r, 0.885);
    vec2 h1 = vec2(-0.42, 0.3), h2 = vec2(0.5, -0.56);
    float d1 = length(b.xy - h1 * clamp(dot(b.xy, h1) / dot(h1, h1), 0.0, 1.0));
    float d2 = length(b.xy - h2 * clamp(dot(b.xy, h2) / dot(h2, h2), 0.0, 1.0));
    if (num > 0.5 || dots > 0.5 || d1 < 0.065 || d2 < 0.045 || r < 0.09) return X_INK;
    sesjaEmit = L_TRIM * 0.05;
    return L_TRIM * (0.96 + 0.04 * sesjaNoise(b.xy * 3.0));
  }
  if (mode < 5.5) {
    // trzon kampanili: cokół, lizeny narożne, gzymsy kordonowe, okno w opasce; L < 0: ściana frontowa z portalem
    bool front = L < 0.0; L = abs(L);
    vec3 wall = sesjaPlaster(base, vec2(u, v), seed) * (1.0 - 0.12 * (1.0 - smoothstep(1.0, 3.0, v)));
    vec3 trim = base * 1.14;
    float x = u - L * 0.5;
    if (v < 1.1) return sesjaPlinth(u, v, 1.1, mpp) * vec3(1.05, 0.98, 0.88);
    if (v > H - 0.35) return base * 0.7;
    if (abs(x) > L * 0.5 - 0.78) return wall * 1.07 * (abs(abs(x) - (L * 0.5 - 0.78)) < 0.05 ? 0.78 : 1.0);
    float c1 = H * 0.42;
    if (abs(v - c1) < 0.2) return trim * (v < c1 - 0.12 ? 0.7 : 1.0);
    if (v < c1 - 0.2 && v > c1 - 0.38) return wall * 0.8;
    if (front && v < c1 - 0.5) {
      float d = sesjaArch(x, v - 0.3, 1.35, 3.3);
      if (d < 0.0) {
        if (v < 0.55) return L_PLINTH;
        if (v - 0.3 > 3.3) { if (d > -0.09 || abs(x) < 0.035 || abs(fract(atan(x, v - 3.6) / 1.0472 + 0.5) - 0.5) < 0.03) return trim; return sesjaGlass(vec2(4.0, 9.0) + seed, 0.7, 0.5); }
        if (d > -0.1 || abs(x) < 0.035) return L_CHDOOR * 0.5;
        float panel = step(0.1, abs(fract((v - 0.3) / 1.1) - 0.5)) * step(0.12, abs(abs(x) - 0.66));
        return L_CHDOOR * (0.8 + 0.3 * panel);
      }
      if (d < 0.34) return trim * (d > 0.29 ? 0.72 : (d < 0.05 ? 0.8 : 1.0));
      return wall;
    }
    // okno zamknięte łukiem z profilowaną opaską i gzymsikiem na konsolkach
    float y0 = c1 + (H - c1) * 0.3, hw = 0.72, hs = 2.1;
    float d = sesjaArch(x, v - y0, hw, hs);
    if (d < 0.0) {
      if (d > -0.07 || abs(x) < 0.03 || abs(v - y0 - hs) < 0.03 || abs(v - y0 - hs * 0.5) < 0.025) return L_DARK * 1.3;
      return sesjaGlass(vec2(2.0, 5.0) + seed, (v - y0) / (hs + hw), 0.4);
    }
    if (d < 0.26) return trim * (d > 0.21 ? 0.72 : (d < 0.05 ? 0.8 : 1.0));
    if (v - y0 > -0.32 && v - y0 < -0.04 && abs(x) < hw + 0.5) return trim * (v - y0 < -0.24 ? 0.7 : 1.0);
    if (abs(v - y0 - hs) < 0.1 && abs(x) < hw + 0.6) return trim * 0.95;
    return wall;
  }
  if (mode < 9.5) {
    if (mode > 7.5) {
      // machikuły: rząd arkadek na kroksztynach, pod łukami głęboki cień
      vec3 wall = sesjaOldPlaster(base, vec2(u, wp.y), seed, mpp);
      float pitch = L / max(1.0, floor(L / 0.95 + 0.5));
      float ax = (fract(u / pitch) - 0.5) * pitch, ay = v;
      float hw = pitch * 0.5 - 0.13;
      float d = sesjaArch(ax, ay + 0.2, hw, H * 0.5);
      if (d < 0.0) return wall * mix(0.3, 0.55, smoothstep(0.0, H * 0.7, v));
      return wall * (v > H - 0.18 ? 0.75 : 1.12);
    }
    // trzon starej wieży (H > 0) albo piętro zbiornika (H < 0)
    bool tank = H < 0.0; H = abs(H);
    vec3 wall = sesjaOldPlaster(base, vec2(u, wp.y), seed, mpp);
    float x = u - L * 0.5;
    if (!tank && v < 2.6) {
      vec3 st = sesjaFieldstone(vec2(u * 0.55, v * 0.55) + seed * 13.0, mpp) * 0.82;
      return v > 2.45 ? st * 0.6 : st;
    }
    if (tank) {
      if (v < 0.25 || v > H - 0.3) return wall * 0.62;
      // rząd okienek zbiornika i wąskie strzelnice
      float bw = L / 5.0, bi = floor(u / bw), xx = u - (bi + 0.5) * bw;
      float y = v - H * 0.5;
      if (abs(xx) < 0.34 && abs(y) < 0.62) return abs(xx) > 0.27 || abs(y) > 0.55 ? wall * 1.3 : vec3(0.03, 0.035, 0.04);
      return wall * 1.06;
    }
    // okienka w osi co kilka pięter, kilka małych poza osią; ciemne z jaśniejszą opaską
    float fl = floor((v - 4.0) / 6.4), y = v - 4.0 - fl * 6.4 - 2.4;
    float off = (sesjaH21(vec2(fl, seed * 77.0)) - 0.5) * L * 0.36 * step(0.5, mod(fl + floor(seed * 10.0), 2.0));
    float d = sesjaArch(x - off, y, 0.3, 0.75);
    if (v > 4.0 && v < H - 2.0) {
      if (d < 0.0) return vec3(0.025, 0.028, 0.032);
      if (d < 0.12) return wall * 1.28;
    }
    return wall * (1.0 - 0.18 * smoothstep(H - 1.2, H, v));
  }
  if (mode < 10.5) {
    // budynek bramny: biały tynk, ciemny cokół, okna zamknięte brązowymi okiennicami (L < 0: ściana gładka)
    bool plain = L < 0.0; L = abs(L);
    vec3 wall = base * (0.95 + 0.06 * sesjaNoise(vec2(u, v) * 1.6 + seed * 3.0)) * (1.0 - 0.1 * smoothstep(0.5, 0.9, sesjaNoise(vec2(u * 2.4, v * 0.3) + 4.0)));
    if (v < 0.42) return X_PLINTH * 0.72 * (0.9 + 0.15 * sesjaNoise(vec2(u * 4.0, v * 8.0))) * (v > 0.38 ? 0.7 : 1.0);
    wall *= 1.0 - 0.12 * (1.0 - smoothstep(0.42, 1.2, v));
    if (v > H - 0.16) return wall * (v > H - 0.05 ? 0.6 : 0.86);                    // gzyms pod okapem w cieniu
    if (plain) return wall;
    float nb = max(1.0, floor(L / 2.9 + 0.3)), bw = L / nb, x = u - (floor(u / bw) + 0.5) * bw;
    float y = v - 1.05, hw = 0.5, hh = 1.3;
    if (abs(x) < hw + 0.09 && y > -0.09 && y < hh + 0.09) {
      if (abs(x) > hw || y < 0.0 || y > hh) return X_SHUTTER * 0.55;                  // rama
      float plank = 0.82 + 0.18 * step(0.12, fract(x / 0.17 + 0.5));
      float rail = (abs(y - 0.2) < 0.05 || abs(y - hh + 0.2) < 0.05) ? 0.7 : 1.0;
      return X_SHUTTER * plank * rail * (abs(x) < 0.018 ? 0.5 : 1.0) * (0.9 + 0.2 * sesjaNoise(vec2(x * 9.0, y * 2.0)));
    }
    if (y > -0.18 && y < -0.09 && abs(x) < hw + 0.16) return wall * 0.8;             // parapet
    return wall;
  }
  if (mode < 11.5) {
    // duże drzwi dwuskrzydłowe: płyciny, listwa przymykowa, półkoliste nadświetle z promienistymi szprosami
    float x = u, y = v, hw = L;
    float sp = H - hw;                                                               // nasada łuku
    if (y > sp) {
      float r = length(vec2(x, y - sp));
      if (r > hw) return L_TRIM * (r > hw + 0.22 ? 0.82 : 1.0);
      if (r > hw - 0.09 || r < 0.16) return X_OAK * 0.7;
      float ray = abs(fract(atan(x, y - sp) / 0.5236 + 0.5) - 0.5) * 0.5236 * r;
      if (ray < 0.03 || abs(r - hw * 0.55) < 0.025) return X_OAK * 0.75;
      return sesjaGlass(vec2(floor(atan(x, y - sp) / 0.5236), 3.0) + seed, 0.8, 0.45);
    }
    if (abs(x) > hw) return L_TRIM * (abs(x) > hw + 0.22 ? 0.82 : 1.0);
    if (y > sp - 0.12) return X_OAK * 0.6;
    if (abs(x) > hw - 0.07 || abs(x) < 0.03) return X_OAK * 0.55;
    float leaf = abs(x) - hw * 0.5, py = y / sp;
    float inPanel = step(abs(leaf), hw * 0.5 - 0.2) * (step(0.06, py) * step(py, 0.3) + step(0.36, py) * step(py, 0.93));
    float bevel = inPanel * (1.0 - smoothstep(0.0, 0.05, min(hw * 0.5 - 0.2 - abs(leaf), min(abs(py - 0.33) * sp, min((py - 0.06) * sp, (0.93 - py) * sp)))));
    vec3 c = X_OAK * (0.9 + 0.22 * sesjaNoise(vec2(x * 22.0, y * 1.6) + seed)) * (1.0 + 0.16 * inPanel - 0.3 * bevel);
    if (abs(abs(x) - 0.12) < 0.02 && abs(y - 1.05) < 0.11) return ${gl(0xb08d4a)};   // klamki
    return c;
  }
  if (mode < 12.5) {
    // krzesełka: siedziska co 0,5 m z przerwą, jaśniejsze oparcie
    float f = fract(u / 0.5);
    if (f < 0.09 || f > 0.91) return vec3(0.16, 0.16, 0.17);
    return base * (0.84 + 0.2 * smoothstep(0.2, 0.5, abs(f - 0.5) * 2.0)) * (0.95 + 0.1 * sesjaH21(vec2(floor(u / 0.5), seed * 31.0)));
  }
  if (mode < 13.5) {
    // mur z kamienia polnego; H > 0: u góry betonowa nakrywa z cieniem pod okapnikiem
    if (H > 0.0 && v > H - 0.075) return base * (0.9 + 0.1 * sesjaNoise(vec2(u * 4.0, v * 30.0))) * (v < H - 0.06 ? 0.55 : 1.0);
    return sesjaFieldstone(vec2(u, v) + seed * 17.0, mpp) * (1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.25, v))) * (H > 0.0 ? 1.0 - 0.3 * smoothstep(H - 0.2, H - 0.075, v) : 1.0);
  }
  if (mode < 14.5) {
    // beton: odciski desek szalunku, żebra co L (gdy L > 0), zacieki i ciemniejsze plamy
    float board = (1.0 - smoothstep(0.006, 0.014 + mpp, abs(fract(v / 0.62) - 0.5) * 0.62)) * sesjaFade(mpp / 0.2);
    vec3 c = base * (0.86 + 0.14 * sesjaNoise(vec2(u * 0.9 + seed * 7.0, v * 0.09)) + 0.08 * sesjaNoise(vec2(u, v) * 2.3));
    c *= 1.0 - 0.14 * smoothstep(0.55, 0.85, sesjaNoise(vec2(u * 1.9, v * 0.16) + 21.0));
    c *= 1.0 - 0.12 * board;
    if (L > 0.0) { float fx = fract(u / L); c *= 0.9 + 0.2 * smoothstep(0.0, 0.5, abs(fx - 0.5) * 2.0) - 0.16 * (1.0 - smoothstep(0.0, 0.04 + mpp / L, min(fx, 1.0 - fx))); }
    return c;
  }
  if (mode < 15.5) {
    // siatka: cienkie nitki w obu kierunkach, z daleka rzednie do zera
    float hw = max(0.008, 0.28 * mpp);
    vec2 d = abs(fract(vec2(u, v) / L + 0.5) - 0.5) * L;
    if (min(L * 0.5 - d.x, L * 0.5 - d.y) > hw || mpp > 0.22) discard;
    return base;
  }
  // płot z płyt betonowych: słupki co 2,5 m, płyty po 0,5 m, u góry ażur z pionowych szczeblin
  float post = abs(fract(u / 2.5 + 0.5) - 0.5) * 2.5;
  vec3 c = base * (0.86 + 0.16 * sesjaNoise(vec2(u * 1.1, v * 2.4) + seed * 5.0) + 0.06 * sesjaNoise(vec2(u, v) * 9.0));
  c *= 1.0 - 0.18 * smoothstep(0.5, 0.85, sesjaNoise(vec2(u * 2.2, v * 0.3) + 12.0));
  if (post > 1.25 - 0.09) return c * 0.84;
  if (v > H - 0.5) {
    if (v > H - 0.07 || v < H - 0.44) return c * 0.92;
    if (abs(fract(u / 0.16) - 0.5) < 0.24) discard;
    return c * 0.9;
  }
  float j = (1.0 - smoothstep(0.006, 0.014 + mpp, abs(fract(v / 0.5) - 0.5) * 0.5 - 0.0)) * sesjaFade(mpp / 0.2);
  return c * (1.0 - 0.2 * step(abs(fract(v / 0.5)), 0.03)) * (1.0 - 0.0 * j) * (1.0 - 0.14 * (1.0 - smoothstep(0.0, 0.5, v)));
}
`;
