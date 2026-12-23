// Nazwy pozycji w linii kombo. Czysta logika, bez three.js i API przeglądarki.

const MAX_SPIN_HALVES = 3;     // 540 to najwięcej, co nazywamy
const SHOWN_ITEMS = 4;         // tyle ostatnich pozycji widać w napisie linii

// Nazwa pozycji w locie: [Fakie ][FS|BS 180|360|540 ]<trik>. Bez flipa i obrotu: Ollie.
export function airName({ spinDeg = 0, stanceSign = 1, fakie = false, flipName = '' } = {}) {
  const k = Math.min(MAX_SPIN_HALVES, Math.round(Math.abs(spinDeg) / 180));
  if (k === 0) return `${fakie ? 'Fakie ' : ''}${flipName || 'Ollie'}`;
  const front = Math.sign(spinDeg) * stanceSign * (fakie ? -1 : 1) > 0;
  const deg = k * 180;
  let spin;
  if (fakie && !front && deg === 180) spin = 'Half Cab';
  else if (fakie && !front && deg === 360) spin = 'Full Cab';
  else spin = `${fakie ? 'Fakie ' : ''}${front ? 'FS' : 'BS'} ${deg}`;
  return flipName ? `${spin} ${flipName}` : spin;
}

// Napis linii: ostatnie 4 pozycje z łącznikami; przy dłuższej linii dopisek ×N.
// Pozycja: { name, join } — join to łącznik przed nią (' to ' albo ' + ').
export function lineText(items) {
  const shown = items.slice(-SHOWN_ITEMS);
  let s = '';
  shown.forEach((it, i) => { s += (i === 0 ? '' : it.join) + it.name; });
  return items.length > SHOWN_ITEMS ? `${s} ×${items.length}` : s;
}
