// Układ siatki dylatacji betonu na bloku: kąt, pod którym leży większość krawędzi obrysu (modulo 90°),
// żeby nacięcia szły równo z krawężnikiem i pierzeją, a nie po skosie. Czysta logika, bez three.js.

const QUARTER = Math.PI / 2;

// Kąt dominujący krawędzi pierścienia [x0, z0, x1, z1, …] w [0, π/2): histogram kierunków ważony długością
// (kubełki 1°, okno ±3°), potem średnia kołowa w oknie ±6° wokół najcięższego kubełka.
export function gridAngle(pts) {
  const n = pts.length / 2, bins = new Float64Array(90), edges = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, dx = pts[j * 2] - pts[i * 2], dz = pts[j * 2 + 1] - pts[i * 2 + 1], L = Math.hypot(dx, dz);
    if (!(L > 1e-6)) continue;
    let a = Math.atan2(dz, dx) % QUARTER;
    if (a < 0) a += QUARTER;
    edges.push([a, L]);
    bins[Math.min(89, Math.floor(a / QUARTER * 90))] += L;
  }
  if (!edges.length) return 0;
  let best = 0, bestW = -1;
  for (let b = 0; b < 90; b++) {
    let w = 0;
    for (let k = -3; k <= 3; k++) w += bins[(b + k + 90) % 90];
    if (w > bestW + 1e-9) { bestW = w; best = b; }
  }
  const mid = (best + 0.5) / 90 * QUARTER, win = 6 / 90 * QUARTER;
  let sx = 0, sy = 0;
  for (const [a, L] of edges) {
    let d = a - mid;
    d -= Math.round(d / QUARTER) * QUARTER;            // różnica modulo 90° w (−45°, 45°]
    if (Math.abs(d) > win) continue;
    sx += L * Math.cos(4 * d); sy += L * Math.sin(4 * d);
  }
  let out = (mid + Math.atan2(sy, sx) / 4) % QUARTER;
  if (out < 0) out += QUARTER;
  return out;
}
