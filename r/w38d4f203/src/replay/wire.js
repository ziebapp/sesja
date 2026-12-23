// Ujęcie w drodze między graczami: nagranie przepróbkowane do WIRE.hz klatek na sekundę, liczby 32-bitowe,
// base64 w kawałkach. Czysta logika (bez sieci i three.js). Danym z sieci nie ufamy: zła długość, liczby nieskończone
// albo spoza zakresu, kawałki nie po kolei i przekroczony limit odrzucają całe przesłanie.
import { F, STRIDE, BIKE, MODES, sampleFrame } from './recorder.js';
import { BONES } from '../rider/motion.js';
import { SHOT_BYTES_MAX, SHOT_CHUNK_CHARS, SHOT_CHUNKS_MAX, SHOT_META_LEN } from '../net/protocol.js';

export const WIRE = {
  hz: 30,                         // klatek na sekundę w przesłaniu (odtwarzanie miesza między nimi)
  chunkChars: SHOT_CHUNK_CHARS,   // znaków base64 w kawałku
  maxBytes: SHOT_BYTES_MAX,       // 1,5 MB na całe przesłanie
  maxChunks: SHOT_CHUNKS_MAX,
  timeoutMs: 15000,               // tyle najdłużej trwa jedno przesłanie (po obu stronach)
  maxSeconds: 10,                 // dłuższe nagranie nie jest ujęciem
  posLimit: 20000,                // m: położenie na mapie
  localLimit: 50,                 // m: deska, miednica, stawy w układzie ridera
};
const FRAME_BYTES = STRIDE * 4;
const QUATS = [F.boardQ, ...BONES.map((_, i) => F.bones + i * 4)];

// Nagranie (seg z rejestratora) → bajty: klatki co 1/hz s, ostatnia w chwili końca; czas liczony od początku nagrania.
export function packSegment(seg, hz = WIRE.hz) {
  if (!seg || !seg.data || seg.n < 2 || !(seg.t1 > seg.t0)) return null;
  const n = Math.max(2, Math.ceil((seg.t1 - seg.t0) * hz - 1e-9) + 1);
  const out = new Float32Array(n * STRIDE), frame = new Float64Array(STRIDE);
  for (let i = 0; i < n; i++) {
    const t = i === n - 1 ? seg.t1 : Math.min(seg.t1, seg.t0 + i / hz);
    sampleFrame(seg, t, frame);
    frame[F.t] = t - seg.t0;
    out.set(frame, i * STRIDE);
  }
  return new Uint8Array(out.buffer);
}

// Bajty → nagranie { data, n, t0, t1 } albo null.
export function unpackSegment(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 2 * FRAME_BYTES || bytes.byteLength % FRAME_BYTES !== 0) return null;
  if (bytes.byteLength > WIRE.maxBytes) return null;
  const f32 = new Float32Array(bytes.slice().buffer), n = f32.length / STRIDE;
  const data = new Float64Array(f32.length);
  let last = -1e-6;
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE;
    for (let k = 0; k < STRIDE; k++) { const v = f32[o + k]; if (!Number.isFinite(v)) return null; data[o + k] = v; }
    const t = data[o + F.t];
    if (t < last || t > WIRE.maxSeconds) return null;              // czas rośnie i mieści się w ujęciu
    last = t;
    if (Math.abs(data[o + F.x]) > WIRE.posLimit || Math.abs(data[o + F.y]) > WIRE.posLimit || Math.abs(data[o + F.z]) > WIRE.posLimit) return null;
    for (let k = F.boardP; k < F.boardP + 3; k++) if (Math.abs(data[o + k]) > WIRE.localLimit) return null;
    for (let k = F.pelvis; k < F.pelvis + 3; k++) if (Math.abs(data[o + k]) > WIRE.localLimit) return null;
    for (let k = F.joints; k < F.bike; k++) if (Math.abs(data[o + k]) > WIRE.localLimit) return null;
    data[o + F.mode] = Math.min(MODES.length - 1, Math.max(0, Math.round(data[o + F.mode])));
    data[o + F.carry] = Math.min(1, Math.max(0, data[o + F.carry]));
    for (const q of QUATS) {                                          // obroty jednostkowe; zerowy → brak obrotu
      const l = Math.hypot(data[o + q], data[o + q + 1], data[o + q + 2], data[o + q + 3]);
      if (l < 1e-3) { data[o + q] = 0; data[o + q + 1] = 0; data[o + q + 2] = 0; data[o + q + 3] = 1; }
      else { data[o + q] /= l; data[o + q + 1] /= l; data[o + q + 2] /= l; data[o + q + 3] /= l; }
    }
  }
  if (!(data[(n - 1) * STRIDE + F.t] > data[F.t])) return null;
  return { data, n, t0: data[F.t], t1: data[(n - 1) * STRIDE + F.t] };
}

// Opis ujęcia do nagłówka: czasy względem początku nagrania (seg.t0), lot albo null-e (ujęcie na życzenie bez lotu).
export function packMeta(m) {
  const b = m.seg.t0, rel = v => (Number.isFinite(v) ? v - b : null), num = v => (Number.isFinite(v) ? v : null);
  const fl = Number.isFinite(m.t0) && Number.isFinite(m.landT) && m.from && m.to && m.dir;
  return [
    rel(m.segT0), rel(m.segT1),
    fl ? rel(m.t0) : null, fl ? rel(m.apexT) : null, fl ? rel(m.landT) : null, fl ? num(m.apexY) : null,
    fl ? num(m.from.x) : null, fl ? num(m.from.y) : null, fl ? num(m.from.z) : null,
    fl ? num(m.to.x) : null, fl ? num(m.to.y) : null, fl ? num(m.to.z) : null,
    fl ? num(m.dir.x) : null, fl ? num(m.dir.z) : null,
    num(m.drop) ?? 0, num(m.gap) ?? 0,
  ];
}

// Opis z nagłówka + nagranie → pola momentu (bez nazwy i gracza) albo null. Lot jest cały albo wcale.
export function unpackMeta(meta, seg) {
  if (!Array.isArray(meta) || meta.length !== SHOT_META_LEN || !seg) return null;
  const ok = v => typeof v === 'number' && Number.isFinite(v);
  const out = {
    segT0: ok(meta[0]) ? Math.max(seg.t0, Math.min(seg.t1, meta[0])) : seg.t0,
    segT1: ok(meta[1]) ? Math.max(seg.t0, Math.min(seg.t1, meta[1])) : seg.t1,
    t0: null, apexT: null, landT: null, from: null, to: null, dir: null, apexY: null, drop: 0, gap: 0,
  };
  if (!(out.segT1 > out.segT0)) { out.segT0 = seg.t0; out.segT1 = seg.t1; }
  const flight = meta.slice(2, 14);
  if (flight.every(ok)) {
    const [t0, apexT, landT, apexY, fx, fy, fz, tx, ty, tz, dx, dz] = flight;
    const l = Math.hypot(dx, dz);
    if (landT > t0 && t0 >= seg.t0 - 1e-3 && landT <= seg.t1 + 1e-3 && l > 1e-6) {
      out.t0 = t0; out.landT = landT; out.apexT = Math.max(t0, Math.min(landT, apexT)); out.apexY = apexY;
      out.from = { x: fx, y: fy, z: fz }; out.to = { x: tx, y: ty, z: tz }; out.dir = { x: dx / l, z: dz / l };
      out.drop = ok(meta[14]) ? meta[14] : 0; out.gap = ok(meta[15]) ? Math.max(0, meta[15]) : 0;
    }
  }
  return out;
}

// --- base64 i kawałki ---

export function toBase64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(text) {
  let s;
  try { s = atob(text); } catch { return null; }
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Bajty → teksty base64; każdy kawałek dekoduje się sam (granice co 3 bajty).
export function toChunks(u8, chars = WIRE.chunkChars) {
  const step = Math.floor(chars / 4) * 3, out = [];
  for (let i = 0; i < u8.length; i += step) out.push(toBase64(u8.subarray(i, i + step)));
  return out;
}

// Składanie kawałków po stronie odbiorcy. chunks, bytes: z nagłówka. Zwraca null, gdy nagłówek przekracza limity.
// add(i, tekst) → 'more' | 'done' | 'error' (kawałek nie po kolei, zły base64, więcej bajtów niż zapowiedziano
// albo niż limit, za mało na końcu). Po błędzie składanie jest zamknięte. bytes(): całość po 'done'.
export function createAssembler({ chunks, bytes, maxBytes = WIRE.maxBytes, maxChunks = WIRE.maxChunks }) {
  if (!Number.isInteger(chunks) || !Number.isInteger(bytes) || chunks < 1 || bytes < 1) return null;
  if (bytes > maxBytes || chunks > maxChunks || chunks > bytes) return null;
  const buf = new Uint8Array(bytes);
  let next = 0, got = 0, state = 'more';
  return {
    get received() { return got; },
    get state() { return state; },
    add(i, text) {
      if (state !== 'more') return 'error';
      const part = i === next && typeof text === 'string' ? fromBase64(text) : null;
      if (!part || !part.length || got + part.length > bytes) { state = 'error'; return state; }
      buf.set(part, got);
      got += part.length; next++;
      if (next < chunks) return state;
      state = got === bytes ? 'done' : 'error';
      return state;
    },
    bytes: () => (state === 'done' ? buf : null),
  };
}

export { BIKE };
