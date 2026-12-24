// Miejsca z fotografii właściciela w scenie: park przy ratuszu, główne skrzyżowanie, most na Obrze
// (dane z wypieku: tools/bake-map/places.mjs). Rysowanie tak, żeby nie rosła liczba trójkątów siatek stref:
//   – drzewa parku to instancje siatki drzewa jak wszystkie; ich konary i krzewy klombów to instancje jednej
//     małej bryły korony (8 trójkątów);
//   – żółte barierki i biało-niebieska balustrada mostu: jedna siatka instancji sekcji (kolor na instancję);
//     krawędź grindu i kolizja zostają na obiekcie `rail` mapy;
//   – sygnalizatory: jedna siatka instancji, światła zmienia shader (faza na instancję);
//   – latarnie stylizowane (Rynek i park): jedna siatka instancji zamiast geometrii w siatce detali.
// Farba (strzałki, wyłączenia) i skrzynki z kwiatami idą do siatek strefy.
import * as THREE from 'three';
import { fnv1a } from '../core/rng.js';
import { patchShade } from '../scene/sun-shade.js';
import { ATLAS } from './facade-atlas.js';
import { TEX } from './facade-tex.js';

export const PLACE_LOOK = {
  barrier: 0xf0bc12, white: 0xf1f0ea, blue: 0x2c62b4,                     // barierki, sekcje balustrady mostu
  box: 0x2f6a3c, flowers: [0xd8344a, 0xe8c23a, 0xd45fa8],                 // skrzynki z kwiatami
  lampPost: 0x17181a, lampGlass: 0xffe2b0,
  signalPole: 0xe2b50f, signalHead: 0x1c1d1f,
  // odcienie koron: 1 żółtozielony, 2 miedziany, 3 świeża zieleń, 4 krzew, 5 krzew jasny, 6 zieleń lipy
  tints: [null, 0xb5c545, 0xb5622a, 0x84b04a, 0x4d7a38, 0x7f9c3e, 0x62913c],
};
export const SECTION = 2;                    // m: sekcja barierki i balustrady
export const RAIL_LOOKS = ['barrier', 'balustrade'];
export const SIGNAL = { h: 3.3, head: 0.95, w: 0.3, d: 0.24, lens: 0.19, period: 24 };
export const LAMP_UNIT = 4.6;                // m: wysokość latarni jednostkowej (skala instancji = h / LAMP_UNIT)
// drzewo parku: korona główna węższa (main), konary: bryły o promieniu lobe·crownR i półwysokości lobeH·h, środek reach·crownR od pnia
// Konary są obłe i schodzą niżej niż korona główna: zakrywają jej spiczasty spód i długi goły pień (przegląd 23.12).
export const TREE_FORM = { main: 0.76, lobe: 0.74, lobeH: 0.16, lobeY: 0.5, reach: 0.4, lobes3: 4 };

const hash = (s) => fnv1a(s) >>> 0;

// --- drzewa i krzewy -----------------------------------------------------------------------------------------

// Instancje siatki drzewa: [{ x, y, z, yaw, sx, sy, sz, tint, hsh }], po jednej na drzewo (jak dotąd); drzewo parku
// (form 1) ma węższą koronę główną, a resztę korony dokładają bryły z crownBlobs.
// base(p) → wysokość podstawy pnia (teren).
export function treeInstances(trees, base = () => 0) {
  return trees.map((t) => {
    const hsh = hash(`tree:${t.p[0]}:${t.p[1]}`), k = t.form ? TREE_FORM.main : 1;
    return { x: t.p[0], y: base(t.p), z: t.p[1], yaw: (hsh % 628) / 100, sx: t.crownR * k, sy: t.h, sz: t.crownR * k, tint: t.tint || 0, hsh };
  });
}

// Bryły koron (siatka ośmiościanu, 8 trójkątów): 2–3 konary każdego drzewa parku i krzewy klombów.
// [{ x, y, z, yaw, sx, sy, sz, tint, hsh }] — środek bryły i jej półosie. level(p) → poziom podłoża pod krzewem,
// foot(p) → wysokość podstawy pnia drzewa (teren).
export function crownBlobs(trees, shrubs = [], level = () => 0.12, foot = () => 0) {
  const out = [], F = TREE_FORM;
  for (const t of trees) {
    if (!t.form) continue;
    const base = (hash(`tree:${t.p[0]}:${t.p[1]}`) % 628) / 100, n = t.crownR >= F.lobes3 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const hsh = hash(`konar:${t.p[0]}:${t.p[1]}:${i}`), k = 0.85 + 0.3 * ((hsh >>> 8) % 1000) / 1000;
      const a = base + (i + ((hsh % 100) / 100 - 0.5) * 0.6) * 2 * Math.PI / n, d = t.crownR * F.reach;
      out.push({ x: t.p[0] + Math.sin(a) * d, y: foot(t.p) + t.h * (F.lobeY + 0.04 * i), z: t.p[1] + Math.cos(a) * d, yaw: a,
        sx: t.crownR * F.lobe * k, sy: t.h * F.lobeH * k, sz: t.crownR * F.lobe * k, tint: t.tint || 0, hsh });
    }
  }
  for (const s of shrubs) {
    const hsh = hash(`krzew:${s.p[0]}:${s.p[1]}`);
    out.push({ x: s.p[0], y: level(s.p) + s.h * 0.42, z: s.p[1], yaw: (hsh % 628) / 100, sx: s.r, sy: s.h * 0.62, sz: s.r, tint: s.tint || 4, hsh });
  }
  return out;
}

// Siatka jednej bryły korony: obła bryła z dwóch pierścieni po cztery wierzchołki skręconych o 45° i dwóch
// wierzchołków na biegunach (z boku ośmiokąt, z góry też), poruszona stałym szumem; gładkie normalne, jaśniej u góry
// (jak korona drzewa). 16 trójkątów.
export const BLOB_GEO = { triangles: 16 };
export function blobGeometry(Buf) {
  const buf = new Buf([['color', 3], ['normal', 3], ['aLeaf', 1]]);
  const jit = (key) => 0.9 + 0.2 * (hash(`bryla:${key}`) % 1000) / 1000;
  const ring = (y, r, rot, salt) => [0, 1, 2, 3].map((i) => {
    const a = rot + i * Math.PI / 2, k = jit(`${salt}:${i}`);
    return [Math.sin(a) * r * k, y * jit(`y:${salt}:${i}`), Math.cos(a) * r * k];
  });
  const N = [0.1, 0.98, -0.06], S = [-0.08, -0.9, 0.05], T = ring(0.46, 0.84, 0.4, 't'), B = ring(-0.4, 0.92, 0.4 + Math.PI / 4, 'b');
  const attr = (q) => { const n = [q[0], q[1] * 0.8 + 0.15, q[2]], l = Math.hypot(...n) || 1, sh = 0.78 + 0.3 * Math.max(-1, Math.min(1, q[1])); return [sh, sh, sh, n[0] / l, n[1] / l, n[2] / l, 1]; };
  const tri = (p, q, r) => buf.tri(p, q, r, [0, 1, 2].map((c) => (p[c] + q[c] + r[c]) / 3), attr(p), attr(q), attr(r));
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    tri(N, T[i], T[j]); tri(S, B[i], B[j]);
    tri(T[i], B[i], T[j]); tri(T[j], B[i], B[j]);          // pas między pierścieniami: B[i] leży między T[i] a T[j]
  }
  return buf.geometry();
}

// --- alejki parku --------------------------------------------------------------------------------------------

// Pasy alejki jako czworokąty na łamanej (równe krawędzie zamiast schodków rastra): [{ kind, quad: [[x, z] × 4], ang }].
// kind 12: kostka, 13: gładki beton w osi (band) (5–11 zajmują tafla wody, bulwar i stadion). Pas betonu jest o BAND_PAD szerszy od rastra, kostka o SETT_PAD.
export const PATH_STRIP = { sett: 12, band: 13, settPad: 0.14, bandPad: 0.1 };
export function pathStrips(path) {
  const p = path.pts, n = p.length / 2, out = [];
  if (n < 2) return out;
  const nrm = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const d0 = i > 0 ? [p[i * 2] - p[a * 2], p[i * 2 + 1] - p[a * 2 + 1]] : null, d1 = i < n - 1 ? [p[b * 2] - p[i * 2], p[b * 2 + 1] - p[i * 2 + 1]] : null;
    const u = (d) => { const l = Math.hypot(d[0], d[1]) || 1; return [d[0] / l, d[1] / l]; };
    const u0 = d0 ? u(d0) : u(d1), u1 = d1 ? u(d1) : u(d0);
    let m = [-(u0[1] + u1[1]), u0[0] + u1[0]];
    const l = Math.hypot(m[0], m[1]) || 1; m = [m[0] / l, m[1] / l];
    const cos = Math.max(0.5, m[0] * -u0[1] + m[1] * u0[0]);                 // ukos na załamaniu, najwyżej 2×
    nrm.push([m[0] / cos, m[1] / cos]);
  }
  const at = (i, o) => [p[i * 2] + nrm[i][0] * o, p[i * 2 + 1] + nrm[i][1] * o];
  const half = path.w / 2 + PATH_STRIP.settPad, hb = path.band ? path.band / 2 + PATH_STRIP.bandPad : 0;
  const strips = path.band ? [[PATH_STRIP.sett, -half, -hb], [PATH_STRIP.band, -hb, hb], [PATH_STRIP.sett, hb, half]] : [[PATH_STRIP.sett, -half, half]];
  for (let i = 0; i + 1 < n; i++) {
    let ang = Math.atan2(p[i * 2 + 3] - p[i * 2 + 1], p[i * 2 + 2] - p[i * 2]) % (Math.PI / 2);
    if (ang < 0) ang += Math.PI / 2;
    for (const [kind, o0, o1] of strips) out.push({ kind, quad: [at(i, o0), at(i + 1, o0), at(i + 1, o1), at(i, o1)], ang });
  }
  return out;
}

// --- kamienice narożne ---------------------------------------------------------------------------------------

// Plan ścian (facade-tex.planWalls) z jednym pasem atlasu `strip` rodziny na całym budynku: każde przęsło ten sam
// tynk i witryna, ściany gładkie w jego kolorze.
export function dressPlan(plan, family, strip) {
  if (!family || strip == null) return plan;
  const [first, count] = ATLAS.families[family], rect = first + (((strip % count) + count) % count);
  return plan.map((w) => (w.plain || w.tex === TEX.BRICK ? { ...w, color: w.color ? ATLAS.avg[rect] : w.color }
    : { ...w, tex: [rect + 64, 0, w.tex[2], w.tex[3]] }));
}

// --- barierki i balustrada -----------------------------------------------------------------------------------

// Sekcje obiektu `rail` o wyglądzie barierki albo balustrady: [{ x, y, z, rot, scale (wzdłuż), color }].
// Barierka: żółta; balustrada mostu: sekcje na przemian białe i niebieskie.
export function railSections(obj) {
  const n = Math.max(1, Math.round(obj.len / SECTION)), step = obj.len / n, s = Math.sin(obj.rot || 0), c = Math.cos(obj.rot || 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const lz = -obj.len / 2 + step * (i + 0.5);
    // teren: poręcz leży na pochyłej płaszczyźnie (obj.sl[1]: spadek wzdłuż lokalnego z) — sekcja na jej wysokości i z jej spadkiem
    out.push({ x: obj.p[0] + s * lz, y: (obj.y || 0) + (obj.sl ? obj.sl[1] * lz : 0), z: obj.p[1] + c * lz, rot: obj.rot || 0, scale: step / SECTION, slope: obj.sl ? obj.sl[1] : 0,
      color: obj.look === 'balustrade' ? (i % 2 ? PLACE_LOOK.blue : PLACE_LOOK.white) : PLACE_LOOK.barrier });
  }
  return out;
}

// Stan świateł w fazie ph ∈ [0, 1): zielone 0–0,42, żółte do 0,5, czerwone do 0,92, czerwone z żółtym do 1.
export function signalState(ph) {
  const p = ((ph % 1) + 1) % 1;
  return { red: p >= 0.5, amber: (p >= 0.42 && p < 0.5) || p >= 0.92, green: p < 0.42 };
}

// --- geometria do siatek stref -------------------------------------------------------------------------------

// Farba na jezdni (map.places.paint), pasy alejek i wysepki do siatki podłoża, skrzynki z kwiatami do grupy kamiennej.
// ctx: { groups, zoneOf, addBox, paintY, smoothEdges, quad(pts [[x, z] × 4], attrs [[rodzaj, u, w] × 4], flatY, onRoad, fit) }.
// ctx.quad kładzie pole tuż nad podłożem: na mapie płaskiej na wysokości flatY (undefined: wierzch bloku pod polem),
// na terenie na jezdni (onRoad) albo na wierzchu podłoża, podzielone tam, gdzie teren się wygina (build.js fitDecal).
// pasy alejek na terenie: wyżej nad podłożem i z większą tolerancją niż farba (wąski pas na trawniku, bez krawężnika)
const STRIP_FIT = { lift: 0.03, tol: 0.02, min: 4, depth: 3 };
export function placesStatic(map, ctx) {
  const pl = map.places;
  if (!pl) return;
  for (const q of pl.paint || []) {
    // aKind = (3 farba, u, w): w 0 → 1 w poprzek pasa (miękka krawędź)
    ctx.quad([0, 2, 4, 6].map((i) => [q[i], q[i + 1]]), [[3, 0, 0], [3, 1, 0], [3, 1, 1], [3, 0, 1]], ctx.paintY, true);
  }
  // alejki parku: pasy kostki i betonu tuż nad podłożem (aKind 12 i 13; raster pod spodem zostaje dla jazdy i mapy)
  // ctx.smoothEdges (mapa z polem szczegółów podłoża): granicę kostka | trawa wygładza już shader podłoża, więc pasy
  // kostki nie są potrzebne — zostaje pas betonu w osi (granica dwóch twardych nawierzchni szłaby schodkami rastra)
  for (const path of pl.paths || []) for (const st of pathStrips(path)) {
    if (ctx.smoothEdges && st.kind === PATH_STRIP.sett) continue;
    const a = [st.kind, st.ang, 0];
    ctx.quad(st.quad, [a, a, a, a], undefined, false, STRIP_FIT);
  }
  // wysepki skrzyżowań: płaskie pola jasnych płyt w poziomie jezdni (bez kolizji), białe obramowanie jest w farbie
  for (const q of pl.islands || []) {
    let ang = Math.atan2(q[3] - q[1], q[2] - q[0]) % (Math.PI / 2);
    if (ang < 0) ang += Math.PI / 2;
    const a = [PATH_STRIP.band, ang, 0];
    ctx.quad([0, 2, 4, 6].map((i) => [q[i], q[i + 1]]), [a, a, a, a], ctx.paintY * 2, true);
  }
  const lin = (h) => { const c = new THREE.Color().setHex(h); return [c.r, c.g, c.b]; };
  (pl.boxes || []).forEach((b, i) => {
    const g = ctx.groups[ctx.zoneOf(...b.p)].stone;
    ctx.addBox(g, { cx: b.p[0], cy: b.y + 0.11, cz: b.p[1], sx: 0.26, sy: 0.22, sz: 0.9, rot: b.rot }, lin(PLACE_LOOK.flowers[i % PLACE_LOOK.flowers.length]), lin(PLACE_LOOK.box));
  });
}

// --- siatki instancji ----------------------------------------------------------------------------------------

function signalMaterial(time) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.customProgramCacheKey = () => 'sesja-sygnalizator';
  m.onBeforeCompile = (shader) => {
    patchShade(shader);
    shader.uniforms.uSignalT = time;
    shader.vertexShader = 'attribute float aLamp;\nattribute float aPhase;\nvarying float vLamp;\nvarying float vPhase;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvLamp = aLamp; vPhase = aPhase;');
    shader.fragmentShader = 'uniform float uSignalT;\nvarying float vLamp;\nvarying float vPhase;\n' + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      if (vLamp > 0.5) {
        float sesjaPh = fract(uSignalT / ${SIGNAL.period.toFixed(1)} + vPhase);
        float sesjaOn = vLamp < 1.5 ? step(0.5, sesjaPh) : (vLamp < 2.5 ? step(0.42, sesjaPh) * step(sesjaPh, 0.5) + step(0.92, sesjaPh) : step(sesjaPh, 0.42));
        vec3 sesjaLc = vLamp < 1.5 ? vec3(1.0, 0.07, 0.04) : (vLamp < 2.5 ? vec3(1.0, 0.6, 0.04) : vec3(0.08, 0.95, 0.32));
        diffuseColor.rgb = sesjaLc * mix(0.03, 0.5, sesjaOn);   // zgaszona soczewka prawie czarna (na zrzutach czerwone i zielone wyglądały na zapalone naraz)
        totalEmissiveRadiance += sesjaLc * sesjaOn * 0.7;
      }`);
  };
  return m;
}

// ctx: { Buf, addBeam, addPost, addBox, addCylinder, lathe, zoneOf, blockLevel, steel, steelDepth, lambert, beam, postR, panelGap }
// Zwraca [{ mesh, zone, caster }] do dodania do sceny mapy.
export function placesMeshes(map, ctx, { rails = [], periodLamps = [] } = {}) {
  const out = [];
  const lin = (h) => { const c = new THREE.Color().setHex(h); return [c.r, c.g, c.b]; };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  const byZone = (list, p) => {
    const g = new Map();
    for (const it of list) { const id = ctx.zoneOf(...p(it)); if (!g.has(id)) g.set(id, []); g.get(id).push(it); }
    return g;
  };

  // barierki i balustrada: sekcja jednostkowa 2 m wzdłuż lokalnego z (pochwyt i panel prętów z dolną listwą), biała;
  // 12 trójkątów na sekcję, bez rzucania cienia (cienkie pręty), żeby zmieścić się w budżecie najgorszej klatki
  for (const [zone, list] of byZone(rails, (o) => o.p)) {
    const h = list[0].h, white = [1, 1, 1];
    const buf = new ctx.Buf([['color', 3], ['aPanel', 3]]);
    ctx.addBeam(buf, [0, h, -SECTION / 2], [0, h, SECTION / 2], ctx.beam, white);
    const drop = h - ctx.panelGap, a = [0, h, -SECTION / 2], b = [0, h, SECTION / 2];
    for (const side of [1, -1]) {
      buf.quad(a, b, [b[0], b[1] - drop, b[2]], [a[0], a[1] - drop, a[2]], [side, 0, 0],
        [...white, 0, 0, drop], [...white, SECTION, 0, drop], [...white, SECTION, drop, drop], [...white, 0, drop, drop]);
    }
    const sections = list.flatMap(railSections);
    const mesh = new THREE.InstancedMesh(buf.geometry(), ctx.steel, sections.length);
    sections.forEach((s, i) => {
      m4.compose(new THREE.Vector3(s.x, s.y, s.z), q.setFromAxisAngle(up, s.rot), new THREE.Vector3(1, 1, s.scale));
      m4.elements[9] = s.slope * s.scale;          // ścinanie w pionie wzdłuż lokalnego z (spadek poręczy na stoku)
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.setHex(s.color));
    });
    mesh.computeBoundingSphere();
    mesh.name = `${zone}/barierki`;
    out.push({ mesh, zone, caster: false });
  }

  // sygnalizatory: słup, głowica z trzema soczewkami zwrócona w lokalne +z; światła w shaderze
  const signals = (map.lamps || []).filter((l) => l.style === 3);
  for (const [zone, list] of byZone(signals, (l) => l.p)) {
    const S = SIGNAL, buf = new ctx.Buf([['color', 3], ['aLamp', 1]]);
    const pole = [...lin(PLACE_LOOK.signalPole), 0], head = [...lin(PLACE_LOOK.signalHead), 0], y0 = S.h - S.head;
    ctx.addCylinder(buf, 0, 0, 0, 0.06, 0.05, y0 + 0.1, 4, pole, null);
    ctx.addBox(buf, { cx: 0, cy: y0 + S.head / 2, cz: 0.1, sx: S.w, sy: S.head, sz: S.d, rot: 0 }, head, head);
    [1, 2, 3].forEach((lamp, i) => {
      const cy = S.h - 0.17 - i * 0.3, r = S.lens / 2, z = 0.1 + S.d / 2 + 0.006, at = [0.9, 0.9, 0.9, lamp];
      buf.quad([-r, cy - r, z], [r, cy - r, z], [r, cy + r, z], [-r, cy + r, z], [0, 0, 1], at);
    });
    const geo = buf.geometry();
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(list.map((l) => l.phase || 0)), 1));
    const time = { value: 0 };
    const mesh = new THREE.InstancedMesh(geo, signalMaterial(time), list.length);
    list.forEach((l, i) => mesh.setMatrixAt(i, m4.compose(new THREE.Vector3(l.p[0], ctx.blockLevel(map, l.p), l.p[1]), q.setFromAxisAngle(up, l.face || 0), new THREE.Vector3(1, l.h / S.h, 1))));
    mesh.onBeforeRender = () => { time.value = (typeof performance !== 'undefined' ? performance.now() : 0) / 1000; };
    mesh.userData.signalTime = time;
    mesh.computeBoundingSphere();
    mesh.name = `${zone}/sygnalizacja`;
    out.push({ mesh, zone, caster: false });
  }

  // latarnie stylizowane: czarny słup na cokole, latarenka z jasnym szkłem i daszkiem (wysokość jednostkowa LAMP_UNIT)
  for (const [zone, list] of byZone(periodLamps, (l) => l.p)) {
    const buf = new ctx.Buf([['color', 3]]), top = LAMP_UNIT;
    const post = lin(PLACE_LOOK.lampPost), glass = lin(PLACE_LOOK.lampGlass).map((v) => v * 1.9);
    ctx.lathe(buf, 0, 0, 0, [[0, 0.16], [0.6, 0.075], [top - 0.9, 0.06]], 4, () => post);
    ctx.lathe(buf, 0, 0, 0, [[top - 0.9, 0.14], [top - 0.38, 0.24]], 4, () => glass);
    ctx.lathe(buf, 0, 0, 0, [[top - 0.38, 0.3], [top, 0.02]], 4, () => post);
    const mesh = new THREE.InstancedMesh(buf.geometry(), ctx.lambert, list.length);
    list.forEach((l, i) => mesh.setMatrixAt(i, m4.makeScale(1, l.h / LAMP_UNIT, 1).setPosition(l.p[0], ctx.blockLevel(map, l.p), l.p[1])));
    mesh.computeBoundingSphere();
    mesh.name = `${zone}/latarnie-stylowe`;
    out.push({ mesh, zone, caster: false });
  }
  return out;
}
