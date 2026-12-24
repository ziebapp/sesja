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

// Kodowanie „pack8” dla pól o łagodnych przejściach (plik szczegółów podłoża): bajt sterujący c, potem
//   c < 0x80          c + 1 bajtów dosłownie,
//   0x80 ≤ c < 0xff   następny bajt powtórzony c − 0x80 + 3 razy (3..129),
//   c = 0xff          długość uint24 LE i bajt: długa seria (130..16777215).
const LONG_RUN = 0xffffff;
export function encodePack(bytes) {
  const n = bytes.length, out = [];
  let lit = -1;                                   // początek otwartego ciągu dosłownego
  const flush = (end) => {
    while (lit >= 0 && lit < end) { const m = Math.min(128, end - lit); out.push(m - 1); for (let q = 0; q < m; q++) out.push(bytes[lit + q]); lit += m; }
    lit = -1;
  };
  for (let i = 0; i < n;) {
    const v = bytes[i];
    let j = i + 1;
    while (j < n && bytes[j] === v && j - i < LONG_RUN) j++;
    const run = j - i;
    if (run >= 3) {
      flush(i);
      if (run <= 129) out.push(0x80 + run - 3, v);
      else out.push(0xff, run & 0xff, (run >> 8) & 0xff, run >> 16, v);
    } else if (lit < 0) lit = i;
    i = j;
  }
  flush(n);
  return Uint8Array.from(out);
}

export function decodePack(bytes, length) {
  const out = new Uint8Array(length);
  let o = 0, i = 0;
  const n = bytes.length;
  while (i < n) {
    const c = bytes[i++];
    if (c < 0x80) {
      const m = c + 1;
      if (i + m > n || o + m > length) throw new Error('pack8: dane niezgodne z długością');
      out.set(bytes.subarray(i, i + m), o); i += m; o += m;
    } else {
      let run;
      if (c === 0xff) { if (i + 4 > n) throw new Error('pack8: urwana seria'); run = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16); i += 3; }
      else run = c - 0x80 + 3;
      if (i >= n || o + run > length) throw new Error('pack8: dane niezgodne z długością');
      out.fill(bytes[i++], o, o + run); o += run;
    }
  }
  if (o !== length) throw new Error(`pack8: zdekodowano ${o} z ${length} bajtów`);
  return out;
}
