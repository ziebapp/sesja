// Paleta złotej godziny: światło, niebo, mgła i bazowe kolory nawierzchni (sRGB).
// Czyste stałe i model jasności bez three.js, żeby relacje jasności sprawdzały testy w Node.

export const LIGHT = {
  sun: { color: 0xffc38a, intensity: 5.0, elevationDeg: 12, azimuthDeg: 250 },
  // światło nieba: jasny, prawie neutralny krem z góry, brązowawe odbicie od ziemi z dołu
  hemi: { sky: 0xe8e4de, ground: 0x6e5d4e, intensity: 1.2 },
  // odbite ciepłe światło od nasłonecznionych fasad, z kierunku przeciwnego do słońca, bez cienia
  bounce: { color: 0xffb98a, intensity: 0.4, elevationDeg: 25 },
  fog: { color: 0xf0cfa4, density: 0.0032 },
  exposure: 1.4,
  shadow: { size: 50, bias: -0.0005, normalBias: 0.02 },   // size: bok rzutu ortograficznego w m
};

// Niebo: gradient od ciepłego horyzontu (= kolor mgły) przez krem do bladego błękitu w zenicie,
// pomarańczowa poświata wokół słońca i widoczna tarcza.
export const SKY = {
  horizon: LIGHT.fog.color,
  mid: 0xf3d9b6,        // ok. 5° nad horyzontem
  zenith: 0x8fb3d9,     // blady błękit
  glow: 0xffa860,       // poświata przy słońcu
  sun: 0xffe9c2,        // tarcza
  sunSizeDeg: 1.6,      // średnica kątowa tarczy (w grze większa niż w naturze)
  glowPower: 5,         // zawężenie poświaty
  sunBoost: 6,          // jasność tarczy przed mapowaniem tonów
};

// Bazowe kolory nawierzchni (sRGB 0..1) według indeksu SURFACES; wzory dokłada shader podłoża.
export const SURFACE_COLORS = [
  [0.47, 0.46, 0.45],   // asphalt: średni szary
  [0.78, 0.75, 0.70],   // slabs: jasne płyty
  [0.74, 0.66, 0.58],   // pavers: kostka, ciepła
  [0.66, 0.62, 0.57],   // sett
  [0.62, 0.58, 0.53],   // cobbles
  [0.64, 0.61, 0.56],   // yard: ubity żwir i beton podwórek
  [0.42, 0.53, 0.28],   // grass
  [0.78, 0.76, 0.71],   // stairs
  [0.26, 0.38, 0.44],   // water
  [0.84, 0.69, 0.46],   // osb
];

// Okna: szyba odbija niebo (emisja), część okien ciepło oświetlona od środka.
export const WINDOW = {
  reflectLow: 0xe9c9a2, reflectHigh: 0xa9c0d6, reflect: 0.3,   // odbicie nieba w szybie
  glass: 0x3a4250,                                             // kolor rozproszony szyby
  lit: 0xffc27a, litShare: 0.22, litStrength: 0.9,             // ciepłe światło w części okien
};

// Dachy ceglaste (sRGB hex) według `tint` budynku.
export const ROOF_COLORS = [0xa4513a, 0x9a4a35, 0xb05c40, 0x8f4632, 0xa85a3e, 0x96503c];

// --- model jasności (powtarza oświetlenie Lambert i ACES Filmic z three.js r188) ------------

export const hexToRgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
export const srgbToLinear = (c) => (c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4));
export const linearToSrgb = (c) => (c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 0.41666) - 0.055);
export const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const lin = (rgb) => rgb.map(srgbToLinear);

// Kierunek do słońca: x na wschód, y w górę, z na południe; azymut od północy (−z) zgodnie z ruchem wskazówek.
export function sunDirection(elevationDeg = LIGHT.sun.elevationDeg, azimuthDeg = LIGHT.sun.azimuthDeg) {
  const e = elevationDeg * Math.PI / 180, a = azimuthDeg * Math.PI / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
}

// Kierunek światła odbitego: azymut przeciwny do słońca, wyżej nad horyzontem.
export function bounceDirection() {
  return sunDirection(LIGHT.bounce.elevationDeg, LIGHT.sun.azimuthDeg + 180);
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Natężenie padające (liniowe RGB) na powierzchnię o normalnej n; inSun = false: w cieniu słońca.
export function irradiance(n, inSun, light = LIGHT) {
  const hs = lin(hexToRgb(light.hemi.sky)), hg = lin(hexToRgb(light.hemi.ground));
  const w = 0.5 * n[1] + 0.5;
  const out = [0, 1, 2].map((i) => (hg[i] + (hs[i] - hg[i]) * w) * light.hemi.intensity);
  const add = (hex, intensity, dir) => {
    const c = lin(hexToRgb(hex)), k = Math.max(0, dot(n, dir)) * intensity;
    for (let i = 0; i < 3; i++) out[i] += c[i] * k;
  };
  if (inSun) add(light.sun.color, light.sun.intensity, sunDirection(light.sun.elevationDeg, light.sun.azimuthDeg));
  add(light.bounce.color, light.bounce.intensity, sunDirection(light.bounce.elevationDeg, light.sun.azimuthDeg + 180));
  return out;
}

function acesFilmic(c, exposure) {
  const v = c.map((x) => x * exposure / 0.6);
  // macierze z tonemapping_pars_fragment (kolumny)
  const IN = [[0.59719, 0.07600, 0.02840], [0.35458, 0.90834, 0.13383], [0.04823, 0.01566, 0.83777]];
  const OUT = [[1.60475, -0.10208, -0.00327], [-0.53108, 1.10813, -0.07276], [-0.07367, -0.00605, 1.07602]];
  const mul = (m, x) => [0, 1, 2].map((r) => m[0][r] * x[0] + m[1][r] * x[1] + m[2][r] * x[2]);
  const fit = (x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081);
  return mul(OUT, mul(IN, v).map(fit)).map((x) => Math.min(1, Math.max(0, x)));
}

// Kolor na ekranie (sRGB 0..1) powierzchni o kolorze sRGB `rgb`, normalnej n, w słońcu albo w cieniu.
export function displayed(rgb, n, inSun, light = LIGHT) {
  const e = irradiance(n, inSun, light), a = lin(rgb);
  const out = a.map((x, i) => x / Math.PI * e[i]);
  return acesFilmic(out, light.exposure).map(linearToSrgb);
}

// Kolor na ekranie dla koloru liniowego przed mapowaniem tonów (np. niebo).
export function displayedLinear(linRgb, light = LIGHT) {
  return acesFilmic(linRgb, light.exposure).map(linearToSrgb);
}

// Kolor sRGB 0..1 jako literał GLSL vec3.
export const glslVec3 = (rgb) => `vec3(${rgb.map((x) => x.toFixed(4)).join(', ')})`;
