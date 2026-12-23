// Źródła muzyki z linków: wklejone adresy, ich listy utworów, pamięć w localStorage, muzyka ekipy
// z folderu gry (muzyka/lista.json) i linki podane przez innego gracza (czekają na zgodę).
// fetch i storage wstrzykiwane. Zapytania o listy: bez ciasteczek i bez nagłówka Referer,
// najwyżej LIMITS.playlistBytes i LIMITS.timeoutMs. Same pliki audio pobiera element <audio>.
import {
  LIMITS, FOLDER_HINT, classify, parsePlaylist, parseWebdav, cleanTracks, cleanShared, validateStored,
  isMixedContent, splitLinks, safeUrl, titleFromUrl, clip,
} from './remote.js';

const KEY = 'sesja.music.links';
const SITE_LIST = 'muzyka/lista.json';
const SITE_ID = 'site';

const MIXED = 'Gra działa po https, a ten link zaczyna się od http://. Przeglądarka blokuje takie pliki. Potrzebny link https://.';
const BLOCKED = 'Nie mogę pobrać listy: serwer nie odpowiada albo nie pozwala czytać jej z gry.';
const EMPTY = 'Pod tym linkiem nie ma muzyki, którą umiem odtworzyć.';
const AS_FILE = 'Nie mogę zajrzeć pod ten link, więc traktuję go jak jeden plik.';
const PROPFIND = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontenttype/></d:prop></d:propfind>';

// Pobranie tekstu z limitem rozmiaru i czasu. Wynik: { ok, status, type, text, url } albo { audio: true }
// (odpowiedź jest plikiem audio: nie czytamy jej), { tooBig: true }, { failed: true } (sieć, CORS, czas).
export async function fetchText(fetchFn, url, { method = 'GET', headers = {}, body, maxBytes = LIMITS.playlistBytes, timeoutMs = LIMITS.timeoutMs } = {}) {
  if (typeof fetchFn !== 'function') return { failed: true };
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => { try { ctl && ctl.abort(); } catch { /* już zakończone */ } }, timeoutMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetchFn(url, {
      method, headers, body, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'follow',
      signal: ctl ? ctl.signal : undefined,
    });
    const type = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '';
    const base = safeUrl(res.url || '') || url;
    if (!res.ok) { ctl && ctl.abort(); return { ok: false, status: res.status, type, text: '', url: base }; }
    // audio/x-mpegurl to lista, nie plik
    if (/^(audio|video)\//i.test(type) && !/mpegurl|scpls/i.test(type)) { ctl && ctl.abort(); return { audio: true, url: base }; }
    const declared = Number(res.headers && res.headers.get && res.headers.get('content-length'));
    if (declared > maxBytes) { ctl && ctl.abort(); return { tooBig: true }; }
    let text;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) { ctl && ctl.abort(); return { tooBig: true }; }
        chunks.push(value);
      }
      const all = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.byteLength; }
      text = new TextDecoder('utf-8').decode(all);
    } else {
      text = await res.text();
      if (text.length > maxBytes) return { tooBig: true };
    }
    return { ok: true, status: res.status, type, text, url: base };
  } catch {
    return { failed: true };
  } finally {
    clearTimeout(timer);
  }
}

export function createRemoteSources({ fetch: fetchFn = null, storage = null, pageProtocol = '' } = {}) {
  let sources = [];               // { id, link, origin: 'own'|'crew'|'site', state, message, label, tracks, local }
  let seq = 0;
  const listeners = [];
  const emit = () => { for (const fn of listeners) fn(); };

  const find = id => sources.find(s => s.id === id) || null;
  const hostOf = (link) => { try { return new URL(link).hostname; } catch { return ''; } };
  const own = () => sources.filter(s => s.origin === 'own');
  const room = (except) => LIMITS.tracks - sources.reduce((n, s) => n + (s === except ? 0 : s.tracks.length), 0);

  function save() {
    if (!storage) return;
    try {
      storage.setItem(KEY, JSON.stringify({
        v: 1,
        sources: own().filter(s => s.state !== 'loading').map(s => ({ link: s.link, label: s.label, state: s.state, message: s.message, tracks: s.tracks })),
      }));
    } catch { /* pełna albo zablokowana pamięć: linki zostają do zamknięcia gry */ }
  }

  function finish(s, state, tracks, message = '') {
    const limit = Math.max(0, room(s));
    const safe = cleanTracks(tracks).filter(t => !isMixedContent(t.url, pageProtocol));
    const mixed = tracks.length > 0 && safe.length === 0 && tracks.some(t => isMixedContent(t.url, pageProtocol));
    s.tracks = safe.slice(0, limit);
    s.state = state;
    s.message = clip(mixed ? MIXED : safe.length > limit ? `Limit ${LIMITS.tracks} utworów z linków: część pominięta.` : message, LIMITS.message);
    if (state === 'ok' && s.tracks.length === 0) { s.state = 'error'; if (!s.message) s.message = EMPTY; }
    if (s.origin === 'own') save();
    emit();
  }

  async function listShare(c) {
    for (const url of c.listUrls) {
      const r = await fetchText(fetchFn, url, { method: 'PROPFIND', headers: { Depth: '1', 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/xml' }, body: PROPFIND });
      if (r.ok) {
        const tracks = parseWebdav(r.text, r.url);
        if (tracks.length) return tracks;
      }
    }
    return null;
  }

  async function resolve(s) {
    const c = classify(s.link);
    s.state = 'loading'; s.message = '';
    emit();
    if (c.kind === 'invalid') return finish(s, 'error', [], 'To nie jest adres http(s).');
    if (isMixedContent(s.link, pageProtocol)) return finish(s, 'error', [], MIXED);
    if (c.kind === 'folder') { s.label = `Folder (${c.provider})`; return finish(s, 'hint', [], FOLDER_HINT); }
    if (c.kind === 'listing') s.label = 'Folder na serwerze';
    if (c.kind === 'audio') return finish(s, 'ok', [{ title: c.title, url: c.url }], c.note || '');
    if (c.kind === 'share') {
      const tracks = await listShare(c);
      if (tracks) return finish(s, 'ok', tracks);
      return finish(s, 'ok', [{ title: c.title, url: c.url }], 'Jeśli to folder, a nie plik: serwer nie pozwala go przejrzeć z gry. ' + FOLDER_HINT);
    }
    const r = await fetchText(fetchFn, c.fetchUrl);
    if (r.audio) return finish(s, 'ok', [{ title: c.title, url: c.url || c.fetchUrl }]);
    if (r.tooBig) return finish(s, 'error', [], 'Lista jest za duża (ponad 1 MB).');
    if (r.failed || !r.ok) {
      if (c.kind === 'unknown' && r.failed) return finish(s, 'ok', [{ title: c.title, url: c.url }], AS_FILE);
      const why = r.failed ? BLOCKED : `Link nie działa (błąd ${r.status}).`;
      return finish(s, 'error', [], c.kind === 'listing' ? `${why} ${FOLDER_HINT}` : why);
    }
    const parsed = parsePlaylist(r.text, c.kind === 'listing' ? (r.url.endsWith('/') ? r.url : c.fetchUrl) : r.url, c.kind === 'playlist' ? c.format : null, r.type);
    if (parsed.format === 'hls') return finish(s, 'error', [], 'To strumień, nie lista plików. Wklej link do pliku albo do zwykłej listy.');
    if (parsed.format === 'html' && parsed.tracks.length === 0) return finish(s, 'hint', [], `Na tej stronie nie widzę plików z muzyką. ${FOLDER_HINT}`);
    return finish(s, 'ok', parsed.tracks);
  }

  function addLink(link, origin, label) {
    const s = { id: `l${++seq}`, link, origin, state: 'loading', message: '', label: clip(label, LIMITS.title) || titleFromUrl(link, 'Link'), tracks: [] };
    sources.push(s);
    return s;
  }

  const api = {
    // Stan z poprzedniej sesji (bez zapytań do sieci).
    load() {
      if (!storage) return;
      let data = null;
      try { data = JSON.parse(storage.getItem(KEY) || 'null'); } catch { data = null; }
      for (const s of validateStored(data)) {
        if (sources.some(x => x.link === s.link)) continue;
        sources.push({ id: `l${++seq}`, origin: 'own', ...s });
      }
      emit();
    },
    // Muzyka ekipy z folderu gry: muzyka/lista.json obok index.html. Brak pliku to nie błąd.
    async loadSite() {
      const r = await fetchText(fetchFn, SITE_LIST);
      if (!r.ok) return false;
      const { tracks } = parsePlaylist(r.text, r.url, 'json');
      if (!tracks.length) return false;
      let s = find(SITE_ID);
      if (!s) { s = { id: SITE_ID, link: r.url, origin: 'site', state: 'ok', message: '', label: 'Muzyka ekipy', tracks: [] }; sources.unshift(s); }
      let origin = '';
      try { origin = new URL(r.url).origin; } catch { /* bez adresu odpowiedzi: zwykłe odtwarzanie */ }
      s.local = origin;
      finish(s, 'ok', tracks);
      return true;
    },
    // Wklejony tekst: jeden link w linii. Zwraca { added, invalid }.
    add(text) {
      let added = 0, invalid = 0;
      const jobs = [];
      for (const line of splitLinks(text)) {
        const link = safeUrl(line);
        if (!link) { invalid++; continue; }
        let s = sources.find(x => x.link === link && x.origin !== 'site');
        if (!s) {
          if (own().length >= LIMITS.sources) { invalid++; continue; }
          s = addLink(link, 'own');
        } else s.origin = 'own';
        added++;
        jobs.push(resolve(s));
      }
      emit();
      return { added, invalid, done: Promise.all(jobs) };
    },
    refresh(id) {
      if (id === SITE_ID) return api.loadSite();
      const s = find(id);
      return s && s.origin === 'own' ? resolve(s) : Promise.resolve();
    },
    remove(id) {
      const s = find(id);
      if (!s || s.origin === 'site') return;
      sources = sources.filter(x => x !== s);
      save();
      emit();
    },
    removeTrack(url) {
      for (const s of sources) {
        const i = s.tracks.findIndex(t => t.url === url);
        if (i < 0) continue;
        s.tracks.splice(i, 1);
        if (s.origin === 'own') save();
        emit();
        return;
      }
    },
    // Link od ekipy: dopiero zgoda gracza pobiera listę.
    accept(id) {
      const s = find(id);
      if (!s || s.origin !== 'crew') return Promise.resolve();
      s.origin = 'own';
      return resolve(s);
    },
    getSharedSources() {
      return own().filter(s => s.state === 'ok').slice(0, LIMITS.shared).map(s => ({ link: s.link, label: s.label }));
    },
    // Linki od innego gracza: pojawiają się jako propozycja, nic się nie pobiera i nic nie gra.
    applySharedSources(list) {
      let n = 0;
      for (const e of cleanShared(list)) {
        if (sources.some(s => s.link === e.link)) continue;
        if (sources.filter(s => s.origin === 'crew').length >= LIMITS.shared) break;
        const s = addLink(e.link, 'crew', e.label);
        s.state = 'offered';
        s.message = 'Link od ekipy. „Dodaj” wczyta listę z tego adresu.';
        n++;
      }
      if (n) emit();
      return n;
    },
    list: () => sources.map(s => ({
      id: s.id, link: s.link, origin: s.origin, state: s.state, message: s.message, label: s.label, count: s.tracks.length,
      host: s.origin === 'site' ? '' : hostOf(s.link),
    })),
    // Wszystkie utwory w kolejności źródeł. viaGain: plik z serwera gry, może iść przez Web Audio.
    tracks() {
      const out = [];
      for (const s of sources) {
        for (const t of s.tracks) {
          let same = false;
          if (s.local) { try { same = new URL(t.url).origin === s.local; } catch { same = false; } }
          out.push({ title: t.title, url: t.url, source: s.id, viaGain: same });
        }
      }
      return out;
    },
    onChange(fn) { listeners.push(fn); },
  };
  return api;
}
