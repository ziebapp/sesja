// Dobór tekstur fasad: rodzina pasów atlasu dla budynku (rodzaj, wysokość), podział ściany na pasy
// i wartości atrybutu aTex. Sam wybór pasa w obrębie ściany robi shader (bez dodatkowych trójkątów):
//   aTex = (pierwszy pas rodziny + 64 · liczba pasów, pas początkowy, liczba pasów na ścianie, część wysokości pasa)
//   aTex.x < 0: tekstura powtarzalna (−1 dachówka, −2 tynk, −3 mur; przy tynku aTex.y = 1 to ściana gładka);
//   aTex.x = 0: fasada rysowana shaderem.
// Bez three.js (testy w Node).
import { ATLAS } from './facade-atlas.js';
import { fnv1a } from '../core/rng.js';

// PLAIN: tynk ściany bocznej (aTex.y = 1: bez okien, bram i gzymsów, sam cokół).
export const TEX = { NONE: [0, 0, 0, 0], TILE: [-1, 0, 0, 0], PLASTER: [-2, 0, 0, 0], PLAIN: [-2, 1, 0, 0], BRICK: [-3, 0, 0, 0] };
// Metry świata na jedno powtórzenie tekstury powtarzalnej.
export const TILING_M = { dachowka: 6.4, tynk: 3.0, mur: 4.2 };

// bay: szerokość jednego pasa w m przy wysokości hNom; cropV: niższy budynek pokazuje dolną część pasa
// (blok: mniej pięter zamiast ściśniętych), hMin: najmniejsza część wysokości pasa.
export const FAMILY = {
  kamienice: { bay: 4.4, hNom: 7.6 },
  kamienice2: { bay: 6.2, hNom: 10 },
  blok: { bay: 9.2, hNom: 18.5, cropV: true, vMin: 0.42 },
  szkola: { bay: 3.6, hNom: 8 },
  pawilon: { bay: 4.4, hNom: 4.2 },
  hala: { bay: 3.3, hNom: 7.6 },
  kosciol: { bay: 6.0, hNom: 16.3 },
  dom: { bay: 6.0, hNom: 4 },
};

const HALL = new Set(['industrial', 'warehouse', 'transportation']);
const PLAIN = new Set(['garage', 'shed', 'outbuilding', 'barn', 'service', 'ruins', 'water_tower']);
const SLAB = new Set(['apartments', 'residential', 'yes', 'terrace', 'house', 'detached']);

const longestSide = (ring) => {
  let m = 0;
  for (let i = 0, n = ring.length; i < n; i += 2) m = Math.max(m, Math.hypot(ring[(i + 2) % n] - ring[i], ring[(i + 3) % n] - ring[i + 1]));
  return m;
};

// Rodzina pasów fasady dla budynku albo null (budynki gospodarcze: mur bez okien).
export function facadeFamily(b) {
  const h = b.h, kind = b.kind;
  if (PLAIN.has(kind)) return null;
  if (HALL.has(kind)) return 'hala';
  if (kind === 'church') return 'kosciol';
  if (kind === 'school') return 'szkola';
  if (b.front) return h < 9 ? 'kamienice' : 'kamienice2';
  if (kind === 'retail' && h < 5.5) return 'pawilon';
  // blok z wielkiej płyty: budynki wielorodzinne od 3 pięter i długie wysokie bryły; reszta wysokich to kamienice
  if ((kind === 'apartments' && h >= 9) || (SLAB.has(kind) && h >= 12.5 && longestSide(b.outer) >= 28)) return 'blok';
  if (h >= 9) return 'kamienice2';
  if (h >= 5.5) return 'kamienice';
  return 'dom';
}

// Podział ściany długości len i wysokości h na pasy rodziny: { n, vFrac } albo null, gdy ściana jest za krótka
// (pas wyszedłby ściśnięty poniżej 0,62 swojej szerokości).
export function wallStrips(len, h, family) {
  const f = FAMILY[family];
  if (!f || !(len > 0) || !(h > 0)) return null;
  const vFrac = f.cropV ? Math.min(1, Math.max(f.vMin, h / f.hNom)) : 1;
  const w = f.cropV ? f.bay : f.bay * Math.min(1.3, Math.max(0.8, h / f.hNom));
  const n = Math.max(1, Math.round(len / w));
  if (len / n < 0.62 * w) return null;
  return { n, vFrac: +vFrac.toFixed(3) };
}

export const familyCount = (family) => ATLAS.families[family][1];

// Wartość aTex dla ściany z n pasów rodziny, zaczynając od pasa `start` (kolejne pasy to kolejne wycinki rodziny,
// więc sąsiednie zawsze się różnią, gdy rodzina ma ich co najmniej dwa).
export function stripAttr(family, start, n, vFrac = 1) {
  const [first, count] = ATLAS.families[family];
  return [first + 64 * count, ((start % count) + count) % count, n, vFrac];
}

// Numer wycinka atlasu pasa i na ścianie z atrybutem a (to samo liczy shader).
export function stripRect(a, i) {
  const count = Math.floor((a[0] + 0.5) / 64), first = Math.round(a[0] - count * 64);
  return first + ((a[1] + Math.min(i, a[2] - 1)) % count);
}

// Średni kolor (liniowy) pasa `start` rodziny: tynk ścian gładkich tego samego budynku.
export function familyColor(family, start = 0) {
  const [first, count] = ATLAS.families[family];
  return ATLAS.avg[first + (((start % count) + count) % count)];
}

export const startOf = (id) => fnv1a(`pas:${id}`) >>> 0;

// Plan ścian jednego obrysu: dla każdego boku { tex, plain, color } — tex: aTex pasów albo tynku,
// plain: ściana bez okien (boczna, za krótka albo zasłonięta), color: kolor tynku ściany gładkiej albo null.
//   ring: [x, z, …]; skip(i, len, mid, normal) → true dla ściany bocznej/zasłoniętej.
export function planWalls(b, ring, family, skip = () => false, start = startOf(b.id)) {
  const n = ring.length / 2, out = [];
  let cur = start;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const len = Math.hypot(ring[j * 2] - ring[i * 2], ring[j * 2 + 1] - ring[i * 2 + 1]);
    const strips = family && !skip(i, len) ? wallStrips(len, b.h, family) : null;
    if (strips) {
      out.push({ tex: stripAttr(family, cur, strips.n, strips.vFrac), plain: false, color: null });
      cur += strips.n;
    } else {
      out.push(family ? { tex: TEX.PLAIN, plain: true, color: familyColor(family, cur) } : { tex: TEX.BRICK, plain: false, color: null });
    }
  }
  return out;
}

// Długie gładkie ściany z graffiti: do `count` ścian budynków gospodarczych, daleko od budynków charakterystycznych
// i od siebie; wybór stały (hash id budynku i numeru ściany). Zwraca [{ id, edge, len, width }], width: m graffiti.
export const GRAFFITI = { count: 3, minLen: 9, minH: 3.2, maxH: 8, aspect: 1.9, far: 110, apart: 120 };
export function graffitiWalls(map, free = () => true) {
  const marks = (map.buildings || []).filter((b) => b.lm).map((b) => [b.outer[0], b.outer[1]]);
  const cand = [];
  for (const b of map.buildings || []) {
    if (b.lm || b.front || facadeFamily(b) !== null || b.h < GRAFFITI.minH || b.h > GRAFFITI.maxH) continue;
    const r = b.outer, n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ax = r[i * 2], az = r[i * 2 + 1], bx = r[j * 2], bz = r[j * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az), mid = [(ax + bx) / 2, (az + bz) / 2];
      if (len < GRAFFITI.minLen || !free(b, i, mid)) continue;
      if (marks.some(([x, z]) => Math.hypot(x - mid[0], z - mid[1]) < GRAFFITI.far)) continue;
      cand.push({ id: b.id, edge: i, len, mid, width: +Math.min(len, b.h * GRAFFITI.aspect).toFixed(2), rank: fnv1a(`graffiti:${b.id}:${i}`) >>> 0 });
    }
  }
  cand.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
  const out = [];
  for (const c of cand) {
    if (out.length >= GRAFFITI.count) break;
    if (out.some((o) => o.id === c.id || Math.hypot(o.mid[0] - c.mid[0], o.mid[1] - c.mid[1]) < GRAFFITI.apart)) continue;
    out.push(c);
  }
  return out.map(({ id, edge, len, width }) => ({ id, edge, len, width }));
}
