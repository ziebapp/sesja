// Mapa światła całej mapy, liczona raz przy budowaniu (czysta logika, bez three.js i canvas).
// Jedna tekstura RGBA8 o stałym tekselu w metrach:
//   R  pokrycie cienia budynków na podłożu (0..255, z dokładną krawędzią),
//   G  pokrycie cienia małej architektury i drzew (plamy koron z łagodnym brzegiem),
//   B  wysokość bryły cienia budynków nad podłożem: punkt (x, y, z) jest w cieniu, gdy y < S(x, z),
//   A  odległość ze znakiem od najbliższego krawężnika (ujemna na bloku, dodatnia na jezdni).
// Dzięki niej długie cienie budynków są na każdym poziomie jakości i w całym mieście, także tam,
// gdzie mapa cieni nie sięga (i na `low`, gdzie jej nie ma).

export const LM = {
  texel: 0.5,          // m na teksel
  heightOff: 2,        // m: S kodowane od −heightOff (światło) …
  heightMax: 32,       // … do heightMax
  kerbRange: 4,        // m: |odległość od krawężnika| obcinana do tego zakresu
  minObject: 0.25,     // m: cieńsze bryły (poręcze, słupki) nie trafiają do G
  crownAt: 0.62,       // część wysokości drzewa, na której leży środek korony
  sub: 6,              // linii pokrycia na teksel (coverPolygon)
  treeEdge: 3.2,       // G: plama korony rośnie od brzegu do pełnej wartości na 1/treeEdge promienia
};

export const encodeHeight = (s) => Math.max(0, Math.min(255, Math.round((s + LM.heightOff) / (LM.heightMax + LM.heightOff) * 255)));
export const decodeHeight = (b) => b / 255 * (LM.heightMax + LM.heightOff) - LM.heightOff;
export const encodeKerb = (d) => Math.max(0, Math.min(255, Math.round((d + LM.kerbRange) / (2 * LM.kerbRange) * 255)));
export const decodeKerb = (b) => b / 255 * 2 * LM.kerbRange - LM.kerbRange;

// Wypełnienie wielokąta (pierścienie [x0,y0,x1,y1,…] we współrzędnych tekseli, reguła parzystości):
// span(y, x0, x1) dla każdego wiersza, teksele x0..x1−1 mają środek wewnątrz.
export function scanPolygon(rings, w, h, span) {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (let i = 1; i < r.length; i += 2) { if (r[i] < y0) y0 = r[i]; if (r[i] > y1) y1 = r[i]; }
  const ya = Math.max(0, Math.ceil(y0 - 0.5)), yb = Math.min(h - 1, Math.floor(y1 - 0.5));
  const xs = [];
  for (let y = ya; y <= yb; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (const r of rings) {
      const n = r.length;
      for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
        const ay = r[j + 1], by = r[i + 1];
        if ((ay <= cy) === (by <= cy)) continue;
        xs.push(r[j] + (r[i] - r[j]) * (cy - ay) / (by - ay));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w, Math.floor(xs[k + 1] - 0.5) + 1);
      if (b > a) span(y, a, b);
    }
  }
}

// Pokrycie sumy wielokątów z dokładną krawędzią: put(y, x, pokrycie 0..1) dla każdego dotkniętego teksela.
// parts: lista wielokątów, każdy jako lista pierścieni [x0,y0,…] (reguła parzystości w obrębie wielokąta).
// Na każdej linii pokrycia odcinki wszystkich wielokątów są scalane, więc nakładające się i stykające się
// części (podstawa bryły, rzut dachu, czworokąty boków) dają jedną plamę bez szwów i bez pogrubienia brzegu.
// W poziomie pokrycie jest ułamkowe (dokładne), w pionie z LM.sub linii na teksel: prosta krawędź
// pod dowolnym kątem po progowaniu w shaderze zostaje prosta.
export function coverUnion(parts, w, h, put, sub = LM.sub) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const spans = parts.map((rings) => {
    let lo = Infinity, hi = -Infinity;
    for (const r of rings) for (let i = 0; i < r.length; i += 2) {
      if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i];
      if (r[i + 1] < lo) lo = r[i + 1]; if (r[i + 1] > hi) hi = r[i + 1];
    }
    if (lo < y0) y0 = lo; if (hi > y1) y1 = hi;
    return [lo, hi];
  });
  const xa = Math.max(0, Math.floor(x0)), xb = Math.min(w - 1, Math.floor(x1));
  const ya = Math.max(0, Math.floor(y0)), yb = Math.min(h - 1, Math.floor(y1));
  if (!(xb >= xa) || !(yb >= ya)) return;
  const acc = new Float32Array(xb - xa + 1), xs = [], iv = [], k = 1 / sub;
  for (let y = ya; y <= yb; y++) {
    acc.fill(0);
    let any = false;
    for (let s = 0; s < sub; s++) {
      const cy = y + (s + 0.5) * k;
      iv.length = 0;
      for (let p = 0; p < parts.length; p++) {
        if (cy < spans[p][0] || cy > spans[p][1]) continue;
        xs.length = 0;
        for (const r of parts[p]) {
          const n = r.length;
          for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
            const ay = r[j + 1], by = r[i + 1];
            if ((ay <= cy) === (by <= cy)) continue;
            xs.push(r[j] + (r[i] - r[j]) * (cy - ay) / (by - ay));
          }
        }
        if (xs.length < 2) continue;
        xs.sort((a, b) => a - b);
        for (let q = 0; q + 1 < xs.length; q += 2) iv.push([xs[q], xs[q + 1]]);
      }
      if (!iv.length) continue;
      iv.sort((a, b) => a[0] - b[0]);
      let ca = iv[0][0], cb = iv[0][1];
      const flush = () => {
        const a = Math.max(xa, ca), b = Math.min(xb + 1, cb);
        if (!(b > a)) return;
        any = true;
        const ia = Math.floor(a), ib = Math.min(xb, Math.floor(b));
        if (ia === ib) { acc[ia - xa] += (b - a) * k; return; }
        acc[ia - xa] += (ia + 1 - a) * k;
        for (let x = ia + 1; x < ib; x++) acc[x - xa] += k;
        if (b > ib) acc[ib - xa] += (b - ib) * k;
      };
      for (let q = 1; q < iv.length; q++) {
        if (iv[q][0] <= cb) { if (iv[q][1] > cb) cb = iv[q][1]; } else { flush(); ca = iv[q][0]; cb = iv[q][1]; }
      }
      flush();
    }
    if (!any) continue;
    for (let x = xa; x <= xb; x++) { const c = acc[x - xa]; if (c > 0) put(y, x, c > 1 ? 1 : c); }
  }
}
export const coverPolygon = (rings, w, h, put, sub) => coverUnion([rings], w, h, put, sub);

// Wektor poziomy „od słońca” o długości 1 m cienia na 1 m wysokości: cień punktu na wysokości H
// pada w p + H · shadowSlope.
export function shadowSlope(sunDir) {
  const [lx, ly, lz] = sunDir;
  return [-lx / ly, -lz / ly];
}

const ringArea = (r) => {
  let a = 0;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
};

// map: { bounds, buildings, ground, objects, trees }; shapesFor(obj) → bryły kolizyjne (furniture.js).
export function bakeLightmap(map, sunDir, shapesFor = () => [], texel = LM.texel) {
  const [bx0, bz0, bx1, bz1] = map.bounds;
  const w = Math.max(1, Math.ceil((bx1 - bx0) / texel)), h = Math.max(1, Math.ceil((bz1 - bz0) / texel));
  const data = new Uint8Array(w * h * 4);
  const [sx, sz] = shadowSlope(sunDir);
  const tanE = 1 / Math.hypot(sx, sz);
  // współrzędne tekseli
  const T = (x, z, k) => [(x - bx0) / texel * k, (z - bz0) / texel * k];

  // --- R i G: pokrycie z dokładną krawędzią; części jednej bryły scalane (coverUnion), bryły przez maksimum ---
  const P = (x, z) => T(x, z, 1);
  const cover = (ch) => (parts) => coverUnion(parts, w, h, (y, x, c) => {
    const o = (y * w + x) * 4 + ch, v = Math.round(c * 255);
    if (v > data[o]) data[o] = v;
  });
  // części bryły o podstawie pts ([[x, z, wysokość], …]): podstawa, rzut wierzchu i czworokąty zamiecione przez boki
  const sweepParts = (pts) => {
    const base = [], top = [];
    for (const [x, z, hh] of pts) { base.push(...P(x, z)); top.push(...P(x + sx * hh, z + sz * hh)); }
    const parts = [[base], [top]];
    for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
      parts.push([[base[j * 2], base[j * 2 + 1], base[i * 2], base[i * 2 + 1], top[i * 2], top[i * 2 + 1], top[j * 2], top[j * 2 + 1]]]);
    }
    return parts;
  };

  const fillR = cover(0);
  for (const b of map.buildings || []) {
    const rings = [b.outer, ...(b.holes || [])];
    // wnętrze obrysu (z dziurami), jego rzut z wysokości dachu i czworokąty zamiecione przez ściany
    const parts = [
      rings.map((r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push(...P(r[i], r[i + 1])); return o; }),
      rings.map((r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push(...P(r[i] + sx * b.h, r[i + 1] + sz * b.h)); return o; }),
    ];
    for (const r of rings) {
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
        const a = P(r[j], r[j + 1]), c = P(r[i], r[i + 1]);
        const a1 = P(r[j] + sx * b.h, r[j + 1] + sz * b.h), c1 = P(r[i] + sx * b.h, r[i + 1] + sz * b.h);
        parts.push([[...a, ...c, ...c1, ...a1]]);
      }
    }
    fillR(parts);
  }

  const fillG = cover(1);
  for (const obj of map.objects || []) {
    const y0 = obj.y || 0;
    for (const s of shapesFor(obj)) {
      if (s.kind === 'ramp') {
        fillG(sweepParts(s.corners.map((c) => [c[0], c[2], Math.max(0, c[1] - y0)])));
      } else if (s.kind === 'box' || s.sx !== undefined) {
        if (Math.min(s.sx, s.sz) < LM.minObject) continue;
        const top = s.cy + s.sy / 2 - y0;
        if (!(top > 0.05)) continue;
        const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0), x = s.sx / 2, z = s.sz / 2;
        const at = (lx, lz) => [s.cx + lx * c + lz * sn, s.cz - lx * sn + lz * c, top];
        fillG(sweepParts([at(-x, -z), at(x, -z), at(x, z), at(-x, z)]));
      }
    }
  }

  // drzewa: miękka elipsa korony (środek na wysokości crownAt · h) i dwie mniejsze plamy
  const blob = (cx, cz, rAcross, rAlong, ux, uz) => {
    const R = Math.max(rAcross, rAlong) / texel + 1;
    const [tx, tz] = T(cx, cz, 1);
    for (let y = Math.max(0, Math.floor(tz - R)); y <= Math.min(h - 1, Math.ceil(tz + R)); y++) {
      for (let x = Math.max(0, Math.floor(tx - R)); x <= Math.min(w - 1, Math.ceil(tx + R)); x++) {
        const dx = (x + 0.5 - tx) * texel, dz = (y + 0.5 - tz) * texel;
        const al = (dx * ux + dz * uz) / rAlong, ac = (-dx * uz + dz * ux) / rAcross;
        const v = 1 - Math.hypot(al, ac);
        if (v <= 0) continue;
        const o = (y * w + x) * 4 + 1, val = Math.min(255, Math.round(v * LM.treeEdge * 255));
        if (val > data[o]) data[o] = val;
      }
    }
  };
  const sl = Math.hypot(sx, sz), ux = sx / sl, uz = sz / sl;
  for (const t of map.trees || []) {
    const hc = t.h * LM.crownAt, r = t.crownR;
    const cx = t.p[0] + sx * hc, cz = t.p[1] + sz * hc;
    const along = r * Math.hypot(1, sl) * 0.8;      // kula rzucona pod kątem słońca
    blob(cx, cz, r, along, ux, uz);
    blob(cx + ux * along * 0.55 - uz * r * 0.45, cz + uz * along * 0.55 + ux * r * 0.45, r * 0.6, along * 0.6, ux, uz);
    blob(cx - ux * along * 0.5 + uz * r * 0.5, cz - uz * along * 0.5 - ux * r * 0.5, r * 0.55, along * 0.55, ux, uz);
  }

  // --- B: wysokość bryły cienia (tylko boki odwrócone od słońca, liniowo od H do −heightOff) ---
  for (let i = 2; i < data.length; i += 4) data[i] = 0;      // 0 = −heightOff: światło
  for (const b of map.buildings || []) {
    const reach = b.h + LM.heightOff;                         // m wysokości do „zera” kodowania
    const rings = [[b.outer, 1], ...(b.holes || []).map((r) => [r, -1])];
    for (const [r, dir] of rings) {
      const sgn = Math.sign(ringArea(r)) * dir;
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
        const ex = r[i] - r[j], ez = r[i + 1] - r[j + 1];
        // normalna na zewnątrz (jak w buildBuildings); bok rzuca cień, gdy patrzy w stronę cienia
        if ((ez * sgn) * sx + (-ex * sgn) * sz <= 1e-9) continue;
        const a = T(r[j], r[j + 1], 1), c = T(r[i], r[i + 1], 1);
        const dx = sx * reach / texel, dz = sz * reach / texel;
        const cr = (c[0] - a[0]) * dz - (c[1] - a[1]) * dx;
        if (Math.abs(cr) < 1e-9) continue;
        const kx = -(c[1] - a[1]) / cr, ky = (c[0] - a[0]) / cr;   // τ = kx·(x−ax) + ky·(y−ay)
        scanPolygon([[a[0], a[1], c[0], c[1], c[0] + dx, c[1] + dz, a[0] + dx, a[1] + dz]], w, h, (y, x0, x1) => {
          for (let x = x0; x < x1; x++) {
            const tau = kx * (x + 0.5 - a[0]) + ky * (y + 0.5 - a[1]);
            const v = encodeHeight(b.h - Math.max(0, Math.min(1, tau)) * reach);
            const o = (y * w + x) * 4 + 2;
            if (v > data[o]) data[o] = v;
          }
        });
      }
    }
  }

  // --- A: odległość ze znakiem od krawężnika -------------------------------------------------
  const g = map.ground || { kerbs: [], blocks: [] };
  // wnętrza bloków jako bitmapa (1 bit na teksel): zostaje w pamięci na czas życia mapy (isBlock)
  const inside = new Uint8Array(Math.ceil(w * h / 8));
  const isIn = (i) => (inside[i >> 3] >> (i & 7)) & 1;
  const kerbById = new Map((g.kerbs || []).map((k) => [k.id, k]));
  for (const block of g.blocks || []) {
    const rings = [kerbById.get(block.outer), ...(block.holes || []).map((id) => kerbById.get(id))].filter(Boolean)
      .map((k) => { const o = []; for (let i = 0; i < k.pts.length; i += 2) o.push(...T(k.pts[i], k.pts[i + 1], 1)); return o; });
    scanPolygon(rings, w, h, (y, a, b) => { for (let i = y * w + a, e = y * w + b; i < e; i++) inside[i >> 3] |= 1 << (i & 7); });
  }
  const dist = new Float32Array(w * h).fill(LM.kerbRange);
  const R = LM.kerbRange / texel;
  for (const k of g.kerbs || []) {
    const p = k.pts, n = p.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [ax, ay] = T(p[i * 2], p[i * 2 + 1], 1), [cx, cy] = T(p[j * 2], p[j * 2 + 1], 1);
      const ex = cx - ax, ey = cy - ay, l2 = ex * ex + ey * ey;
      const xa = Math.max(0, Math.floor(Math.min(ax, cx) - R)), xb = Math.min(w - 1, Math.ceil(Math.max(ax, cx) + R));
      const ya = Math.max(0, Math.floor(Math.min(ay, cy) - R)), yb = Math.min(h - 1, Math.ceil(Math.max(ay, cy) + R));
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const px = x + 0.5 - ax, py = y + 0.5 - ay;
        const t = l2 > 0 ? Math.max(0, Math.min(1, (px * ex + py * ey) / l2)) : 0;
        const d = Math.hypot(px - ex * t, py - ey * t) * texel;
        if (d < dist[y * w + x]) dist[y * w + x] = d;
      }
    }
  }
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = encodeKerb(isIn(i) ? -dist[i] : dist[i]);

  const rect = [bx0, bz0, bx0 + w * texel, bz0 + h * texel];
  const at = (x, z) => {
    const cx = Math.floor((x - bx0) / texel), cz = Math.floor((z - bz0) / texel);
    return cx < 0 || cz < 0 || cx >= w || cz >= h ? -1 : (cz * w + cx) * 4;
  };
  return {
    data, w, h, rect, texel,
    // próbki najbliższego teksela (do testów i do wyznaczania oznakowania jezdni)
    groundShade(x, z) { const o = at(x, z); return o < 0 ? 0 : Math.max(data[o], data[o + 1]) / 255; },
    shadowHeight(x, z) { const o = at(x, z); return o < 0 ? -LM.heightOff : decodeHeight(data[o + 2]); },
    kerbDistance(x, z) { const o = at(x, z); return o < 0 ? LM.kerbRange : decodeKerb(data[o + 3]); },
    isBlock(x, z) { const o = at(x, z); return o < 0 ? false : isIn(o / 4) === 1; },
    inBounds(x, z) { return at(x, z) >= 0; },
  };
}
