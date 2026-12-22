// Odtwarzacz muzyki gracza: pliki z urządzenia, jeden element <audio>, głośność przez
// Web Audio (GainNode w kontekście efektów; audioEl.volume na iOS jest tylko do odczytu).
// Błąd odtwarzania oznacza utwór jako „nie da się odtworzyć” i przechodzi do następnego dobrego;
// gdy nie został żaden dobry, odtwarzacz staje z komunikatem.
//
// Muzyka z linku (remote-sources.js): utwór ma adres zamiast pliku. Pliki z obcego serwera gra osobny
// element <audio> (remoteEl) POZA Web Audio: element podpięty do AudioContext milczy dla plików bez
// nagłówków CORS, a Dysk Google i większość chmur ich nie wysyła. Głośność takiego utworu ustawia
// element.volume (na iOS tylko do odczytu: tam głośność z linku regulują przyciski telefonu).
// Pliki z serwera gry (muzyka ekipy) idą głównym elementem, jak pliki z urządzenia.
// Utwór z linku, który w WATCH_MS nie zaczął grać (zablokowany, wisi), liczy się jak błąd.
import { createRemoteSources } from './remote-sources.js';

const CANNOT_PLAY = 'Nie mogę odtworzyć tych plików';
const NOT_SAVED = 'Lista zniknie po zamknięciu gry';
const NO_FILES = 'Wybierz pliki z muzyką';
const WATCH_MS = 25000;

const title = name => String(name || '').replace(/\.[^.]+$/, '');

// W przeglądarce (audioEl z dokumentu) źródła z linków i drugi element powstają same; testy podają atrapy.
function defaultRemote(audioEl) {
  if (!audioEl || !audioEl.ownerDocument) return null;
  let storage = null;
  try { storage = globalThis.localStorage || null; } catch { storage = null; }
  return createRemoteSources({
    fetch: typeof globalThis.fetch === 'function' ? (u, o) => globalThis.fetch(u, o) : null,
    storage,
    pageProtocol: globalThis.location ? globalThis.location.protocol : '',
  });
}
function defaultRemoteEl(audioEl) {
  if (!audioEl || !audioEl.ownerDocument) return null;
  const el = audioEl.ownerDocument.createElement('audio');
  el.preload = 'auto';
  el.setAttribute('playsinline', '');
  el.id = 'music-remote';
  try { audioEl.after(el); } catch { /* element bez rodzica: gra i tak */ }
  return el;
}

export function createPlayer({
  playlist, library, audioEl, nav = globalThis.navigator, urls = globalThis.URL,
  remote = defaultRemote(audioEl), remoteEl = remote ? defaultRemoteEl(audioEl) : null,
  timers = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) },
}) {
  let want = false;               // gracz chce słuchać (graj/pauza)
  let loaded = null;              // element playlisty wczytany do audioEl
  let url = null;
  let activeEl = audioEl;         // element, który gra wczytany utwór
  let watch = null;               // zegar „utwór z linku nie ruszył”
  let message = null;
  let persistent = null;          // null: jeszcze nie wiadomo, true: lista w IndexedDB, false: tylko w pamięci
  let volume = 0.6;
  let gain = null;
  const listeners = [];

  const emit = () => { for (const fn of listeners) fn(); };

  function setSession(type) {
    try { if (nav && nav.audioSession) nav.audioSession.type = type; } catch { /* starsze przeglądarki */ }
  }

  function setMetadata(item) {
    const ms = nav && nav.mediaSession;
    if (!ms) return;
    try {
      ms.metadata = item && typeof globalThis.MediaMetadata === 'function'
        ? new globalThis.MediaMetadata({ title: item.url ? item.name : title(item.name), artist: 'Sesja' })
        : null;
      ms.playbackState = want ? 'playing' : 'paused';
    } catch { /* bez mediaSession gra działa dalej */ }
  }

  const elFor = item => (item.url && !item.viaGain && remoteEl ? remoteEl : audioEl);

  function clearWatch() {
    if (watch !== null) { timers.clear(watch); watch = null; }
  }

  function empty(el) {
    try { el.pause(); } catch { /* atrapa */ }
    try { el.removeAttribute('src'); el.load(); } catch { /* atrapa bez load() */ }
  }

  function unload() {
    clearWatch();
    loaded = null;
    empty(activeEl);
    if (url) { urls.revokeObjectURL(url); url = null; }
  }

  function load(item) {
    const el = elFor(item);
    if (el !== activeEl) { loaded = null; empty(activeEl); }
    if (url) { urls.revokeObjectURL(url); url = null; }
    activeEl = el;
    loaded = item;
    if (item.url) el.src = item.url;
    else { url = urls.createObjectURL(item.ref); el.src = url; }
    if (el === remoteEl) { try { el.volume = volume; } catch { /* iOS: tylko do odczytu */ } }
    setMetadata(item);
  }

  function startCurrent() {
    const item = playlist.current();
    if (!item) { stop(); return; }
    if (loaded !== item) load(item);
    clearWatch();
    if (item.url) {
      watch = timers.set(() => { watch = null; if (want && loaded === item) fail(); }, WATCH_MS);
      if (watch && typeof watch.unref === 'function') watch.unref();
    }
    const p = activeEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        // NotAllowedError: brak gestu; nieobsługiwany format zgłasza też zdarzenie error (niżej)
        if (err && err.name === 'NotAllowedError' && want) { want = false; clearWatch(); setSession('ambient'); emit(); }
      });
    }
  }

  // Krok po liście z pominięciem utworów oznaczonych jako złe; null, gdy dobrego nie ma.
  function step(dir) {
    const n = playlist.items().length;
    for (let i = 0; i < n; i++) {
      const item = dir > 0 ? playlist.next() : playlist.prev();
      if (item && !item.bad) return item;
    }
    return null;
  }

  // Wczytany utwór nie daje się odtworzyć: oznaczenie i następny dobry, bez przerywania sesji.
  function fail() {
    if (!loaded) return;
    clearWatch();
    loaded.bad = true;
    if (!step(1)) {
      unload();
      message = CANNOT_PLAY;
      stop();
      return;
    }
    if (want) startCurrent();
    emit();
  }

  function play() {
    if (!playlist.current()) { message = NO_FILES; emit(); return; }
    want = true;
    if (message === CANNOT_PLAY) { message = null; for (const it of playlist.items()) it.bad = false; }
    playlist.current().bad = false;             // gracz prosi o ten utwór: próbujemy jeszcze raz
    setSession('playback');
    startCurrent();
    setMetadata(playlist.current());
    emit();
  }

  function stop() {
    want = false;
    clearWatch();
    try { activeEl.pause(); } catch { /* atrapa */ }
    setSession('ambient');
    setMetadata(playlist.current());
    emit();
  }

  function skip(dir) {
    const item = step(dir) || (dir > 0 ? playlist.next() : playlist.prev());   // same złe: zwykły krok
    if (!item) { stop(); return; }
    if (want) startCurrent();
    else { setMetadata(item); emit(); }
  }

  function persist() {
    if (!library) { persistent = false; emit(); return Promise.resolve(false); }
    return library.saveAll(playlist.items().filter(i => !i.url).map(i => i.ref))
      .then(() => { persistent = true; emit(); return true; })
      .catch(() => { persistent = false; emit(); return false; });
  }

  for (const el of remoteEl ? [audioEl, remoteEl] : [audioEl]) {
    el.addEventListener('ended', () => { if (el === activeEl) skip(1); });
    el.addEventListener('playing', () => { if (el === activeEl && loaded) { clearWatch(); if (loaded.bad) { loaded.bad = false; emit(); } } });
    el.addEventListener('error', () => { if (el === activeEl) fail(); });   // loaded puste: błąd po wyczyszczeniu src
  }

  // Zmiana w źródłach z linków: lista utworów od nowa; utwór, który zniknął, przestaje grać.
  function syncRemote() {
    playlist.setRemote(remote.tracks());
    const now = playlist.current();
    if (loaded && !playlist.items().includes(loaded)) {
      unload();
      if (now && want) startCurrent();
      else if (!now) stop();
    }
    if (!now || message === NO_FILES) message = null;
    emit();
  }
  if (remote) remote.onChange(syncRemote);

  const ms = nav && nav.mediaSession;
  if (ms && typeof ms.setActionHandler === 'function') {
    const handle = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* akcja nieobsługiwana */ } };
    handle('play', () => play());
    handle('pause', () => stop());
    handle('nexttrack', () => skip(1));
    handle('previoustrack', () => skip(-1));
  }

  return {
    // Ten sam AudioContext co efekty: element → GainNode → wyjście. Wołane raz, po pierwszym geście.
    attach(ctx) {
      if (gain || !ctx) return;
      const source = ctx.createMediaElementSource(audioEl);
      gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(gain).connect(ctx.destination);
    },
    // Przywrócenie listy z IndexedDB po starcie gry (bez odtwarzania).
    restore() {
      if (remote) {
        remote.load();
        Promise.resolve(remote.loadSite()).catch(() => {});
      }
      if (!library) { persistent = false; emit(); return Promise.resolve(); }
      return library.loadAll()
        .then((files) => { playlist.add(files); persistent = true; emit(); })
        .catch(() => { persistent = false; emit(); });
    },
    pickFiles(fileList) {
      const { added, skipped } = playlist.add(fileList);
      if (added === 0) message = skipped > 0 ? 'To nie są pliki muzyczne' : null;
      else message = skipped > 0 ? `Dodano ${added}, pominięto ${skipped}` : null;
      emit();
      if (added > 0) {
        persist();
        if (!want) play();
      }
      return { added, skipped };
    },
    remove(i) {
      const target = playlist.items()[i];
      if (target && target.url) { if (remote) remote.removeTrack(target.url); return; }   // utwory z linku trzyma źródło
      const before = playlist.current();
      playlist.remove(i);
      const now = playlist.current();
      if (before && before !== now && loaded === before) {
        unload();
        if (now && want) startCurrent();
        else if (!now) stop();
      }
      if (!now) message = null;
      setMetadata(now);
      persist();
      emit();
    },
    select(i) {
      if (!playlist.select(i)) return;
      play();
    },
    toggle() { if (want) stop(); else play(); },
    next() { skip(1); },
    prev() { skip(-1); },
    setVolume(v) {
      volume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
      if (gain) gain.gain.value = volume;
      if (remoteEl) { try { remoteEl.volume = volume; } catch { /* iOS: tylko do odczytu */ } }
      emit();
    },
    onChange(fn) { listeners.push(fn); },
    // Muzyka z linku: źródła (add, refresh, remove, accept) albo null, gdy odtwarzacz ich nie ma.
    remote,
    // Dla gry wspólnej: linki tego gracza do rozesłania i przyjęcie linków od innych. Przyjęte linki
    // czekają w panelu jako propozycja: nic się nie pobiera i nie gra, dopóki gracz ich nie doda.
    getSharedSources: () => (remote ? remote.getSharedSources() : []),
    applySharedSources: list => (remote ? remote.applySharedSources(list) : 0),
    state() {
      const cur = playlist.current();
      return {
        playing: want,
        track: cur ? cur.name : null,
        index: playlist.index(),
        items: playlist.items().map(i => i.name),
        tracks: playlist.items().map(i => ({ name: i.name, remote: !!i.url, bad: !!i.bad })),
        sources: remote ? remote.list() : [],
        volume,
        message,
        note: persistent === false ? NOT_SAVED : null,
        musicGain: gain ? gain.gain.value : null,
      };
    },
  };
}
