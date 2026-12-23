// Gra wspólna: spina pokój (mesh.js), zdalnych riderów (remotes.js), panel „Graj razem” i czat z resztą gry.
// main.js woła createMultiplayer raz i update() co klatkę; cała logika sieci jest w src/net/.
// Biblioteka połączeń wczytuje się dopiero przy wejściu do pokoju: gra solo nie łączy się z niczym.
import { createMesh } from './mesh.js';
import { createRemotes } from './remotes.js';
import { loadPeerTransport } from './peer-transport.js';
import { makeRoomId, normalizeRoomId, roomLink, withRoomParam, SLOT_COLORS, FULL_TEXT } from './room.js';
import { cleanNick, cleanChat, encodeChat, encodeLine, createSnapshot, fillSnapshot, createBucket, encodeMusic, MUSIC_MAX, SNAP_HZ, SNAP , markFoilSnapshot } from './protocol.js';
import { initialNick, saveNick, defaultNick } from '../storage/nick.js';
import { initialOutfit, saveOutfit } from '../storage/outfit.js';
import { cleanOutfit, sameOutfit } from '../rider/outfit.js';
import { initialSetup, saveSetup } from '../storage/deck.js';
import { cleanSetup, sameSetup } from '../rider/decks.js';
import { createRoomPanel, STATUS_TEXT } from '../ui/room-panel.js';
import { createChat } from '../ui/chat.js';
import { createCrewHud } from '../ui/crew-hud.js';                       // [znajdź] strzałki do ekipy przy krawędzi ekranu
import { createJoinNotes, nearestPlayer } from '../ui/crew-find.js';     // [znajdź] notka o wejściu z odległością

const SEND_MS = 1000 / SNAP_HZ;
const TICK_MS = 1000;
const TRICK_HOLD = 900;        // ms: nazwa triku nad głową u pozostałych
const LINE_MIN = 2;            // linia od tylu trików trafia do pozostałych graczy
const NOTE_MS = 5000;
const OUTFIT_SEND_MS = 900;    // zmiana stroju idzie do pozostałych najwyżej co tyle (klikanie po kolorach)

function makeSid() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36];
  return s;
}

// Wydanie z terenem ma własny pokój: położenia (wysokości) różnią się od mapy płaskiej, więc gracze
// obu wydań nie spotykają się w jednej sesji.
export const DEFAULT_ROOM = 'mrzeczt5';
// Pokój wydania płaskiego: link albo zakładka z ?pokoj=mrzeczsk (wydanie płaskie samo wpisuje go do adresu)
// prowadzi w wydaniu z terenem do pokoju tego wydania.
export const FLAT_ROOM = 'mrzeczsk';
// pokoje poprzednich wydań: stare linki trafiają do pokoju bieżącego wydania
export const OLD_ROOMS = [FLAT_ROOM, 'mrzeczt4'];
export const roomFromParam = (v) => { const id = normalizeRoomId(v || DEFAULT_ROOM); return OLD_ROOMS.includes(id) ? DEFAULT_ROOM : id; };

export function createMultiplayer({
  root, params, storage = null, scene, world, bus, hud, isBlocked = () => false,
  loadTransport = loadPeerTransport, now = () => performance.now(), onOutfit = () => {}, onMusic = () => {},
  onShot = () => {}, onShotLeave = () => {}, onFindCrew = () => {}, onSetup = () => {}, onDeckPreview = () => {},
}) {
  // [znajdź] onFindCrew(gracz | null): „Do ekipy” z panelu — najbliższy gracz z położeniem (kropka z remotes.js) albo null
  // onSetup(sprzęt): deska lokalnego ridera wybrana w panelu; onDeckPreview(tak/nie): pokaz deski obok ridera
  // onShot(slot, wiadomość, nick): wiadomości ujęć ekipy ('u' zapowiedź, 'w' prośba, 'y' nagłówek, 'x' kawałek);
  // onShotLeave(slot): gracz wyszedł (przerwane przesłanie). Obsługa w replay/crew.js, spina je main.js.
  // onMusic(lista [{ link, label }], nick): linki z muzyką od innego gracza — tylko propozycja, nic nie gra samo
  // onOutfit(strój): strój lokalnego ridera wybrany w panelu (od razu na modelu, także poza pokojem)
  const me = { sid: makeSid(), nick: initialNick(params.get('gracz'), storage), away: document.hidden,
    outfit: initialOutfit(params.get('stroj'), storage), setup: initialSetup(params.get('deska'), storage) };
  // Jeden stały pokój ekipy: kto otwiera grę, jest w tej samej sesji. ?pokoj= daje inny pokój, ?solo wyłącza sieć.
  let room = params.has('solo') ? '' : roomFromParam(params.get('pokoj'));
  let mesh = null, timer = null, status = 'idle', joinSerial = 0;
  let lastSend = -Infinity, trick = '', trickUntil = 0;
  const snap = createSnapshot();
  const chatOut = createBucket(5, 10000);
  const musicOut = createBucket(2, 20000);       // udostępnienie muzyki: najwyżej 2 razy na 20 s
  const warned = new Set();

  const labels = document.createElement('div');
  labels.className = 'mp-labels';
  root.append(labels);
  const remotes = createRemotes({ scene, labelRoot: labels });
  const inRoom = () => status === 'online' || status === 'reconnecting';
  // [znajdź] strzałki przy krawędzi (w warstwie podpisów: znikają z nią na dużej mapie i w odtwarzaczu ujęć),
  // notki „nazwa dołączył(a) — 120 m ↗” i ostatnie położenie lokalnego ridera do przycisku „Do ekipy”
  const crewHud = createCrewHud(labels);
  const joinNotes = createJoinNotes();
  const here = { x: NaN, z: NaN, heading: 0 };
  let onlineAt = Infinity;
  const ALREADY_MS = 5000;       // gracze poznani tuż po naszym wejściu byli w pokoju przed nami

  const chat = createChat(root, {
    canOpen: () => inRoom() && !isBlocked(),
    onSend(text) {
      const clean = cleanChat(text);
      if (!clean || !mesh) return;
      if (!chatOut.take(now())) { chat.push('Wolniej, za dużo wiadomości naraz', { ms: NOTE_MS }); return; }
      mesh.broadcast(encodeChat(clean));
      chat.push(clean, { nick: me.nick, color: SLOT_COLORS[mesh.slot] || '' });
    },
  });

  const panel = createRoomPanel(root, {
    onNick: setNick,
    onOutfit: setOutfit,
    onSetup: setSetup,
    onDeckPreview: on => onDeckPreview(!!on),
    onCreate() { room = makeRoomId(); join(); },
    onJoin() { join(); },
    onLeave() { leave(); },
    onFind() { panel.close(); onFindCrew(nearestPlayer(remotes.dots(), here.x, here.z)); },   // [znajdź] „Do ekipy”
  });

  function players() {
    if (!mesh || mesh.slot < 0) return [];
    const list = [{ slot: mesh.slot, nick: me.nick, color: SLOT_COLORS[mesh.slot], state: 'me' }];
    for (const p of mesh.peers()) list.push({ slot: p.slot, nick: p.nick, color: SLOT_COLORS[p.slot], state: !p.compatible ? 'old' : p.away ? 'away' : 'on' });
    return list.sort((a, b) => a.slot - b.slot);
  }
  function refresh() {
    panel.set({ status, room, nick: me.nick, outfit: me.outfit, setup: me.setup, link: room ? roomLink(location.href, room) : '', players: players(),
      crew: mesh ? mesh.count() : 0 });   // [znajdź] „Do ekipy” widać, gdy ktoś jeszcze jest w pokoju
    chat.setActive(inRoom());
    document.body.classList.toggle('mp-on', inRoom());
  }
  function setStatus(s) {
    if (status === s) return;
    const before = status;
    status = s;
    if (s === 'failed') hud.showMessage(STATUS_TEXT.failed);
    else if (s === 'full') hud.showMessage(FULL_TEXT);
    else if (s === 'online' && before !== 'reconnecting') { onlineAt = now(); chat.push('Jesteś w pokoju. Enter: czat', { ms: NOTE_MS }); }
    else if (s === 'online') chat.push('Połączenie z pokojem wróciło', { ms: NOTE_MS });
    else if (s === 'reconnecting') chat.push('Ponowne łączenie…', { ms: NOTE_MS });
    refresh();
  }

  function setNick(value) {
    const clean = cleanNick(value);
    if (clean === me.nick) return;
    me.nick = clean;
    saveNick(storage, clean);
    if (mesh) mesh.announce();
    refresh();
  }

  // Strój: od razu na lokalnym riderze i w zapisie; do pozostałych graczy z odstępem, bo podgląd zmienia się
  // przy każdym dotknięciu koloru.
  let outfitTimer = null, outfitSentAt = -Infinity;
  function sendOutfit() {
    outfitTimer = null;
    outfitSentAt = now();
    if (mesh) mesh.announceOutfit();
  }
  function setOutfit(value) {
    const clean = cleanOutfit(value);
    if (sameOutfit(clean, me.outfit)) return;
    me.outfit = clean;
    saveOutfit(storage, clean);
    onOutfit(clean);
    if (mesh && outfitTimer === null) outfitTimer = setTimeout(sendOutfit, Math.max(0, OUTFIT_SEND_MS - (now() - outfitSentAt)));
    refresh();
  }

  // Deska: tak samo jak strój — od razu u siebie i w zapisie, do pozostałych z odstępem.
  let setupTimer = null, setupSentAt = -Infinity;
  function sendSetup() {
    setupTimer = null;
    setupSentAt = now();
    if (mesh) mesh.announceSetup();
  }
  function setSetup(value) {
    const clean = cleanSetup(value);
    if (sameSetup(clean, me.setup)) return;
    me.setup = clean;
    saveSetup(storage, clean);
    onSetup(clean);
    if (mesh && setupTimer === null) setupTimer = setTimeout(sendSetup, Math.max(0, OUTFIT_SEND_MS - (now() - setupSentAt)));
    refresh();
  }

  function setUrl(id) {
    try { history.replaceState(history.state, '', withRoomParam(location.href, id)); } catch { /* np. plik otwarty z dysku */ }
  }

  function stopMesh() {
    joinSerial++;
    if (timer !== null) { clearInterval(timer); timer = null; }
    if (mesh) { const m = mesh; mesh = null; m.leave(); }
    remotes.clear();
    warned.clear();
    joinNotes.clear(); crewHud.hide(); onlineAt = Infinity;   // [znajdź]
  }

  async function join() {
    if (!room) return;
    if (!me.nick) { me.nick = defaultNick(); saveNick(storage, me.nick); }
    stopMesh();
    const serial = joinSerial;
    setUrl(room);
    setStatus('loading');
    refresh();
    let transport;
    try { transport = await loadTransport(); } catch (err) {
      console.warn('Gra wspólna: biblioteka połączeń nie wczytała się', err);
      if (serial === joinSerial) setStatus('failed');
      return;
    }
    if (serial !== joinSerial) return;
    const m = createMesh({
      transport, room, now, self: () => me,
      on: {
        state(s) { if (mesh === m) setStatus(s === 'left' ? 'idle' : s); },
        join(p) {
          if (mesh !== m) return;
          remotes.add(p);
          // [znajdź] notka o wejściu czeka chwilę na położenie gracza: „nazwa dołączył(a) — 120 m ↗” (update() niżej)
          joinNotes.joined(p.slot, p.nick, now(), !(now() - onlineAt > ALREADY_MS));
          if (!p.compatible && !warned.has(p.sid)) {
            warned.add(p.sid);
            chat.push(`${p.nick || 'Gracz'} ma inną wersję gry: odświeżcie stronę`, { ms: NOTE_MS });
          }
          refresh();
        },
        leave(slot) {
          if (mesh !== m) return;
          chat.push(`${remotes.nick(slot)} wychodzi z pokoju`, { ms: NOTE_MS });
          onShotLeave(slot);
          joinNotes.left(slot);
          remotes.remove(slot);
          refresh();
        },
        update(p) { if (mesh === m) { remotes.setInfo(p); refresh(); } },
        message(slot, msg) {
          if (mesh !== m) return;
          if (msg.type === 's') remotes.push(slot, msg, now());
          else if (msg.type === 'c') chat.push(msg.text, { nick: remotes.nick(slot), color: remotes.color(slot) });
          else if (msg.type === 'm') onMusic([{ link: msg.link, label: msg.label }], remotes.nick(slot));
          else if (msg.type === 'u' || msg.type === 'w' || msg.type === 'y' || msg.type === 'x') onShot(slot, msg, remotes.nick(slot));
          else if (msg.type === 'k') chat.push(`${msg.text} ×${msg.count}`, { nick: remotes.nick(slot), color: remotes.color(slot), ms: NOTE_MS });
        },
      },
    });
    mesh = m;
    m.start();
    timer = setInterval(() => m.tick(now()), TICK_MS);
  }

  function leave() {
    stopMesh();
    room = null;
    setUrl(null);
    status = 'left';          // wymusza odświeżenie nawet przy powtórzonym stanie
    setStatus('idle');
  }

  // Karta w tle: połączenie zostaje, pozostali widzą „nieobecny”. Po powrocie od razu sprawdzenie miejsc.
  document.addEventListener('visibilitychange', () => {
    me.away = document.hidden;
    if (!mesh) return;
    mesh.setAway(me.away);
    if (!me.away) mesh.rescan();
  });
  window.addEventListener('online', () => { if (mesh) mesh.rescan(); });
  // Zamknięcie karty: pożegnanie, żeby rider zniknął u pozostałych od razu. Powrót z pamięci przeglądarki: ponowne wejście.
  window.addEventListener('pagehide', () => { if (mesh) { stopMesh(); status = 'idle'; } });
  window.addEventListener('pageshow', (e) => { if (e.persisted && room && !mesh) join(); });

  // Enter otwiera czat (w menu i panelach Enter jest przechwycony wcześniej i tu nie dochodzi).
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (chat.open()) e.preventDefault();
  });

  if (bus) {
    bus.on('trickDone', (e) => { trick = e.name || ''; trickUntil = now() + TRICK_HOLD; });
    bus.on('lineEnd', (e) => {
      if (mesh && e.reason === 'clean' && e.count >= LINE_MIN && mesh.count() > 0) mesh.broadcast(encodeLine(e.text, e.count));
    });
  }

  const api = {
    open(opts) { refresh(); panel.open(opts); },
    close() { panel.close(); },
    isOpen: () => panel.isOpen(),
    isTyping: () => chat.isTyping(),
    pad(input) { panel.pad(input); },
    // Co klatkę (po narysowaniu lokalnego ridera): wysyłka migawki 13 razy na sekundę i obraz pozostałych.
    // Zwraca kropki graczy na minimapę i dużą mapę (ta sama tablica co klatkę; pusta poza pokojem).
    // frozen: gra u nas stoi (menu, duża mapa); wysyłka i odbiór idą dalej, ale rider idzie w świat bez prędkości,
    // żeby u pozostałych nie dojeżdżał z rozpędu w miejscu, w którym u nas zamarł.
    update(rider, pose, camera, w, h, frozen = false, lensDiag = 0) {
      const t = now();
      if (mesh && t - lastSend >= SEND_MS && mesh.count() > 0 && !me.away) {
        lastSend = t;
        fillSnapshot(snap, t, rider, pose, t < trickUntil ? trick : '', rider.vehicle | 0);   // numer sprzętu: vehicles/ids.js
        // pump foil: znacznik trybu i przechył deski w tej samej migawce (starsza gra pokaże deskę nad wodą)
        if (rider.mode === 'foil' && rider.foil) markFoilSnapshot(snap, rider.foil.roll, rider.foil.state === 'splash');
        if (frozen) snap[SNAP.VX] = snap[SNAP.VY] = snap[SNAP.VZ] = 0;
        mesh.broadcastCompatible(JSON.stringify(snap));
      }
      const dots = remotes.update(t, camera, world, w, h, lensDiag);
      // [znajdź] kierunek patrzenia kamery (przód = (sin h, cos h)), strzałki do graczy poza kadrem, notki o wejściu
      const e = camera.matrixWorld.elements;
      here.x = rider.x; here.z = rider.z; here.heading = Math.atan2(-e[8], -e[10]);
      crewHud.update(dots, here, camera, w, h, frozen || isBlocked());
      for (const text of joinNotes.tick(t, dots, here)) chat.push(text, { ms: NOTE_MS });
      return dots;
    },
    // Rider przeniesiony (duża mapa): następna klatka wysyła migawkę od razu, bez czekania na takt wysyłki.
    // U pozostałych odstęp większy niż INTERP.snapDist daje skok zamiast przejazdu przez miasto.
    moved() { lastSend = -Infinity; },
    join, leave,
    get status() { return status; },
    get room() { return room; },
    get nick() { return me.nick; },
    get outfit() { return me.outfit; },
    // „Udostępnij ekipie” z panelu muzyki: lista [{ link, label }] → wiadomości do graczy w pokoju.
    // Zwraca { players, sent, wait }: do ilu graczy poszło, ile linków, wait = za szybko po poprzednim razie.
    shareMusic(list) {
      const out = { players: 0, sent: 0, wait: false };
      if (!mesh || !inRoom() || !Array.isArray(list)) return out;
      const texts = [];
      for (const e of list) {
        if (texts.length >= MUSIC_MAX) break;
        const text = e && encodeMusic(typeof e === 'string' ? e : e.link, typeof e === 'string' ? '' : e.label);
        if (text) texts.push(text);
      }
      if (!texts.length || mesh.count() === 0) return out;
      if (!musicOut.take(now())) { out.wait = true; return out; }
      out.players = mesh.sendMusic(texts);
      out.sent = out.players ? texts.length : 0;
      return out;
    },
    // Ujęcia ekipy (replay/crew.js): zapowiedź do pokoju → do ilu graczy poszła; wiadomość do jednego gracza → czy poszła.
    shotNote: text => (mesh && inRoom() && typeof text === 'string' ? mesh.sendShot(text) : 0),
    shotSend: (slot, text) => !!(mesh && inRoom() && typeof text === 'string' && mesh.sendShotTo(slot, text)),
    setOutfit,
    get setup() { return me.setup; },
    setSetup,
    get slot() { return mesh ? mesh.slot : -1; },
    players,
    remotes,
    chat,
    crewHud,                       // [znajdź] do testów w przeglądarce
    nearest: () => nearestPlayer(remotes.dots(), here.x, here.z),
  };

  // Link z pokojem: wejście od razu, gdy nick jest znany; inaczej panel z pytaniem o nick.
  onOutfit(me.outfit);
  onSetup(me.setup);
  refresh();
  if (room) {
    if (me.nick) join();
    else api.open({ focusNick: true });
  }
  return api;
}
