// Model ridera (manekin, wzrost 1,78 m) i deski. Ciało to siatki ze wspólnym szkieletem,
// jedna siatka na materiał; deska to trzy siatki. Pozę liczy pose.js, tu tylko jej nałożenie.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY, hipPos, anklePos, boardLift } from './pose.js';
import { CARRY } from '../vehicles/params.js';

export const SKIN_COLOR = 0xd9b99b;
const COLORS = { shirt: 0xf1efe9, pants: 0x4a4d53, shoes: 0x222222, cap: 0x34363a,
  deck: 0x2a2622, truck: 0xb7bbc0, wheel: 0xece4cf };

// Wymiary ciała nad biodrem (m) — razem z BODY dają 1,78 m od podeszwy do czubka głowy.
const SPINE_Y = 0.08, NECK_Y = 0.46, HEAD_Y = 0.08, SHOULDER = [0.19, 0.40];
const UPPER_ARM = 0.29, FOREARM = 0.25;
const SEG = { cap: 3, radial: 10 };                    // podział kapsuł: budżet trójkątów

const DECK = { len: 0.80, width: 0.20, thick: 0.013, bottom: 0.085, flat: 0.27, kick: 20 * Math.PI / 180,
  rows: 24, cols: 4 };
const WHEEL = { r: 0.027, w: 0.032, x: 0.085, seg: 14 };
const BENCH_SEAT = 0.45;                               // m: wierzch siedziska ławki (furniture.js)
// Niesienie ławki: ramię do przodu na wysokość bioder, przedramię lekko zgięte.
const CARRY_ARM = { upper: -0.75, fore: -0.55 };

function materials() {
  const m = (color, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    skin: m(SKIN_COLOR, 0.75),
    shirt: m(COLORS.shirt, 0.9),        // bawełna
    pants: m(COLORS.pants, 0.8),
    shoes: m(COLORS.shoes, 0.6),
    cap: m(COLORS.cap, 0.9),            // czapka w materiale stroju
    deck: m(COLORS.deck, 0.85),
    truck: m(COLORS.truck, 0.35, 0.8),
    wheel: m(COLORS.wheel, 0.5),
  };
}

// Kapsuła wzdłuż osi y kości, środek na y = cy.
function capsule(r, len, cy, sx = 1, sz = 1) {
  const g = new THREE.CapsuleGeometry(r, len, SEG.cap, SEG.radial);
  g.scale(sx, 1, sz);
  g.translate(0, cy, 0);
  return g;
}

function ellipsoid(r, sx, sy, sz, y, w = 14, h = 10) {
  const g = new THREE.SphereGeometry(r, w, h);
  g.scale(sx, sy, sz);
  g.translate(0, y, 0);
  return g;
}

function buildSkeleton() {
  const bone = (name, parent, x, y, z) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    if (parent) parent.add(b);
    return b;
  };
  const root = bone('root', null, 0, 0, 0);
  const pelvis = bone('pelvis', root, 0, BODY.deckTop + BODY.ankle + BODY.shin + BODY.thigh, 0);
  const spine = bone('spine', pelvis, 0, SPINE_Y, 0);
  const neck = bone('neck', spine, 0, NECK_Y, 0);
  const head = bone('head', neck, 0, HEAD_Y, 0);
  const b = { root, pelvis, spine, neck, head };
  for (const [side, k] of [[1, 'L'], [-1, 'R']]) {
    const upper = bone('upperArm' + k, spine, side * SHOULDER[0], SHOULDER[1], 0);
    const fore = bone('forearm' + k, upper, 0, -UPPER_ARM, 0);
    const hand = bone('hand' + k, fore, 0, -FOREARM, 0);
    const thigh = bone('thigh' + k, pelvis, side * BODY.hipHalf, 0, 0);
    const shin = bone('shin' + k, thigh, 0, -BODY.thigh, 0);
    const foot = bone('foot' + k, shin, 0, -BODY.shin, 0);
    Object.assign(b, { ['upperArm' + k]: upper, ['forearm' + k]: fore, ['hand' + k]: hand,
      ['thigh' + k]: thigh, ['shin' + k]: shin, ['foot' + k]: foot });
  }
  return b;
}

// Segmenty: [kość, materiał, geometria w układzie kości].
function bodySegments() {
  const segs = [
    ['pelvis', 'pants', ellipsoid(0.15, 1.15, 0.75, 0.85, -0.02)],
    ['spine', 'shirt', capsule(0.14, 0.26, 0.22, 1.25, 0.75)],
    ['neck', 'skin', capsule(0.05, 0.06, 0.04)],
    ['head', 'skin', ellipsoid(0.1, 0.92, 1.15, 1.0, 0.10, 16, 12)],        // głowa manekina bez twarzy
  ];
  // czapka z daszkiem: kopuła na czubku głowy i daszek z przodu (+z)
  const dome = new THREE.SphereGeometry(0.104, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(0.94, 0.9, 1.04);
  dome.translate(0, 0.115, 0);
  const visor = new THREE.CylinderGeometry(0.09, 0.09, 0.008, 12, 1, false, -Math.PI / 2, Math.PI);
  visor.scale(1, 1, 1.1);
  visor.rotateX(0.15);
  visor.translate(0, 0.12, 0.055);
  segs.push(['head', 'cap', dome], ['head', 'cap', visor]);
  for (const k of ['L', 'R']) {
    segs.push(
      ['upperArm' + k, 'shirt', capsule(0.056, 0.10, -0.07)],               // rękaw koszulki
      ['upperArm' + k, 'skin', capsule(0.045, 0.18, -0.15)],
      ['forearm' + k, 'skin', capsule(0.04, 0.18, -0.12)],
      ['hand' + k, 'skin', capsule(0.035, 0.07, -0.07, 1, 0.6)],
      ['thigh' + k, 'pants', capsule(0.085, 0.30, -0.22)],                  // luźne spodnie
      ['shin' + k, 'pants', capsule(0.072, 0.32, -0.21)],
    );
    const shoe = new THREE.CapsuleGeometry(0.05, 0.17, SEG.cap, SEG.radial);
    shoe.rotateX(Math.PI / 2);
    shoe.scale(1, 0.75, 1);
    shoe.translate(0, -0.035, 0.05);
    segs.push(['foot' + k, 'shoes', shoe]);
  }
  return segs;
}

function buildBody(mats) {
  const bones = buildSkeleton();
  const list = Object.values(bones);
  bones.root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);
  const byMat = {};
  for (const [boneName, mat, geo] of bodySegments()) {
    const g = geo;
    g.applyMatrix4(bones[boneName].matrixWorld);
    const n = g.attributes.position.count;
    const idx = new Uint16Array(n * 4), w = new Float32Array(n * 4);
    const bi = list.indexOf(bones[boneName]);
    for (let i = 0; i < n; i++) { idx[i * 4] = bi; w[i * 4] = 1; }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w, 4));
    (byMat[mat] ||= []).push(g);
  }
  const group = new THREE.Group();
  group.add(bones.root);
  const meshes = [];
  for (const [mat, geos] of Object.entries(byMat)) {
    const mesh = new THREE.SkinnedMesh(mergeGeometries(geos), mats[mat]);
    mesh.name = 'rider-' + mat;
    mesh.frustumCulled = false;            // granice z pozy spoczynkowej nie obejmują ruchu
    group.add(mesh);
    meshes.push(mesh);
  }
  group.updateMatrixWorld(true);
  for (const mesh of meshes) mesh.bind(skeleton, mesh.matrixWorld);
  return { group, bones, meshes };
}

// Blat: prostopadłościan podzielony wzdłuż, końce zaokrąglone, nos i ogon uniesione.
function deckGeometry() {
  const { len, width, thick, bottom, flat, kick, rows, cols } = DECK;
  const g = new THREE.BoxGeometry(width, thick, len, cols, 1, rows);
  const pos = g.attributes.position;
  const hw = width / 2, straight = len / 2 - hw;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i), az = Math.abs(z);
    if (az > straight) {
      const t = Math.min(1, (az - straight) / hw);
      pos.setX(i, pos.getX(i) * Math.sqrt(1 - t * t));
    }
    const rise = az > flat ? (az - flat) * Math.tan(kick) : 0;
    pos.setY(i, pos.getY(i) + bottom + thick / 2 + rise);
  }
  g.computeVertexNormals();
  return g;
}

function truckGeometries() {
  const parts = [];
  for (const z of [-BODY.truckZ, BODY.truckZ]) {
    const base = new THREE.BoxGeometry(0.06, 0.012, 0.08);
    base.translate(0, DECK.bottom - 0.006, z);
    const hanger = new THREE.CylinderGeometry(0.014, 0.02, 0.05, 8);
    hanger.translate(0, DECK.bottom - 0.035, z);
    const axle = new THREE.CylinderGeometry(0.012, 0.012, 2 * WHEEL.x, 8);
    axle.rotateZ(Math.PI / 2);
    axle.translate(0, WHEEL.r, z);
    parts.push(base, hanger, axle);
  }
  return mergeGeometries(parts);
}

function wheelGeometry() {
  const parts = [];
  for (const z of [-BODY.truckZ, BODY.truckZ]) {
    for (const x of [-WHEEL.x, WHEEL.x]) {
      const w = new THREE.CylinderGeometry(WHEEL.r, WHEEL.r, WHEEL.w, WHEEL.seg);
      w.rotateZ(Math.PI / 2);
      w.translate(x, WHEEL.r, z);
      parts.push(w);
    }
  }
  return mergeGeometries(parts);
}

function buildBoard(mats) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  for (const [name, geo] of [['deck', deckGeometry()], ['truck', truckGeometries()], ['wheel', wheelGeometry()]]) {
    const mesh = new THREE.Mesh(geo, mats[name]);
    mesh.name = 'board-' + name;
    group.add(mesh);
  }
  return group;
}

const wrapPi = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export function createRiderModel() {
  const mats = materials();
  const group = new THREE.Group();          // pozycja i kierunek deski (yaw: nos na +z)
  group.name = 'rider';
  const tilt = new THREE.Group();           // przechył w skręcie, obrót całości w grindzie
  tilt.rotation.order = 'YXZ';
  const board = buildBoard(mats);
  const stance = new THREE.Group();         // ciało bokiem do kierunku jazdy
  const body = buildBody(mats);
  stance.add(body.group);
  tilt.add(board, stance);
  group.add(tilt);

  const stats = { drawCalls: 0, triangles: 0 };
  group.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    stats.drawCalls++;
    const g = o.geometry;
    stats.triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });

  const B = body.bones;
  const v = { hip: { x: 0, y: 0, z: 0 }, ank: { x: 0, y: 0, z: 0 } };
  const down = new THREE.Vector3(), axis = new THREE.Vector3(), dir = new THREE.Vector3();
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  const FWD = new THREE.Vector3(0, 0, 1);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), qShin = new THREE.Quaternion();
  const ex = new THREE.Euler();
  const { thigh: T, shin: S } = BODY;

  // Noga: udo w płaszczyźnie biodro–kostka z kolanem do przodu, zgięcie z pozy, stopa płasko.
  function placeLeg(pose, side, s, knee, thigh, shin, foot) {
    hipPos(pose, side, v.hip);
    anklePos(pose, side, s, v.ank);
    down.set(v.ank.x - v.hip.x, v.ank.y - v.hip.y, v.ank.z - v.hip.z);
    if (down.lengthSq() < 1e-12) down.set(0, -1, 0);
    down.normalize();
    const d = Math.sqrt(T * T + S * S + 2 * T * S * Math.cos(knee));
    const beta = Math.acos(Math.max(-1, Math.min(1, (T * T + d * d - S * S) / (2 * T * d))));
    axis.crossVectors(FWD, down);
    if (axis.lengthSq() < 1e-12) axis.set(1, 0, 0);
    axis.normalize();
    dir.copy(down).applyAxisAngle(axis, -beta);
    X.copy(axis); Y.copy(dir).negate(); Z.crossVectors(X, Y);
    m4.makeBasis(X, Y, Z);
    thigh.quaternion.setFromRotationMatrix(m4);
    shin.rotation.set(knee, 0, 0);
    qShin.setFromEuler(ex.set(knee, 0, 0));
    foot.quaternion.copy(q.copy(thigh.quaternion).multiply(qShin).invert());
  }

  function apply(pose, rider, prev, alpha) {
    const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
    const p = prev || rider;
    group.position.set(p.x + (rider.x - p.x) * a, p.y + (rider.y - p.y) * a, p.z + (rider.z - p.z) * a);
    group.rotation.y = p.yaw + wrapPi(rider.yaw - p.yaw) * a;
    const s = rider.stanceSign < 0 ? -1 : 1;
    const grind = rider.mode === 'grind';

    const k = Number.isFinite(pose.carry) ? Math.max(0, Math.min(1, pose.carry)) : 0;
    const mix = (a, b) => a + (b - a) * k;
    tilt.rotation.set(0, grind ? pose.boardYaw : 0, pose.bodyRoll);
    // przy niesieniu deska leży w poprzek na siedzisku ławki trzymanej przed riderem
    board.rotation.set(-pose.boardPitch, mix(grind ? 0 : pose.boardYaw, Math.PI / 2), pose.boardRoll);
    board.position.set(0, mix(boardLift(pose.boardPitch), CARRY.holdLift + BENCH_SEAT), mix(0, CARRY.holdDist));
    stance.rotation.y = mix(-s * Math.PI / 2, 0);       // z ławką ciało przodem do kierunku chodu

    // gleba: postać przewraca się na plecy wokół stóp
    body.group.rotation.x = -pose.lying * 1.45;

    hipPos(pose, 0, v.hip);
    B.pelvis.position.set(0, v.hip.y, v.hip.z);
    B.spine.rotation.set(pose.torsoLean, pose.torsoTwist, 0, 'YXZ');
    B.head.rotation.set(-pose.torsoLean * 0.6, mix(s * 1.0 - pose.torsoTwist, 0), 0, 'YXZ');  // wzrok ku nosowi
    B.upperArmL.rotation.set(mix(0.1, CARRY_ARM.upper), 0, pose.armL);
    B.upperArmR.rotation.set(mix(0.1, CARRY_ARM.upper), 0, -pose.armR);
    B.forearmL.rotation.set(mix(-0.35, CARRY_ARM.fore), 0, 0);
    B.forearmR.rotation.set(mix(-0.35, CARRY_ARM.fore), 0, 0);
    placeLeg(pose, 1, s, pose.kneeL, B.thighL, B.shinL, B.footL);
    placeLeg(pose, -1, s, pose.kneeR, B.thighR, B.shinR, B.footR);
  }

  return { group, apply, stats };
}
