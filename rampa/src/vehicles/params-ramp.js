// Strojenie jazdy po rampie analitycznej (physics/ride-ramp.js): pompowanie, coping, air, stalle.
// Osobny plik obok params.js; fillParams (select.js) wpisuje zestaw sprzętu do P.ramp.
const deg = Math.PI / 180;

const BASE = {
  captureY: 0.4,            // m: tyle od powierzchni rampy wolno być, żeby jazda po ziemi przeszła w jazdę po rampie
  // Pompowanie. Przysiad (trzymany skok) narasta w crouchIn, wyprost (puszczenie) trwa crouchOut. Na łuku wyprost
  // dodaje prędkość: dv = (pumpV0 + pumpK·v) · pumpH / R na pełny ruch (jak skrócenie promienia toru środka ciężkości
  // o pumpH, ze stałą częścią, żeby ruszyć z małej prędkości); przysiad na łuku zabiera v · pumpH / R; na płaskim
  // i w pionie nic nie kosztuje. Powyżej energii lotu maxAir nad coping
  // pompowanie już nie dokłada.
  crouchIn: 0.16, crouchOut: 0.12,
  pumpH: 0.8, pumpV0: 2.4, pumpK: 0.32, pumpLoss: 1, maxAir: 3.2,
  // Sama jazda (auto-pompowanie, P.autoPump, domyślnie włączone): rider rozpędza się sam w stronę, w którą jedzie —
  // napęd driveAcc wzdłuż rampy do energii docelowej: wysokość copingu plus dojazd do rury z prędkością lipSpeed,
  // więc bez żadnego wejścia po 3–4 przejazdach robi triki na copingu (stall, pod kątem grind) i nie wylatuje.
  // Trzymany skok (przysiad) ładuje wylot: charge rośnie do 1 w chargeT i podnosi energię docelową o airMax metrów,
  // napęd rośnie do driveAccCrouch; puszczenie przy copingu to wybicie. Drążek w stronę jazdy mnoży napęd przez
  // driveStick. Nad energią docelową (po airze) rider wytraca driveBleed, dopóki nie wróci do wysokości copingu.
  // Przysiad na łuku z samą jazdą nic nie zabiera. Wyłączone auto-pompowanie = czysta fizyka: opory toczenia crr·G
  // i powietrza kAero·v², odpychanie na płaskim do pushMax, pompowanie ręczne.
  lipSpeed: 0.75, driveAcc: 1.2, driveAccCrouch: 4.5, driveStick: 1.4, driveBleed: 0.8, bleedBand: 0.1,
  chargeT: 1.0, chargeFall: 0.25, airMax: 2.0,
  crr: 0.005, kAero: 0.002,
  pushMax: 3.5,             // m/s: odpychanie na płaskim dnie rozpędza najwyżej do tego (bez samej jazdy)
  // Sterowanie w układzie ekranu (kamera z boku). Drążek nie hamuje: przeciw jeździe nic nie robi, a wolniej niż
  // turnSpeed na płaskim obraca ridera do tej ściany i rusza (turnAcc); hamuje tylko przycisk hamulca (brakeAcc). Drążek góra / dół prowadzi w poprzek rampy
  // do carveSpeed (carveAcc), puszczony — ruch w bok wygasa (carveDecay). Na podeście drążek prowadzi wprost (deckSpeed).
  brakeAcc: 5, turnSpeed: 0.8, turnAcc: 3,
  carveSpeed: 2.6, carveAcc: 7, carveDecay: 4, leanRate: 2.5,
  deckSpeed: 2.2, deckAcc: 8,
  // Wjazd i wyjazd bokiem przez płaskie dno: po wjeździe prędkość obraca się do bliższej ściany (alignRate rad/s,
  // najdłużej alignT), także z trzymanym drążkiem — drążek w poprzek trzymany od wjazdu liczy się dopiero po powrocie
  // do środka; bokiem wyjeżdża się po przytrzymaniu drążka w stronę krawędzi przez exitHold (z prędkością exitSpeed). Wolniej niż standSpeed przy wejściu = stoi:
  // rider staje twarzą do ściany (mapa, znacznik, powrót).
  // Po przeniesieniu z mapy i po glebie rider stoi startDelay, potem sama jazda rusza w stronę ściany, do której patrzy.
  alignT: 1.0, alignRate: 2.2, exitHold: 0.4, exitSpeed: 2.5, standSpeed: 0.3, startDelay: 0.8,
  followRate: 14,           // rad/s: deska dochodzi do kierunku jazdy po powierzchni
  sideMargin: 0.14,         // m: na ścianie i podeście rider nie zjeżdża bliżej krawędzi bocznej
  // Coping. Bez wybicia (albo z Grindem) rider nie wylatuje: najazd pod kątem co najmniej grindAngle od prostopadłej
  // i z prędkością wzdłuż rury ≥ grindMinSpeed to grind po copingu, inaczej stall. Air tylko z wybicia: skok
  // puszczony w strefie wybicia (ostatnie lipZone metrów albo lipZoneT sekund przed copingiem; pamiętany popMemory)
  // albo najpóźniej lateRelease po dojeździe do rury (gdy dojechał szybciej niż lateMinSpeed). Drążek prośbą o air
  // nie jest w żadnym kierunku (dirMin: od tego wychylenia drążek w ogóle się liczy).
  lipZone: 1.0, lipZoneT: 0.3, popMemory: 0.5, dirMin: 0.3, lateRelease: 0.12, lateMinSpeed: 1.5,
  grindAngle: 22 * deg, grindMinSpeed: 1.2,
  popBoost: 0.9,            // m/s: tyle prędkości w górę dokłada wybicie na copingu…
  airCap: 2.5,              // m: …ale nie ponad lot na tę wysokość nad copingiem
  spinRate: 340 * deg,      // rad/s: obrót w airze z drążka (wychylonego w locie; trzymany od najazdu nie obraca)
  airAlign: 240 * deg,      // rad/s: deska, która najechała skosem, prostuje się w airze do linii spadku
  reentry: 40 * deg,        // powrót na ścianę jest czysty do tego kąta deski od linii spadku (przodem albo tyłem)
  // Stall: poniżej rockMax wolny (rock to fakie), do axleMax średni (axle stall), wyżej szybki (disaster); z Grindem
  // wybiera drążek (w stronę podestu U, od podestu D, w poprzek bok). Trwa stallT, z trzymanym Grindem do holdMax;
  // skok kończy od razu; drążek w stronę podestu trzymany deckHold wjeżdża na podest (po powrocie drążka do środka
  // w stallu). Powrót na ścianę z prędkością dropIn.
  rockMax: 2.2, axleMax: 4.2, stallT: 0.7, holdMax: 6, deckHold: 0.2, dropIn: 1.0,
  lipExit: { low: 'fakie', mid: 'forward', high: 'forward', U: 'fakie', D: 'fakie', side: 'forward' },
  // Balans na copingu: λ zwykłego grinda razy balanceEase (łatwo), stall jeszcze łagodniej (stallEase), bez szturchnięć.
  // W stallu drążek balansu nie rusza (wybiera odmianę stalla i wjazd na podest), więc sam stall się nie wywraca.
  balanceEase: 0.5, stallEase: 0.3, grindMu: 0.10, grindEnd: 0.6, copingLift: 0.03,
  // Kickturn: przy szczycie (prędkość poniżej speed, ściana stromsza niż minSlope) drążek mocno w dół ściany
  // (od steer) obraca deskę o 180° w czasie time, bez wylotu; rider zjeżdża przodem.
  kick: { speed: 1.5, steer: 0.6, time: 0.3, minSlope: 28 * deg },
  // Lot swobodny nad rampą (ollie na dnie, zeskok z podestu): lądowanie na powierzchni ze wzoru; gleba za kąt deski
  // powyżej landAngle od kierunku jazdy po powierzchni (liczy się od landMinSpeed).
  landAngle: 60 * deg, landMinSpeed: 1.0,
  catchBelow: 0.3, catchAbove: 0.35,   // m: okno wysokości, w którym trzymany Grind łapie rurę copingu z lotu
  // Gleba: ciało zsuwa się po ścianie (opóźnienie bailDecel na płaskim, tłumienie bailDamp na ścianie); rider
  // wstaje na płaskim dnie, standIn metrów od stopy łuku.
  bailDecel: 5, bailDamp: 1.6, standIn: 0.5,
};

export const RAMP = {
  skateboard: BASE,
  // Rower: cięższy i dłuższy — wolniejszy obrót w airze, ciaśniejszy kąt powrotu; abubaca (bok) wraca tyłem.
  bmx: { ...BASE, spinRate: 300 * deg, reentry: 36 * deg, landAngle: 40 * deg,
    lipExit: { ...BASE.lipExit, side: 'fakie' } },
};

// Zestaw dla parametrów sprzętu P: P.ramp z fillParams, a bez niego (testy na gołym VEHICLES) według sprzętu.
export function rampParams(P) {
  return P.ramp || (P.grind && P.grind.angleVariants === false ? RAMP.bmx : RAMP.skateboard);
}
