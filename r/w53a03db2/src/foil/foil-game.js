// Pump foil w grze: skleja fizykę (rider.mode === 'foil', zdarzenia foil* na szynie) z wejściem (stuknięcia
// po prawej połowie ekranu, balans telefonem), modelem (deska-foil, poza, przechył), wodą, dźwiękiem i HUD-em.
// main.js woła tylko: createFoilGame(…), foil.preStep(input), foil.view(rider, pose, dt), foil.draw(dt, replay).
// Ten sam czujnik przechyłu (src/input/tilt.js) daje też balans manuala i grinda: preStep wpisuje input.tiltX / tiltY,
// a pytanie o czujnik ruchu idzie raz, z pierwszego dotknięcia gry (iOS wymaga gestu), nie dopiero przy wodzie.
import { FOIL } from '../vehicles/foil.js';
import { createTiltInput } from '../input/tilt.js';
import { createFoilView, foilView } from '../rider/motion-foil.js';
import { attachFoilBoard, WING_DEPTH, FOIL_BOARD } from './foil-board.js';
import { createFoilFx } from './foil-fx.js';
import { createFoilSfx } from './foil-sfx.js';
import { createFoilTrick } from './foil-trick.js';
import { createFoilHud } from '../ui/foil-hud.js';
import { createTiltAsk, tiltMenuLabel, tiltBalanceLabel, isPumpTap, rememberedAnswer } from './foil-ask.js';
import { loadFoilSettings, saveFoilSettings, nextTiltSens, TILT_SENS_TEXT } from '../storage/foil-settings.js';

const FALL_TEXT = {
  roll: 'Za duży przechył', touchdown: 'Deska siadła na wodzie', stall: 'Za wolno — pompuj w rytm',
  bank: 'Za wysoki brzeg', deck: 'Za niski most',
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ASK_REARM = 400;                     // ms: po odrzuconym pytaniu o czujnik nasłuch dotknięcia wraca po tej zwłoce
const HOLD_MAX = 20, HOLD_DT = 1 / 120;   // s: najdłuższe czekanie foila na odpowiedź na kartę; krok fizyki

// getModel: bieżący model ridera (main.js podmienia go przy zmianie sprzętu); touch: sterowanie dotykowe (albo null).
export function createFoilGame({ root, bus, scene, model = null, getModel = () => model, rider, combo, raw, sources, sfx, hud, menu, storage, getSettings, isPaused, touch = null, win = window }) {
  const own = loadFoilSettings(storage);
  const tilt = createTiltInput(win, { sens: own.tiltSens });
  // siatka foila dokładana do modelu dopiero przy pierwszym wejściu na wodę; po zmianie sprzętu model jest nowy
  let board = null, boardModel = null;
  function boardFor(m) {
    if (boardModel !== m) { board = attachFoilBoard(m); boardModel = m; }   // stara siatka poszła razem ze starym modelem
    return board;
  }
  const fx = createFoilFx(scene);
  const fhud = createFoilHud(root);
  const snd = createFoilSfx(() => (sfx && sfx.context ? sfx.context() : null), () => getSettings().sfxVolume);
  const trick = createFoilTrick({ bus, combo });
  const V = createFoilView();
  const mastAt = { x: 0, z: 0 };
  let on = false, drawnRoll = 0;
  let holdV = 0, holdT = 0;                  // wstrzymanie foila na czas karty zgody
  let touched = false;                       // gracz dotknął ekranu (ekran dotykowy): od tej chwili wolno pytać o czujnik ruchu
  let armed = false, armTimer = 0;           // nasłuch pierwszego dotknięcia (wraca po odrzuconym pytaniu)

  const usingTilt = () => own.tiltOn && tilt.active();
  function hintText() {
    const dev = sources ? sources.active() : 'keyboard';
    if (dev === 'gamepad') return 'A: pompuj w rytm · drążek: balans';
    if (dev === 'touch' || usingTilt()) {
      return usingTilt() ? 'Stukaj w rytm · balansuj telefonem' : 'Stukaj w rytm · balansuj drążkiem';
    }
    return 'Spacja: pompuj w rytm · ← → balans · ↑ ↓ wysokość';
  }
  const showHint = (ms = 6000) => fhud.setHint(hintText(), ms);

  // Karta zgody (iOS): przy wejściu na wodę, dopóki gracz nie odpowie; logika w foil-ask.js.
  const ask = createTiltAsk({
    tilt,
    card: {
      show: (yes, no) => fhud.showCard({ title: 'Balans telefonem', text: 'Przechylaj telefon, żeby trzymać równowagę na foilu.', yesText: 'Włącz', noText: 'Nie teraz' }, yes, no),
      hide: () => fhud.hideCard(),
      open: () => fhud.cardOpen(),
    },
    onResult(state) {
      // system odrzucił wywołanie bez pokazania okna (pierwsze dotknięcie było np. przeciągnięciem drążka, nie gestem):
      // to nie odmowa — nic nie zapisujemy, następne dotknięcie pyta znowu
      if (state === 'retry') { armFirstTouch(ASK_REARM); refreshTiltItem(); return; }
      if (state === 'failed') hud.showMessage('Balans telefonem włączysz w menu');
      else if (state === 'denied') hud.showMessage('Bez czujnika ruchu — balansuj drążkiem');
      else if (state === 'later') hud.showMessage('Balans telefonem włączysz w menu');
      else if (state !== 'unavailable' && rider.mode !== 'foil') hud.showMessage('Balans telefonem włączony — wyłączysz go w menu');
      // odpowiedź zostaje na następne wizyty: po odmowie gra nie pyta sama drugi raz
      const answer = rememberedAnswer(state, own.tiltAsk);
      if (answer !== own.tiltAsk) { own.tiltAsk = answer; saveFoilSettings(storage, own); }
      refreshTiltItem();
      if (on) showHint();
    },
  });
  // brak czujnika wychodzi na jaw dopiero po chwili nasłuchu: podpowiedź mówi wtedy o drążku
  let lastTiltState = tilt.state;

  bus.on('foilStart', () => {
    // kalibracja poziomu; karta zgody tylko na ekranie dotykowym, gdy pytanie z pierwszego dotknięcia jeszcze nie padło
    // (komputer z klawiaturą albo padem nie ma czym balansować: bez karty i bez wstrzymywania foila)
    if (!touched) { tilt.calibrate(); showHint(); }
    else if (ask.start() !== 'card') showHint();
    holdV = rider.speed; holdT = 0;
    refreshTiltItem();
    fx.clear();
    fx.splash(rider.x, rider.foil.waterY, rider.z, 0.55);
    snd.splash(0.5);
  });
  bus.on('foilPump', (e) => {
    fhud.flash(e.grade);
    snd.pump(e.q);
    fx.puff(mastAt.x, rider.foil.waterY, mastAt.z, e.q, rider.vx, rider.vz);
  });
  bus.on('foilBreach', () => hud.showMessage('Skrzydło wyszło z wody — trochę w przód'));
  bus.on('foilFall', (e) => {
    fx.splash(rider.x, rider.foil.waterY, rider.z, 1);
    snd.splash(1);
    hud.showMessage(FALL_TEXT[e.cause] || 'Chlup');
  });
  bus.on('trickDone', (e) => { if (e && e.kind === 'foil') hud.showMessage(`${e.name} · ${e.points} pkt`); });

  // Menu: „Czułość balansu” (3 stopnie) i „Balans telefonem” (włączenie z gestu, wyłącznik), zapis obok pozostałych ustawień.
  let tiltBtn = null, balBtn = null;
  function refreshTiltItem() {
    if (tiltBtn) tiltBtn.textContent = tiltMenuLabel(tilt.state, own.tiltOn);
    if (balBtn) balBtn.textContent = tiltBalanceLabel(tilt.state, own.tiltBal);
  }
  const save = () => { if (!saveFoilSettings(storage, own)) hud.showMessage('Ustawienia działają do zamknięcia karty'); };
  if (menu && menu.addItem) {
    const added = (text) => [...root.querySelectorAll('.menu-action')].find(b => b.textContent === text) || null;
    const label = () => `Czułość balansu (foil): ${TILT_SENS_TEXT[own.tiltSens]}`;
    let btn = null;
    menu.addItem(label(), () => {
      own.tiltSens = nextTiltSens(own.tiltSens);
      tilt.setSens(own.tiltSens);
      if (btn) btn.textContent = label();
      save();
    });
    btn = added(label());
    const first = tiltMenuLabel(tilt.state, own.tiltOn);
    menu.addItem(first, () => {
      if (tilt.state === 'idle') tilt.check();
      const st = tilt.state;
      if (st === 'prompt') ask.request();                     // to stuknięcie jest gestem dla pytania systemu
      else if (st === 'granted' || st === 'listening') { own.tiltOn = !own.tiltOn; if (own.tiltOn) tilt.calibrate(); save(); }
      else if (st === 'denied') hud.showMessage('Dostęp do ruchu zablokowany — odśwież stronę i zezwól');
      else hud.showMessage('Ten sprzęt nie ma czujnika ruchu');
      refreshTiltItem();
    });
    tiltBtn = added(first);
    // balans manuala (przód–tył) i grinda (lewo–prawo) przechyłem telefonu: wyłącznik
    const firstBal = tiltBalanceLabel(tilt.state, own.tiltBal);
    menu.addItem(firstBal, () => {
      if (tilt.state === 'idle') tilt.check();
      const st = tilt.state;
      if (st === 'prompt') { own.tiltBal = true; save(); ask.request(); }   // to stuknięcie jest gestem dla pytania systemu
      else if (st === 'denied') hud.showMessage('Dostęp do ruchu zablokowany — odśwież stronę i zezwól');
      else if (st === 'unavailable') hud.showMessage('Ten sprzęt nie ma czujnika ruchu');
      else { own.tiltBal = !own.tiltBal; if (own.tiltBal) tilt.calibrate(); save(); }
      refreshTiltItem();
    });
    balBtn = added(firstBal);
  }

  // Pytanie o czujnik ruchu: raz, z pierwszego dotknięcia gry (płótno, przyciski, „Dołącz” w panelu pokoju).
  // iOS liczy za gest pointerup / touchend, nie pointerdown; okno systemu pokazuje się od razu. Bez czujnika
  // albo po odmowie wszystko działa drążkiem.
  // Gdy system odrzuci wywołanie (dotknięcie nie było gestem), nasłuch wraca i pyta następne dotknięcie — z krótką
  // zwłoką, żeby touchend tego samego dotknięcia nie zużył kolejnej próby.
  function onFirstTouch(e) {
    if (!armed || (e.pointerType && e.pointerType !== 'touch')) return;
    touched = true;
    disarmFirstTouch();
    ask.firstTouch(own.tiltAsk);
    refreshTiltItem();
  }
  function disarmFirstTouch() {
    armed = false;
    if (armTimer && win.clearTimeout) win.clearTimeout(armTimer);
    armTimer = 0;
    win.removeEventListener('pointerup', onFirstTouch, true);
    win.removeEventListener('touchend', onFirstTouch, true);
  }
  function armFirstTouch(delay = 0) {
    if (armed || armTimer) return;
    const arm = () => {
      armTimer = 0; armed = true;
      win.addEventListener('pointerup', onFirstTouch, true);
      win.addEventListener('touchend', onFirstTouch, true);
    };
    if (delay > 0 && win.setTimeout) armTimer = win.setTimeout(arm, delay); else arm();
  }
  armFirstTouch();
  // manual i grind: poziom zerowy przechyłu to ułożenie telefonu w chwili wejścia w trik
  const balanceTilt = () => own.tiltBal && tilt.active();
  const zeroForTrick = () => { if (balanceTilt()) tilt.calibrate(); };
  bus.on('manualStart', zeroForTrick);
  bus.on('grindStart', zeroForTrick);

  // Stuknięcie gdziekolwiek po prawej połowie ekranu = pompnięcie (obok przycisku Skok).
  function onPointer(e) {
    if (!on || rider.mode !== 'foil') return;
    if (isPaused && isPaused()) return;
    if (isPumpTap(e, win.innerWidth)) raw.down.jump = true;
  }
  win.addEventListener('pointerdown', onPointer, true);
  // karta w tle: pętla rysowania stoi, więc szum wody trzeba wyciszyć od razu
  const doc = win.document;
  const onHidden = () => { if (doc.hidden) snd.silence(); };
  if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', onHidden);

  const api = {
    tilt, ask, trick, fx, hud: fhud, get board() { return board; }, bus, view3d: V, settings: own,
    // przed krokiem fizyki: przechył telefonu dokłada się do drążka / strzałek
    preStep(input) {
      // manual i grind: przechył idzie osobnym wejściem balansu (fizyka miesza go z drążkiem; drążek wygrywa)
      const bal = balanceTilt() && (rider.mode === 'manual' || rider.mode === 'grind');
      input.tiltX = bal ? tilt.tilt.bx : 0; input.tiltY = bal ? tilt.tilt.by : 0;
      if (rider.mode !== 'foil') return;
      // karta zgody albo okno systemu na ekranie: foil czeka (trzyma prędkość wejścia, bez sterowania), najwyżej HOLD_MAX s
      const f = rider.foil;
      if (ask.waiting() && f && f.state === 'ride' && holdT < HOLD_MAX) {
        holdT += HOLD_DT;
        if (rider.speed < holdV) rider.speed = holdV;
        input.steer = 0; input.lean = 0; input.pressed.jump = false;
        return;
      }
      if (!usingTilt()) return;
      input.steer = clamp(input.steer + tilt.tilt.x, -1, 1);
      input.lean = clamp(input.lean + tilt.tilt.y, -1, 1);
    },
    // poza i widok ridera dla model.apply; null poza trybem foil
    view(r, pose, dt) {
      if (r.mode !== 'foil' || !r.foil) return null;
      return foilView(r, pose, V, dt);
    },
    // po model.apply: deska-foil, przechył sylwetki wokół skrzydła, woda, dźwięk, HUD.
    // replay: gra rysuje ujęcie (odtwarzacz) — model wraca do zwykłej deski bez przechyłu, HUD foila znika.
    draw(dt, replay = false) {
      const foiling = rider.mode === 'foil' && !!rider.foil && !replay;
      const cur = getModel(), g = cur.group;
      if (foiling !== on || (on && boardModel !== cur)) {
        on = foiling;
        if (on || boardModel === cur) boardFor(cur).set(on);
        fhud.show(on);
        if (touch && touch.setFoil) touch.setFoil(on);   // Grab i Grind nic nie robią na foilu: znikają, zostaje pompowanie
        if (!on) { g.rotation.z = 0; V.roll = 0; drawnRoll = 0; ask.end(); }
      }
      if (tilt.state !== lastTiltState) { lastTiltState = tilt.state; refreshTiltItem(); if (on && !fhud.cardOpen()) showHint(4000); }
      const paused = isPaused ? isPaused() : false;
      if (on) {
        const f = rider.foil, roll = V.roll, yaw = g.rotation.y;
        drawnRoll = roll;
        // obrót wokół skrzydła (pod wodą), nie wokół deski: deska wychyla się w bok
        g.rotation.z = roll;
        const side = Math.sin(roll) * WING_DEPTH, sy = Math.sin(yaw), cy = Math.cos(yaw);
        g.position.x += -cy * side; g.position.z += sy * side;
        g.position.y -= (1 - Math.cos(roll)) * WING_DEPTH;
        const splash = f.state === 'splash';
        mastAt.x = g.position.x + sy * FOIL_BOARD.mastZ; mastAt.z = g.position.z + cy * FOIL_BOARD.mastZ;
        const cut = !splash && f.h < FOIL.breachH;
        fx.update(dt, splash ? null : mastAt, f.waterY, yaw, rider.speed, cut);
        snd.update(paused || splash ? 0 : rider.speed, cut);
        fhud.update({ pumpAge: f.pumpAge, roll, h: f.h, dist: f.dist });
      } else {
        fx.update(dt, null, 0, 0, 0, false);
        snd.update(0);
      }
    },
    dispose() {
      win.removeEventListener('pointerdown', onPointer, true);
      disarmFirstTouch();
      if (doc && doc.removeEventListener) doc.removeEventListener('visibilitychange', onHidden);
      if (touch && touch.setFoil) touch.setFoil(false);
      tilt.dispose(); fx.dispose(); if (board) board.dispose();
    },
  };
  return api;
}
