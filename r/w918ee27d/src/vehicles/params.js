// Jedyne miejsce z liczbami strojenia fizyki.
export const DT = 1 / 120, G = 9.81;
export const SURFACES = ['asphalt','slabs','pavers','sett','cobbles','yard','grass','stairs','water','osb'];
export const Surface = { ASPHALT:0, SLABS:1, PAVERS:2, SETT:3, COBBLES:4, YARD:5, GRASS:6, STAIRS:7, WATER:8, OSB:9 };
export const CRR = [0.018, 0.025, 0.040, 0.060, 0.090, 0.030, 0.35, 0.15, 0, 0.022];   // opory materiałów z mapy
// Całe miasto wylane gładkim betonem: raster mapy dalej mówi, co leży pod spodem (asphalt, pavers, sett…),
// a jazda i dźwięk pytają o klasę jazdy. Twarde nawierzchnie mają jedną klasę `concrete`;
// trawa, schody, woda i OSB zostają sobą. Kolizja i wypiek mapy tego nie widzą.
export const RIDE_CLASSES = ['concrete', 'grass', 'stairs', 'water', 'osb'];
export const RideClass = { CONCRETE: 0, GRASS: 1, STAIRS: 2, WATER: 3, OSB: 4 };
export const RIDE_CLASS = [0, 0, 0, 0, 0, 0, 1, 2, 3, 4];      // indeks: Surface
export const CONCRETE_CRR = 0.016;                             // gładki beton: tuż poniżej dawnego asfaltu
export const RIDE_CRR = [CONCRETE_CRR, CRR[Surface.GRASS], CRR[Surface.STAIRS], CRR[Surface.WATER], CRR[Surface.OSB]];   // indeks: RideClass
// Opór toczenia nawierzchni z mapy; nieznana wartość (np. −1 poza mapą) jedzie jak beton.
export const rideCrr = (surface) => RIDE_CRR[RIDE_CLASS[surface] ?? RideClass.CONCRETE];
export const EDGE_MATERIALS = ['steel','granite','wood','concrete'];
export const EDGE_MU = [0.10, 0.16, 0.20, 0.22];
const deg = Math.PI / 180;
export const VEHICLES = { skateboard: {
  drive:   { vCap: 6.944, cruise: 5.0, pushDv: 1.6, strokeT: 0.30, periodT: 0.65, brake: 3.0, stopSpeed: 0.3 },
  roll:    { kAero: 0.004, kOver: 0.8 },
  steer:   { omegaMax: 2.4, aLatMax: 6.5, leanTau: 0.12, scrub: 0.04, lowSpeed: 0.5 },   // poniżej lowSpeed ω liniowo do 0
  pop:     { hMin: 0.12, hMax: 0.50, crouchFull: 0.45, standFactor: 0.8, speedRef: 3, grindScale: 0.8, coyote: 0.06 },
  air:     { yawRate: 560 * deg, probeDown: 10 },
  // Kontakt z przeszkodą (classifyContact w ride-ground.js): próg do rollUp przejeżdża się ze stratą rollKeep,
  // przeszkoda do lowObstacle (krawężnik, niski murek, obrzeże donicy) tylko zatrzymuje, wyższa wywraca dopiero
  // powyżej bailNormalSpeed w głąb i bliżej niż bailAngle od normalnej. bailNormalSpeed nie skaluje się z tempem.
  // stopBelow: po uderzeniu bardziej na wprost niż wzdłuż zostaje mniej niż tyle → rider stoi (pushHold).
  // stumble*: potknięcie (flaga dla animacji) po uderzeniu szybszym niż stumbleSpeed.
  // contactT / contactAngle: styk z przeszkodą o tej samej normalnej (do contactAngle) w ciągu contactT od poprzedniego
  // to ten sam kontakt, nie nowe uderzenie; contactProbe: długość sondy prostopadłej do lica w trwającym styku.
  // airClip: w locie przy opadaniu krawędź najwyżej tyle nad stopami kończy się lądowaniem na wierzchu,
  // clipInset za krawędzią.
  collide: { radius: 0.20, height: 1.7, stepUp: 0.02, rollUp: 0.04, rollKeep: 0.98, lowObstacle: 0.30,
             bailNormalSpeed: 5.5, bailAngle: 35 * deg, stopBelow: 1.0, stumbleT: 0.35, stumbleSpeed: 1.5,
             airClip: 0.15, clipInset: 0.02, minNy: 0.64,
             wallKeep: 0.7, wallTurn: 8, contactT: 0.5, contactAngle: 10 * deg, contactProbe: 0.01, groundReach: 0.05 },
  grind:   { dist: 0.30, below: 0.10, above: 0.25, maxAngle: 35 * deg, minSpeed: 1.0, exitSpeed: 0.5,
             snapT: 0.05, buffer: 0.20, maxVy: 0.5, balOffset: 0.6, balAngle: 0.3,
             lambda0: 1.4, lambdaGrow: 0.35, inputK: 4 },
  manual:  { lambda0: 1.8, lambdaGrow: 0.25, inputK: 5, bal0: 0.15, minEntry: 1.5, minSpeed: 0.8,
             steerScale: 0.5, landWindow: 0.20 },
  balance: { kick: 0.15, kickPeriod: 0.4 },
  balanceAssist: 1,                                     // mnoży λ balansu grinda i manuala
  autoPush: false,                                      // samo odpychanie do drive.cruise; gra bierze je z ustawień
  landing: { maxAngle: 30 * deg, maxVy: 10, loss: 0.97, minSpeed: 1 },   // maxVy: składowa prostopadła do podłoża
  bail:    { time: 1.5, slideDecel: 10, clampUp: 0.5 },   // clampUp: okno dociągania do podłoża w górę
  safe:    { period: 0.5, minY: -10, margin: 5 },        // minY poniżej najgłębszego spadku z glebą hardLanding
} };
// Przenoszenie ławek (zadanie 17a): zasięg i chód z ławką, położenie w rękach, kontrola miejsca.
export const CARRY = { reach: 1.5, maxPickSpeed: 1.0, walkSpeed: 2.0, walkAccel: 6, turnRate: 2.0, holdDist: 0.9, holdLift: 0.55, stepUp: 0.20, dropMax: 0.25, markerClear: 0.6, checkEvery: 6 };
