// Ławka parkowa z oparciem jak nad rzeką: czarne żeliwne boki z podłokietnikiem zakończonym ślimacznicą,
// siedzisko i oparcie z ciemnych drewnianych listew. Bryła to 5 czworokątów (10 trójkątów, mniej niż dawne
// dwa prostopadłościany); listwy z prześwitami i sylwetę boków daje tekstura z wyciętym tłem, generowana w kodzie.
// Kolizja i krawędzie grindu zostają w furniture.js (siedzisko 0,45 m, szczyt oparcia 0,80 m).
// Bez three.js: dane siatki i piksele tekstury; materiał składa build.js.

export const BENCH_LOOK = {
  len: 1.8, seatY: 0.45, seatX: [-0.19, 0.225], backX: [-0.2, -0.28], backY: [0.52, 0.8], frameZ: 0.8,
  frameX: [-0.34, 0.3], frameY: [0, 0.9],
  wood: [0x4a3221, 0x3f2a1c, 0x533823], iron: 0x151617, tex: [128, 64],
};

// Czworokąty ławki w układzie obiektu (oś długa wzdłuż z, przód siedziska +x): { p: [a, b, c, d], uv: [...], n }.
// dn > 0 (teren): boki sięgają o dn pod poziom ławki — współrzędna v schodzi poniżej 0, a tekstura przypięta do
// krawędzi powtarza tam dolny wiersz (stopy nóg), więc nogi dochodzą do podłoża bez dodatkowych trójkątów.
export function benchBackQuads(dn = 0) {
  const B = BENCH_LOOK, h = B.len / 2, q = [];
  const [sx0, sx1] = B.seatX, [bx0, bx1] = B.backX, [by0, by1] = B.backY;
  // siedzisko: cztery listwy (dolna połowa lewej części tekstury)
  q.push({ p: [[sx0, B.seatY, -h], [sx0, B.seatY, h], [sx1, B.seatY, h], [sx1, B.seatY, -h]], uv: [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]], n: [0, 1, 0] });
  // czoło przedniej listwy
  q.push({ p: [[sx1, B.seatY - 0.045, -h], [sx1, B.seatY - 0.045, h], [sx1, B.seatY, h], [sx1, B.seatY, -h]], uv: [[0, 0.4], [0.5, 0.4], [0.5, 0.46], [0, 0.46]], n: [1, 0, 0] });
  // oparcie: trzy listwy, lekko odchylone
  q.push({ p: [[bx0, by0, -h], [bx0, by0, h], [bx1, by1, h], [bx1, by1, -h]], uv: [[0, 0.5], [0.5, 0.5], [0.5, 1], [0, 1]], n: [1, 0, 0.0001] });
  // boki żeliwne
  const [fx0, fx1] = B.frameX, [fy0, fy1] = B.frameY;
  for (const z of [-B.frameZ, B.frameZ]) {
    const v0 = -dn / (fy1 - fy0);
    q.push({ p: [[fx0, fy0 - dn, z], [fx1, fy0 - dn, z], [fx1, fy1, z], [fx0, fy1, z]], uv: [[0.5, v0], [1, v0], [1, 1], [0.5, 1]], n: [0, 0, Math.sign(z)] });
  }
  return q;
}

const seg = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
};
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const srgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

// Odległość punktu (x w głąb, y w górę, metry) od osi prętów boku ławki; pręt ma połowę grubości `half`.
export function frameDistance(x, y) {
  let d = Infinity;
  const line = (ax, ay, bx, by) => { d = Math.min(d, seg(x, y, ax, ay, bx, by)); };
  line(-0.27, 0, -0.2, 0.2); line(-0.2, 0.2, -0.18, 0.43); line(-0.18, 0.43, -0.22, 0.62); line(-0.22, 0.62, -0.3, 0.86);   // tylna noga i podpora oparcia
  line(0.25, 0, 0.2, 0.2); line(0.2, 0.2, 0.2, 0.43);                                                                // przednia noga
  line(-0.18, 0.43, 0.22, 0.43);                                                                                    // belka pod siedziskiem
  line(-0.2, 0.2, 0.2, 0.2);                                                                                        // łącznik nóg
  line(-0.22, 0.64, 0.14, 0.66);                                                                                    // podłokietnik
  line(0.2, 0.43, 0.24, 0.56);                                                                                      // wspornik podłokietnika
  d = Math.min(d, Math.abs(Math.hypot(x - 0.19, y - 0.61) - 0.055));                                                 // ślimacznica
  d = Math.min(d, Math.abs(Math.hypot(x + 0.02, y - 0.315) - 0.085));                                                // ozdobne koło między belkami
  return d;
}

// Piksele RGBA tekstury ławki: lewa połowa listwy (dół: 4 listwy siedziska, góra: 3 listwy oparcia), prawa bok żeliwny.
export function benchTexturePixels() {
  const [W, H] = BENCH_LOOK.tex, data = new Uint8Array(W * H * 4), half = W / 2;
  const B = BENCH_LOOK, iron = srgb(B.iron), woods = B.wood.map(srgb);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const o = (j * W + i) * 4;
    if (i < half) {
      const seat = j < H / 2, n = seat ? 4 : 3, v = (seat ? j : j - H / 2) / (H / 2), f = v * n, k = Math.floor(f), fr = f - k;
      const gap = seat ? 0.13 : 0.2, edge = Math.min(fr, 1 - fr) / (gap / 2);
      const c = woods[(k + (seat ? 0 : 1)) % woods.length];
      const grain = 0.86 + 0.22 * hash(Math.floor(i / 3), k * 7 + (seat ? 0 : 31)) + 0.06 * hash(i, j);
      const bolt = (i % 28 === 3 || i % 28 === 24) && Math.abs(fr - 0.5) < 0.12 ? 0.45 : 1;
      const shade = 0.8 + 0.2 * Math.min(1, edge - 0.6);                    // ciemniejsze krawędzie listwy
      for (let q = 0; q < 3; q++) data[o + q] = Math.max(0, Math.min(255, c[q] * grain * bolt * shade));
      data[o + 3] = edge < 1 ? 0 : 255;
    } else {
      const x = B.frameX[0] + ((i - half + 0.5) / half) * (B.frameX[1] - B.frameX[0]);
      const y = B.frameY[0] + ((j + 0.5) / H) * (B.frameY[1] - B.frameY[0]);
      const d = frameDistance(x, y), px = (B.frameY[1] - B.frameY[0]) / H;
      const a = Math.max(0, Math.min(1, (0.03 - d) / px + 0.5));
      const lit = 1 + 0.5 * hash(i, j);
      for (let q = 0; q < 3; q++) data[o + q] = Math.min(255, iron[q] * lit);
      data[o + 3] = Math.round(a * 255);
    }
  }
  return { data, width: W, height: H };
}
