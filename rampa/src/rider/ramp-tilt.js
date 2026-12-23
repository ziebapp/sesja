// Pochylenie rysowanego ridera na rampie analitycznej: stoi wzdłuż normalnej powierzchni (na ścianie poziomo),
// w airze przy ścianie zostaje równolegle do niej. Normalna liczona jest z samego położenia i trybu
// (physics/ramp-shape.js: tiltAt), więc lokalny rider, zdalni gracze i odtwarzacz ujęć dostają to samo bez nowych
// danych w sieci i w nagraniu. Rampy świata ustawia main.js (setTiltPipes) po zbudowaniu mapy.
import * as THREE from 'three';
import { tiltAt } from '../physics/ramp-shape.js';

let pipes = null;
export function setTiltPipes(list) { pipes = list && list.length ? list : null; }

const UP = new THREE.Vector3(0, 1, 0);
const n = { nx: 0, ny: 1, nz: 0 }, v = new THREE.Vector3(), qT = new THREE.Quaternion(), qY = new THREE.Quaternion();
const TAU = 0.07;        // s: wygładzenie zmiany normalnej (wejście na łuk, stall, lądowanie)

// Stan pochylenia jednego modelu: bieżąca (wygładzona) normalna.
export function createTilt() { return { x: 0, y: 1, z: 0, on: false }; }

// Ustawia obrót grupy modelu: obrót wokół pionu `yaw`, potem pochylenie do normalnej rampy w punkcie grupy.
// Zwraca kąt pochylenia od pionu (rad). Poza rampą grupa zostaje przy samym yaw (group.rotation.y), jak dotąd.
export function applyTilt(state, group, yaw, mode, dt) {
  const hit = pipes ? tiltAt(pipes, group.position.x, group.position.y, group.position.z, mode, n) : false;
  if (!hit && !state.on) return 0;
  const k = Number.isFinite(dt) && dt > 0 ? 1 - Math.exp(-dt / TAU) : 1;
  const tx = hit ? n.nx : 0, ty = hit ? n.ny : 1, tz = hit ? n.nz : 0;
  state.x += (tx - state.x) * k; state.y += (ty - state.y) * k; state.z += (tz - state.z) * k;
  const len = Math.hypot(state.x, state.y, state.z) || 1;
  v.set(state.x / len, state.y / len, state.z / len);
  if (!hit && v.y > 0.9995) { state.on = false; state.x = 0; state.y = 1; state.z = 0; return 0; }
  state.on = true;
  qT.setFromUnitVectors(UP, v);
  qY.setFromAxisAngle(UP, yaw);
  group.quaternion.copy(qT).multiply(qY);
  return Math.acos(Math.max(-1, Math.min(1, v.y)));
}
