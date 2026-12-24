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
// [miejsca] kostka granitowa (alejki parku): ta sama klasa jazdy co beton (da się na niej stać i jechać), ale toczy się
// wyraźnie ciężej; dudnienie daje dźwięk (audio/samples.js: ROUGH).
export const COBBLE_CRR = 0.045;                           // między betonem (0,016) a kostką z tabeli materiałów (0,060): z 5 m/s dojeżdża 20 m
export const rideCrr = (surface) => (surface === Surface.COBBLES ? COBBLE_CRR : RIDE_CRR[RIDE_CLASS[surface] ?? RideClass.CONCRETE]);
export const EDGE_MATERIALS = ['steel','granite','wood','concrete'];
export const EDGE_MU = [0.10, 0.16, 0.20, 0.22];
const deg = Math.PI / 180;
export const VEHICLES = { skateboard: {
  drive:   { vCap: 6.944, cruise: 5.0, pushDv: 1.6, strokeT: 0.30, periodT: 0.65, brake: 3.0, stopSpeed: 0.3 },
  // vHill: prędkość, do której rozpędza zjazd (1,6 × cruise; tempo mnoży ją jak inne prędkości)
  roll:    { kAero: 0.004, kOver: 0.8, vHill: 8.0 },
  // Górki. climbAssist: przy odpychaniu pod górę znika taka część składowej grawitacji wzdłuż stoku
  // (podjazd ma być łatwy; puszczenie odpychania oddaje stok fizyce). staticSlope: na stoku do tej wartości
  // stojąca deska nie rusza sama (tarcie spoczynkowe); hamulec i pushHold trzymają na każdym.
  // capBlend: na tej części vHill przed limitem grawitacja zjazdu gaśnie do zera (gładki limit, bez szarpnięcia).
  // borderDecel: opóźnienie, z jakim jazda zwalnia przed granicą mapy (m/s²; liczone z vHill, gdy 0).
  hill:    { climbAssist: 0.9, staticSlope: 0.06, capBlend: 0.06 },
  // Skręt (steerOmegaLimit w steer.js). Pełne wychylenie daje prędkość kątową:
  //   do tightBelow — omegaMax (ciasne manewry przy przeszkodach), poniżej lowSpeed liniowo do 0;
  //   od tightBelow + tightBlend — min(v / rMin, aLatMax / v): promień nie mniejszy niż rMin i rosnący z v²
  //   (przyspieszenie boczne aLatMax; tempo mnoży je przez k); pomiędzy gładkie przejście.
  // W tempie „fast” (aLatMax 7): promień 3,5 m przy 3 m/s, 7 m przy 7 m/s, 11,6 m przy 9 m/s.
  // Pochylenie goni wychylenie ze stałą leanTau (w skręt) i leanTauBack (powrót do środka), bez przerzutu.
  // Kształt wychylenia (shapeSteer): martwa strefa deadZone, dalej sign·t^expo; wejście cyfrowe (klawisze, 0/±1)
  // narasta przez keyRamp i wraca przez keyRelease.
  // tightLock: od tego polecenia skrętu samo odpychanie nie rozpędza powyżej tightBelow (zawracanie w ulicy).
  steer:   { omegaMax: 2.4, aLatMax: 5.0, rMin: 3.5, tightBelow: 2.0, tightBlend: 1.0, tightLock: 0.9,
             leanTau: 0.22, leanTauBack: 0.16, scrub: 0.04, lowSpeed: 0.5,
             deadZone: 0.12, expo: 1.8, keyRamp: 0.18, keyRelease: 0.08 },
  steerSens: 1,                                         // czułość skrętu: mnoży limit prędkości kątowej; gra bierze ją z ustawień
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
  // Grind. Okno wejścia: krawędź do dist w poziomie (tempo mnoży dist przez k, najwyżej distMax; trzymany Grind
  // poszerza je ×holdWiden), najwyżej below pod deską i above nad nią. Zatrzask na krawędź trwa snapT, a przy
  // dalszym wejściu tyle, by deska nie jechała w bok szybciej niż snapSpeed.
  // Z przyciskiem (trzymany albo wciśnięty do buffer wcześniej): lot do maxAngle od krawędzi, vy ≤ maxVy.
  // Samo łapanie (P.autoGrind): tylko przy opadaniu, lot do autoAngle od krawędzi, prędkość wzdłuż krawędzi
  // ≥ minSpeed, krawędź co najmniej autoMinHeight nad podłożem obok niej (sondy heightProbe w bok; zwykły
  // krawężnik odpada), nie w niedokończonym triku, nie ta sama krawędź w ciągu sameEdgeT od zejścia z niej;
  // bez wybicia (zjazd, spadek) krawędź najwyżej below nad deską.
  // Odmiana z kąta deski do krawędzi przy przyziemieniu: do alongAngle 50-50 (drążek w tył 5-0, w przód
  // nosegrind), do angledAngle smith / feeble (drążek w przód crooked), dalej slajdy (boardslide / lipslide,
  // drążek noseslide / tailslide); drążek liczy się od variantStick. Deska zostaje pod tym kątem do krawędzi.
  // angleVariants: false (rower) — bez odmian z kąta: sprzęt staje równo z krawędzią, nazwę wybiera tabela trików
  // z kierunku przy przycisku, a przy samym łapaniu z drążka przód–tył.
  // Balans: λ rośnie od stableLambda·λ do λ w stableT; slajd trze ×slideMu i balansuje przód–tył.
  // Zejście z krawędzi w bok: drążek balansu od stepOffSteer trzymany dłużej niż stepOffHold w stronę, w którą
  // rider i tak się chyli (nie kontra: wejście·bal > −stepOffSlack; wychylenie trzymane od najazdu nie liczy się,
  // dopóki drążek raz nie wróci do środka), albo stuknięcie Grind po stepOffMinT; rider odchodzi w bok
  // stepOffSpeed (z prędkości jazdy: wolniej niż stepOffSpeed zejścia nie ma) z podskokiem stepOffHop,
  // o ile stepOffClear za bryłą jest wolne miejsce.
  grind:   { dist: 0.42, distMax: 0.55, holdWiden: 1.25, below: 0.10, above: 0.25, maxAngle: 35 * deg, minSpeed: 1.0,
             exitSpeed: 0.5, snapT: 0.05, snapSpeed: 6, buffer: 0.20, maxVy: 0.5, balOffset: 0.6, balAngle: 0.3,
             lambda0: 1.4, lambdaGrow: 0.35, inputK: 4,
             autoAngle: 50 * deg, autoMinHeight: 0.14, heightProbe: 0.30, sameEdgeT: 0.5,
             alongAngle: 20 * deg, angledAngle: 55 * deg, variantStick: 0.5, angleVariants: true,
             stableT: 0.8, stableLambda: 0.25, slideMu: 1.6,
             stepOffSteer: 0.7, stepOffHold: 0.15, stepOffSlack: 0.05, stepOffMinT: 0.25,
             stepOffSpeed: 1.3, stepOffHop: 0.9, stepOffClear: 0.3 },
  manual:  { lambda0: 1.8, lambdaGrow: 0.20, inputK: 6, bal0: 0.15, minEntry: 1.5, minSpeed: 0.8,   // łatwy balans: wolniejszy wzrost λ, mocniejsza kontra
             steerScale: 0.5, landWindow: 0.20 },
  // Balans manuala i grinda (ride-grind.js, stepBalance): szarpnięcie kick co kickPeriod w stronę przechyłu (kickToward);
  // ease × λ (0,7 = przechył narasta ok. 30% wolniej); strefa bezpieczna |b| < safe, w której narasta tylko ×inner;
  // damp 1/s tłumi rozpędzony znacznik; stickWins: drążek wychylony bardziej wyłącza przechył telefonu.
  // Cel (test/physics/balance-easy.test.js): leniwy gracz — kontra dopiero za 60% paska, 250 ms reakcji — trzyma
  // manual i grind 6 s; kto nie kontruje wcale, leży po ok. 3–5 s.
  balance: { kick: 0.105, kickPeriod: 0.4, kickToward: true, ease: 0.7, safe: 0.35, inner: 0.4, damp: 2, stickWins: 0.2 },
  balanceAssist: 1,                                     // mnoży λ balansu grinda i manuala (ustawienie „Ułatwienie balansu”)
  autoPush: false,                                      // samo odpychanie do drive.cruise; gra bierze je z ustawień
  autoGrind: false,                                     // samo łapanie krawędzi w locie (bez przycisku); gra bierze je z ustawień
  // Lądowanie. δ: kąt między deską a kierunkiem jazdy przy przyziemieniu (0..180°), liczony powyżej minSpeed.
  // δ ≤ cleanAngle: czysto — deska dociąga się do kierunku jazdy w alignT, prędkość × loss i dodatkowo strata
  // rosnąca płynnie od freeAngle (0) do cleanAngle (angleLoss). cleanAngle < δ ≤ slideMax: z trzymanym kierunkiem
  // (|skręt| > slideSteer) powerslide — hamowanie slideDecel, obrót deski slideYawRate, koniec bliżej niż
  // slideAlign od osi jazdy albo poniżej slideMinSpeed; bez kierunku gleba angle. δ > slideMax: lądowanie tyłem
  // (switch), ze stratą jak dla 180° − δ. maxVy: składowa prostopadła do podłoża (twarde lądowanie).
  // Żadna z tych liczb nie skaluje się z tempem.
  landing: { cleanAngle: 60 * deg, slideMax: 120 * deg, freeAngle: 15 * deg, angleLoss: 0.25, alignT: 0.2,
             slideDecel: 9, slideYawRate: 360 * deg, slideAlign: 10 * deg, slideMinSpeed: 1, slideSteer: 0.3,
             powerslide: true,                          // false: lądowanie bokiem to zawsze gleba (rower)
             maxVy: 10, loss: 0.97, minSpeed: 1 },
  // getUp: końcówka gleby, w której rider wstaje i (gdy leży na przeszkodzie albo przy niej) przechodzi płynnie
  // na wolne miejsce obok (standUp); wstawanie zaczyna się, gdy poślizg się skończy, najpóźniej w bail.time
  bail:    { time: 1.5, slideDecel: 10, clampUp: 0.5, getUp: 0.5 },   // clampUp: okno dociągania do podłoża w górę
  // Miejsce wstawania po glebie (chooseStandPoint w standup.js): płaskie podłoże do jazdy na poziomie najazdu,
  // clear od każdej przeszkody, szukane na pierścieniach co ringStep do maxDist w dirs kierunkach; sideBias
  // mnoży odległość miejsc z boku (×(1 + sideBias)) i z przodu (×(1 + 2·sideBias)) względem miejsc za riderem.
  // levelTol: dopuszczalna różnica wysokości podłoża w kole clear; riseTol: o ile miejsce może leżeć wyżej niż
  // poziom najazdu; headroom / drop: okno sondy podłoża nad i pod tym poziomem; minNy: płaskość.
  // Na terenie poziomy liczą się ponad pole wysokości (stok jest „płaski”): hillNy — najbardziej strome podłoże,
  // na którym rider wstaje; meshTol — o ile siatka podłoża może odejść od pola w kole clear; hillRise — zamiast
  // riseTol (siatka odchodzi od pola na kilku metrach bardziej niż wysokość krawężnika; wierzch przeszkody i tak odpada).
  standUp: { clear: 0.6, maxDist: 4, ringStep: 0.4, dirs: 16, sideBias: 1, levelTol: 0.03, riseTol: 0.05,
             headroom: 2, drop: 3, minNy: 0.995, hillNy: 0.93, meshTol: 0.05, hillRise: 0.35 },
  safe:    { period: 0.5, minY: -10, margin: 5 },        // minY poniżej najgłębszego spadku z glebą hardLanding
} };
// Ustawienie „Czułość skrętu”: mnożnik limitu prędkości kątowej (P.steerSens).
export const STEER_SENS = { low: 0.75, mid: 1, high: 1.3 };
export const STEER_SENS_DEFAULT = 'mid';
// Przenoszenie ławek (zadanie 17a): zasięg i chód z ławką, położenie w rękach, kontrola miejsca.
export const CARRY = { reach: 1.5, maxPickSpeed: 1.0, walkSpeed: 2.0, walkAccel: 6, turnRate: 2.0, holdDist: 0.9, holdLift: 0.55, stepUp: 0.20, dropMax: 0.25, markerClear: 0.6, checkEvery: 6 };
// Ciało pieszego (niesienie ławki, zejście ze sprzętu): promień, wysokość i najbardziej strome podłoże.
// Te same liczby co kolizja deski, ale niezależne od wybranego sprzętu.
export const WALK = { radius: 0.20, height: 1.7, minNy: 0.64 };

// --- BMX 20" do streetu (docs/koncept/bmx-projekt-szkic.md, pkt 5) ---
// Ustalenia użytkownika: bez hamulca (stopa na oponie: brake 2,0 po brakeDelay 0,25 s), piasta freecoaster,
// cztery pegi, hop realny (0,60 m z rozpędu, 0,39 m z miejsca).
// Blok ze szkicu. Pola, których fizyka jeszcze nie czyta (contact, drive.kind/accel/development/brakeDelay/hub,
// roll.crr/stairsUp, steer.rMin, pop.pullT/manualScale/fakieScale, air.yawTau, collide.stepUpLifted…,
// grind.variants…, manual.nose, stall, wallride, pump, fakie, pivot, bail.stepOff*), czekają na zadania 3–13.
const BMX = {
  // rozstaw osi i promień koła: sondy kół do pozy, oś prowadząca do kolizji
  contact: { wheelbase: 0.945, wheelR: 0.26, reach: 0.35 },
  drive:   { kind: 'pedal', vCap: 9.72, cruise: 5.5, accel: 2.6, development: 4.54,
             brake: 2.0, brakeDelay: 0.25, stopSpeed: 0.3, hub: 'freecoaster',
             autoOffAfterLand: 0.5 },
  roll:    { kAero: 0.0035, kOver: 0.8, stairsUp: 8, vHill: 8.8,   // vHill: limit zjazdu 1,6 × cruise jak na desce
             //     asfalt płyty  kostka bruk-c kocie  podw.  trawa schody woda osb
             crr: [0.008, 0.010, 0.014, 0.022, 0.035, 0.015, 0.08, 0.05, 0, 0.009] },
  steer:   { omegaMax: 2.4, aLatMax: 7.5, rMin: 1.3, leanTau: 0.16, scrub: 0.03, lowSpeed: 0.3 },
  pop:     { hMin: 0.15, hMax: 0.60, crouchFull: 0.40, standFactor: 0.65, speedRef: 4,
             pullT: 10 / 120, manualScale: 0.9, grindScale: 0.6, fakieScale: 0.75, coyote: 0.06 },
  air:     { yawRate: 560 * deg, yawTau: 0.08, steerSpin: { lockAfterPress: 0.15 }, probeDown: 10 },
  collide: { radius: 0.30, height: 1.6, stepUp: 0.06, stepUpLifted: 0.16, liftedLoss: 0.9,
             bailNormalSpeed: 3.0, minNy: 0.64, wallKeep: 0.6, wallTurn: 6, groundReach: 0.05,
             leadAxle: true, yawProbe: true,
             noseDive: { maxSpeed: 2.0, minDrop: 0.3, loss: 0.8 } },
  grind:   { pegs: 4, types: ['ledge', 'rail'], contactY: 0.24, sideOffset: 0.12, minDrop: 0.26, slopeMinDepth: 0.10,
             narrow: 0.12, probeNear: 0.04, probeWindow: 0.05,
             angleVariants: false,                       // pegi: rower równo z krawędzią, wariant z tabeli BMX (kierunek), nie z kąta
             dist: 0.35, below: 0.10, above: 0.08, maxAngle: 35 * deg, minSpeed: 1.0, exitSpeed: 0.4,
             snapT: 0.06, buffer: 0.20, maxVy: 0.5, balOffset: 0.5, balAngle: 0.3,
             lambdaGrow: 0.25, inputK: 4, ledgeStop: 0.3,
             pitch: { lambdaGrow: 0.30, inputK: 5 },
             exitPush: { open: 0.8, onto: 1.4 },
             variants: {
               doublePeg: { dir: 'C',   axis: 'side',  lambda: { ledge: 0.9,  rail: 1.5  }, mu: 1.0,  need: null,        fallback: null,        pitch: 0 },
               icepick:   { dir: 'D',   axis: 'pitch', lambda: { ledge: 1.9,  rail: 1.9  }, mu: 1.0,  need: null,        fallback: null,        pitch: 30 * deg },
               toothpick: { dir: 'U',   axis: 'pitch', lambda: { ledge: 2.3,  rail: 2.3  }, mu: 1.0,  need: null,        fallback: null,        pitch: -28 * deg },
               feeble:    { dir: 'T',   axis: 'side',  lambda: { ledge: 0.65, rail: 1.05 }, mu: 0.6,  need: 'topOrRail', fallback: 'doublePeg', pitch: 15 * deg },
               smith:     { dir: 'TU',  axis: 'side',  lambda: { ledge: 0.65, rail: 1.05 }, mu: 0.6,  need: 'topOrRail', fallback: 'toothpick', pitch: -15 * deg },
               crooked:   { dir: 'TD',  axis: 'side',  lambda: { ledge: 1.7,  rail: 1.7  }, mu: 1.1,  need: 'narrow',    fallback: 'feeble',    pitch: 0 },
               lucE:      { dir: 'A',   axis: 'side',  lambda: { ledge: 1.0,  rail: 1.0  }, mu: 1.25, need: 'ledge',     fallback: 'doublePeg', pitch: -10 * deg },
             } },          // dir: C brak, U/D względem kierunku jazdy, T do krawędzi, A od krawędzi (AU → U, AD → D)
  manual:  { lambda0: 1.3, lambdaGrow: 0.18, inputK: 5, bal0: 0.12, minEntry: 1.5, minSpeed: 0.8,
             steerScale: 0.6, landWindow: 0.20,
             nose: { lambda0: 2.2, lambdaGrow: 0.40, minEntry: 2.0, maxEntry: 6.0 } },
  stall:   { dist: 0.40, below: 0.10, above: 0.20, minAngle: 35 * deg, hold: 1.5, snapT: 0.06,
             maxSpeed: { tap: 3.0, footjam: 2.5 }, bal0: 0.12, balSpeed: 0.2,
             lambda0: 1.6, lambdaGrow: 0.5, inputK: 5, hopOutH: 0.30, hopOutV: 1.2, softDrop: 0.6 },
  wallride:{ minSpeed: 3.5, maxAngle: 45 * deg, minHeight: 0.15, keep: 0.92, minT: 0.25,
             pushOff: 1.5, pushUp: 1.0, dropVy: 3.0 },
  pump:    { auto: 0.05, crouch: 0.08, minSlope: 0.08 },        // Δv = k·v·|Δθ| na załamaniu wklęsłym w zjeździe
  fakie:   { steerScale: 0.6, pedalBrake: 2.0, outMaxSpeed: 5.0, outKeep: 0.75, lineHold: 2.5 },
  pivot:   { kickMaxSpeed: 1.5, kickMinSlope: 15 * deg, stickMin: 0.9, stickHold: 0.35 },
  balance: { kick: 0.084, kickPeriod: 0.45 },             // reszta pól łatwego balansu jak na desce (warstwy niżej)
  balanceAssist: 1,
  autoPush: false,
  foil: false,                                          // FOIL: pump foil tylko na desce; rower w wodzie wraca na brzeg jak dawniej
  // Lądowanie roweru: czysto do maxAngle od kierunku jazdy (przodem albo tyłem — fakie), między nimi gleba.
  // Bez powerslide'u: koła nie szurają bokiem. freeAngle: do tego kąta bez straty prędkości.
  landing: { maxAngle: 25 * deg, cleanAngle: 25 * deg, slideMax: 155 * deg, freeAngle: 10 * deg, powerslide: false,
             maxVy: 11.5, loss: 0.97, minSpeed: 1 },
  bail:    { time: 1.5, stepOffTime: 0.8, stepOffMaxSpeed: 4.0, slideDecel: 10, clampUp: 0.5 },
  safe:    { period: 0.5, minY: -10, margin: 5 },
};
// Dopóki fizyka roweru nie jest napisana (zadania 3–7), rower jedzie kodem deski. Dwa pola ze szkicu mają tam
// inne znaczenie i zostają na razie z wartością deski; zadanie, które wprowadza właściwy kod, usuwa swój wpis:
//   grind.above — w szkicu okno liczone od pega (r.y + contactY); dziś od spodu kół, więc 0,08 odcinałoby grindy (zad. 7)
//   collide.bailNormalSpeed — 3,0 miało być łagodniejsze od deski (wtedy 2,5); deska ma dziś 5,5 i inną regułę gleby (zad. 5)
export const BMX_INTERIM = {
  grind:   { above: VEHICLES.skateboard.grind.above },
  collide: { bailNormalSpeed: VEHICLES.skateboard.collide.bailNormalSpeed },
};
// Warstwy: deska (pola, które czyta dzisiejsza fizyka, a szkic ich nie ma: pushDv, strokeT, grind.lambda0…)
// ← blok BMX ← wartości przejściowe. Grupy łączone pole po polu, liczby i tablice podmieniane.
function layer(...layers) {
  const out = {};
  for (const src of layers) {
    for (const [k, v] of Object.entries(src)) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...out[k], ...v } : v;
    }
  }
  return out;
}
VEHICLES.bmx = layer(VEHICLES.skateboard, BMX, BMX_INTERIM);
