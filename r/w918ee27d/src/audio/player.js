// Odtwarzacz muzyki gracza: pliki z urządzenia, jeden element <audio>, głośność przez
// Web Audio (GainNode w kontekście efektów; audioEl.volume na iOS jest tylko do odczytu).
// Błąd odtwarzania pomija utwór; po błędach całej listy z rzędu odtwarzacz staje z komunikatem.

const CANNOT_PLAY = 'Nie mogę odtworzyć tych plików';
const NOT_SAVED = 'Lista zniknie po zamknięciu gry';

const title = name => String(name || '').replace(/\.[^.]+$/, '');

export function createPlayer({ playlist, library, audioEl, nav = globalThis.navigator, urls = globalThis.URL }) {
  let want = false;               // gracz chce słuchać (graj/pauza)
  let loaded = null;              // element playlisty wczytany do audioEl
  let url = null;
  let errors = 0;                 // błędy z rzędu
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
        ? new globalThis.MediaMetadata({ title: title(item.name), artist: 'Sesja' })
        : null;
      ms.playbackState = want ? 'playing' : 'paused';
    } catch { /* bez mediaSession gra działa dalej */ }
  }

  function unload() {
    loaded = null;
    try { audioEl.removeAttribute('src'); audioEl.load(); } catch { /* atrapa bez load() */ }
    if (url) { urls.revokeObjectURL(url); url = null; }
  }

  function load(item) {
    if (url) urls.revokeObjectURL(url);
    url = urls.createObjectURL(item.ref);
    loaded = item;
    audioEl.src = url;
    setMetadata(item);
  }

  function startCurrent() {
    const item = playlist.current();
    if (!item) { stop(); return; }
    if (loaded !== item) load(item);
    const p = audioEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        // NotAllowedError: brak gestu; nieobsługiwany format zgłasza też zdarzenie error (niżej)
        if (err && err.name === 'NotAllowedError' && want) { want = false; setSession('ambient'); emit(); }
      });
    }
  }

  function play() {
    if (!playlist.current()) { message = 'Wybierz pliki z muzyką'; emit(); return; }
    want = true;
    if (message === CANNOT_PLAY) message = null;
    errors = 0;
    setSession('playback');
    startCurrent();
    setMetadata(playlist.current());
    emit();
  }

  function stop() {
    want = false;
    try { audioEl.pause(); } catch { /* atrapa */ }
    setSession('ambient');
    setMetadata(playlist.current());
    emit();
  }

  function skip(dir) {
    const item = dir > 0 ? playlist.next() : playlist.prev();
    if (!item) { stop(); return; }
    if (want) startCurrent();
    else { setMetadata(item); emit(); }
  }

  function persist() {
    if (!library) { persistent = false; emit(); return Promise.resolve(false); }
    return library.saveAll(playlist.items().map(i => i.ref))
      .then(() => { persistent = true; emit(); return true; })
      .catch(() => { persistent = false; emit(); return false; });
  }

  audioEl.addEventListener('ended', () => skip(1));
  audioEl.addEventListener('playing', () => { errors = 0; });
  audioEl.addEventListener('error', () => {
    if (!loaded) return;                          // błąd po wyczyszczeniu src
    errors++;
    const total = playlist.items().length;
    if (errors >= total) {
      unload();
      errors = 0;
      message = CANNOT_PLAY;
      stop();
      return;
    }
    playlist.next();
    if (want) startCurrent();
    emit();
  });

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
      emit();
    },
    onChange(fn) { listeners.push(fn); },
    state() {
      const cur = playlist.current();
      return {
        playing: want,
        track: cur ? cur.name : null,
        index: playlist.index(),
        items: playlist.items().map(i => i.name),
        volume,
        message,
        note: persistent === false ? NOT_SAVED : null,
        musicGain: gain ? gain.gain.value : null,
      };
    },
  };
}
