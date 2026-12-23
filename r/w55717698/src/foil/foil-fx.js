// Woda przy pump foilu: kilwater (wstęga za masztem) i bryzgi (punkty) — razem 2 wywołania rysowania.
// Bryzgi: stały natrysk przy maszcie, obłoczek przy pompnięciu, rozprysk przy wejściu i upadku.
import * as THREE from 'three';

const WAKE_N = 36, WAKE_STEP = 0.25, WAKE_LIFE = 1.6;
const PART_MAX = 220, GRAVITY = 7.5;

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d'), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.5, 'rgba(255,255,255,.55)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// particles: pula kropel (zdalni riderzy dostają mniejszą); rozpryski i natrysk skalują się do puli.
export function createFoilFx(scene, { particles = PART_MAX } = {}) {
  const PART_N = Math.max(8, Math.min(PART_MAX, Math.round(particles))), thin = PART_N / PART_MAX;
  // --- kilwater: dwa ramiona litery V (po 2 wierzchołki na ramię i punkt śladu), jedna siatka ---
  const wPos = new Float32Array(WAKE_N * 4 * 3), wCol = new Float32Array(WAKE_N * 4 * 4);
  const idx = [];
  for (let i = 0; i < WAKE_N - 1; i++) {
    for (const o of [0, 2]) { const a = i * 4 + o; idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); }
  }
  const wGeo = new THREE.BufferGeometry();
  wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
  wGeo.setAttribute('color', new THREE.BufferAttribute(wCol, 4));
  wGeo.setIndex(idx);
  const wake = new THREE.Mesh(wGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  wake.frustumCulled = false; wake.visible = false; wake.name = 'foil-wake'; wake.renderOrder = 2;
  const trail = [];              // { x, z, age, dx, dz } od najnowszego

  // --- bryzgi ---
  const pPos = new Float32Array(PART_N * 3), pCol = new Float32Array(PART_N * 4);
  const pVel = new Float32Array(PART_N * 3), pLife = new Float32Array(PART_N), pMax = new Float32Array(PART_N);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 4));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.13, sizeAttenuation: true, map: dotTexture(),
    vertexColors: true, transparent: true, depthWrite: false }));
  points.frustumCulled = false; points.visible = false; points.name = 'foil-spray'; points.renderOrder = 3;
  scene.add(wake, points);
  let next = 0, seed = 12345, alive = 0, waterY = 0, sprayAcc = 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };   // wygląd, nie fizyka

  function emit(x, y, z, vx, vy, vz, life) {
    const i = next; next = (next + 1) % PART_N;
    pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z;
    pVel[i * 3] = vx; pVel[i * 3 + 1] = vy; pVel[i * 3 + 2] = vz;
    pLife[i] = life; pMax[i] = life;
  }

  const api = {
    wake, points,
    // Rozprysk: pierścień kropel na boki i w górę. power 0..1.
    splash(x, y, z, power = 1) {
      waterY = y;
      const n = Math.round((40 + 70 * power) * thin);
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2, r = 0.5 + rnd() * 2.6 * power, up = 1.8 + rnd() * 4.2 * power;
        emit(x + Math.sin(a) * 0.15, y + 0.03, z + Math.cos(a) * 0.15, Math.sin(a) * r, up, Math.cos(a) * r, 0.55 + rnd() * 0.6);
      }
      points.visible = true;
    },
    // Obłoczek przy pompnięciu.
    puff(x, y, z, power = 1, vx = 0, vz = 0) {
      waterY = y;
      for (let i = 0; i < Math.round(10 * thin); i++) {
        const a = rnd() * Math.PI * 2;
        emit(x, y + 0.02, z, vx * 0.6 + Math.sin(a) * (0.5 + rnd() * 0.8), 1.0 + rnd() * 1.4 * power, vz * 0.6 + Math.cos(a) * (0.5 + rnd() * 0.8), 0.25 + rnd() * 0.2);
      }
      points.visible = true;
    },
    // Co klatkę. at: { x, z } masztu przy lustrze wody (null: brak foila), heading yaw, speed m/s, cut: maszt tnie wodę.
    update(dt, at, y, yaw, speed, cut) {
      const h = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
      if (at) {
        waterY = y;
        const last = trail[0];
        if (!last || Math.hypot(at.x - last.x, at.z - last.z) >= WAKE_STEP) {
          trail.unshift({ x: at.x, z: at.z, age: 0, dx: Math.cos(yaw), dz: -Math.sin(yaw), cut: cut ? 1 : 0.35 });
          if (trail.length > WAKE_N - 1) trail.length = WAKE_N - 1;
        }
        if (cut && speed > 1) {
          sprayAcc += h * Math.min(60, 9 * speed) * thin;
          while (sprayAcc >= 1) {
            sprayAcc -= 1;
            const side = rnd() < 0.5 ? -1 : 1, s = Math.sin(yaw), c = Math.cos(yaw), out = 0.5 + rnd() * 0.9;
            // krople lecą kawałek z deską (nie zostają w miejscu przed kamerą jadącą z tyłu)
            emit(at.x, y + 0.02, at.z, s * speed * 0.55 + c * side * out, 0.7 + rnd() * 1.2, c * speed * 0.55 - s * side * out, 0.18 + rnd() * 0.2);
          }
          points.visible = true;
        }
      }
      // wstęga: punkt 0 przy maszcie, dalej ślad; szerokość rośnie, biel gaśnie z wiekiem
      for (const t of trail) t.age += h;
      while (trail.length && trail[trail.length - 1].age > WAKE_LIFE) trail.pop();
      const n = trail.length + (at ? 1 : 0);
      wake.visible = n >= 2;
      if (wake.visible) {
        for (let i = 0; i < WAKE_N; i++) {
          const j = Math.min(i, n - 1);
          const t = at ? (j === 0 ? { x: at.x, z: at.z, age: 0, dx: Math.cos(yaw), dz: -Math.sin(yaw), cut: cut ? 1 : 0.35 } : trail[j - 1]) : trail[j];
          const k = t.age / WAKE_LIFE, w = 0.04 + 0.62 * Math.sqrt(k), inner = w * (0.3 + 0.5 * k);
          const a = i < n ? 0.42 * (1 - k) * (1 - k) * t.cut : 0;
          const o = i * 12, q = i * 16, y = waterY + 0.025;
          // lewe ramię: zewnętrzna i wewnętrzna krawędź; prawe: wewnętrzna i zewnętrzna
          const offs = [w, inner, -inner, -w];
          for (let c = 0; c < 4; c++) {
            wPos[o + c * 3] = t.x + t.dx * offs[c]; wPos[o + c * 3 + 1] = y; wPos[o + c * 3 + 2] = t.z + t.dz * offs[c];
            wCol[q + c * 4] = 0.93; wCol[q + c * 4 + 1] = 0.97; wCol[q + c * 4 + 2] = 1;
            wCol[q + c * 4 + 3] = c === 0 || c === 3 ? a : a * 0.25;      // piana na zewnętrznej krawędzi, do środka gaśnie
          }
        }
        wGeo.attributes.position.needsUpdate = true; wGeo.attributes.color.needsUpdate = true;
      }
      // krople
      alive = 0;
      if (points.visible) {
        for (let i = 0; i < PART_N; i++) {
          if (pLife[i] <= 0) { pCol[i * 4 + 3] = 0; continue; }
          pLife[i] -= h;
          pVel[i * 3 + 1] -= GRAVITY * h;
          pPos[i * 3] += pVel[i * 3] * h; pPos[i * 3 + 1] += pVel[i * 3 + 1] * h; pPos[i * 3 + 2] += pVel[i * 3 + 2] * h;
          if (pPos[i * 3 + 1] < waterY) pLife[i] = 0;
          const k = Math.max(0, pLife[i] / pMax[i]);
          pCol[i * 4] = 0.95; pCol[i * 4 + 1] = 0.98; pCol[i * 4 + 2] = 1; pCol[i * 4 + 3] = pLife[i] > 0 ? 0.85 * Math.min(1, k * 2) : 0;
          if (pLife[i] > 0) alive++;
        }
        pGeo.attributes.position.needsUpdate = true; pGeo.attributes.color.needsUpdate = true;
        if (!alive) points.visible = false;
      }
    },
    clear() { trail.length = 0; wake.visible = false; },
    get alive() { return alive; },
    dispose() {
      scene.remove(wake, points);
      wGeo.dispose(); wake.material.dispose(); pGeo.dispose(); points.material.map.dispose(); points.material.dispose();
    },
  };
  return api;
}
