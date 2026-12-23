// Rysowanie ujęcia: rider z nagranej klatki (bez liczenia ruchu od nowa), kamera ujęcia, obiektyw, kopie
// obrazu do zdjęć. Świat, światło i pozostali riderzy rysują się jak w grze — to ta sama scena.
import * as THREE from 'three';
import { F, STRIDE, MODES, readRig, createRigLike, sampleFrame } from './recorder.js';
import { SKELETON } from '../rider/motion.js';
import { createContactShadow } from '../rider/contact-shadow.js';
import { camOptics, effectiveCamMode } from '../scene/camera.js';
import { cameraAt, sequenceCamera } from './cameras.js';
import { createTilt, applyTilt } from '../rider/ramp-tilt.js';   // [rampy]

// getModel: bieżący model żywego ridera (main.js podmienia go przy zmianie sprzętu). setActor(model): ujęcie
// rysowane innym modelem (duch: ujęcie z innego sprzętu albo od innego gracza); null wraca do żywego.
export function createPlayback({ view3d, scene, model = null, getModel = () => model, world }) {
  const camera = view3d.camera, gl = view3d.renderer.domElement;
  let actor = null;
  const cur = () => actor || getModel();
  const tiltOf = m => m.group.children[0];
  const tiltState = createTilt();   // [rampy]
  // sprzęt w grupie ridera: rower (gear) albo deska
  const boardOf = (m) => {
    if (m.gear) return m.gear.group;
    const tilt = tiltOf(m);
    return tilt.children.find(c => c.children[0] && c.children[0].name === 'board') || tilt.children[0];
  };
  const frame = new Float64Array(STRIDE), rig = createRigLike(), cam = {};
  // własny cień kontaktowy: cień z gry należy do żywego ridera i wraca po zamknięciu ujęcia
  const contact = createContactShadow();
  contact.mesh.visible = false;
  if (contact.sun) contact.sun.visible = false;
  scene.add(contact.mesh);
  if (contact.sun) scene.add(contact.sun);

  // Postać z kodu (zanim wczyta się siatka z pliku albo gdy jej nie ma): kości jak w rider.js.
  const qInv = new THREE.Quaternion(), abs = {};
  function applyBones(r, tilt) {
    let mesh = null;
    tilt.traverse((o) => { if (o.isSkinnedMesh && o.name === 'rider-body') mesh = o; });
    if (!mesh) return;
    const bones = Object.fromEntries(mesh.skeleton.bones.map(b => [b.name, b]));
    if (bones.pelvis) bones.pelvis.position.set(r.pelvis[0], r.pelvis[1], r.pelvis[2]);
    for (const [name, parent] of SKELETON) {
      const b = bones[name], q = r.q[name];
      if (!b || !q) continue;
      const a = abs[name] || (abs[name] = new THREE.Quaternion());
      a.set(q[0], q[1], q[2], q[3]);
      if (parent && abs[parent]) b.quaternion.copy(qInv.copy(abs[parent]).invert()).multiply(a);
      else b.quaternion.copy(a);
    }
  }

  // Rider w nagranej klatce `f` (Float64Array(STRIDE)).
  function drawRider(f) {
    const model = cur(), g = model.group, board = boardOf(model), tilt = tiltOf(model);
    g.position.set(f[F.x], f[F.y], f[F.z]);
    g.rotation.set(0, f[F.yaw], 0);
    applyTilt(tiltState, g, f[F.yaw], MODES[f[F.mode]], NaN);   // [rampy] na rampie rider wzdłuż normalnej (z położenia klatki)
    tilt.rotation.y = f[F.rootYaw];
    readRig(f, 0, rig);
    if (model.gear && model.gear.bike) model.gear.bike.pose(rig);   // rower: części (bary, koła, korba, pedały) z nagrania
    board.position.set(f[F.boardP], f[F.boardP + 1], f[F.boardP + 2]);
    board.quaternion.set(f[F.boardQ], f[F.boardQ + 1], f[F.boardQ + 2], f[F.boardQ + 3]);
    if (model.skin) model.skin.rig.apply(rig); else applyBones(rig, tilt);
    model.shadow.visible = false;
    if (model.sunShadow) model.sunShadow.visible = false;
    if (g.visible) {
      const d = f[F.boardP + 2], s = Math.sin(f[F.yaw]), c = Math.cos(f[F.yaw]);
      contact.place(world, f[F.x] + s * d, f[F.y], f[F.z] + c * d, f[F.yaw] + f[F.rootYaw], MODES[f[F.mode]] === 'grind', !view3d.renderer.shadowMap.enabled);
    } else hideShadow();
  }
  function hideShadow() {
    contact.mesh.visible = false;
    if (contact.sun) contact.sun.visible = false;
  }

  // Kamera sceny z opisu { px, py, pz, tx, ty, tz, fov } i obiektyw ujęcia.
  function applyCamera(c, shot) {
    let lens = 0, soft = false, fov = c.fov;
    if (shot === 'low' || shot === 'follow') {
      const mode = effectiveCamMode(shot === 'low' ? 'fisheye' : 'filmer', view3d.quality, view3d.lensSupported);
      const o = camOptics(mode, camera.aspect);
      lens = o.lens; soft = mode === 'filmer';
      if (lens > 0) fov = o.fov;
    }
    view3d.setLens(lens, soft);
    camera.position.set(c.px, c.py, c.pz);
    camera.up.set(0, 1, 0);
    camera.lookAt(c.tx, c.ty, c.tz);
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  // Klatka ujęcia `shot` momentu `m` w chwili t nagrania; zwraca narysowaną klatkę (do położenia ridera).
  function draw(m, shot, t) {
    sampleFrame(m.seg, t, frame);
    drawRider(frame);
    applyCamera(cameraAt(m.plan, shot, t, m.seg, camera.aspect, cam), shot);
    return frame;
  }

  // Ta sama klatka z nieruchomą kamerą zdjęcia sekwencyjnego.
  function drawSequence(m, t) {
    sampleFrame(m.seg, t, frame);
    drawRider(frame);
    applyCamera(sequenceCamera(m.plan, camera.aspect, cam), 'side');
    return frame;
  }

  // Położenie ridera na ekranie (0..1 w poziomie) dla bieżącej kamery.
  const v = new THREE.Vector3();
  function screenX(f) {
    camera.updateMatrixWorld();
    v.set(f[F.x], f[F.y] + 0.9, f[F.z]).project(camera);
    return (v.x + 1) / 2;
  }

  return {
    gl, frame, draw, drawSequence, drawRider, applyCamera, hideShadow, screenX,
    board: () => boardOf(getModel()),             // sprzęt żywego ridera (do zapisu klatki)
    setActor(m) { actor = m || null; },
    get actor() { return actor; },
    setRiderVisible(on) { cur().group.visible = on; if (!on) hideShadow(); },
    riderVisible: () => cur().group.visible,
    end() { hideShadow(); },
  };
}
