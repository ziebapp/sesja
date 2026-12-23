// Cień kontaktowy pod riderem: rozmiar, krycie i miękkość brzegu z wysokości nad podłożem.
// Czysta funkcja, bez three.js. Przy podłożu plama jest ciasna i ciemna; im wyżej rider, tym większa
// i bledsza, ale środek zostaje ciemny na wysokościach ollie (krycie ≥ 0,55 do 0,6 m), żeby skok było
// widać od razu także w cieniu budynku i bez map cieni (poziom jakości low).

export const SHADOW = {
  length: 1.18, width: 0.66,     // m: osie elipsy przy podłożu (wzdłuż deski i w poprzek); deska ok. 0,90 × 0,225 m
  opacity0: 0.68,                // krycie w środku przy podłożu
  opacityHigh: 0.46,            // krycie na wysokości fadeH
  opacityFar: 0.10,              // krycie na wysokości farH i wyżej
  fadeH: 1.5, farH: 6,           // m
  // Skala rośnie umiarkowanie: wysokość czyta się z odstępu między deską a ciemną plamą, nie z rozmycia.
  grow: 0.45, growFar: 0.6,      // przyrost skali do fadeH i dalej do farH
  // część promienia zajęta przez miękki brzeg: przy podłożu, na wysokości fadeH, na farH
  soft0: 0.45, softMid: 0.55, softHigh: 0.8,
  core0: 0.42, core1: 0.68,      // ciemny rdzeń (część promienia): pełne krycie do core0, zanika do core1
};

const clamp01 = v => (v > 0 ? (v < 1 ? v : 1) : 0);

// height: m nad podłożem (wartości ujemne i nieliczbowe liczą się jak 0).
// Zwraca out: { scale, opacity, soft } — skala osi elipsy, krycie środka, miękkość brzegu 0..1.
export function shadowShape(height, out = {}) {
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  const t = clamp01(h / SHADOW.fadeH);
  const e = t * (2 - t);                       // rozmiar rośnie szybko już nisko: mały skok też widać
  const far = clamp01((h - SHADOW.fadeH) / (SHADOW.farH - SHADOW.fadeH));
  out.scale = 1 + SHADOW.grow * e + SHADOW.growFar * far;
  out.opacity = SHADOW.opacity0 + (SHADOW.opacityHigh - SHADOW.opacity0) * t
    + (SHADOW.opacityFar - SHADOW.opacityHigh) * far;
  out.soft = SHADOW.soft0 + (SHADOW.softMid - SHADOW.soft0) * e + (SHADOW.softHigh - SHADOW.softMid) * far;
  return out;
}

// --- rzutowany cień słońca (poziom low, bez map cieni) ----------------------------------------------
// Sylwetka ridera rzucona na podłoże wzdłuż kierunku cienia. slope = shadowSlope(sunDirection()):
// poziomy wektor, o który przesuwa się cień punktu na każdy metr jego wysokości nad podłożem.
export const SUN_SHADOW = {
  bodyH: 1.6,        // m: wysokość jadącego ridera (lekko ugięte kolana) od spodu kół
  width: 0.95,       // m: szerokość plamy (ramiona z zapasem na miękki brzeg)
  pad: 0.14,         // m: zapas na miękki brzeg na obu końcach
  soft0: 0.10, softHigh: 0.22, softH: 2,   // miękkość brzegu (część półszerokości) przy podłożu i od softH m
  maxH: 30,          // m: wyżej cień już nie odjeżdża dalej (rider poza mapą, sonda bez podłoża)
};

// height: m od spodu kół do podłoża pod riderem. Zwraca out:
//   footX, footZ  — przesunięcie cienia stóp od punktu pod riderem (0 na podłożu: cień zaczyna się pod deską),
//   headX, headZ  — przesunięcie cienia czubka głowy,
//   length        — długość sylwetki na płaskim podłożu (bez zapasu), ax, az — jednostkowy kierunek cienia,
//   soft          — miękkość brzegu 0..1.
export function sunShadowShape(height, slope, out = {}) {
  const h = Number.isFinite(height) && height > 0 ? Math.min(height, SUN_SHADOW.maxH) : 0;
  const sx = slope[0], sz = slope[1], sl = Math.hypot(sx, sz);
  out.footX = sx * h; out.footZ = sz * h;
  out.headX = sx * (h + SUN_SHADOW.bodyH); out.headZ = sz * (h + SUN_SHADOW.bodyH);
  out.length = SUN_SHADOW.bodyH * sl;
  out.ax = sl > 0 ? sx / sl : 0; out.az = sl > 0 ? sz / sl : 1;
  out.soft = SUN_SHADOW.soft0 + (SUN_SHADOW.softHigh - SUN_SHADOW.soft0) * clamp01(h / SUN_SHADOW.softH);
  return out;
}
