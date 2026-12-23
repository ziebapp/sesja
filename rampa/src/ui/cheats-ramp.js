// Ściąga jazdy po rampie (physics/ride-ramp.js): wiersze dopisywane w menu pod ściągą sterowania sprzętu.
// Rampa jedzie sama, drążek działa jak na ekranie (kamera z boku), a reguła copingu od właściciela zostaje:
// bez skoku rider nie wylatuje, tylko robi trik na copingu; air jest tylko ze skoku puszczonego przy krawędzi.
const SKATE = {
  ride: 'jedzie sama: rider sam rozpędza się w stronę, w którą jedzie, i po kilku przejazdach dochodzi do copingu — nic nie trzymasz',
  stick: 'drążek jak na ekranie: lewo / prawo = w stronę lewej / prawej ściany (w stronę jazdy dokłada, wolno na dnie zawraca, nie hamuje — możesz trzymać), góra / dół = w poprzek rampy',
  lip: 'bez skoku nie wylecisz: pod kątem (drążek góra / dół przy wjeździe) sam grind po rurze, na wprost stall (rock to fakie, axle stall, disaster)',
  grind: 'zawsze trik na copingu; drążek wybiera stall: w stronę podestu nose stall, od podestu tail stall, w poprzek rock and roll',
  air: 'trzymaj skok w drodze pod górę (im dłużej, tym wyżej) i puść przy krawędzi = wylot; w locie drążek puszczony i dany w bok obraca (180° = zjazd przodem, bez obrotu fakie; trzymany od najazdu nie obraca), triki i chwyty jak wszędzie',
  stall: 'skok = zjazd na ścianę, drążek puszczony i dany w stronę podestu = wjazd na podest; z podestu drążek w stronę rampy = drop-in',
  kick: 'drążek mocno w dół ściany przy szczycie = kickturn (zjazd przodem zamiast fakie)',
  side: 'wyjazd bokiem: przytrzymaj drążek góra / dół przy krawędzi, wyjedziesz z płaskiego dna (drążek trzymany od wjazdu najpierw puść); z auto-pompowaniem wyłączonym pompujesz sam (przysiad na dnie, wyprost na łuku)',
};
const BMX = {
  ...SKATE,
  lip: 'bez hopa nie wylecisz: pod kątem (drążek góra / dół przy wjeździe) sam grind na pegach po rurze, na wprost stall (double peg stall, fufanu, disaster)',
  grind: 'zawsze trik na copingu; drążek wybiera stall: w stronę podestu toothpick, od podestu icepick, w poprzek abubaca',
  air: 'trzymaj hop w drodze pod górę (im dłużej, tym wyżej) i puść przy krawędzi = wylot; w locie drążek puszczony i dany w bok obraca (180° = zjazd przodem, bez obrotu fakie; trzymany od najazdu nie obraca), triki jak wszędzie',
  stall: 'hop = zjazd na ścianę, drążek puszczony i dany w stronę podestu = wjazd na podest; z podestu drążek w stronę rampy = drop-in',
};

// Wiersze [klawisz, opis] dla sprzętu (skateboard | bmx) i urządzenia (keyboard | gamepad | touch).
export function rampCheats(vehicle, device) {
  const t = vehicle === 'bmx' ? BMX : SKATE;
  const btn = vehicle === 'bmx' ? { keyboard: 'S', gamepad: 'Y', touch: 'Pegi' } : { keyboard: 'S', gamepad: 'Y', touch: 'Grind' };
  const stick = device === 'keyboard' ? 'strzałki' : 'drążek';
  return [
    ['Rampa', t.ride],
    [`Rampa: ${stick}`, device === 'keyboard' ? t.stick.replace('drążek jak na ekranie', 'strzałki jak na ekranie') : t.stick],
    ['Rampa: coping', t.lip],
    [`Rampa: ${btn[device] || btn.keyboard} na copingu`, t.grind],
    ['Rampa: air', t.air],
    ['Rampa: w stallu', t.stall],
    ['Rampa: kickturn', t.kick],
    ['Rampa: bokiem', t.side],
  ];
}
