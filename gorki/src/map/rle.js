// Kodowanie długości serii dla rastra nawierzchni: kolejne trójki
// `licznik uint16 LE (1..65535), wartość uint8`. Serie dłuższe niż 65535 dzielą się na kilka trójek.

const MAX_RUN = 0xffff;

export function encodeRle(bytes) {
  const n = bytes.length;
  let triples = 0;
  for (let i = 0; i < n;) {
    const v = bytes[i];
    let j = i + 1;
    while (j < n && bytes[j] === v && j - i < MAX_RUN) j++;
    triples++; i = j;
  }
  const out = new Uint8Array(triples * 3);
  let o = 0;
  for (let i = 0; i < n;) {
    const v = bytes[i];
    let j = i + 1;
    while (j < n && bytes[j] === v && j - i < MAX_RUN) j++;
    const run = j - i;
    out[o] = run & 0xff; out[o + 1] = run >> 8; out[o + 2] = v;
    o += 3; i = j;
  }
  return out;
}

export function decodeRle(bytes, length) {
  if (bytes.length % 3 !== 0) throw new Error('RLE: długość danych nie jest wielokrotnością 3');
  const out = new Uint8Array(length);
  let o = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const run = bytes[i] | (bytes[i + 1] << 8);
    if (run === 0 || o + run > length) throw new Error('RLE: dane niezgodne z długością');
    out.fill(bytes[i + 2], o, o + run);
    o += run;
  }
  if (o !== length) throw new Error(`RLE: zdekodowano ${o} z ${length} bajtów`);
  return out;
}
