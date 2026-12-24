// Stadion miejski: wygląd w miejscu, bez zmiany fizyki nawierzchni. Opis z mapy (map.stadium, metry mapy):
//   track: zewnętrzny obrys bieżni (zamknięty pierścień, płaska lista x, z), lanes: liczba torów,
//   pitch: cztery narożniki boiska (płaska lista), skip: [{ c, r }] miejsca, których bieżnia nie przykrywa (rampa).
// Podłoże: czerwony tartan z białymi liniami torów, rozbieg skoku w dal z piaskownicą, pole w kształcie litery D,
// murawa koszona w pasy z liniami boiska: czworokąty tuż nad podłożem w siatce podłoża strefy (aKind 9–11, rysuje
// GLSL_STADIUM). Bramki z siatką i trybuny (obiekty `terrace`: betonowe stopnie z krzesełkami) w siatce detali.
// Bez three.js.
import { X } from './lm-glsl.js';
import { hexToRgb, srgbToLinear, glslVec3 } from '../scene/palette.js';
import { GLSL_COURT, COURT_KIND, courtQuad, courtGoals } from './ramp-look.js';   // [rampy] boisko do ręcznej obok rampy

export const STADIUM = {
  lane: 1.22, edge: 0.16, pitch: { w: 68, l: 101 }, stripe: 5.6, runway: { w: 3.66, gap: 2.5 }, pit: { w: 4.2, l: 6 },
  goal: { w: 7.32, h: 2.44, d: 1.9 }, lift: 0.004,
  tartan: 0x9a3b2f, tartanDark: 0x6b2a26, grass: 0x4f7f32, grassLight: 0x5f9338, line: 0xe9e7df, sand: 0xc9b488,
  concrete: 0xa9a7a0, seats: [0x2f63b8, 0xe9ebee], panel: 0x9a9993, post: 0xf2f2ee,
};
const lin = (h) => hexToRgb(h).map(srgbToLinear);
const gl = (h) => glslVec3(lin(h));

// Rodzaje aKind.x podłoża stadionu.
// (5–7 zajmują tafla wody i wstęgi bulwaru, 8 to boisko do ręcznej z ramp-look.js)
export const SK = { TRACK: 9, PITCH: 10, PLAIN: 11 };

// Shader podłoża: kind 9 tartan z liniami torów (ku.y: m w poprzek od krawędzi, ku.z: m wzdłuż),
// 10 murawa z liniami (ku.y, ku.z: m od środka boiska w poprzek i wzdłuż), 11 gładki tartan (ku.y > 0.5: piasek).
export const GLSL_STADIUM = `
vec3 sesjaTartan(vec2 xz, float mpp) {
  float grain = mix(0.5, sesjaH21(floor(xz * 60.0)), sesjaFade(mpp * 60.0));
  float wet = smoothstep(0.52, 0.6, 0.6 * sesjaNoise(xz * 0.16 + 3.0) + 0.4 * sesjaNoise(xz * 0.47 + 11.0));
  vec3 c = mix(${glslVec3(hexToRgb(STADIUM.tartan))}, ${glslVec3(hexToRgb(STADIUM.tartanDark))}, 0.75 * wet);
  return c * (0.9 + 0.12 * sesjaNoise(xz * 1.3) + 0.1 * grain);
}
float sesjaLine(float d, float hw, float mpp) {
  return 1.0 - smoothstep(hw - 0.5 * mpp, hw + 0.5 * mpp + 0.004, abs(d));
}
${GLSL_COURT}
vec3 sesjaStadium(float kind, vec3 ku, vec2 xz, float mpp) {
  if (kind < ${(COURT_KIND + 0.5).toFixed(1)}) return sesjaCourt(ku, xz, mpp);   // [rampy]
  vec3 white = ${glslVec3(hexToRgb(STADIUM.line))} * (0.92 + 0.08 * sesjaNoise(xz * 6.0));
  if (kind < ${(SK.TRACK + 0.5).toFixed(1)}) {
    // linie torów co ${STADIUM.lane} m, przerywane znaczniki startów
    vec3 c = sesjaTartan(xz, mpp);
    float ln = abs(fract(ku.y / ${STADIUM.lane.toFixed(2)} + 0.5) - 0.5) * ${STADIUM.lane.toFixed(2)};
    float k = sesjaLine(ln, 0.028, mpp) * (1.0 - smoothstep(0.25, 0.7, mpp));
    float mark = step(abs(fract(ku.z / 100.0) - 0.5), 0.003) ;
    k = max(k, mark * step(0.08, ln) * (1.0 - smoothstep(0.1, 0.4, mpp)));
    return mix(c, white, 0.92 * k);
  }
  if (kind < ${(SK.PITCH + 0.5).toFixed(1)}) {
    // murawa: pasy koszenia, linie boczne i końcowe, środkowa z kołem, pola karne i bramkowe, punkty
    float hw = ${(STADIUM.pitch.w / 2).toFixed(2)}, hl = ${(STADIUM.pitch.l / 2).toFixed(2)};
    float u = ku.y, v = ku.z;
    float band = step(0.5, fract(v / ${(2 * STADIUM.stripe).toFixed(2)}));
    float tuft = mix(0.5, sesjaH21(floor(xz * 28.0)), sesjaFade(mpp * 28.0));
    vec3 g = mix(${glslVec3(hexToRgb(STADIUM.grass))}, ${glslVec3(hexToRgb(STADIUM.grassLight))}, band) * (0.86 + 0.14 * sesjaNoise(xz * 1.1) + 0.12 * tuft);
    if (abs(u) > hw + 0.06 || abs(v) > hl + 0.06) return g;
    float lw = 0.06, k = 0.0, av = abs(v), au = abs(u);
    k = max(k, sesjaLine(au - hw, lw, mpp)); k = max(k, sesjaLine(av - hl, lw, mpp));
    k = max(k, sesjaLine(v, lw, mpp));
    k = max(k, sesjaLine(length(vec2(u, v)) - 9.15, lw, mpp));
    k = max(k, 1.0 - smoothstep(0.12, 0.16 + mpp, length(vec2(u, v))));
    // pole karne 40,32 × 16,5 i bramkowe 18,32 × 5,5
    float dv = hl - av;
    if (au < 20.16 + lw) k = max(k, sesjaLine(dv - 16.5, lw, mpp) * step(au, 20.16 + lw));
    if (dv < 16.5 + lw) k = max(k, sesjaLine(au - 20.16, lw, mpp));
    if (au < 9.16 + lw) k = max(k, sesjaLine(dv - 5.5, lw, mpp));
    if (dv < 5.5 + lw) k = max(k, sesjaLine(au - 9.16, lw, mpp));
    k = max(k, 1.0 - smoothstep(0.12, 0.16 + mpp, length(vec2(u, dv - 11.0))));
    if (dv > 16.5) k = max(k, sesjaLine(length(vec2(u, dv - 11.0)) - 9.15, lw, mpp));
    return mix(g, white, 0.9 * k * (1.0 - smoothstep(0.35, 1.0, mpp)));
  }
  if (ku.y > 0.5) return ${glslVec3(hexToRgb(STADIUM.sand))} * (0.88 + 0.14 * sesjaNoise(xz * 2.1) + 0.08 * sesjaH21(floor(xz * 40.0)) * sesjaFade(mpp * 40.0));
  return sesjaTartan(xz, mpp);
}
`;
void gl;

const ringArea = (r) => { let a = 0; for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return a / 2; };

// Obrys odsunięty do środka o d (normalne wierzchołków jako średnie sąsiednich boków).
export function insetRing(ring, d) {
  const n = ring.length / 2, sgn = Math.sign(ringArea(ring)) || 1, out = [];
  const normal = (i, j) => { const dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1], l = Math.hypot(dx, dz) || 1; return [dz / l * sgn, -dx / l * sgn]; };
  for (let i = 0; i < n; i++) {
    const a = normal((i + n - 1) % n, i), b = normal(i, (i + 1) % n);
    const k = 1 + a[0] * b[0] + a[1] * b[1], m = k > 0.2 ? d / k : d;
    out.push(ring[i * 2] - (a[0] + b[0]) * m, ring[i * 2 + 1] - (a[1] + b[1]) * m);
  }
  return out;
}

// Pierścień bez powtórzonego punktu zamykającego.
const openRing = (r) => (r.length >= 4 && Math.hypot(r[0] - r[r.length - 2], r[1] - r[r.length - 1]) < 1e-6 ? r.slice(0, -2) : r.slice());

// Układ boiska: środek, oś długa (lx, lz), oś poprzeczna (wx, wz), wymiary.
export function pitchFrame(pitch) {
  const p = openRing(pitch), c = [0, 0];
  for (let i = 0; i < 8; i += 2) { c[0] += p[i] / 4; c[1] += p[i + 1] / 4; }
  const e0 = [p[2] - p[0], p[3] - p[1]], e1 = [p[4] - p[2], p[5] - p[3]], l0 = Math.hypot(...e0), l1 = Math.hypot(...e1);
  const [long, L, W] = l0 >= l1 ? [e0, l0, l1] : [e1, l1, l0];
  const lx = long[0] / L, lz = long[1] / L;
  return { c, lx, lz, wx: -lz, wz: lx, L, W, at: (u, v) => [c[0] - lz * u + lx * v, c[1] + lx * u + lz * v] };
}

// Odległość od c wzdłuż (dx, dz) do przecięcia z pierścieniem.
function rayRing(ring, c, dx, dz) {
  let best = Infinity;
  for (let i = 0, n = ring.length, j = n - 2; i < n; j = i, i += 2) {
    const ax = ring[j] - c[0], az = ring[j + 1] - c[1], ex = ring[i] - ring[j], ez = ring[i + 1] - ring[j + 1];
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (ax * ez - az * ex) / den, s = (ax * dz - az * dx) / den;
    if (t > 0 && s >= 0 && s <= 1) best = Math.min(best, t);
  }
  return best;
}

// Czworokąty i trójkąty podłoża stadionu: [{ p: [[x, z] × 3–4], a: [[kind, u, v] × 3–4] }].
export function stadiumGround(st) {
  const out = [], S = STADIUM;
  if (st.court) out.push(courtQuad(st.court));   // [rampy] betonowe boisko do ręcznej (st.court: { c, rot, w, l })
  const outer = openRing(st.track), n = outer.length / 2, W = (st.lanes || 4) * S.lane + 2 * S.edge;
  const inner = insetRing(outer, W);
  const skip = (x, z) => (st.skip || []).some((q) => Math.hypot(x - q.c[0], z - q.c[1]) < q.r);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = [outer[i * 2], outer[i * 2 + 1]], b = [outer[j * 2], outer[j * 2 + 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ia = [inner[i * 2], inner[i * 2 + 1]], ib = [inner[j * 2], inner[j * 2 + 1]];
    if (!skip((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) {
      out.push({ p: [a, b, ib, ia], a: [[SK.TRACK, W - S.edge, s], [SK.TRACK, W - S.edge, s + len], [SK.TRACK, -S.edge, s + len], [SK.TRACK, -S.edge, s]] });
    }
    s += len;
  }
  if (!st.pitch) return out;
  const f = pitchFrame(st.pitch), hw = f.W / 2, hl = f.L / 2, ku = S.pitch.w / f.W, kv = S.pitch.l / f.L, m = 1.6;
  void m;
  // murawa: całe wnętrze bieżni (wachlarz od środka boiska); wierzchołki przy miejscach z `skip` cofnięte do środka
  const pa = (x, z) => { const dx = x - f.c[0], dz = z - f.c[1]; return [SK.PITCH, (-dx * f.lz + dz * f.lx) * ku, (dx * f.lx + dz * f.lz) * kv]; };
  const field = [];
  for (let i = 0; i < n; i++) {
    let x = inner[i * 2], z = inner[i * 2 + 1];
    for (let k = 0; k < 40 && skip(x, z); k++) { x += (f.c[0] - x) * 0.04; z += (f.c[1] - z) * 0.04; }
    field.push([x, z]);
  }
  for (let i = 0; i < n; i++) {
    const a = field[i], b = field[(i + 1) % n];
    out.push({ p: [f.c, a, b], a: [pa(...f.c), pa(...a), pa(...b)] });
  }
  // rozbieg skoku w dal z piaskownicą i pole „D” na końcu wskazanym przez st.end (±1 wzdłuż osi boiska)
  // (st.dSide: po której stronie osi leży pole „D”)
  const end = st.end < 0 ? -1 : 1, apex = rayRing(inner, f.c, f.lx * end, f.lz * end);
  if (Number.isFinite(apex)) {
    const rw = S.runway.w / 2, v0 = hl + S.runway.gap + S.pit.l, v1 = apex - 0.2;
    const at = (u, v) => f.at(u, v * end);
    if (v1 - v0 > 8) {
      out.push({ p: [at(-rw, v0), at(rw, v0), at(rw, v1), at(-rw, v1)],
        a: [[SK.TRACK, 0, v0], [SK.TRACK, 2 * rw, v0], [SK.TRACK, 2 * rw, v1], [SK.TRACK, 0, v1]] });
      const pw = S.pit.w / 2, p0 = hl + S.runway.gap;
      out.push({ p: [at(-pw, p0), at(pw, p0), at(pw, v0), at(-pw, v0)], a: [0, 1, 2, 3].map(() => [SK.PLAIN, 1, 0]) });
    }
    // „D”: część wnętrza bieżni za linią końcową, po lewej stronie rozbiegu
    const poly = [];
    for (let i = 0; i < n; i++) {
      const x = inner[i * 2] - f.c[0], z = inner[i * 2 + 1] - f.c[1];
      const v = (x * f.lx + z * f.lz) * end, u = -x * f.lz + z * f.lx;
      if (v > hl + 6 && u * (st.dSide < 0 ? -1 : 1) > rw + 0.6 && !skip(inner[i * 2], inner[i * 2 + 1])) poly.push([inner[i * 2], inner[i * 2 + 1]]);
    }
    if (poly.length >= 3) {
      for (let i = 1; i + 1 < poly.length; i++) out.push({ p: [poly[0], poly[i], poly[i + 1]], a: [0, 1, 2].map(() => [SK.PLAIN, 0, 0]) });
    }
  }
  return out;
}

const V = (col, mode, a = [0, 0, 0, 0], seed = 0) => [...col, ...a, 13, mode, seed, 0, 0, 0, 0];
const FLAT = (col) => [...col, 0, 0, 0, 0, 5, 3, 0, 0, 0, 0, 0];      // KIND.PLAIN, MAT.FLAT

// Bramki na obu końcach boiska: słupki, poprzeczka i siatka (tylko rysowane). buf: bufor detali strefy.
export function stadiumGoals(st, buf, y0 = 0, yCourt = y0) {
  if (st.court) courtGoals(st.court, buf, yCourt);   // [rampy] bramki do ręcznej
  if (!st.pitch) return;
  const f = pitchFrame(st.pitch), G = STADIUM.goal, white = lin(STADIUM.post), r = 0.06;
  for (const end of [1, -1]) {
    const at = (u, d, y) => { const [x, z] = f.at(u, (f.L / 2 + d) * end); return [x, y0 + y, z]; };
    const n = [f.lx * end, 0, f.lz * end], side = [-f.lz, 0, f.lx];
    const flat = FLAT(white);
    // słupki i poprzeczka: dwie ściany każdej belki (od boiska i z zewnątrz) i wierzch poprzeczki
    for (const u of [-G.w / 2, G.w / 2]) {
      for (const sg of [1, -1]) buf.quad(at(u - r, sg * r, 0), at(u + r, sg * r, 0), at(u + r, sg * r, G.h), at(u - r, sg * r, G.h), n.map((q) => -q * sg), flat);
    }
    for (const sg of [1, -1]) buf.quad(at(-G.w / 2, sg * r, G.h - r), at(G.w / 2, sg * r, G.h - r), at(G.w / 2, sg * r, G.h + r), at(-G.w / 2, sg * r, G.h + r), n.map((q) => -q * sg), flat);
    // siatka: skośny tył i dwa boki, widoczne z obu stron
    const net = (u, v) => V(white, X.NET, [u, v, 0.14, 0]);
    const tb = [at(-G.w / 2, G.d, 0), at(G.w / 2, G.d, 0), at(G.w / 2, 0.6, G.h), at(-G.w / 2, 0.6, G.h)];
    const hb = Math.hypot(G.h, G.d - 0.6);
    for (const sg of [1, -1]) {
      buf.quad(...tb, n.map((q) => q * sg), net(0, 0), net(G.w, 0), net(G.w, hb), net(0, hb));
      buf.quad(at(-G.w / 2, 0, G.h), at(G.w / 2, 0, G.h), tb[2], tb[3], [0, sg, 0], net(0, 0), net(G.w, 0), net(G.w, 0.6), net(0, 0.6));
      for (const u of [-G.w / 2, G.w / 2]) {
        buf.tri(at(u, 0, 0), at(u, G.d, 0), at(u, 0, G.h), side.map((q) => q * sg), net(0, 0), net(G.d, 0), net(0, G.h));
        buf.tri(at(u, 0.6, G.h), at(u, G.d, 0), at(u, 0, G.h), side.map((q) => q * sg), net(0.6, G.h), net(G.d, 0), net(0, G.h));
      }
    }
  }
}

// Trybuna (obiekt `terrace`): betonowe stopnie wznoszące się w stronę lokalnego +x, na każdym rząd krzesełek
// (niski blok, na przemian niebieski i biały co segment), z tyłu płot z płyt betonowych z ażurem.
// Wymiary jak w furniture.js: n stopni rise × tread, długość len wzdłuż lokalnego z. Na terenie trybuna stoi poziomo
// (drape.js), a jej ściany schodzą o obj.dn pod poziom podstawy, do podłoża od strony spadku.
export function drawTerrace(obj, buf, T) {
  const c = Math.cos(obj.rot || 0), s = Math.sin(obj.rot || 0), [px, pz] = obj.p, y = obj.y || 0;
  const pt = (lx, ly, lz) => [px + lx * c + lz * s, y + ly, pz - lx * s + lz * c];
  const ax = [c, 0, -s], az = [s, 0, c], neg = (v) => v.map((q) => -q);
  const h = obj.len / 2, lo = -(obj.dn || 0), conc = lin(STADIUM.concrete), seed = ((obj.color || 0) * 0.37 + 0.11) % 1;
  const seat = lin(STADIUM.seats[(obj.color || 0) % STADIUM.seats.length]);
  const cv = (u, v) => V(conc, X.CONCRETE, [u, v, 0, 0], seed);
  for (let i = 0; i < obj.n; i++) {
    const x0 = i * obj.tread, x1 = x0 + obj.tread, y1 = (i + 1) * obj.rise, yb = i ? i * obj.rise : lo;
    buf.quad(pt(x0, y1, -h), pt(x1, y1, -h), pt(x1, y1, h), pt(x0, y1, h), [0, 1, 0], cv(0, x0), cv(obj.tread, x0), cv(obj.tread, x0 + obj.len), cv(0, x0 + obj.len));
    buf.quad(pt(x0, yb, -h), pt(x0, yb, h), pt(x0, y1, h), pt(x0, y1, -h), neg(ax), cv(0, yb), cv(obj.len, yb), cv(obj.len, y1), cv(0, y1));
    // boki stopnia (schodkowy profil na końcach segmentu)
    for (const sg of [-1, 1]) buf.quad(pt(x0, lo, sg * h), pt(x1, lo, sg * h), pt(x1, y1, sg * h), pt(x0, y1, sg * h), az.map((q) => q * sg), cv(x0, lo), cv(x1, lo), cv(x1, y1), cv(x0, y1));
    if (obj.seats) {
      const sx0 = x0 + T.seatX[0], sx1 = x0 + T.seatX[1], sy = y1 + T.seatH, m = 0.2;
      const sv = (u, v) => V(seat, X.SEATS, [u, v, obj.len, 0], seed);
      buf.quad(pt(sx0, sy, -h + m), pt(sx1, sy, -h + m), pt(sx1, sy, h - m), pt(sx0, sy, h - m), [0, 1, 0], sv(0, 0), sv(0, 1), sv(obj.len, 1), sv(obj.len, 0));
      buf.quad(pt(sx0, y1, -h + m), pt(sx0, y1, h - m), pt(sx0, sy, h - m), pt(sx0, sy, -h + m), neg(ax), sv(0, 0), sv(obj.len, 0), sv(obj.len, 1), sv(0, 1));
      // oparcia: cienka ścianka za siedziskami (z tyłu zasłania je wyższy stopień albo płot)
      const by = sy + T.backH;
      buf.quad(pt(sx1, sy, -h + m), pt(sx1, sy, h - m), pt(sx1, by, h - m), pt(sx1, by, -h + m), neg(ax), sv(0, 0), sv(obj.len, 0), sv(obj.len, 1), sv(0, 1));
    }
  }
  const xb = obj.n * obj.tread, yt = obj.n * obj.rise;
  if (obj.fence > 0) {
    const pv = (u, v) => V(lin(STADIUM.panel), X.PANEL, [u, v, obj.len, obj.fence + yt], seed);
    for (const sg of [1, -1]) buf.quad(pt(xb, lo, -h), pt(xb, lo, h), pt(xb, yt + obj.fence, h), pt(xb, yt + obj.fence, -h), ax.map((q) => q * sg), pv(0, lo), pv(obj.len, lo), pv(obj.len, yt + obj.fence), pv(0, yt + obj.fence));
  } else {
    buf.quad(pt(xb, lo, -h), pt(xb, lo, h), pt(xb, yt, h), pt(xb, yt, -h), ax, cv(0, lo), cv(obj.len, lo), cv(obj.len, yt), cv(0, yt));
  }
}
