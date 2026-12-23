// Cień kontaktowy ridera: jedna półprzezroczysta elipsa na podłożu pod deską (1 wywołanie rysowania).
// Działa na każdym poziomie jakości, niezależnie od map cieni. Kształt z wysokości liczy shadow-shape.js.
// Drugi czworokąt (tylko bez map cieni, poziom low): rzutowany cień słońca — sylwetka ridera położona
// na podłożu w kierunku cienia, odsunięta o wysokość nad podłożem (w skoku cień odjeżdża od deski).
// Mnoży kolor tła tak jak cień budynków z mapy światła i sam znika tam, gdzie mapa światła już daje cień.
import * as THREE from 'three';
import { SHADOW, SUN_SHADOW, shadowShape, sunShadowShape } from './shadow-shape.js';
import { sunDirection, shadowTint } from '../scene/palette.js';
import { shadowSlope } from '../scene/lightmap.js';
import { SHADE, GLSL_SHADE } from '../scene/sun-shade.js';

const PROBE = { up: 0.3, down: 12 };   // m: okno sondy podłoża względem ridera
const LIFT = 0.012;                    // m nad powierzchnią (razem z polygonOffset: bez migotania)
const NEAR = 0.1;                      // m: próbki tuż obok środka (krawędź murka pod deską)
const STEP = 0.12;                     // m: różnica wysokości, od której próbka leży już na innej powierzchni
const REACH = 0.8;                     // część półosi, na której sprawdzane jest podłoże
const THIN = 0.3;                      // część półosi, gdy powierzchnia kończy się tuż obok
const UNDER = 0.06;                    // m pod wąską powierzchnią: stąd sonda szuka podłoża niżej
const ON = 0.03;                       // m: powierzchnia obok liczy się tylko, gdy koła są na jej wysokości
const SPANS = [1, 0.5];                // części zasięgu sprawdzane w extent (stałe: bez alokacji w klatce)
const SIDES = [1, -1];
const SUN_STEP = 0.45;                 // m: o tyle wyżej albo niżej może leżeć podłoże pod końcem cienia słońca
const SUN_LIFT = 0.02;                 // m nad powierzchnią

function createSunShadow() {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const tint = shadowTint();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uLm: SHADE.uLm, uLmMin: SHADE.uLmMin, uLmInv: SHADE.uLmInv, uShadowNear: SHADE.uShadowNear, uMsaa: SHADE.uMsaa,
      uTint: { value: new THREE.Vector3(tint[0], tint[1], tint[2]) }, uSoft: { value: SUN_SHADOW.soft0 },
    },
    vertexShader: `
      varying vec2 vP;
      varying vec3 vW;
      void main() {
        vP = position.xz + 0.5;                       // x: w poprzek 0..1, y: od stóp (0) do głowy (1)
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 uTint;
      uniform float uSoft;
      varying vec2 vP;
      varying vec3 vW;
      ${GLSL_SHADE}
      void main() {
        float u = abs(vP.x * 2.0 - 1.0), v = vP.y;
        // sylwetka: nogi, szerszy tułów z ramionami, szyja, głowa; brzeg mięknie ku głowie (dalej od ciała)
        float soft = uSoft * (0.7 + 0.8 * v);
        float w = mix(0.34, 0.62, smoothstep(0.26, 0.52, v)) * (1.0 - 0.5 * smoothstep(0.70, 0.83, v));
        float body = (1.0 - smoothstep(w - soft, w + soft, u)) * smoothstep(0.03, 0.07, v) * (1.0 - smoothstep(0.85, 0.9, v));
        float head = 1.0 - smoothstep(1.0 - 1.6 * soft, 1.0 + 1.6 * soft, length(vec2(u / 0.3, (v - 0.885) / 0.066)));
        float a = max(body, head);
        // gdzie podłoże już jest w cieniu z mapy światła, cień ridera się nie dokłada
        float mpp = max(length(fwidth(vW.xz)), 1e-4);
        a *= sesjaSunGround(sesjaLm(vW.xz), vW.xz, mpp);
        gl_FragColor = vec4(mix(vec3(1.0), uTint, a), 1.0);
      }`,
    // mnożenie tła: wynik = tło × kolor fragmentu (jak cień, bez zależności od koloru nawierzchni)
    transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'rider-sun-shadow';
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.visible = false;
  return mesh;
}

export function createContactShadow() {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);           // płasko, normalna +y
  const material = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: SHADOW.opacity0 }, uSoft: { value: SHADOW.soft0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float uOpacity, uSoft;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        // dwie strefy: ciasny ciemny rdzeń zawsze w środku, wokół niego miękka otoczka o połowie krycia
        float core = 1.0 - smoothstep(${SHADOW.core0.toFixed(3)}, ${SHADOW.core1.toFixed(3)}, r);
        float halo = 0.5 * (1.0 - smoothstep(1.0 - uSoft, 1.0, r));
        gl_FragColor = vec4(0.035, 0.028, 0.022, uOpacity * max(core, halo));
      }`,
    // kolor stały, bez mgły i mapowania tonów: przy riderze mgła jest pomijalna, a plama ma być tak samo
    // ciemna na każdym poziomie jakości
    transparent: true, depthWrite: false, fog: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'rider-contact-shadow';
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.visible = false;

  const g = {}, base = { y: 0, nx: 0, ny: 1, nz: 0 }, shape = {};
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), O = new THREE.Vector3();
  const state = { height: 0, visible: false, sun: false };
  const sun = createSunShadow(), sunShape = {};
  const slope = shadowSlope(sunDirection());

  // Cień słońca na podłożu pod riderem (base) dla wysokości h; (x, z): punkt pod riderem.
  // Końce (stopy, głowa) biorą wysokość podłoża z sondy, więc cień wchodzi na krawężnik i łagodny spadek.
  function placeSun(world, x, z, h) {
    sunShadowShape(h, slope, sunShape);
    const by = base.y, nx = base.nx / base.ny, nz = base.nz / base.ny;
    const fx = x + sunShape.footX, fz = z + sunShape.footZ, hx = x + sunShape.headX, hz = z + sunShape.headZ;
    let fy = by - nx * sunShape.footX - nz * sunShape.footZ, hy = by - nx * sunShape.headX - nz * sunShape.headZ;
    if (world.probeGround(fx, fy, fz, SUN_STEP, SUN_STEP, g) && g.ny > 0.5) fy = g.y;
    if (world.probeGround(hx, hy, hz, SUN_STEP, SUN_STEP, g) && g.ny > 0.5) hy = g.y;
    Z.set(hx - fx, hy - fy, hz - fz);
    const len = Z.length();
    if (!(len > 1e-6)) { sun.visible = false; return; }
    Z.multiplyScalar(1 / len);
    X.set(Z.z, 0, -Z.x).normalize();
    Y.crossVectors(Z, X);
    O.set((fx + hx) / 2, (fy + hy) / 2, (fz + hz) / 2).addScaledVector(Y, SUN_LIFT);
    X.multiplyScalar(SUN_SHADOW.width);
    Z.multiplyScalar(len + 2 * SUN_SHADOW.pad);
    sun.matrix.makeBasis(X, Y, Z).setPosition(O);
    sun.matrixWorldNeedsUpdate = true;
    sun.material.uniforms.uSoft.value = sunShape.soft;
    sun.visible = true;
  }
  const ext = { f: 1, b: 1, r: 1, l: 1, halfL: 0, halfW: 0, h: 0 };

  // Jak daleko (0..1 półosi) sięga powierzchnia bazowa w kierunku (dx, dz) o długości half.
  // Sonda idzie wokół wysokości oczekiwanej z nachylenia, więc poręcz nad podłożem jej nie zasłania.
  function extent(world, x, z, dx, dz, half) {
    for (const k of SPANS) {
      const ox = dx * half * REACH * k, oz = dz * half * REACH * k;
      const expect = base.y - (base.nx * ox + base.nz * oz) / base.ny;
      if (world.probeGround(x + ox, expect, z + oz, STEP, STEP, g)) return k === 1 ? 1 : 0.6;
    }
    return THIN;
  }
  const take = () => { base.y = g.y; base.nx = g.nx; base.ny = g.ny; base.nz = g.nz; };

  function fit(world, x, y, z, s, c) {
    const h = Math.max(0, y - base.y);
    shadowShape(h, shape);
    const halfL = SHADOW.length * shape.scale / 2, halfW = SHADOW.width * shape.scale / 2;
    // osie w płaszczyźnie podłoża: Z wzdłuż deski, X w poprzek
    Y.set(base.nx, base.ny, base.nz).normalize();
    Z.set(s, 0, c).addScaledVector(Y, -(s * Y.x + c * Y.z)).normalize();
    X.crossVectors(Y, Z);
    ext.f = extent(world, x, z, Z.x, Z.z, halfL); ext.b = extent(world, x, z, -Z.x, -Z.z, halfL);
    ext.r = extent(world, x, z, X.x, X.z, halfW); ext.l = extent(world, x, z, -X.x, -X.z, halfW);
    ext.halfL = halfL; ext.halfW = halfW; ext.h = h;
    return (ext.f === THIN && ext.b === THIN) || (ext.r === THIN && ext.l === THIN);
  }

  // x, y, z: narysowane położenie ridera (spód kół); yaw: kierunek deski na ekranie;
  // onEdge: deska leży na krawędzi (grind) — tylko wtedy cień może przejść na powierzchnię tuż obok.
  // projected: rysować rzutowany cień słońca (true, gdy mapy cieni są wyłączone).
  function place(world, x, y, z, yaw, onEdge = false, projected = false) {
    let found = world.probeGround(x, y, z, PROBE.up, PROBE.down, g);
    if (found) take();
    const s = Math.sin(yaw), c = Math.cos(yaw), rx = x, rz = z;
    // deska na krawędzi murka: środek potrafi trafić obok, wtedy liczy się wyższa powierzchnia tuż przy nim
    // i od niej mierzony jest zasięg cienia. Krawężnik albo murek obok jadącego po ziemi (albo lecącego)
    // ridera cienia nie przejmuje: koła muszą stać na wysokości tej powierzchni.
    if (onEdge) for (const side of SIDES) {
      const sx = rx + c * NEAR * side, sz = rz - s * NEAR * side;
      if (world.probeGround(sx, y, sz, ON, PROBE.down, g) && (!found || g.y > base.y + 0.05)) {
        found = true; take(); x = sx; z = sz;
      }
    }
    if (!found || !(base.ny > 0.2)) { mesh.visible = false; sun.visible = false; state.visible = false; state.sun = false; return state; }

    // poręcz albo wąski murek: cień nie mieści się na wierzchu, pada na podłoże pod spodem
    if (fit(world, x, y, z, s, c) && world.probeGround(rx, base.y - UNDER, rz, 0, PROBE.down, g) && g.ny > 0.2) {
      take(); x = rx; z = rz;
      fit(world, x, y, z, s, c);
    }
    const { f, b, r, l, halfL, halfW } = ext;
    O.set(x, base.y, z).addScaledVector(Y, LIFT)
      .addScaledVector(Z, (f - b) / 2 * halfL).addScaledVector(X, (r - l) / 2 * halfW);
    X.multiplyScalar(halfW * (r + l));
    Z.multiplyScalar(halfL * (f + b));
    mesh.matrix.makeBasis(X, Y, Z).setPosition(O);
    mesh.matrixWorldNeedsUpdate = true;
    material.uniforms.uOpacity.value = shape.opacity;
    material.uniforms.uSoft.value = shape.soft;
    mesh.visible = true;
    state.visible = true; state.height = ext.h;
    // po elipsie: placeSun używa tych samych wektorów roboczych
    if (projected) placeSun(world, x, z, ext.h); else sun.visible = false;
    state.sun = sun.visible;
    return state;
  }

  return { mesh, sun, place, state };
}
