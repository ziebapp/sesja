// [znajdź] Przeniesienie do gracza: gdzie postawić ridera obok niego. Czysta geometria 2D na indeksie przeszkód
// z map-arrival.js (budynki, przeszkody, drzewa, woda, brzeg miasta); bez three.js i bez DOM.
// Miejsce: wolny, równy punkt 2–3 m od gracza, przodem do niego, bez ściany ani przeszkody pomiędzy.
// Gdy takiego nie ma (gracz w wodzie, na dachu, w ciasnym kącie): najbliższy wolny punkt w zasięgu, też przodem do gracza.
// Na mapie z terenem wysokości, tafle wody i pomosty podaje map-travel.js (groundY, baseY, wet i indeks z pomostami).
import { freePointNear, flat } from './map-arrival.js';

export const BESIDE = Object.freeze({
  dists: [2.5, 2, 3],   // m od gracza, w kolejności prób
  angles: 16,           // kierunków wokół gracza
  lineStep: 0.4,        // m między próbkami odcinka rider → gracz
  lineKeep: 1,          // m przy graczu bez próby (gracz może stać na murku albo jechać po railu)
  lineClear: 0.2,       // m wolnego miejsca wzdłuż odcinka
  searchMax: 60,        // m: zasięg szukania najbliższego wolnego punktu
});

const yawTo = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

// Czy między (x, z) a graczem (tx, tz) nie ma przeszkody (ostatni metr przy graczu pominięty).
function lineFree(index, x, z, tx, tz) {
  const L = Math.hypot(tx - x, tz - z);
  for (let d = BESIDE.lineStep; d < L - BESIDE.lineKeep; d += BESIDE.lineStep) {
    const t = d / L;
    if (index.clearance(x + (tx - x) * t, z + (tz - z) * t, BESIDE.lineClear) < BESIDE.lineClear) return false;
  }
  return true;
}

// Miejsce obok gracza: { x, z, yaw, aim: [tx, tz], ground: 'hard' | 'soft', pass, dist }.
// pass 1: twarde 2–3 m obok; 2: trawa 2–3 m obok; 3: najbliższy wolny punkt (dist może być większe). null: nie ma gdzie.
// fromX, fromZ: skąd przyjeżdżamy — pierwsze próby są po tej stronie gracza. groundY(x, z): wysokość podłoża z fizyki.
// Teren (jak w map-arrival.js): baseY(x, z) — pole wysokości, ponad które liczy się równość (stok jest równy);
// wet(x, z) — podłoże pod taflą wody (zalany brzeg), tam rider nie staje.
export function besidePose(index, tx, tz, { fromX = NaN, fromZ = NaN, groundY = null, baseY = null, wet = null } = {}) {
  if (!Number.isFinite(tx) || !Number.isFinite(tz)) return null;
  const has = Number.isFinite(fromX) && Number.isFinite(fromZ) && (fromX !== tx || fromZ !== tz);
  const a0 = has ? Math.atan2(fromX - tx, fromZ - tz) : 0;
  const n = BESIDE.angles;
  const done = (x, z, ground, pass) => ({ x, z, yaw: yawTo(x, z, tx, tz), aim: [tx, tz], ground, pass, dist: Math.hypot(x - tx, z - tz) });
  for (const [want, pass] of [['hard', 1], ['soft', 2]]) {
    for (const d of BESIDE.dists) {
      for (let k = 0; k < n; k++) {
        // 0, +1, −1, +2, −2 … kroków od strony, z której przyjeżdżamy
        const turn = k === 0 ? 0 : (k % 2 ? (k + 1) / 2 : -k / 2);
        const a = a0 + turn * 2 * Math.PI / n;
        const x = tx + d * Math.sin(a), z = tz + d * Math.cos(a);
        if (index.ground(x, z) !== want || !index.isFree(x, z) || !flat(groundY, x, z, baseY) || (wet && wet(x, z))) continue;
        if (!lineFree(index, x, z, tx, tz)) continue;
        return done(x, z, want, pass);
      }
    }
  }
  const p = freePointNear(index, tx, tz, { max: BESIDE.searchMax, groundY, baseY, wet });
  return p ? done(p.x, p.z, p.ground, 3) : null;
}
