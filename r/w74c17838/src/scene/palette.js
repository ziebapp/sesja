// Paleta: mocne ciepłe słońce i chłodne cienie; światło, niebo, mgła i bazowe kolory nawierzchni (sRGB).
// Czyste stałe i model jasności bez three.js, żeby relacje jasności sprawdzały testy w Node.

export const LIGHT = {
  // Słońce: mocne, ciepłe, 30° nad horyzontem — sunlit do cienia na asfalcie ok. 3:1 (test palette).
  sun: { color: 0xffd6a0, intensity: 4.7, elevationDeg: 30, azimuthDeg: 250 },
  // światło nieba: z góry szaroniebieskie (cień na asfalcie ciemnoszary, tylko lekko chłodny — nie niebieski),
  // brązowawe odbicie od ziemi z dołu
  hemi: { sky: 0xb8c4da, ground: 0x6b6257, intensity: 2.5 },
  // odbite ciepłe światło od nasłonecznionych fasad: poziomo, z kierunku przeciwnego do słońca, bez cienia;
  // elewacja 0°, więc nie rozjaśnia płaskiego podłoża (cień z mapy światła gasi na nim tylko słońce)
  bounce: { color: 0xffc9a0, intensity: 0.5, elevationDeg: 0 },
  // mgła: scena (rider) jak dotąd gęstością `density`; siatki mapy mają mgłę od `start` metrów (gęstość
  // `mapDensity`) i dodatkowo przy granicy mapy: na ostatnich `edge` metrach do `edgeMax` (brzeg terenu
  // rozpływa się w mgle zamiast kończyć urwiskiem)
  fog: { color: 0xefd7b6, density: 0.0016, start: 120, mapDensity: 0.0026, edge: 14, edgeMax: 0.92 },
  exposure: 1.05,
  shadow: { size: 50, bias: -0.0005, normalBias: 0.02 },   // size: bok rzutu ortograficznego w m
};

// Niebo: ciepły horyzont (= kolor mgły), wyżej czysty błękit, miękkie chmury z szumu,
// poświata wokół słońca i widoczna tarcza.
export const SKY = {
  horizon: LIGHT.fog.color,
  mid: 0x9cc0ea,        // ok. 6° nad horyzontem: jasny błękit
  zenith: 0x3f7fd0,     // nasycony błękit
  glow: 0xffd9a0,       // poświata przy słońcu
  sun: 0xfff1d6,        // tarcza
  sunSizeDeg: 1.6,      // średnica kątowa tarczy (w grze większa niż w naturze)
  glowPower: 6,         // zawężenie poświaty
  sunBoost: 6,          // jasność tarczy przed mapowaniem tonów
  cloudLit: 0xfff6ea,   // chmura od strony słońca
  cloudShade: 0x8f9db5, // spód chmury: chłodny szary
  cloudCover: 0.48,     // 0..1: ile nieba zajmują chmury
  cloudEdge: [0.03, 0.13], // brzeg chmury: zakres szumu poniżej i powyżej progu pokrycia (węższy = ostrzejszy)
  horizonBand: 0.16,    // sin wysokości, do której sięga ciepły pas horyzontu (ok. 9°)
  cloudScale: 1.1,      // gęstość wzoru
};

// Bazowe kolory nawierzchni (sRGB 0..1) według indeksu SURFACES; wzory dokłada shader podłoża.
export const SURFACE_COLORS = [
  [0.47, 0.46, 0.45],   // asphalt: średni szary
  [0.76, 0.74, 0.70],   // slabs: jasne płyty betonowe
  [0.70, 0.58, 0.48],   // pavers: kostka, ciepła
  [0.64, 0.61, 0.57],   // sett
  [0.60, 0.57, 0.53],   // cobbles
  [0.60, 0.57, 0.52],   // yard: ubity żwir i beton podwórek
  [0.39, 0.49, 0.25],   // grass: przygaszona, oliwkowa zieleń (pasuje do ciepłej palety)
  [0.76, 0.74, 0.70],   // stairs
  [0.22, 0.38, 0.46],   // water
  [0.84, 0.69, 0.46],   // osb
];

// Gładki beton lany, którym wylane jest całe miasto (wszystkie twarde nawierzchnie z rastra: 0..5).
// walk: chodniki, place, podwórka; road: jezdnia, o ton ciemniejsza, żeby ulica dalej się czytała.
// Dylatacje cięte piłą: siatka `grid` m w układzie bloku, na jezdni poprzecznie co okres linii środkowej.
export const CONCRETE = {
  walk: [0.76, 0.74, 0.70], road: [0.62, 0.61, 0.59],
  grid: 3.0,            // m: bok pola dylatacji na blokach
  cut: 0.006,           // m: połowa szerokości nacięcia
  cutDark: 0.5,         // o ile nacięcie ciemniejsze od płyty
  roadQuad: 0.3,        // m: długość czworokąta niosącego nacięcie na jezdni
  roadInset: 0.06,      // m: nacięcie jezdni kończy się przed licem krawężnika
};

// Nawierzchnie rysowane tam, gdzie leżą naprawdę (shader podłoża). Asfalt: jezdnia i asfaltowe chodniki.
export const ASPHALT = { road: [0.345, 0.345, 0.355], walk: [0.42, 0.42, 0.425] };
// Kostki: betonowa chodników, granitowa (sett), bulwar (szara kostka, jasne płyty, czerwony klinkier, ciemne obrzeże).
export const PAVING = {
  pavers: [0.66, 0.65, 0.63], sett: [0.52, 0.52, 0.54],
  blvGrey: [0.58, 0.58, 0.57], blvSlab: [0.80, 0.79, 0.75], clinker: [0.60, 0.29, 0.21], edging: [0.36, 0.36, 0.37],
};
// Tafla wody: spokojna, ciemna, zielonkawa; edge: m pasa ciemniejszego przy brzegu; reflect: udział odbicia nieba
// przy płaskim spojrzeniu.
export const WATER_LOOK = { deep: [0.13, 0.27, 0.27], shallow: [0.19, 0.36, 0.33], sky: [0.66, 0.78, 0.90], edge: 1.8, edgeDark: 0.38, reflect: 0.6,
  shade: 0.3 };   // shade: ile cienia budynków (mapa światła) bierze tafla — cień o twardej krawędzi na wodzie wyglądał jak szew tafli
// Skarpa przy wodzie: mokry pas, kamienie, kępy trzcin (m od linii brzegowej).
export const SHORE_LOOK = { reach: 2.6, wet: 1.0, reed: 1.8, mud: [0.25, 0.23, 0.16], stone: [0.50, 0.49, 0.46], reedCol: [0.31, 0.37, 0.17] };

// Farba pozioma, beton krawężnika (lico i wierzch), stal torów.
export const PAINT = [0.90, 0.89, 0.85];
export const KERB = { face: [0.74, 0.73, 0.70], top: [0.70, 0.69, 0.66], width: 0.15 };

// Okna: szyba odbija niebo (emisja), część okien ciepło oświetlona od środka.
export const WINDOW = {
  reflectLow: 0x9d8f80, reflectHigh: 0x86aede, reflect: 0.34,  // odbicie w szybie: u dołu zabudowa, u góry niebo
  glass: 0x27303c,                                             // kolor rozproszony szyby
  lit: 0xffc27a, litShare: 0.14, litStrength: 0.9,             // ciepłe światło w części okien
};

// Fasady: cegła (czerwono-brązowa, wozówkowa, z fugą) albo ciepły tynk; wybór stałym hashem id budynku.
export const FACADE = {
  brickShare: 0.45,
  brick: [0x9a4a35, 0x8a3f2e, 0xa5563a, 0x7d3c30, 0xb0603f, 0x934836],
  mortar: 0xcbbfae,
  plaster: [0xe2cfa8, 0xe9d9bb, 0xd9bf98, 0xe6c79a, 0xd4c2a8, 0xecd6b0, 0xcdbfa6, 0xdfc39c],
  plinth: 0x77726b,         // cokół: szary kamień
  trim: 0xefe7d8,           // gzymsy, parapety, ramy
  frameDark: 0x2b2a2c,      // ciemna stolarka witryn i części okien
  door: 0x4a3526,
  // szyldy nad witrynami: jednolite pasy koloru, bez napisów i znaków
  fascia: [0x2f4a3c, 0x7a2f2a, 0x26384f, 0x3a3a3c, 0x8a6a2c, 0x5b2f4a],
};

// Dachy ceglaste (sRGB hex) według `tint` budynku.
export const ROOF_COLORS = [0xa4513a, 0x9a4a35, 0xb05c40, 0x8f4632, 0xa85a3e, 0x96503c];

// Drzewa: korony od ciepłej zieleni po ochrę (los na drzewo), pień.
export const TREE = { crown: [0x5f8f3a, 0x7a9a36, 0x93a23a, 0xb39a34, 0xc48a2e, 0x6a8f3c], trunk: 0x4a3828 };

// Balustrady i poręcze: czarna stal.
export const RAILING = { color: 0x1b1c1e, bar: 0.016, pitch: 0.12 };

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

// Gradacja filmowa po mapowaniu tonów: łagodna krzywa S w dziedzinie zbliżonej do percepcyjnej (pierwiastek),
// z punktem stałym w połowie. Ta sama funkcja siedzi w shaderze (scene.js, CustomToneMapping), więc model
// jasności poniżej i ekran się zgadzają. contrast 0 = samo ACES.
export const GRADE = { contrast: 0.2 };
export function gradeCurve(x, contrast = GRADE.contrast) {
  const g = Math.sqrt(Math.min(1, Math.max(0, x)));
  const s = g * g * (3 - 2 * g);
  const o = g + (s - g) * contrast;
  return o * o;
}
// GLSL tej samej krzywej (vec3 → vec3), nazwa funkcji: sesjaGrade.
export const GRADE_GLSL = `
vec3 sesjaGrade( vec3 c ) {
  vec3 g = sqrt( clamp( c, 0.0, 1.0 ) );
  vec3 o = mix( g, g * g * ( 3.0 - 2.0 * g ), ${GRADE.contrast.toFixed(3)} );
  return o * o;
}`;

function acesFilmic(c, exposure) {
  const v = c.map((x) => x * exposure / 0.6);
  // macierze z tonemapping_pars_fragment (kolumny)
  const IN = [[0.59719, 0.07600, 0.02840], [0.35458, 0.90834, 0.13383], [0.04823, 0.01566, 0.83777]];
  const OUT = [[1.60475, -0.10208, -0.00327], [-0.53108, 1.10813, -0.07276], [-0.07367, -0.00605, 1.07602]];
  const mul = (m, x) => [0, 1, 2].map((r) => m[0][r] * x[0] + m[1][r] * x[1] + m[2][r] * x[2]);
  const fit = (x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081);
  return mul(OUT, mul(IN, v).map(fit)).map((x) => gradeCurve(Math.min(1, Math.max(0, x))));
}

// Kolor na ekranie (sRGB 0..1) powierzchni o kolorze sRGB `rgb`, normalnej n, w słońcu albo w cieniu.
export function displayed(rgb, n, inSun, light = LIGHT) {
  const e = irradiance(n, inSun, light), a = lin(rgb);
  const out = a.map((x, i) => x / Math.PI * e[i]);
  return acesFilmic(out, light.exposure).map(linearToSrgb);
}

// Mnożnik koloru ekranu (sRGB, na kanał) dla cienia słońca na poziomej powierzchni o kolorze `rgb`:
// ekran w cieniu = ekran w słońcu × shadowTint. Tym mnoży tło rzutowany cień ridera na poziomie low,
// więc ma tę samą głębię i odcień co cienie budynków z mapy światła.
export function shadowTint(rgb = SURFACE_COLORS[0], light = LIGHT) {
  const up = [0, 1, 0], sun = displayed(rgb, up, true, light), shade = displayed(rgb, up, false, light);
  return shade.map((v, i) => v / sun[i]);
}

// Kolor na ekranie dla koloru liniowego przed mapowaniem tonów (np. niebo).
export function displayedLinear(linRgb, light = LIGHT) {
  return acesFilmic(linRgb, light.exposure).map(linearToSrgb);
}

// Kolor sRGB 0..1 jako literał GLSL vec3.
export const glslVec3 = (rgb) => `vec3(${rgb.map((x) => x.toFixed(4)).join(', ')})`;
