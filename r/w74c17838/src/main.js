import { loadMap } from './map/load.js';
import { buildMapMeshes } from './map/build.js';
import { loadTextures, setTextureQuality } from './scene/textures.js';
import { createWorld } from './map/world.js';
import { setTiltPipes } from './rider/ramp-tilt.js';   // [rampy]
import { createRampHint } from './ui/ramp-hint.js';    // [rampy]
import { createScene } from './scene/scene.js';
import { createFollowCam, stepFollowCam, effectiveCamMode, portraitFeetLimit } from './scene/camera.js';
import { createRider } from './physics/ride.js';
import { createCarry, cancelCarry, stepPlay } from './physics/carry.js';
import { CARRY, STEER_SENS } from './vehicles/params.js';
import { applyTempo } from './vehicles/tempo.js';
import { createTricks } from './tricks/tricks.js';
import { createCombo } from './tricks/combo.js';
import { createRaw, createInput, stepInput } from './input/input.js';
import { createSources } from './input/sources.js';
import { attachKeyboard } from './input/keyboard.js';
import { pollGamepad } from './input/gamepad.js';
import { createBus } from './core/bus.js';
import { createLoop } from './core/loop.js';
import { createTimeScale, updateTimeScale } from './core/timescale.js';
import { createHud } from './ui/hud.js';
import { createMenu, createMusicPanel } from './ui/menu.js';
import { createMinimap } from './ui/minimap.js';
import { createMapTravel } from './ui/map-travel.js';
import { createSfx, gestureUnlocksAudio } from './audio/sfx.js';
import { createPlaylist } from './audio/playlist.js';
import { createLibrary } from './audio/library.js';
import { createPlayer } from './audio/player.js';
import { mountTouchControls } from './ui/touch-controls.js';
import { loadSettings, saveSettings } from './storage/settings.js';
import { loadBenches, saveBenches, applyBenches, restoreBenches } from './storage/benches.js';
import { MOVABLE } from './map/furniture.js';
import { vehicleKit, fillParams, switchVehicle } from './vehicles/select.js';
import { createBestLines } from './tricks/best-lines.js';
import { createModelFor } from './rider/models.js';
import { computePose, createPose } from './rider/pose.js';
import { setDeckQuality } from './rider/board-look.js';
import { createMultiplayer } from './net/session.js';
import { createShots } from './replay/shots.js';   // [ujęcia]
import { tagName } from './ui/crew-find.js';   // [znajdź]
import { createCrewShots, FAIL_TEXT } from './replay/crew.js';   // [ujęcia] zapowiedź i przesłanie ujęcia w pokoju
import { createFoilGame } from './foil/foil-game.js';   // FOIL: pump foil na wodzie

const params = new URLSearchParams(location.search);
const RESPAWN_CAUSES = new Set(['outOfBounds', 'water']);
const CARRY_DENIED = {
  object: 'Tu coś już stoi', static: 'Tu ławka się nie zmieści', level: 'Tu nie jest równo',
  surface: 'Tu ławki nie postawisz', bounds: 'Tu ławki nie postawisz',
  marker: 'Za blisko znacznika sesji', spawn: 'Za blisko miejsca startu',
};
const canvas = document.getElementById('view');
// localStorage bywa niedostępny (tryb prywatny, zablokowane ciasteczka): wtedy ustawienia tylko w pamięci.
let storage = null;
try { storage = window.localStorage; } catch { storage = null; }
// ekran dotykowy: od niego zależy domyślny pasek balansu (duży)
const settingsEnv = { coarse: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches };
let settings = loadSettings(storage, settingsEnv);
const view3d = createScene(canvas, params.get('q') || settings.quality);
// tekstury fasad i dachów: w tle; bez nich (albo przy ?notex) budynki rysuje sam shader
if (!params.has('notex')) loadTextures(view3d.renderer, view3d.quality);
view3d.onQuality = (level) => setTextureQuality(view3d.renderer, level);
const { scene, camera } = view3d;
if (params.has('debug')) window.sesja = view3d;

const ui = document.getElementById('ui');
const bus = createBus();
const hud = createHud(ui, bus, { balanceBar: settings.balanceBar });

// Dźwięk: gra nie wycisza muzyki z innej aplikacji (ambient), dopóki nie gra wbudowany odtwarzacz.
try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* brak API */ }
const audio = { getRider: () => null };
const sfx = createSfx(bus, () => audio.getRider());
sfx.setVolume(settings.sfxVolume);
let idb = null;
try { idb = window.indexedDB || null; } catch { idb = null; }
const player = createPlayer({
  playlist: createPlaylist(), library: createLibrary(idb), audioEl: document.getElementById('music'),
});
player.setVolume(settings.musicVolume);
player.restore();
// Kontekst audio powstaje i wznawia się przy geście; ponownie przy powrocie karty (iOS: stan interrupted).
let audioUnlocked = false;
function unlockAudio() {
  if (!gestureUnlocksAudio(navigator)) return;
  const ctx = sfx.unlock();
  if (!ctx) return;
  audioUnlocked = true;
  player.attach(ctx);
}
window.addEventListener('pointerup', unlockAudio, true);
window.addEventListener('keydown', unlockAudio, true);
// W ukrytej karcie pętla gry (rAF) stoi i nikt nie ściszyłby szumu toczenia ani grinda: wyciszenie od razu.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sfx.silence();
  else if (audioUnlocked) sfx.unlock();
});

// Sterowanie: jedno aktywne źródło pisze do raw; stepInput w każdym kroku fizyki.
const raw = createRaw();
const input = createInput();
const sources = createSources(raw);
attachKeyboard(window, raw, sources);
// Widok planu (niżej) przeciąga płótno palcem, więc sterowanie dotykowe wtedy się nie montuje.
const touch = params.has('plan') || params.has('cam') ? null : mountTouchControls(ui, raw, sources);
const getGamepads = () => (navigator.getGamepads ? navigator.getGamepads() : []);

// Widok planu do sprawdzania mapy (?plan albo ?cam=x,z): kamera nad punktem,
// przeciąganie przesuwa, kółko zmienia wysokość. Bez parametru kamera podąża za riderem.
const planMode = params.has('plan') || params.has('cam');
const plan = { x: 0, z: 0, height: 60, ground: 0 };   // ground: wysokość terenu pod środkiem widoku
function placePlanCamera() {
  camera.fov = 55;
  camera.position.set(plan.x, plan.ground + plan.height, plan.z + plan.height * 0.6);
  camera.lookAt(plan.x, plan.ground, plan.z);
  camera.updateProjectionMatrix();
}

if (planMode) {
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const k = plan.height / view3d.size.h * 1.2;
    plan.x -= (e.clientX - drag.x) * k;
    plan.z -= (e.clientY - drag.y) * k;
    drag = { x: e.clientX, y: e.clientY };
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    plan.height = Math.min(400, Math.max(8, plan.height * Math.exp(e.deltaY * 0.001)));
  }, { passive: false });
}

async function start() {
  const map = await loadMap('miedzyrzecz');
  const built = buildMapMeshes(map);
  scene.add(built.group);
  const world = createWorld(map, built.collision);
  setTiltPipes(world.ramps);   // [rampy] rider rysowany wzdłuż normalnej rampy

  // Ławki: zapisany układ tej mapy, potem rysowanie każdej w jej miejscu.
  const benchIds = map.objects.filter(o => MOVABLE.includes(o.cls)).map(o => o.id);
  const syncBench = (id) => {
    const o = world.getObject(id);
    if (!o) return;
    built.setObjectTransform(id, o.p, o.y, o.rot || 0);
    built.setObjectTint(id, 'none');
  };
  const syncBenches = () => { for (const id of benchIds) syncBench(id); };
  applyBenches(world, loadBenches(storage, map.id), { spawn: map.spawn.p });
  syncBenches();

  // ?debug&x=..&z=..&yaw=.. (m, rad): start w wybranym miejscu, np. do zrzutów ekranu.
  const num = (k) => (params.has(k) && params.get(k) !== '' ? Number(params.get(k)) : NaN);
  const dbgX = num('x'), dbgZ = num('z'), dbgYaw = num('yaw');
  const dbgAt = params.has('debug') && Number.isFinite(dbgX) && Number.isFinite(dbgZ);
  // Start zawsze przy ratuszu, twarzą do niego (ustalenie z 22.12); docelowo trafi do wypieku mapy.
  const START = map.id === 'miedzyrzecz' ? { p: [127, 24], rot: 3.3 } : map.spawn;
  const [sx, sz] = dbgAt ? [dbgX, dbgZ] : START.p;
  const syaw = params.has('debug') && Number.isFinite(dbgYaw) ? dbgYaw : START.rot;
  const g = {};
  // wysokość startu z terenu: najwyższe podłoże pod punktem (start debugowy: także dach albo przeszkoda)
  const sy = (dbgAt ? world.probeGround(sx, 200, sz, 0, 400, g) : world.groundLevel(sx, sz, g)) ? g.y : 0;
  // Sprzęt z ustawień (deskorolka / BMX): parametry, tabela trików, napisy przycisków. P to jeden obiekt na całą grę;
  // zmiana sprzętu w menu wpisuje do niego nowe parametry (changeVehicle niżej).
  let kit = vehicleKit(settings.vehicle);
  const P = fillParams({}, kit.id, settings);
  // Tempo jazdy z ustawień: podmienia drive, steer, grind i roll w tym samym obiekcie P, więc zmiana w menu działa
  // od następnego kroku fizyki i nie rusza ridera.
  const setTempo = (tempo) => { const T = applyTempo(kit.base, tempo); P.drive = T.drive; P.steer = T.steer; P.grind = T.grind; P.roll = T.roll; };
  const timeScale = createTimeScale(settings.slowmo);   // zwolnione tempo przy triku
  const stanceOf = st => (st.stance === 'goofy' ? -1 : 1);
  const rider = createRider(P, { x: sx, y: sy, z: sz, yaw: syaw, stanceSign: stanceOf(settings) });
  rider.pushHold = true;     // na starcie stoi i patrzy na ratusz; samo odpychanie czeka na ruch gracza
  rider.vehicle = kit.index; // numer sprzętu w migawce sieciowej
  const tricks = createTricks(kit.table);
  const combo = createCombo();
  const carry = createCarry({ spawn: map.spawn.p });
  const play = { rider, carry, tricks, combo };
  const bestLines = createBestLines();   // najlepsza linia sesji osobno dla każdego sprzętu
  const gear = { P, rider, tricks, combo, carry, world, best: bestLines, vehicle: kit.id };
  setDeckQuality(view3d.quality, view3d.renderer.capabilities.getMaxAnisotropy());   // grafiki desek: połowa wymiaru na najniższej jakości
  let model = createModelFor(kit.id);
  let deckPreview = false;                               // panel „Graj razem”: pokaz deski obok ridera
  sfx.setVehicle(kit.id);
  if (touch) { touch.setLabels(kit.buttons); touch.setTable(kit.table); }
  const pose = createPose();
  scene.add(model.group, model.shadow, model.sunShadow);
  const cam = createFollowCam();
  const perf = { frameMs: 0, frames: 0 };

  // Menu: zmiana ustawienia działa od razu i jest zapisywana. Głośności czyta dźwięk (zadanie 18).
  const menu = createMenu(ui, {
    settings,
    getBest: () => combo.best,
    getDevice: () => sources.active(),
    getNote: () => player.state().note,
    getCameraFallback: () => effectiveCamMode('filmer', view3d.quality, view3d.lensSupported) === 'wide',
    onChange(next, key) {
      settings = next;
      if (key === 'quality') { view3d.setQuality(next.quality); setDeckQuality(view3d.quality, view3d.renderer.capabilities.getMaxAnisotropy()); }
      if (key === 'sfxVolume') sfx.setVolume(next.sfxVolume);
      if (key === 'musicVolume') player.setVolume(next.musicVolume);
      if (key === 'balanceAssist') P.balanceAssist = next.balanceAssist;
      if (key === 'tempo') setTempo(next.tempo);
      if (key === 'slowmo') timeScale.mode = next.slowmo;
      if (key === 'autoPush') P.autoPush = next.autoPush;
      if (key === 'steerSens') P.steerSens = STEER_SENS[next.steerSens];
      if (key === 'autoGrind') P.autoGrind = next.autoGrind;
      if (key === 'autoPump') P.autoPump = next.autoPump;   // [rampy]
      if (key === 'minimap' && minimap) minimap.setEnabled(next.minimap);
      if (key === 'balanceBar') hud.setBalanceBar(next.balanceBar);
      if (key === 'vehicle') changeVehicle(next.vehicle);
      if (!saveSettings(storage, next)) hud.showMessage('Ustawienia działają do zamknięcia karty');
    },
  });

  // Zmiana sprzętu bez przeładowania: parametry, rider (stoi w miejscu), tabela trików, najlepsza linia i model.
  function changeVehicle(id) {
    const res = switchVehicle(gear, id, settings);
    kit = res.kit;
    sfx.setVehicle(kit.id);
    if (res.event) bus.emit(res.event.type, res.event);
    if (res.droppedBench !== null) syncBench(res.droppedBench);
    timeScale.scale = 1; timeScale.drop = false;
    scene.remove(model.group, model.shadow, model.sunShadow);
    model.dispose();
    model = createModelFor(kit.id);
    model.setOutfit(multi.outfit);          // strój zostaje na nowym modelu
    model.setSetup(multi.setup);            // deska też
    scene.add(model.group, model.shadow, model.sunShadow);
    if (params.has('debug')) view3d.riderModel = model;
    if (touch) { touch.setLabels(kit.buttons); touch.setTable(kit.table); }
    if (ujecia) ujecia.setVehicle();        // [ujęcia] nagranie zaczyna od nowa: inny rig (deska / rower)
    syncPrev();
    if (res.moved) { cam.init = false; multi.moved(); }
    hud.showMessage(`Sprzęt: ${kit.text}`);
  }

  menu.addItem('Przywróć ławki', () => {
    cancelCarry(carry, rider, world);
    const { kept } = restoreBenches(world, storage, map.id, { rider });
    syncBenches();
    hud.showMessage(kept.length ? 'Ławki wróciły, poza miejscem, na którym stoisz albo masz znacznik'
      : 'Ławki wróciły na swoje miejsca');
  });

  // Panel muzyki: głośność z panelu trafia do ustawień i do menu.
  const music = createMusicPanel(ui, player, {
    getVolume: () => settings.musicVolume,
    onVolume(v) {
      settings = { ...settings, musicVolume: v };
      player.setVolume(v);
      menu.update('musicVolume', v);
      if (!saveSettings(storage, settings)) hud.showMessage('Ustawienia działają do zamknięcia karty');
    },
  });
  menu.addItem('Muzyka', () => { menu.close(); music.open(); });

  // [ujęcia] powstają niżej, a mapa ma się nie otwierać na odtwarzaczu ani na liście „Moje ujęcia”
  let shots = null;
  const shotsOpen = () => !!shots && shots.isOpen();
  // [znajdź] przeniesienia (duża mapa i „Do ekipy”) w jednym obiekcie: korzysta z niego mapa i panel pokoju
  const travel = createMapTravel({
    map, world, rider, carry, combo, tricks, timeScale, cam,
    emit: e => bus.emit(e.type, e), onMoved: () => { syncPrev(); multi.moved(); }, onCarryDrop: id => syncBench(id),
    onMarker: () => hud.showMarker(true),
  });
  // [znajdź] „Do ekipy”: rider staje 2–3 m obok najbliższego gracza, twarzą do niego
  function goToCrew(near) {
    if (!near) { hud.showMessage('Nikogo z ekipy nie widać jeszcze na mapie'); return; }
    const pose = travel.poseBeside(near.p.x, near.p.z, near.p.y);
    const res = pose ? travel.go(pose) : { ok: false, message: 'Przy tym graczu nie ma gdzie stanąć' };
    hud.showMessage(res.ok ? `Jesteś przy: ${tagName(near.p.name, 16)}` : res.message);
  }
  // Minimapa w rogu i duża mapa miasta (N albo dotknięcie minimapy); w widoku planu jej nie ma.
  const minimap = planMode ? null : createMinimap(ui, map, {
    enabled: settings.minimap, storage,
    canOpen: () => !menu.isOpen() && !music.isOpen() && !multi.isOpen() && !multi.isTyping() && !shotsOpen(),   // [ujęcia] nie na odtwarzaczu ani liście ujęć
    onDiscover: (spot) => { if (spot) hud.showMessage(`Nowe miejsce na mapie: ${spot.name}`); },
    // przeniesienie z dużej mapy: rider staje przed wybraną przeszkodą, kamera od razu za nim
    getObject: id => world.getObject(id),
    travel,
  });
  const mapOpen = () => !!minimap && minimap.isOpen();

  // Gra wspólna (src/net/): pokój z linku ?pokoj=, zdalni riderzy, czat. W widoku planu wyłączona.
  let crew = null;   // [ujęcia] ujęcia ekipy; powstaje niżej, po odtwarzaczu ujęć
  const multi = createMultiplayer({
    root: ui, params: planMode ? new URLSearchParams() : params, storage, scene, world, bus, hud,
    isBlocked: () => menu.isOpen() || music.isOpen() || mapOpen() || multi.isOpen(),
    onOutfit: outfit => model.setOutfit(outfit),
    onShot: (slot, msg, nick) => { if (crew) crew.receive(slot, msg, nick); },   // [ujęcia]
    onShotLeave: (slot) => { if (crew) crew.peerLeft(slot); },
    onFindCrew: goToCrew,   // [znajdź]
    // muzyka od ekipy: linki trafiają do panelu jako propozycja „od ekipy” (gracz sam klika „Dodaj”), nic nie gra samo
    onMusic(list, nick) {
      if (player.applySharedSources(list) > 0) hud.showMessage(`${nick || 'Gracz'} podsyła muzykę: zajrzyj do panelu Muzyka`);
    },
    onSetup: setup => model.setSetup(setup),
    onDeckPreview: (on) => { deckPreview = on; },
  });
  // przycisk „Udostępnij ekipie” w panelu muzyki
  if (!planMode) window.__sesjaShareMusic = list => multi.shareMusic(list);
  if (!planMode) menu.addItem('Graj razem', () => { menu.close(); multi.open(); });
  // [ujęcia] nagranie ostatnich sekund, wykrywanie momentów, odtwarzacz z trzech kamer (src/replay/)
  const ujecia = shots = planMode ? null : createShots({
    root: ui, bus, view3d, scene, getModel: () => model, getVehicle: () => kit.id, world, map, rider, pose, storage, hud, menu, getSettings: () => settings,
    createGhost: (vehicle, outfit) => { const g = createModelFor(vehicle); g.setOutfit(outfit); return g; },
    // mapa cieni wyśrodkowana na wysokości ridera z nagrania (teren), nie na y = 0
    prepare: (x, z, y) => { built.updateVisibility(x, z); view3d.shadowFollow(x, z, Number.isFinite(y) ? y : world.terrainY(x, z)); },
    isBlocked: () => menu.isOpen() || music.isOpen() || mapOpen() || multi.isOpen() || multi.isTyping(),
  });
  // [ujęcia] ekipa: własny moment idzie do pokoju jako krótka zapowiedź; kto ją dotknie (albo V), dostaje nagranie
  // i ogląda je z tych samych trzech kamer (rider-duch w stroju i na sprzęcie nadawcy)
  if (ujecia) {
    crew = createCrewShots({
      note: text => multi.shotNote(text), send: (slot, text) => multi.shotSend(slot, text), now: () => performance.now(),
      getMoment: id => ujecia.store.get(id),
      onNote: n => ujecia.crewNote(n),
      onReady: (m, n) => ujecia.openRemote(m, n),
      onFail: (reason) => ujecia.crewFail(FAIL_TEXT[reason] || FAIL_TEXT.broken),
      perTick: 4,
    });
    ujecia.setCrew(crew);
    window.__sesjaMoments.onMoment(info => crew.announce(info));
    setInterval(() => crew.tick(), 200);   // kawałki nagrania i limit czasu przesłania (działa też w karcie w tle)
  }

  if (params.has('debug')) {
    view3d.riderModel = model;
    window.__sesja = { rider, input, raw, tricks, combo, carry, world, map, perf, menu, touch, sfx, player, music, multi, minimap, ujecia, crew,
      getSettings: () => settings, P, getVehicle: () => kit.id, bestLines, travel };
    Object.defineProperty(window.__sesja, 'model', { get: () => model, enumerable: true });
    Object.defineProperty(window.__sesja, 'timeScale', { get: () => timeScale.scale, enumerable: true });
  }

  // FOIL: pump foil (deska na wodzie): wejście, model, woda, dźwięk, HUD — całość w src/foil/foil-game.js
  // i balans telefonem (ten sam czujnik przechyłu także w manualu i grindzie; pytanie o zgodę z pierwszego dotknięcia)
  const foil = createFoilGame({ root: ui, bus, scene, getModel: () => model, rider, combo, raw, sources, sfx, hud, menu, storage, touch,
    getSettings: () => settings,
    isPaused: () => menu.isOpen() || music.isOpen() || mapOpen() || multi.isOpen() || (!!ujecia && ujecia.isOpen()) });
  if (params.has('debug')) window.__sesja.foil = foil;   // FOIL

  const at = (params.get('cam') || '').split(',').map(Number);
  [plan.x, plan.z] = at.length === 2 && at.every(Number.isFinite) ? at : map.spawn.p;

  // Wstrzymanie: menu, panel muzyki, duża mapa, panel pokoju. Gra wspólna nadaje i odbiera dalej (render).
  const paused = () => menu.isOpen() || music.isOpen() || mapOpen() || multi.isOpen() || (!!ujecia && ujecia.isOpen());   // [ujęcia]
  audio.getRider = () => (paused() ? null : rider);
  let wasPaused = false;
  function toggleMusic() {
    if (music.isOpen()) { music.close(); return; }
    menu.close();
    music.open();
  }
  // Pad w otwartym menu: krzyżak góra/dół (marker, recall) zmienia pozycję, A wybiera, B zamyka.
  function menuPad() {
    if (!menu.isOpen() || !sources.isActive('gamepad')) return;
    if (input.pressed.marker) menu.navigate('up');
    if (input.pressed.recall) menu.navigate('down');
    if (input.pressed.jump) menu.select();
    if (input.pressed.grab) menu.close();
  }

  // yaw w prev to rysowany kierunek deski: z odchyleniem po lądowaniu pod kątem (rider.landYaw), które zanika
  // w landing.alignT — model interpoluje wtedy płynnie także w kroku przyziemienia
  const rampHint = createRampHint(storage, text => hud.showMessage(text, 6000));   // [rampy] pierwsze trzy wjazdy na rampę
  const prev = { x: rider.x, y: rider.y, z: rider.z, yaw: rider.yaw };
  const syncPrev = () => { prev.x = rider.x; prev.y = rider.y; prev.z = rider.z; prev.yaw = rider.yaw + rider.landYaw; };
  const emit = (events) => { for (const e of events) bus.emit(e.type, e); };

  function stepGame(dt) {
    syncPrev();
    stepInput(input, raw, dt);
    if (ujecia && ujecia.isOpen()) { ujecia.pad(input, sources.isActive('gamepad')); wasPaused = true; return; }   // [ujęcia] odtwarzacz ma własne sterowanie
    const pausedBefore = paused();
    const musicBefore = music.isOpen();   // panel otwarty w tym kroku z menu nie dostaje tego samego A
    if (pausedBefore) menuPad();
    if (musicBefore && sources.isActive('gamepad')) music.pad(input);
    if (multi.isOpen() && sources.isActive('gamepad')) multi.pad(input);
    if (mapOpen()) {
      // duża mapa: pad przesuwa i wybiera, Start, ≡ albo B zamyka; muzyka i menu nie otwierają się na niej
      minimap.pad(input, dt, sources.isActive('gamepad'));
    } else if (input.pressed.menu) {
      if (multi.isOpen()) multi.close();
      else if (music.isOpen()) music.close();
      else if (menu.isOpen()) menu.close();
      else menu.open();
    }
    if (input.pressed.music && !mapOpen() && !multi.isOpen()) toggleMusic();
    const now = paused();
    if (wasPaused && !now) {
      // po wznowieniu nie przenosimy zatrzasków z czasu pauzy
      for (const n in raw.down) raw.down[n] = false;
      for (const n in raw.up) raw.up[n] = false;
      raw.carryDown = false;
    }
    wasPaused = now;
    if (pausedBefore || now) return;
    // noga zmieniona w menu wchodzi, gdy rider stoi na ziemi (nie psuje nazwy triku w locie)
    const sign = stanceOf(settings);
    if (rider.stanceSign !== sign && rider.mode === 'ground') rider.stanceSign = sign;
    // fizyka albo niesienie ławki, triki, kombo; znacznik i powrót pominięte podczas niesienia
    foil.preStep(input);   // FOIL: balans telefonem dokłada się do sterowania
    input.camYaw = cam.init ? cam.heading : NaN;   // [rampy] na rampie drążek działa w układzie ekranu (kamera z boku)
    const res = stepPlay(play, input, world, P, CARRY, dt);
    rampHint.update(!!rider.ramp);
    emit(rider.events); emit(tricks.events); emit(combo.events); emit(carry.events);
    // powrót bezpieczeństwa (jedyne jego zdarzenie to bail z tą przyczyną) teleportuje ridera
    if (rider.events.some(e => e.type === 'bail' && RESPAWN_CAUSES.has(e.cause))) syncPrev();
    for (const e of carry.events) {
      if (e.type === 'carryPlace') {
        syncBench(e.id);
        if (!saveBenches(storage, map.id, world.movableState())) hud.showMessage('Układ ławek działa do zamknięcia karty');
      } else if (e.type === 'carryDenied') hud.showMessage(CARRY_DENIED[e.reason] || 'Tu ławki nie postawisz');
    }
    if (res.marker === true) { hud.showMarker(true); hud.showMessage('Znacznik ustawiony'); }
    else if (res.marker === false) hud.showMessage('Znacznik stawiasz, jadąc po ziemi');
    if (res.recall === true) syncPrev();
    else if (res.recall === false) hud.showMessage('Najpierw postaw znacznik (T)');
  }

  // Podpowiedź i ikona dotykowa: przy ławce w zasięgu i podczas niesienia.
  function carryUi() {
    const holding = carry.state === 'carrying';
    const show = holding || carry.nearId !== null;
    const dev = sources.active();
    const key = dev === 'gamepad' ? 'R3' : 'E';
    hud.showHint(show && dev !== 'touch' ? `${key}: ${holding ? 'postaw' : 'przenieś ławkę'}` : null);
    if (touch) { touch.setCarryVisible(show); touch.setStance(rider.stanceSign); }
  }

  // Niesiona ławka w rękach: położenie z interpolowanego ridera, czerwona, gdy miejsce zajęte.
  function drawCarried(alpha) {
    if (carry.state !== 'carrying') return;
    const a = Math.max(0, Math.min(1, alpha));
    const x = prev.x + (rider.x - prev.x) * a, y = prev.y + (rider.y - prev.y) * a, z = prev.z + (rider.z - prev.z) * a;
    const dyaw = Math.atan2(Math.sin(rider.yaw - prev.yaw), Math.cos(rider.yaw - prev.yaw));
    const yaw = prev.yaw + dyaw * a;
    built.setObjectTransform(carry.id, [x + CARRY.holdDist * Math.sin(yaw), z + CARRY.holdDist * Math.cos(yaw)],
      y + CARRY.holdLift, yaw + Math.PI / 2);
    built.setObjectTint(carry.id, carry.valid ? 'none' : 'bad');
  }

  const drawn = { x: rider.x, y: rider.y, z: rider.z };   // położenie ridera na ekranie (interpolowane)
  // telefon w pionie z przyciskami: stopy ridera nad podpisem triku (odczyt układu co pół sekundy i po obrocie)
  let feetTick = 0;
  const safeProbe = document.querySelector('.touch-probe');
  function feetLimit() {
    const w = view3d.size.w, h = view3d.size.h;
    if (w >= h || !document.body.classList.contains('touch-on')) return 1;
    return portraitFeetLimit(h, safeProbe ? parseFloat(getComputedStyle(safeProbe).paddingBottom) || 0 : 0);
  }
  window.addEventListener('resize', () => { feetTick = 0; });
  function render(alpha) {
    let fx, fz;
    if (planMode) {
      view3d.setLens(0);
      plan.ground = world.terrainY(plan.x, plan.z);
      placePlanCamera();
      fx = plan.x; fz = plan.z;
    } else if (!ujecia || !ujecia.isPlaying()) {   // [ujęcia] w odtwarzaczu kamerę ustawia ujęcie
      // kamera idzie za tym samym położeniem, w którym rysowany jest model (prev + alpha), nie za ostatnim krokiem
      const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
      drawn.x = prev.x + (rider.x - prev.x) * a; drawn.y = prev.y + (rider.y - prev.y) * a; drawn.z = prev.z + (rider.z - prev.z) * a;
      // kamera z ustawień; filmer i rybie oko na najniższej jakości (także po automatycznym obniżeniu) wraca do szerokiej
      const mode = effectiveCamMode(settings.camera, view3d.quality, view3d.lensSupported);
      if (feetTick-- <= 0) { feetTick = 30; cam.feetMax = feetLimit(); }
      const v = stepFollowCam(cam, rider, world, frameDt, camera.aspect, drawn, mode);
      view3d.setLens(v.lens, v.lensSoft);
      if (document.body.dataset.cam !== mode) document.body.dataset.cam = mode;   // HUD: pasek balansu nad głową ridera
      camera.position.set(v.px, v.py, v.pz);
      camera.lookAt(v.tx, v.ty, v.tz);
      if (camera.fov !== v.fov) { camera.fov = v.fov; camera.updateProjectionMatrix(); }
      fx = drawn.x; fz = drawn.z;
    }
    const fv = foil.view(rider, pose, frameDt);   // FOIL: poza i widok ridera na foilu (null poza trybem foil)
    model.apply(fv ? fv.pose : computePose(rider, tricks.pose, P, pose, frameDt), fv ? fv.rider : rider, prev, alpha, frameDt);
    foil.draw(frameDt, !!ujecia && ujecia.isPlaying());   // FOIL: deska-foil, przechył, kilwater, HUD (w odtwarzaczu ujęć zwykła deska)
    model.placeShadow(world, !view3d.renderer.shadowMap.enabled);
    // [ujęcia] poza odtwarzaczem zapis klatki; w odtwarzaczu rider z nagrania i kamera ujęcia
    const shot = ujecia ? ujecia.frame(frameDt, paused()) : null;
    if (shot) { fx = shot.x; fz = shot.z; }
    if (kit.id === 'skateboard') model.presentDeck(deckPreview && multi.isOpen() ? camera : null, frameDt);   // pokaz deski przy wyborze w panelu
    const others = multi.update(rider, pose, camera, view3d.size.w, view3d.size.h, paused(), planMode ? 0 : view3d.lensDiag);   // zdalni riderzy
    drawCarried(alpha);
    carryUi();
    hud.setBalance(planMode ? null : rider.mode, rider.bal, planMode ? null : cam.view, view3d.size, rider.balAxis);
    if (minimap) minimap.update(performance.now(), { x: fx, z: fz, heading: cam.heading, speed: rider.speed, marker: rider.marker, hidden: paused(), others });
    built.updateVisibility(fx, fz);   // fx, fz = rider poza widokiem planu
    view3d.shadowFollow(fx, fz, planMode ? world.terrainY(fx, fz) : shot && Number.isFinite(shot.y) ? shot.y : drawn.y);   // [ujęcia] w odtwarzaczu wysokość ridera z nagrania
    view3d.render();
    if (ujecia) ujecia.afterRender();   // [ujęcia] kopia klatki do nagrywanego klipu
  }

  const loop = createLoop({ step: stepGame, render });
  let last = null, frameDt = 0;
  function frame(now) {
    frameDt = last === null ? 0 : Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    // Zwolnione tempo: skala liczona z czasu rzeczywistego mnoży czas podawany pętli; frameDt staje się
    // czasem symulacji (animacja ridera i kamera idą za symulacją), dźwięk i HUD zostają w czasie rzeczywistym.
    const realDt = frameDt;
    const scale = paused() ? 1 : updateTimeScale(timeScale, realDt, rider);
    frameDt *= scale;
    pollGamepad(raw, getGamepads, sources);
    if (touch) touch.update();
    const t0 = performance.now();
    loop.tick(now, scale);
    sfx.update(realDt);
    const ms = performance.now() - t0;
    perf.frames++;
    perf.frameMs += (ms - perf.frameMs) / Math.min(perf.frames, 120);
  }
  view3d.renderer.setAnimationLoop(frame);
}

start().catch((err) => {
  console.error(err);
  const msg = document.createElement('div');
  msg.textContent = `Nie udało się wczytać mapy: ${err.message}`;
  msg.style.cssText = 'position:absolute;left:12px;top:12px;font:14px system-ui,sans-serif;color:#fff';
  ui.append(msg);
});
