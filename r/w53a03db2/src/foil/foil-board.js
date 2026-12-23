// Model pump foila: krótka deska, maszt ok. 0,7 m, skrzydło przednie i statecznik na kadłubie.
// Podmienia deskorolkę w modelu ridera na czas trybu foil (rider.js zostaje bez zmian: siatka foila
// trafia do tej samej grupy co siatka deski, więc idzie za rig.board).
// Układ jak deski: początek pod środkiem, nos na +z, wierzch blatu na BODY.deckTop.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY } from '../rider/pose.js';

export const FOIL_BOARD = {
  length: 1.22, width: 0.46, thick: 0.06,
  mast: 0.91, mastChord: 0.115, mastThick: 0.016, mastZ: -0.14,
  fuselage: 0.74, fuseZ: -0.10,
  wingSpan: 0.92, wingChord: 0.18, wingZ: 0.20,
  stabSpan: 0.36, stabChord: 0.085, stabZ: -0.44,
};
// Głębokość skrzydła pod początkiem układu deski (oś obrotu przechyłu).
export const WING_DEPTH = FOIL_BOARD.mast - (BODY.deckTop - FOIL_BOARD.thick);

const lin = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const COL = { deck: lin(0xf2efe6), rail: lin(0xff5a1f), pad: lin(0x23262c), carbon: lin(0x15171b), wing: lin(0x1d2026), tip: lin(0xff5a1f) };

function paint(g, fn) {
  const src = g.index ? g.toNonIndexed() : g;
  const p = src.attributes.position, col = new Float32Array(p.count * 3);
  src.computeVertexNormals();
  const n = src.attributes.normal;
  for (let i = 0; i < p.count; i++) col.set(fn(p.getX(i), p.getY(i), p.getZ(i), n.getY(i)), i * 3);
  src.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  src.deleteAttribute('uv');
  return src;
}

function deck() {
  const B = FOIL_BOARD, g = new THREE.BoxGeometry(B.width, B.thick, B.length, 6, 2, 14);
  const p = g.attributes.position, half = B.length / 2;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), u = z / half;
    // obrys: szeroki środek, zaokrąglony nos, ścięty ogon; nos lekko uniesiony
    const w = u > 0 ? Math.sqrt(Math.max(0, 1 - Math.pow(u, 3.2))) : 1 - 0.28 * Math.pow(-u, 2.5);
    const edge = 1 - 0.35 * Math.pow(Math.abs(x) / (B.width / 2), 3) * (y < 0 ? 1 : 0.3);
    p.setXYZ(i, x * Math.max(0.12, w), y * edge + 0.05 * Math.pow(Math.max(0, u), 3), z);
  }
  g.translate(0, BODY.deckTop - B.thick / 2, 0);
  return paint(g, (x, y, z, ny) => {
    if (ny > 0.6) return Math.abs(x) < B.width * 0.36 && z < half * 0.55 && z > -half * 0.9 ? COL.pad : COL.deck;
    return ny < -0.6 ? COL.deck : COL.rail;
  });
}

// Płat: prostopadłościan o rozpiętości span i cięciwie chord, zwężony i opuszczony na końcach.
function wing(span, chord, y, z, droop, tipColor) {
  const g = new THREE.BoxGeometry(span, 0.014, chord, 10, 1, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), u = Math.abs(x) / (span / 2);
    const taper = 1 - 0.55 * u * u;
    p.setXYZ(i, x, p.getY(i) * (1 - 0.5 * u) - droop * u * u, p.getZ(i) * taper - chord * 0.18 * u * u);
  }
  g.translate(0, y, z);
  return paint(g, x => (tipColor && Math.abs(x) > span * 0.40 ? COL.tip : COL.wing));
}

export function foilBoardGeometry() {
  const B = FOIL_BOARD, yBottom = BODY.deckTop - B.thick, yWing = yBottom - B.mast;
  const mast = new THREE.BoxGeometry(B.mastThick, B.mast, B.mastChord, 1, 1, 2);
  const mp = mast.attributes.position;
  for (let i = 0; i < mp.count; i++) if (Math.abs(mp.getZ(i)) > B.mastChord * 0.4) mp.setX(i, mp.getX(i) * 0.25);   // ostre krawędzie
  mast.translate(0, yBottom - B.mast / 2, B.mastZ);
  const fuse = new THREE.BoxGeometry(0.03, 0.03, B.fuselage, 1, 1, 1);
  fuse.translate(0, yWing, B.fuseZ);
  const parts = [
    deck(),
    paint(mast, () => COL.carbon),
    paint(fuse, () => COL.carbon),
    wing(B.wingSpan, B.wingChord, yWing, B.wingZ, 0.05, true),
    wing(B.stabSpan, B.stabChord, yWing + 0.012, B.stabZ, -0.02, false),
  ];
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  merged.computeVertexNormals();
  return merged;
}

// Dokłada siatkę foila do modelu ridera. Zwraca { mesh, set(on), dispose }.
export function attachFoilBoard(model) {
  const skate = model.group.getObjectByName('board');
  const parent = skate ? skate.parent : model.group;
  const mesh = new THREE.Mesh(foilBoardGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'foil-board';
  mesh.visible = false;
  mesh.castShadow = false; mesh.receiveShadow = false;
  parent.add(mesh);
  let on = false;
  return {
    mesh,
    get on() { return on; },
    set(v) {
      v = !!v;
      mesh.castShadow = false;                 // model przelicza cienie przy podmianie siatki postaci
      if (v === on && mesh.visible === v) return;
      on = v;
      mesh.visible = v;
      if (skate) skate.visible = !v;
    },
    dispose() { parent.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); if (skate) skate.visible = true; },
  };
}
