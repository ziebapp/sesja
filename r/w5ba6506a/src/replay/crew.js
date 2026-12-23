// Ujęcia ekipy: zapowiedź własnego ujęcia w pokoju, prośba o cudze i przesłanie nagrania w kawałkach.
// Czysta logika (bez sieci, DOM i three.js): wysyłkę, zegar i pamięć ujęć dostaje z zewnątrz, więc da się ją
// sprawdzić w testach. Sieć: net/protocol.js (wiadomości u, w, y, x), net/mesh.js (limity na gracza).
//
// Nadawca: po własnym momencie announce(info) — najwyżej raz na 10 s. Na prośbę ['w', id] pakuje nagranie
// (replay/wire.js) i wysyła nagłówek i kawałki po `perTick` na wywołanie tick(); jedno przesłanie naraz, kolejny
// proszący dostaje odmowę; po WIRE.timeoutMs przesłanie jest porzucane.
// Odbiorca: zapowiedź trafia do onNote(note); request(note) wysyła prośbę; kawałki składa createAssembler;
// gotowe ujęcie → onReady(moment, note); błąd, odmowa albo 15 s bez końca → onFail(powód, note).
import { encodeShot, encodeWatch, encodeShotHead, encodeShotRefuse, encodeShotChunk, createBucket, SHOT_NOTE_MS } from '../net/protocol.js';
import { WIRE, packSegment, unpackSegment, packMeta, unpackMeta, toChunks, createAssembler } from './wire.js';
import { STRIDE } from './recorder.js';
import { VEHICLE_IDS, vehicleIndex } from '../vehicles/ids.js';

export const FAIL_TEXT = {
  refused: 'Ujęcie już niedostępne',
  timeout: 'Ujęcie nie doszło (za wolne połączenie)',
  broken: 'Ujęcie nie doszło w całości',
  left: 'Gracz wyszedł z pokoju',
  send: 'Ten gracz nie udostępnia ujęć',
};

export function createCrewShots({
  note,                 // (tekst) → do ilu graczy poszła zapowiedź
  send,                 // (slot, tekst) → czy poszło
  now = () => Date.now(),
  getMoment = () => null,   // (id) → własny moment z nagraniem albo null
  onNote = () => {}, onReady = () => {}, onFail = () => {},
  perTick = 2,
}) {
  const noteOut = createBucket(1, SHOT_NOTE_MS);
  let out = null;       // nadawane: { slot, id, texts, i, since }
  let want = null;      // odbierane: { note, since, asm, head }

  function fail(reason) {
    const w = want;
    want = null;
    if (w) onFail(reason, w.note);
  }

  function serve(slot, id) {
    if (out) { send(slot, encodeShotRefuse(id)); return false; }
    const m = getMoment(id);
    const bytes = m && m.seg && !m.remote ? packSegment(m.seg) : null;
    if (!bytes || bytes.byteLength > WIRE.maxBytes) { send(slot, encodeShotRefuse(id)); return false; }
    const parts = toChunks(bytes);
    const head = encodeShotHead(id, { chunks: parts.length, bytes: bytes.byteLength, stride: STRIDE,
      vehicle: vehicleIndex(m.vehicle), outfit: m.outfit, meta: packMeta(m) });
    if (!head || parts.length > WIRE.maxChunks) { send(slot, encodeShotRefuse(id)); return false; }
    out = { slot, id, texts: [head, ...parts.map((p, i) => encodeShotChunk(id, i, p))], i: 0, since: now() };
    return true;
  }

  function onHead(slot, msg) {
    if (!want || want.note.slot !== slot || want.note.id !== msg.id || want.asm) return;
    if (msg.chunks === 0) { fail('refused'); return; }
    const asm = msg.stride === STRIDE ? createAssembler({ chunks: msg.chunks, bytes: msg.bytes }) : null;
    if (!asm) { fail('broken'); return; }
    want.asm = asm; want.head = msg;
  }

  function onChunk(slot, msg) {
    if (!want || want.note.slot !== slot || want.note.id !== msg.id || !want.asm) return;
    const st = want.asm.add(msg.i, msg.data);
    if (st === 'more') return;
    if (st !== 'done') { fail('broken'); return; }
    const seg = unpackSegment(want.asm.bytes());
    const meta = seg ? unpackMeta(want.head.meta, seg) : null;
    if (!meta) { fail('broken'); return; }
    const w = want;
    want = null;
    onReady({
      ...meta, seg, remote: true, plan: null, id: `r${slot}-${w.note.id}`,
      kind: w.note.kind, reasons: ['crew'], obstacle: null, tricks: [],
      name: w.note.line, player: w.note.nick, at: Date.now(),
      vehicle: VEHICLE_IDS[w.head.vehicle] || VEHICLE_IDS[0], outfit: w.head.outfit,
    }, w.note);
  }

  return {
    // Własny moment (info z window.__sesjaMoments.onMoment: { id, name, line, kind }). Zwraca true, gdy zapowiedź poszła.
    announce(info) {
      if (!info) return false;
      const text = encodeShot(info.id, info.name, info.line, info.kind);
      if (!text || !noteOut.take(now())) return false;
      return note(text) > 0;
    },
    // Wiadomość ujęć od gracza `slot` (już sprawdzona przez decode); nick z listy pokoju.
    receive(slot, msg, nick = '') {
      if (!msg) return;
      if (msg.type === 'u' && !msg.hello) onNote({ slot, id: msg.id, nick: nick || msg.nick || 'Gracz', line: msg.line, kind: msg.kind });
      else if (msg.type === 'w') serve(slot, msg.id);
      else if (msg.type === 'y') onHead(slot, msg);
      else if (msg.type === 'x') onChunk(slot, msg);
    },
    // Prośba o ujęcie z zapowiedzi. Jedna naraz: druga w trakcie zwraca false.
    request(n) {
      if (want || !n) return false;
      const text = encodeWatch(n.id);
      if (!text) return false;
      want = { note: n, since: now(), asm: null, head: null };
      if (!send(n.slot, text)) { fail('send'); return false; }
      return true;
    },
    cancel() { want = null; },
    peerLeft(slot) {
      if (out && out.slot === slot) out = null;
      if (want && want.note.slot === slot) fail('left');
    },
    // Co klatkę: kolejne kawałki nadawanego ujęcia i pilnowanie czasu.
    tick(t = now()) {
      if (out) {
        if (t - out.since > WIRE.timeoutMs) out = null;
        else {
          for (let k = 0; k < perTick && out.i < out.texts.length; k++) {
            if (!send(out.slot, out.texts[out.i++])) { out = null; break; }
          }
          if (out && out.i >= out.texts.length) out = null;
        }
      }
      if (want && t - want.since > WIRE.timeoutMs) fail('timeout');
    },
    get sending() { return !!out; },
    get waiting() { return !!want; },
    get progress() { return want && want.asm && want.head ? want.asm.received / want.head.bytes : 0; },
  };
}
