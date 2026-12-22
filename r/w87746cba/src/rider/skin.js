// Siatka postaci z pliku (assets/postac/rider.glb + rider.json) napędzana warstwą ruchu (motion.js).
// Plik ma własny szkielet w pozie „A”; tu poza z rig.q (obroty bezwzględne w układzie ridera, poza spoczynkowa
// warstwy ruchu: ręce i nogi w dół) jest przenoszona na jego stawy:
//   obrót stawu w układzie ridera = rig.q[kość] · odwrotność(bindFromRest stawu),
// a stawy bioder, kolan i kostek stają dokładnie tam, gdzie policzyło je IK (rig.joints), więc podeszwy leżą
// na papierze ściernym niezależnie od milimetrowych różnic długości kości. Kręgosłup siatki ma trzy ogniwa
// i dzieli między nie obrót klatki (zaokrąglone plecy); ręce idą za barkami siatki z obrotami z rig.q.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DIM } from './motion.js';

// kość nogi w warstwie ruchu (bez L/R) → staw z IK, w którym się zaczyna
const JOINT = { thigh: 'hip', shin: 'knee', foot: 'ankle' };
export const SKIN = {
  handFlex: 0.22,        // rad: rozluźniony nadgarstek (dłoń lekko zgięta do środka)
  spineShare: [0.45, 0.8, 1],   // część obrotu klatki względem miednicy w kolejnych ogniwach kręgosłupa (od dołu)
  // materiał
  lift: [0.026, 0.030, 0.040],   // rozjaśnienie prawie czarnej bluzy (liniowo), żeby fałdy było widać w cieniu
  liftEdge: 0.06,                // jasność tekstury, powyżej której rozjaśnienia już nie ma
  specular: 0x3a342c, shininess: 22,   // lekki połysk skóry; tkanina jest matowa (połysk × 0)
  skinTint: [0.74, 0.66, 0.61],        // skóra z tekstury (prawie biała w słońcu) → beżowo-kremowa jak #d9b99b
};

const IDENT = new THREE.Quaternion(), ZERO = new THREE.Vector3();

// Nakładanie pozy na szkielet siatki. info: rider.json; bones: kości szkieletu siatki (THREE.Bone, rodzic przed
// dzieckiem), w pozie wiązania bez obrotu. Zwraca { apply(rig) }; rzuca błąd, gdy szkielet nie pasuje do opisu.
export function createSkinRig(info, bones) {
  const index = new Map(bones.map((b, i) => [b.name, i]));
  const bindPos = Object.fromEntries(info.joints.map(j => [j.name, j.position]));
  const roleOf = {};
  for (const [role, b] of Object.entries(info.bones)) roleOf[b.joint] = role;
  const motionOf = {}, first = {};
  for (const [m, names] of Object.entries(info.motion)) {
    names.forEach((n, i) => {
      if (!index.has(n)) throw new Error(`rider skin: brak stawu ${n}`);
      motionOf[n] = m;
      if (i === 0) first[n] = true;
    });
  }
  for (const need of ['pelvis', 'spine', 'head', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
    'upperArmL', 'upperArmR', 'forearmL', 'forearmR', 'handL', 'handR']) {
    if (!info.motion[need] || !info.motion[need].length) throw new Error(`rider skin: brak kości ${need}`);
  }
  const hipL = bindPos[info.motion.thighL[0]], hipR = bindPos[info.motion.thighR[0]];
  const spineJoints = info.motion.spine;

  const entries = bones.map((bone, i) => {
    const parent = bone.parent && index.has(bone.parent.name) ? index.get(bone.parent.name) : -1;
    if (parent >= i) throw new Error('rider skin: kości nie są w kolejności rodzic → dziecko');
    const motion = motionOf[bone.name] || null, role = roleOf[bone.name];
    const inv = new THREE.Quaternion();
    if (role && info.bones[role].bindFromRest) inv.fromArray(info.bones[role].bindFromRest).normalize().invert();
    const e = { bone, parent, motion, inv, joint: null, off: null, pre: null, blend: 1, root: false,
      w: new THREE.Quaternion(), p: new THREE.Vector3(), rest: bone.position.clone() };
    if (motion === 'pelvis' && first[bone.name]) {
      // staw miednicy siatki leży nad stawami biodrowymi; rig.pelvis to punkt między stawami biodrowymi
      const b = bindPos[bone.name];
      e.root = true;
      e.off = new THREE.Vector3(b[0] - (hipL[0] + hipR[0]) / 2, b[1] - (hipL[1] + hipR[1]) / 2, b[2] - (hipL[2] + hipR[2]) / 2);
    } else if (motion && first[bone.name]) {
      const kind = JOINT[motion.slice(0, -1)], side = motion.slice(-1);
      if (kind) e.joint = kind + side;
      // podeszwa siatki ma leżeć DIM.ankle pod kostką z IK: różnicę wysokości kostki bierze staw stopy
      if (kind === 'ankle') e.off = new THREE.Vector3(0, bindPos[bone.name][1] - DIM.ankle, 0);
      if (motion.startsWith('hand')) e.pre = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -SKIN.handFlex);
    }
    // kręgosłup siatki ma kilka ogniw: dolne biorą część obrotu klatki, najwyższe całość (plecy zaokrąglone)
    if (motion === 'spine' && spineJoints.length > 1) {
      const k = spineJoints.indexOf(bone.name), share = SKIN.spineShare;
      e.blend = k === spineJoints.length - 1 ? 1 : share[Math.min(k, share.length - 1)];
    }
    return e;
  });
  if (!entries.some(e => e.root)) throw new Error('rider skin: brak stawu miednicy');

  const qi = new THREE.Quaternion(), v = new THREE.Vector3(), qm = new THREE.Quaternion(), qp = new THREE.Quaternion();

  function apply(rig) {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i], par = e.parent >= 0 ? entries[e.parent] : null;
      const pw = par ? par.w : IDENT, pp = par ? par.p : ZERO;
      if (e.motion) {
        qm.fromArray(rig.q[e.motion]);
        if (e.blend < 1) { qp.fromArray(rig.q.pelvis); qm.copy(qp.slerp(qm, e.blend)); }
        e.w.copy(qm);
        if (e.pre) e.w.multiply(e.pre);
        e.w.multiply(e.inv);
      } else e.w.copy(pw);
      qi.copy(pw).invert();
      let target = null;
      if (e.root) target = v.copy(e.off).applyQuaternion(qm).add(e.p.fromArray(rig.pelvis));
      else if (e.joint) {
        target = v.fromArray(rig.joints[e.joint]);
        if (e.off) target.add(e.p.copy(e.off).applyQuaternion(qm));
      }
      if (target) {
        e.p.copy(target);
        e.bone.position.copy(target).sub(pp).applyQuaternion(qi);
      } else e.p.copy(e.rest).applyQuaternion(pw).add(pp);
      e.bone.quaternion.copy(qi).multiply(e.w);
    }
  }
  return { apply, entries };
}

// Kości z opisu (rider.json → joints) w pozie wiązania: położenia względem rodzica, bez obrotu.
export function bonesFromInfo(info) {
  const by = {}, list = [];
  for (const j of info.joints) {
    const bone = new THREE.Bone();
    bone.name = j.name;
    const p = j.parent ? info.joints.find(k => k.name === j.parent).position : [0, 0, 0];
    bone.position.set(j.position[0] - p[0], j.position[1] - p[1], j.position[2] - p[2]);
    if (j.parent) by[j.parent].add(bone);
    by[j.name] = bone;
    list.push(bone);
  }
  return list;
}

// Wagi dla siatki bez użytecznego szkieletu: każdy wierzchołek do dwóch najbliższych kości (odcinków staw →
// staw potomny) z płynnym przejściem między nimi. Liczone raz, przy wczytaniu.
export function autoSkinWeights(position, info) {
  const J = info.joints, n = position.count;
  const segs = [];                                     // [indeks stawu, ax, ay, az, bx, by, bz]
  J.forEach((j, i) => {
    const kids = J.filter(k => k.parent === j.name);
    if (!kids.length) segs.push([i, ...j.position, ...j.position]);
    for (const k of kids) segs.push([i, ...j.position, ...k.position]);
  });
  const skinIndex = new Uint16Array(n * 4), skinWeight = new Float32Array(n * 4), d = new Float32Array(J.length);
  for (let v = 0; v < n; v++) {
    const x = position.getX(v), y = position.getY(v), z = position.getZ(v);
    d.fill(Infinity);
    for (const s of segs) {
      const ux = s[4] - s[1], uy = s[5] - s[2], uz = s[6] - s[3], l2 = ux * ux + uy * uy + uz * uz;
      let t = l2 > 0 ? ((x - s[1]) * ux + (y - s[2]) * uy + (z - s[3]) * uz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dist = Math.hypot(x - s[1] - ux * t, y - s[2] - uy * t, z - s[3] - uz * t);
      if (dist < d[s[0]]) d[s[0]] = dist;
    }
    let a = -1, b = -1;
    for (let i = 0; i < d.length; i++) {
      if (a < 0 || d[i] < d[a]) { b = a; a = i; } else if (b < 0 || d[i] < d[b]) b = i;
    }
    // przejście tylko tam, gdzie obie kości są prawie równie blisko (przy stawie)
    const wa = 1 / (d[a] ** 4 + 1e-9), wb = b >= 0 ? 1 / (d[b] ** 4 + 1e-9) : 0, sum = wa + wb;
    skinIndex[v * 4] = a; skinWeight[v * 4] = wa / sum;
    if (b >= 0) { skinIndex[v * 4 + 1] = b; skinWeight[v * 4 + 1] = wb / sum; }
  }
  return { skinIndex, skinWeight };
}

// Materiał postaci: jedna tekstura koloru; tkanina matowa, skóra (głowa, szyja, dłonie) z lekkim połyskiem,
// prawie czarna bluza rozjaśniona, żeby jej fałdy było widać także w cieniu. Jedno wywołanie rysowania.
export function skinMaterial(map) {
  const mat = new THREE.MeshPhongMaterial({ map, specular: SKIN.specular, shininess: SKIN.shininess });
  mat.name = 'rider-skin';
  const f = (x) => x.toFixed(4);
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSkin;\nvarying float vSkin;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = aSkin;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSkin;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float riderLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        // skóra: kość głowy albo dłoni i ciepły, jasny kolor tekstury (czapka na tej samej kości zostaje matowa)
        float riderSkin = vSkin * smoothstep(0.18, 0.40, diffuseColor.r) * step(diffuseColor.b * 1.08, diffuseColor.r);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(${SKIN.skinTint.map(f).join(', ')}), riderSkin);
        diffuseColor.rgb += vec3(${SKIN.lift.map(f).join(', ')}) * (1.0 - smoothstep(0.0, ${f(SKIN.liftEdge)}, riderLum));`)
      .replace('#include <specularmap_fragment>', '#include <specularmap_fragment>\nspecularStrength = riderSkin;');
  };
  return mat;
}

// Wczytanie postaci. base: adres katalogu z rider.json i plikiem siatki. Zwraca { group, mesh, rig, triangles }.
// forceAuto: pomiń szkielet z pliku i policz wagi samemu (do sprawdzenia drogi zapasowej).
export async function loadRiderSkin(base, { forceAuto = false } = {}) {
  const res = await fetch(new URL('rider.json', base));
  if (!res.ok) throw new Error(`rider.json: ${res.status}`);
  const info = await res.json();
  const gltf = await new GLTFLoader().loadAsync(new URL(info.file, base).href);
  let mesh = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  if (!mesh) throw new Error('rider.glb: brak siatki');
  const geo = mesh.geometry;
  const usable = !forceAuto && mesh.isSkinnedMesh && geo.attributes.skinIndex && geo.attributes.skinWeight
    && Object.values(info.motion).every(names => names.every(n => mesh.skeleton.bones.some(b => b.name === n)));
  let group = gltf.scene, bones;
  if (usable) bones = mesh.skeleton.bones;
  else {
    // bez użytecznych wag: szkielet z opisu i wagi z odległości do kości
    const g = geo.clone();
    if (!mesh.isSkinnedMesh) g.applyMatrix4(mesh.matrixWorld);
    const w = autoSkinWeights(g.attributes.position, info);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(w.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w.skinWeight, 4));
    bones = bonesFromInfo(info);
    const rebuilt = new THREE.SkinnedMesh(g, mesh.material);
    group = new THREE.Group();
    group.add(bones[0], rebuilt);
    group.updateMatrixWorld(true);
    rebuilt.bind(new THREE.Skeleton(bones), rebuilt.matrixWorld);
    mesh = rebuilt;
  }
  const rig = createSkinRig(info, bones);

  // maska skóry z wag: głowa, szyja, dłonie
  const skinBones = new Set(['head', 'neck', 'handL', 'handR'].flatMap(m => info.motion[m] || []));
  const isSkin = mesh.skeleton.bones.map(b => (skinBones.has(b.name) || (b.parent && skinBones.has(b.parent.name) && !rig.entries.find(e => e.bone === b).motion) ? 1 : 0));
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight, n = si.count;
  const aSkin = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    aSkin[i] = isSkin[si.getX(i)] * sw.getX(i) + isSkin[si.getY(i)] * sw.getY(i) + isSkin[si.getZ(i)] * sw.getZ(i) + isSkin[si.getW(i)] * sw.getW(i);
  }
  mesh.geometry.setAttribute('aSkin', new THREE.Float32BufferAttribute(aSkin, 1));

  const old = mesh.material;
  mesh.material = skinMaterial(old.map || null);
  if (old.dispose) old.dispose();
  mesh.name = 'rider-body';
  mesh.frustumCulled = false;             // granice z pozy wiązania nie obejmują ruchu
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.name = 'rider-skin';
  const g = mesh.geometry;
  return { group, mesh, rig, info, auto: !usable, triangles: (g.index ? g.index.count : g.attributes.position.count) / 3 };
}
