// Ujęcia: automatyczne „skate video” z triku. Rejestrator trzyma ostatnie sekundy, detektor rozpoznaje moment
// (zeskok ze schodów z trikiem, spot, prośba gracza), a odtwarzacz pokazuje go z trzech kamer: z boku długim
// obiektywem, z ziemi przez rybie oko i z kamery jadącej obok. Zdjęcia i klip zapisują się na urządzeniu
// gracza; nic nie jest wysyłane. Ujęcia żyją tylko w pamięci tej sesji.
// Zaczep dla gry wspólnej: window.__sesjaMoments.onMoment(cb) — cb({ name, line, kind, reasons, obstacle, id }).
import { createRecorder, F } from './recorder.js';
import { createDetector, createMomentStore, RULES } from './moments.js';
import { createObstacleIndex } from './obstacles.js';
import { planShots } from './cameras.js';
import { createPlayhead, SHOTS, SHOT_NAMES, shotRange } from './clock.js';
import { createPlayback } from './playback.js';
import { pickMime, mimeExt, canRecord, isSafari, clipSize, slug, deliver, compositeSequence, CLIP } from './save.js';
import { createShotsUi } from '../ui/shots-ui.js';
import { sunDirection } from '../scene/palette.js';
import { loadNick } from '../storage/nick.js';
import { SHOT_MODES, SHOT_MODE_DEFAULT } from './modes.js';

const EVENTS = ['pop', 'land', 'bail', 'grindStart', 'grindEnd', 'trickDone', 'grindNamed', 'manualNamed', 'lineUpdate'];
const STILL_LABELS = [['wybicie', 't0'], ['szczyt', 'apexT'], ['ladowanie', 'landT']];
const SHOT_FILE = { side: 'z-boku', low: 'od-dolu', follow: 'za-riderem' };
const SEQ = { frames: 5, maxW: 2560, maxCover: 0.3 };

// getModel: bieżący model ridera (zmienia się ze sprzętem); getVehicle: id sprzętu ('skateboard' | 'bmx');
// createGhost(vehicle, outfit): model do odtworzenia ujęcia nagranego na innym sprzęcie niż bieżący (albo od innego
// gracza) — żywy rider jest wtedy na czas ujęcia schowany.
export function createShots({ root, bus, view3d, scene, model = null, getModel = () => model, getVehicle = () => 'skateboard',
  createGhost = null, world, map, rider, pose, storage = null, hud = null, menu = null,
  getSettings = () => ({}), prepare = () => {}, isBlocked = () => false }) {
  const rec = createRecorder();
  const obstacles = createObstacleIndex(map.objects, { live: id => world.getObject(id) });
  const det = createDetector({ obstacles });
  const store = createMomentStore();
  const pb = createPlayback({ view3d, scene, getModel, world });
  const gl = pb.gl;
  const clipOk = canRecord(gl, window);
  const sun = (() => { const d = sunDirection(); return { x: d[0], z: d[2] }; })();
  const listeners = [];
  const st = { x: 0, y: 0, z: 0, yaw: 0, mode: 'ground', carry: 0, speed: 0, groundY: 0 };
  const boardRef = { p: null, q: null };
  let simT = 0, play = null, busy = false, clip = null, wasVisible = true;
  let ghost = null, liveVisible = true;      // duch: model ujęcia z innego sprzętu / od innego gracza

  const mode = () => { const v = getSettings().shots; return SHOT_MODES.includes(v) ? v : SHOT_MODE_DEFAULT; };
  const playerName = () => loadNick(storage) || '';

  const ui = createShotsUi(root, {
    view: m => open(m),
    close: () => close(),
    toggle: () => { if (play && !clip) play.ph.playing = !play.ph.playing; },
    prev: () => { if (play && !clip) play.ph.cut(play.ph.shot - 1); },
    next: () => { if (play && !clip) play.ph.cut(play.ph.shot + 1); },
    seek: (f) => { if (play && !clip) { play.ph.playing = false; play.ph.seek(f); } },
    stills: () => saveStills(),
    clip: () => saveClip(),
    manual: (openNow) => manualClip(openNow),
    note: n => watchNote(n),
    listClose: () => ui.hideList(),
  }, { canClip: clipOk });

  for (const type of EVENTS) bus.on(type, e => det.event(e, simT, rider));

  // --- ujęcia ekipy (replay/crew.js): zapowiedź od innego gracza, prośba o nagranie, odtworzenie duchem ---
  let crew = null, readyRemote = null;
  // Zapowiedź { slot, id, nick, line, kind }: karta „<nick>: <trik> — ujęcie”; dotknięcie albo V prosi o nagranie.
  function crewNote(n) {
    if (mode() === 'off' || !n) return;
    readyRemote = null;
    ui.showNote(n);
  }
  function watchNote(n) {
    if (readyRemote && readyRemote.note === n) { const m = readyRemote.m; readyRemote = null; ui.hideNote(); open(m); return; }
    if (crew && crew.request(n)) ui.setNoteText('Pobieram ujęcie…');
    else if (!crew || !crew.waiting) ui.setNoteText('Ujęcie niedostępne', 2500);
  }
  // Nagranie doszło: od razu odtwarzacz; gdy gra jest zajęta (menu, inne ujęcie), zostaje karta do dotknięcia.
  function openRemote(m, n) {
    if (!m || !m.seg) return false;
    if (play || isBlocked()) { readyRemote = { m, note: n }; if (n) ui.showNote(n); return false; }
    ui.hideNote();
    return open(m);
  }
  function crewFail(text) { ui.setNoteText(text || 'Ujęcie niedostępne', 3000); }

  if (menu) {
    menu.addItem('Moje ujęcia', () => { menu.close(); ui.showList(store.list, Date.now()); });
    menu.addItem('Ujęcie z ostatnich 6 sekund', () => { menu.close(); manualClip(true); });
  }

  function addMoment(m) {
    const seg = rec.extract(m.segT0, m.segT1);
    if (!seg || seg.n < 12 || seg.t1 - seg.t0 < 0.4) return null;
    m.seg = seg;
    m.plan = null;                    // kamery liczone przy pierwszym otwarciu
    m.player = playerName();
    m.at = Date.now();
    m.vehicle = getVehicle();                               // sprzęt i strój z chwili nagrania
    m.outfit = [...(getModel().outfit || [])];
    store.add(m);
    const info = { id: m.id, name: m.player, line: m.name, kind: m.kind, reasons: m.reasons.slice(), obstacle: m.obstacle };
    for (const cb of listeners) { try { cb(info); } catch (err) { console.warn('ujęcia: onMoment', err); } }
    return m;
  }

  // Ujęcie na życzenie (klawisz C, pozycja w menu): ostatnie 6 s. openNow: od razu odtwarzacz, inaczej karta.
  function manualClip(openNow = false) {
    if (play) return null;
    const m = addMoment(det.manual(simT));
    if (!m) { if (hud) hud.showMessage('Za mało nagrania na ujęcie — pojeźdź chwilę'); return null; }
    if (openNow) open(m); else ui.showCard(m);
    return m;
  }

  function open(m) {
    if (!m || !m.seg) return false;
    if (play) close();
    if (!m.plan) m.plan = planShots(world, m, { sun, trees: map.trees, lamps: map.lamps });
    ui.hideList();
    const ph = createPlayhead(m);
    play = { m, ph, last: performance.now() };
    // ujęcie z innego sprzętu niż bieżący albo od innego gracza: rysuje je duch, żywy rider znika na czas ujęcia
    if (createGhost && (m.remote || (m.vehicle && m.vehicle !== getVehicle()))) {
      const live = getModel();
      liveVisible = live.group.visible;
      live.group.visible = false;
      ghost = createGhost(m.vehicle || 'skateboard', m.outfit);
      scene.add(ghost.group);
      pb.setActor(ghost);
    }
    wasVisible = ghost ? true : pb.riderVisible();
    ui.showPlayer(m, { marks: ph.marks() });
    ui.setBusy(false);
    return true;
  }

  function close() {
    if (!play) return;
    if (clip) stopClip(true);
    play = null;
    busy = false;
    if (ghost) {
      pb.end();
      pb.setActor(null);
      scene.remove(ghost.group);
      ghost.dispose();
      ghost = null;
      getModel().group.visible = liveVisible;
    } else {
      pb.setRiderVisible(wasVisible);
      pb.end();
    }
    ui.hidePlayer();
  }

  // Raz na klatkę gry, po narysowaniu żywego ridera. simDt: czas symulacji tej klatki; paused: gra wstrzymana.
  // W odtwarzaniu zwraca położenie nagranego ridera { x, y, z } (cienie i widoczność mapy idą za nim), inaczej null.
  const at = { x: 0, y: 0, z: 0 };
  function frame(simDt, paused) {
    if (play) {
      const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - play.last) / 1000));
      play.last = now;
      if (!busy || clip) play.ph.step(dt);
      const f = pb.draw(play.m, play.ph.name, play.ph.t);
      ui.update(play.ph);
      at.x = f[F.x]; at.y = f[F.y]; at.z = f[F.z];
      return at;
    }
    if (paused) return null;
    if (simDt > 0) simT += simDt;
    const model = getModel(), g = model.group;
    st.x = g.position.x; st.y = g.position.y; st.z = g.position.z; st.yaw = Number.isFinite(model.yawDraw) ? model.yawDraw : g.rotation.y;   // [rampy] yaw sprzed pochylenia na rampie
    st.mode = rider.mode; st.carry = pose ? pose.carry : 0; st.speed = rider.speed; st.groundY = rider.groundY;
    const b = pb.board();
    boardRef.p = b.position; boardRef.q = b.quaternion;
    rec.push(simT, st, model.motion.rig, boardRef);
    det.sample(simT, st);
    const m = det.poll(simT);
    if (m && mode() !== 'off') {
      const made = addMoment(m);
      if (made) { if (mode() === 'auto' && !isBlocked()) open(made); else ui.showCard(made); }
    }
    return null;
  }

  // Po view3d.render(): kopia klatki do nagrywanego klipu (z podpisem).
  function afterRender() {
    if (!clip || !play) return;
    const { ctx, w, h } = clip;
    ctx.drawImage(gl, 0, 0, w, h);
    drawThird(ctx, w, h, play.m);
    if (play.ph.loops > clip.loops0) stopClip(false);
  }

  function drawThird(ctx, w, h, m) {
    const u = Math.max(12, Math.round(Math.min(w, h) / 30)), x = u * 1.4, y = h - u * 3.4;
    ctx.save();
    ctx.font = `800 ${Math.round(u * 1.25)}px system-ui,-apple-system,sans-serif`;
    const tw = Math.min(w - x * 2, Math.max(ctx.measureText(m.name).width, m.player ? u * 6 : 0) + u * 1.4);
    const bh = m.player ? u * 2.9 : u * 2.0;
    ctx.fillStyle = 'rgba(30,22,14,.62)'; ctx.fillRect(x, y, tw, bh);
    ctx.fillStyle = '#ffd36b'; ctx.fillRect(x, y, Math.max(3, u * 0.22), bh);
    ctx.fillStyle = '#fff8ec'; ctx.textBaseline = 'top';
    ctx.fillText(m.name, x + u * 0.7, y + u * 0.3, tw - u * 1.1);
    if (m.player) {
      ctx.font = `600 ${Math.round(u * 0.72)}px system-ui,-apple-system,sans-serif`;
      ctx.globalAlpha = 0.85;
      ctx.fillText(m.player.toUpperCase(), x + u * 0.7, y + u * 1.85, tw - u * 1.1);
    }
    ctx.restore();
  }

  // --- zdjęcia ---

  const blobOf = (canvas, type = 'image/jpeg', q = 0.92) => new Promise(res => canvas.toBlob(res, type, q));

  // Jedna klatka ujęcia w pełnej rozdzielczości płótna → nowe płótno 2D (kopia tuż po narysowaniu).
  function still(shot, t, sequence = false) {
    const m = play.m, f = sequence ? pb.drawSequence(m, t) : pb.draw(m, shot, t);
    prepare(f[F.x], f[F.z], f[F.y]);
    view3d.render();
    const c = document.createElement('canvas');
    c.width = gl.width; c.height = gl.height;
    c.getContext('2d').drawImage(gl, 0, 0);
    return c;
  }

  function stillTimes(m, shot) {
    const f = m.plan.flight, [a, b] = shotRange(m, shot);
    return STILL_LABELS.map(([label, key]) => [label, Math.min(b, Math.max(a, f[key]))]);
  }

  // Zdjęcie sekwencyjne z kamery z boku: rider w 5 równo odległych chwilach lotu na jednym zdjęciu.
  // Maska z różnicy względem pustego kadru; gdy nie jest wiarygodna (albo przeglądarka nie odda pikseli),
  // zostaje 5 pasów obok siebie.
  function sequenceImage() {
    const m = play.m, f = m.plan.flight;
    const times = Array.from({ length: SEQ.frames }, (_, i) => f.t0 + (f.landT - f.t0) * i / (SEQ.frames - 1));
    const k = Math.min(1, SEQ.maxW / gl.width), w = Math.round(gl.width * k), h = Math.round(gl.height * k);
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    const shoot = (t, visible) => {
      const fr = pb.drawSequence(m, t);
      pb.setRiderVisible(visible);
      prepare(fr[F.x], fr[F.z], fr[F.y]);
      view3d.render();
      ctx.drawImage(gl, 0, 0, w, h);
      return fr;
    };
    let mode = 'composite';
    try {
      shoot(times[0], false);
      const bg = ctx.getImageData(0, 0, w, h), frames = [];
      for (const t of times) { shoot(t, true); frames.push(ctx.getImageData(0, 0, w, h)); }
      const worst = compositeSequence(bg, frames);
      if (worst > SEQ.maxCover) throw new Error('maska');
      ctx.putImageData(bg, 0, 0);
    } catch {
      mode = 'panels';
      const pw = Math.floor(w / SEQ.frames);
      const strip = document.createElement('canvas');
      strip.width = w; strip.height = h;
      const sctx = strip.getContext('2d');
      times.forEach((t, i) => {
        const fr = pb.drawSequence(m, t);
        pb.setRiderVisible(true);
        prepare(fr[F.x], fr[F.z], fr[F.y]);
        view3d.render();
        const sx = Math.min(gl.width - pw / k, Math.max(0, pb.screenX(fr) * gl.width - pw / k / 2));
        sctx.drawImage(gl, sx, 0, pw / k, gl.height, i * pw, 0, pw, h);
        if (i) { sctx.fillStyle = '#fff8ec'; sctx.fillRect(i * pw - 1, 0, 2, h); }
      });
      ctx.drawImage(strip, 0, 0);
    }
    pb.setRiderVisible(true);
    // telefon w pionie: z wysokiego kadru zostaje poziomy pas z lotem (zdjęcie sekwencyjne jest panoramą)
    if (h > w) {
      const bh = Math.round(w * 0.8), band = document.createElement('canvas');
      band.width = w; band.height = bh;
      band.getContext('2d').drawImage(out, 0, Math.round((h - bh) / 2), w, bh, 0, 0, w, bh);
      return { canvas: band, mode };
    }
    return { canvas: out, mode };
  }

  async function give(files, title, done) {
    const res = await deliver(files, { title });
    if (res === 'needs-tap') ui.setStatus('Gotowe', { action: () => give(files, title, done), label: 'Udostępnij' });
    else if (res === 'cancelled') ui.setStatus('');
    else ui.setStatus(res === 'opened' ? 'Otwarte w nowej karcie — przytrzymaj obraz, żeby zapisać' : done, { ms: 3500 });
    return res;
  }

  async function saveStills() {
    if (!play || busy) return null;
    const m = play.m, ph = play.ph, was = { playing: ph.playing, shot: ph.shot, t: ph.t };
    busy = true; ph.playing = false;
    ui.setBusy(true);
    ui.setStatus('Robię zdjęcia…');
    const files = [], base = `ujecie-${slug(m.name)}`;
    try {
      for (const shot of SHOTS) {
        for (const [label, t] of stillTimes(m, shot)) {
          if (!play) return null;
          const blob = await blobOf(still(shot, t));
          if (blob) files.push(new File([blob], `${base}-${SHOT_FILE[shot]}-${label}.jpg`, { type: 'image/jpeg' }));
        }
      }
      if (!play) return null;
      const seq = sequenceImage();
      const blob = await blobOf(seq.canvas);
      if (blob) files.push(new File([blob], `${base}-sekwencja.jpg`, { type: 'image/jpeg' }));
    } finally {
      busy = false;
      if (play) { ph.shot = was.shot; ph.t = was.t; ph.playing = was.playing; play.last = performance.now(); ui.setBusy(false); }
    }
    if (!play) return null;
    await give(files, `Ujęcia: ${m.name}`, `Zapisane: ${files.length} zdjęć`);
    return files;
  }

  // --- klip ---

  function saveClip() {
    if (!play || busy || clip || !clipOk) return false;
    const mime = pickMime(t => window.MediaRecorder.isTypeSupported(t), isSafari());
    if (!mime) return false;
    const { w, h } = clipSize(gl.width, gl.height);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    let recorder;
    try {
      recorder = new window.MediaRecorder(canvas.captureStream(CLIP.fps), { mimeType: mime, videoBitsPerSecond: CLIP.bits });
    } catch {
      ui.setStatus('Nie udało się uruchomić nagrywania', { ms: 3000 });
      return false;
    }
    const chunks = [], m = play.m;
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      const c = clip;
      clip = null; busy = false;
      for (const tr of recorder.stream.getTracks()) tr.stop();
      if (play) { ui.setBusy(false); play.ph.playing = true; }
      if (!c || c.cancelled || !chunks.length) { ui.setStatus(''); return; }
      const type = mime.split(';')[0];
      const file = new File([new Blob(chunks, { type })], `ujecie-${slug(m.name)}.${mimeExt(mime)}`, { type });
      api.lastClip = file;
      give([file], `Ujęcia: ${m.name}`, 'Klip zapisany');
    };
    play.ph.cut(0);
    play.ph.playing = true;
    play.last = performance.now();
    clip = { recorder, ctx, w, h, loops0: play.ph.loops, cancelled: false };
    busy = true;
    ui.setBusy(true, true);
    ui.setStatus('Nagrywam klip: trzy ujęcia, bez dźwięku…');
    recorder.start(500);
    return true;
  }

  function stopClip(cancel) {
    if (!clip) return;
    clip.cancelled = cancel;
    try { clip.recorder.stop(); } catch { clip = null; busy = false; }
  }

  // --- klawiatura i pad ---

  const typing = (e) => { const t = e.target; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) && t.type !== 'range'; };
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (play) {
      if (e.code === 'Escape' || e.code === 'KeyB') close();
      else if (e.repeat) { /* nic */ }
      else if (e.code === 'Space' || e.code === 'Enter') { if (!clip) play.ph.playing = !play.ph.playing; }
      else if (e.code === 'ArrowLeft') { if (!clip) play.ph.cut(play.ph.shot - 1); }
      else if (e.code === 'ArrowRight') { if (!clip) play.ph.cut(play.ph.shot + 1); }
      if (e.code !== 'Tab') e.preventDefault();
      e.stopImmediatePropagation();     // faza przechwytywania: sterowanie gry i inne panele tego nie widzą
      return;
    }
    if (ui.listOpen()) {
      if (e.code === 'Escape') ui.hideList();
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') ui.listNavigate(-1);
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') ui.listNavigate(1);
      else if (e.code === 'Enter' || e.code === 'Space') { if (!e.repeat) ui.listSelect(); }
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.repeat || typing(e) || isBlocked()) return;
    if (e.code === 'KeyC') manualClip(false);
    else if (e.code === 'KeyV') {
      const m = ui.cardMoment(), n = ui.noteShown();
      if (m) { ui.hideCard(); open(m); } else if (n) watchNote(n);
    }
  }, true);

  // Pad w odtwarzaczu i na liście (wołane z kroku gry, gdy ujęcia są otwarte).
  function pad(input, active = true) {
    if (!active) return;
    if (play) {
      if (input.pressed.grab || input.pressed.menu) close();
      else if (clip) { /* nagrywanie: tylko zamknięcie */ }
      else if (input.pressed.jump) play.ph.playing = !play.ph.playing;
      else if (input.pressed.flip) play.ph.cut(play.ph.shot + 1);
    } else if (ui.listOpen()) {
      if (input.pressed.grab || input.pressed.menu) ui.hideList();
      else if (input.pressed.marker) ui.listNavigate(-1);
      else if (input.pressed.recall) ui.listNavigate(1);
      else if (input.pressed.jump) ui.listSelect();
    }
  }

  window.__sesjaMoments = {
    onMoment(cb) { if (typeof cb === 'function') listeners.push(cb); return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); }; },
  };

  // Zmiana sprzętu: nagranie sprzed zmiany ma inny rig (deska / rower), więc bufor zaczyna od nowa.
  function setVehicle() { rec.clear(); det.reset(); }

  const api = {
    frame, afterRender, pad, open, close, manualClip, saveStills, saveClip, setVehicle,
    crewNote, openRemote, crewFail, watchNote, setCrew(c) { crew = c; },
    get note() { return ui.noteShown(); },
    isOpen: () => !!play || ui.listOpen(),
    isPlaying: () => !!play,
    openList: () => ui.showList(store.list, Date.now()),
    store, recorder: rec, canClip: clipOk, lastClip: null,
    get time() { return simT; },
    get playhead() { return play ? play.ph : null; },
    get moment() { return play ? play.m : null; },
    // do sprawdzania w przeglądarce: klatka ujęcia jako płótno, zdjęcie sekwencyjne
    debug: { still: (shot, t) => still(shot, t), sequence: () => sequenceImage(), stillTimes: shot => stillTimes(play.m, shot), names: SHOT_NAMES, rules: RULES },
  };
  return api;
}
