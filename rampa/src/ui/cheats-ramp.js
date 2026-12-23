// Ściąga jazdy po rampie (physics/ride-ramp.js): wiersze dopisywane w menu pod ściągą sterowania sprzętu.
// Reguła copingu od właściciela: bez wybicia i bez kierunku (drążka w przód) rider nie wylatuje, tylko robi trik na copingu.
const SKATE = {
  pump: 'pompowanie: przysiad (trzymaj skok) na płaskim dnie, puść na łuku; odwrotnie zwalniasz',
  lip: 'bez skoku i bez drążka w przód nie wylecisz: pod kątem sam grind po rurze, na wprost stall (rock to fakie, axle stall, disaster)',
  grind: 'zawsze trik na copingu; drążek wybiera stall: ↑ nose stall, ↓ tail stall, bok rock and roll',
  air: 'puść skok tuż pod copingiem albo trzymaj kierunek w przód przy wjeździe na wprost (pod kątem tylko skok); w locie drążek w bok obraca (180° = zjazd przodem, bez obrotu fakie)',
  stall: 'skok = zjazd na ścianę, drążek puszczony i dany w przód = wjazd na podest; z podestu zjeżdżasz przez coping (drop-in)',
  kick: 'mocny skręt przy szczycie ściany = kickturn (zjazd przodem zamiast fakie)',
};
const BMX = {
  ...SKATE,
  pump: 'pompowanie: przysiad (trzymaj hop) na płaskim dnie, puść na łuku; odwrotnie zwalniasz',
  lip: 'bez hopa i bez drążka w przód nie wylecisz: pod kątem sam grind na pegach po rurze, na wprost stall (double peg stall, fufanu, disaster)',
  grind: 'zawsze trik na copingu; drążek wybiera stall: ↑ toothpick, ↓ icepick, bok abubaca',
  air: 'puść hop tuż pod copingiem albo trzymaj kierunek w przód przy wjeździe na wprost (pod kątem tylko hop); w locie drążek w bok obraca (180° = zjazd przodem, bez obrotu fakie)',
  stall: 'hop = zjazd na ścianę, drążek puszczony i dany w przód = wjazd na podest; z podestu zjeżdżasz przez coping (drop-in)',
};

// Wiersze [klawisz, opis] dla sprzętu (skateboard | bmx) i urządzenia (keyboard | gamepad | touch).
export function rampCheats(vehicle, device) {
  const t = vehicle === 'bmx' ? BMX : SKATE;
  const btn = vehicle === 'bmx' ? { keyboard: 'S', gamepad: 'Y', touch: 'Pegi' } : { keyboard: 'S', gamepad: 'Y', touch: 'Grind' };
  return [
    ['Rampa', t.pump],
    ['Rampa: coping', t.lip],
    [`Rampa: ${btn[device] || btn.keyboard} na copingu`, t.grind],
    ['Rampa: air', t.air],
    ['Rampa: w stallu', t.stall],
    ['Rampa: kickturn', t.kick],
  ];
}
