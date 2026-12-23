// Muzyka z linku: czysta logika rozpoznawania wklejonych adresów i czytania list utworów.
// Bez API przeglądarki poza URL i btoa; pobieranie (fetch) jest w remote-sources.js.
//
// Bezpieczeństwo: przechodzą wyłącznie adresy http(s) bez loginu i hasła w adresie. Wszystko inne
// (javascript:, data:, blob:, file:, znaki sterujące, adresy dłuższe niż LIMITS.url) daje null.
//
// Reguły zamiany linków z chmury na adres pliku (stan na grudzień 2026, żadna nie wymaga klucza ani logowania):
//
// Dropbox (pomoc Dropboksa „Force a shared link to download or render”: dl=0 strona, dl=1 pobranie, raw=1 plik):
//   plik     www.dropbox.com/s/<id>/<nazwa>?dl=0
//            www.dropbox.com/scl/fi/<id>/<nazwa>?rlkey=<klucz>&st=<…>&dl=0     (rlkey i st muszą zostać)
//     → odtwarzanie: ten sam adres z raw=1 zamiast dl (przekierowanie; element <audio> za nim idzie)
//     → pobranie listy przez fetch: host dl.dropboxusercontent.com, bez dl i raw (odpowiada od razu,
//       z nagłówkami CORS; sposób nieopisany w dokumentacji, ale działający od lat)
//   folder   www.dropbox.com/sh/<id>/<…>   oraz   www.dropbox.com/scl/fo/<id>/<…>
//     → listy plików nie da się pobrać bez API Dropboksa i klucza: podpowiedź z plikiem lista.m3u
//
// Dysk Google:
//   plik     drive.google.com/file/d/<id>/view?usp=sharing, drive.google.com/open?id=<id>,
//            drive.google.com/uc?id=<id>, drive.usercontent.google.com/download?id=<id>
//     → drive.google.com/uc?export=download&id=<id>   (id: litery, cyfry, „-” i „_”)
//     Ograniczenia: plik musi być udostępniony „każdemu, kto ma link”; powyżej ok. 100 MB Google wstawia
//     stronę z ostrzeżeniem zamiast pliku; przy wielu pobraniach chwilowo blokuje plik; nie wysyła
//     nagłówków CORS, więc listy (m3u, txt, json) z Dysku nie da się przeczytać, a nazwy pliku nie znamy.
//   folder   drive.google.com/drive/folders/<id> (także /drive/u/0/folders/<id>, /folderview?id=)
//     → jak w Dropboksie: tylko podpowiedź
//
// OneDrive (niepewne: Microsoft od 2024 r. często odpowiada 401 na anonimowe pobranie):
//   1drv.ms/…, onedrive.live.com/… → api.onedrive.com/v1.0/shares/u!<base64url całego linku>/root/content
//   <firma>.sharepoint.com/… → ten sam adres z download=1
//
// GitHub:
//   github.com/<kto>/<repo>/blob/<gałąź>/<ścieżka> i …/raw/… → raw.githubusercontent.com/<kto>/<repo>/<gałąź>/<ścieżka>
//   github.com/<kto>/<repo>/tree/… → folder: podpowiedź
//
// Nextcloud / ownCloud (publiczny link <serwer>[/index.php]/s/<token>):
//   plik   → <serwer>[/index.php]/s/<token>/download
//   folder → lista przez publiczny WebDAV bez logowania (PROPFIND, Depth: 1):
//            <serwer>/public.php/dav/files/<token>/        (Nextcloud 29 i nowsze)
//            <serwer>/remote.php/dav/public-files/<token>/ (ownCloud 10)
//            Działa tylko wtedy, gdy serwer pozwala na zapytania z innej strony (CORS).
//
// Zwykły serwer: adres pliku audio, adres listy (.m3u, .m3u8, .txt, .json) albo adres katalogu
// zakończony „/” (lista plików Apache/nginx; też wymaga CORS).

export const LIMITS = {
  tracks: 300,            // utworów z linków łącznie
  sources: 30,            // wklejonych linków
  url: 2000,              // znaków adresu
  title: 120,             // znaków tytułu
  message: 200,
  playlistBytes: 1024 * 1024,
  timeoutMs: 12000,
  shared: 10,             // linków przyjmowanych naraz od ekipy
};

export const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.flac'];
const LIST_EXT = { '.m3u': 'lines', '.m3u8': 'lines', '.txt': 'lines', '.json': 'json' };

const DROPBOX = new Set(['www.dropbox.com', 'dropbox.com', 'dl.dropbox.com', 'dl.dropboxusercontent.com']);
const DROPBOX_DIRECT = 'dl.dropboxusercontent.com';
const DRIVE = new Set(['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com']);
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const CONTROL = /[\u0000-\u001f\u007f\s]/;

export const FOLDER_HINT = 'Folderu z chmury przeglądarka nie umie przejrzeć. Wrzuć do folderu plik „lista.m3u” (albo „lista.txt”) '
  + 'z jednym linkiem do utworu w każdej linii i wklej tutaj link do TEGO pliku.';

export function clip(text, max) {
  const s = typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  return s.length > max ? s.slice(0, max) : s;
}

// Adres http(s) w postaci znormalizowanej albo null. base: adres listy, względem którego liczą się wpisy względne.
export function safeUrl(text, base) {
  if (typeof text !== 'string') return null;
  let s = text.trim();
  if (!s || s.length > LIMITS.url || CONTROL.test(s)) return null;
  // wklejone bez „https:” (www.dropbox.com/…): dopisujemy, ale tylko poza listami
  if (!base && !/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s)) s = `https:${'//'}${s}`;
  let u;
  try { u = base ? new URL(s, base) : new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password) return null;
  return u.href.length > LIMITS.url ? null : u.href;
}

function extOf(pathname) {
  const seg = pathname.slice(pathname.lastIndexOf('/') + 1).toLowerCase();
  const dot = seg.lastIndexOf('.');
  return dot > 0 ? seg.slice(dot) : '';
}
export const isAudioUrl = url => { try { return AUDIO_EXT.includes(extOf(new URL(url).pathname)); } catch { return false; } };

// Tytuł z nazwy pliku w adresie: zdekodowany, bez rozszerzenia.
export function titleFromUrl(url, fallback = 'Utwór') {
  let seg = '';
  try {
    const path = new URL(url).pathname.replace(/\/+$/, '');
    seg = path.slice(path.lastIndexOf('/') + 1);
    try { seg = decodeURIComponent(seg); } catch { /* zły zapis procentowy: zostaje surowy */ }
  } catch { return fallback; }
  const ext = extOf(`/${seg}`);
  if (ext && (AUDIO_EXT.includes(ext) || ext in LIST_EXT)) seg = seg.slice(0, -ext.length);
  return clip(seg.replace(/_/g, ' '), LIMITS.title) || fallback;
}

// HTTPS + http:// = treść mieszana: przeglądarka blokuje (wyjątek: ten sam komputer).
export function isMixedContent(url, pageProtocol) {
  if (pageProtocol !== 'https:') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch { return false; }
}

export function splitLinks(text) {
  return String(text || '').split(/[\r\n]+/).map(s => s.trim()).filter(Boolean).slice(0, LIMITS.sources);
}

function dropbox(u) {
  const path = u.pathname;
  if (/^\/(sh|scl\/fo)\//.test(path)) return { kind: 'folder', provider: 'Dropbox', hint: FOLDER_HINT };
  if (!/^\/(s|scl\/fi)\//.test(path)) return null;
  const play = new URL(u.href), get = new URL(u.href);
  for (const x of [play, get]) { x.searchParams.delete('dl'); x.searchParams.delete('raw'); x.hash = ''; }
  get.hostname = DROPBOX_DIRECT;
  if (u.hostname !== DROPBOX_DIRECT) { play.hostname = 'www.dropbox.com'; play.searchParams.set('raw', '1'); }
  return { provider: 'Dropbox', url: play.href, fetchUrl: get.href };
}

function drive(u) {
  const path = u.pathname;
  if (/\/folders\/|^\/folderview/.test(path)) return { kind: 'folder', provider: 'Dysk Google', hint: FOLDER_HINT };
  const m = /\/file\/d\/([^/]+)/.exec(path);
  const id = m ? m[1] : u.searchParams.get('id');
  if (!id || !DRIVE_ID.test(id)) return null;
  const out = new URL(u.href);
  out.hostname = 'drive.google.com'; out.pathname = '/uc'; out.hash = '';
  out.search = `?export=download&id=${id}`;
  return {
    kind: 'audio', provider: 'Dysk Google', url: out.href, title: `Dysk Google ${id.slice(0, 6)}`,
    note: 'Dysk Google: plik musi być udostępniony każdemu, kto ma link. Duże pliki (ponad ok. 100 MB) nie zagrają.',
  };
}

function onedrive(u) {
  const host = u.hostname;
  if (host === '1drv.ms' || host === 'onedrive.live.com') {
    const token = btoa(u.href).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
    const out = new URL(u.href);
    out.hostname = 'api.onedrive.com'; out.pathname = `/v1.0/shares/u!${token}/root/content`; out.search = ''; out.hash = '';
    return { kind: 'audio', provider: 'OneDrive', url: out.href, title: 'Plik z OneDrive',
      note: 'OneDrive często odmawia pobrania bez logowania. Jeśli nie zagra, wrzuć plik na Dropboksa.' };
  }
  if (host.endsWith('.sharepoint.com')) {
    const out = new URL(u.href);
    out.searchParams.set('download', '1'); out.hash = '';
    return { kind: 'audio', provider: 'OneDrive', url: out.href, title: 'Plik z OneDrive',
      note: 'OneDrive często odmawia pobrania bez logowania. Jeśli nie zagra, wrzuć plik na Dropboksa.' };
  }
  return null;
}

function github(u) {
  const m = /^\/([^/]+)\/([^/]+)\/(blob|raw|tree)\/(.+)$/.exec(u.pathname);
  if (!m) return null;
  if (m[3] === 'tree') return { kind: 'folder', provider: 'GitHub', hint: FOLDER_HINT };
  const out = new URL(u.href);
  out.hostname = 'raw.githubusercontent.com'; out.pathname = `/${m[1]}/${m[2]}/${m[4]}`; out.search = ''; out.hash = '';
  return { provider: 'GitHub', url: out.href, fetchUrl: out.href };
}

// Publiczny link Nextcloud/ownCloud: [/podfolder][/index.php]/s/<token>[/download]
function cloudShare(u) {
  const m = /^(.*?)(\/index\.php)?\/s\/([A-Za-z0-9]{4,64})(\/download)?\/?$/.exec(u.pathname);
  if (!m) return null;
  const [, root, index = '', token] = m;
  const at = (path) => { const x = new URL(u.href); x.pathname = path; x.search = ''; x.hash = ''; return x.href; };
  return {
    kind: 'share', provider: 'Nextcloud',
    url: at(`${root}${index}/s/${token}/download`),
    listUrls: [at(`${root}/public.php/dav/files/${token}/`), at(`${root}/remote.php/dav/public-files/${token}/`)],
    title: 'Plik z chmury',
  };
}

// Co to za link i jak go użyć. Wynik:
//   { kind: 'invalid' }
//   { kind: 'folder', provider, hint }                    folder w chmurze, którego nie da się przejrzeć
//   { kind: 'audio', url, title }                         jeden plik do odtworzenia
//   { kind: 'playlist', fetchUrl, format }                lista do pobrania
//   { kind: 'share', url, listUrls }                      Nextcloud: próba listy folderu, inaczej jeden plik
//   { kind: 'listing', fetchUrl }                         katalog na zwykłym serwerze
//   { kind: 'unknown', fetchUrl, url }                    trzeba zajrzeć; gdy się nie da: próba jako plik
export function classify(text) {
  const href = safeUrl(text);
  if (!href) return { kind: 'invalid' };
  const u = new URL(href);
  const host = u.hostname.toLowerCase();
  let hit = null;
  if (DROPBOX.has(host)) hit = dropbox(u);
  else if (DRIVE.has(host)) hit = drive(u);
  else if (host === '1drv.ms' || host === 'onedrive.live.com' || host.endsWith('.sharepoint.com')) hit = onedrive(u);
  else if (host === 'github.com') hit = github(u);
  if (hit && hit.kind) return { link: href, ...hit };

  const url = hit ? hit.url : href;
  const fetchUrl = hit ? hit.fetchUrl : href;
  const provider = hit ? hit.provider : null;
  const ext = extOf(new URL(url).pathname);
  const title = titleFromUrl(url);
  if (AUDIO_EXT.includes(ext)) return { link: href, kind: 'audio', provider, url, title };
  if (ext in LIST_EXT) return { link: href, kind: 'playlist', provider, fetchUrl, format: LIST_EXT[ext], title };
  if (!hit) {
    const share = cloudShare(u);
    if (share) return { link: href, ...share };
    if (u.pathname.endsWith('/')) return { link: href, kind: 'listing', provider, fetchUrl: href, title: titleFromUrl(href, host) };
  }
  return { link: href, kind: 'unknown', provider, fetchUrl, url, title };
}

// Adres do odtwarzania dla wpisu z listy: linki z chmury zamienione na adres pliku.
export function directUrl(text, base) {
  const href = safeUrl(text, base);
  if (!href) return null;
  const c = classify(href);
  if (c.kind !== 'audio' && c.kind !== 'unknown' && c.kind !== 'share') return null;   // folder albo lista w liście
  return { url: c.url, title: c.title };
}

function pushTrack(out, seen, rawUrl, rawTitle, base) {
  if (out.length >= LIMITS.tracks) return;
  const d = directUrl(rawUrl, base);
  if (!d || seen.has(d.url)) return;
  seen.add(d.url);
  out.push({ title: clip(rawTitle, LIMITS.title) || d.title, url: d.url });
}

// .m3u / .m3u8 / .txt: jeden adres w linii; „#EXTINF:czas,Tytuł” nazywa następny wpis; „Tytuł | adres”;
// pozostałe linie z # to komentarze. Znosi BOM i końce linii CRLF. Wpisy względne liczone od adresu listy.
export function parseLines(text, base) {
  const out = [], seen = new Set();
  let pending = '';
  for (const raw of String(text || '').replace(/^\ufeff/, '').split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = /^#EXTINF:[^,]*,(.*)$/i.exec(line);
      if (m) pending = m[1].trim();
      continue;
    }
    let title = pending, target = line;
    pending = '';
    const bar = line.lastIndexOf('|');
    if (bar > 0 && line.slice(bar + 1).trim()) {
      title = title || line.slice(0, bar).trim();
      target = line.slice(bar + 1).trim();
    }
    pushTrack(out, seen, target, title, base);
  }
  return out;
}

// .json: [{ title, url }], { tracks: [...] } albo same adresy jako napisy. Zamienniki pól: name, file.
export function parseJsonList(text, base) {
  let data;
  try { data = JSON.parse(String(text || '').replace(/^\ufeff/, '')); } catch { return []; }
  const list = Array.isArray(data) ? data : data && Array.isArray(data.tracks) ? data.tracks : [];
  const out = [], seen = new Set();
  for (const e of list.slice(0, LIMITS.tracks * 4)) {
    if (typeof e === 'string') pushTrack(out, seen, e, '', base);
    else if (e && typeof e === 'object') {
      const url = typeof e.url === 'string' ? e.url : typeof e.file === 'string' ? e.file : null;
      const title = typeof e.title === 'string' ? e.title : typeof e.name === 'string' ? e.name : '';
      if (url) pushTrack(out, seen, url, title, base);
    }
  }
  return out;
}

const unescapeXml = s => s.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" })[n]);

// Lista plików katalogu (Apache/nginx autoindex): odnośniki do plików audio.
export function parseAutoindex(html, base) {
  const dir = base.endsWith('/') ? base : `${base}/`;
  const out = [], seen = new Set();
  for (const m of String(html || '').matchAll(/<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const href = unescapeXml(m[1] ?? m[2] ?? '');
    const abs = safeUrl(href, dir);
    if (abs && isAudioUrl(abs)) pushTrack(out, seen, abs, '', dir);
  }
  return out;
}

// Odpowiedź PROPFIND (WebDAV): elementy <d:href> wskazujące pliki audio.
export function parseWebdav(xml, base) {
  const out = [], seen = new Set();
  for (const m of String(xml || '').matchAll(/<(?:[A-Za-z0-9]+:)?href\b[^>]*>([^<]*)<\/(?:[A-Za-z0-9]+:)?href>/g)) {
    const abs = safeUrl(unescapeXml(m[1].trim()), base);
    if (abs && isAudioUrl(abs)) pushTrack(out, seen, abs, '', base);
  }
  return out;
}

// Treść spod linku → utwory. format: 'lines' | 'json' | 'html' | null (zgadywany z typu i treści).
export function parsePlaylist(text, base, format = null, contentType = '') {
  const body = String(text || '').replace(/^\ufeff/, '');
  const head = body.trimStart().slice(0, 300).toLowerCase();
  let f = format;
  if (!f) {
    const type = String(contentType || '').toLowerCase();
    if (type.includes('json') || head.startsWith('[') || head.startsWith('{')) f = 'json';
    else if (type.includes('html') || head.startsWith('<!doctype') || head.startsWith('<html') || /<a\s/.test(head)) f = 'html';
    else if (type.includes('xml') || head.startsWith('<?xml')) f = 'xml';
    else f = 'lines';
  }
  if (f === 'lines' && /^#EXT-X-/m.test(body)) return { tracks: [], format: 'hls' };   // strumień, nie lista plików
  const tracks = f === 'json' ? parseJsonList(body, base)
    : f === 'html' ? parseAutoindex(body, base)
      : f === 'xml' ? parseWebdav(body, base)
        : parseLines(body, base);
  return { tracks, format: f };
}

// Utwory z pamięci przeglądarki albo od innego gracza: tylko poprawne adresy, napisy przycięte.
export function cleanTracks(list, max = LIMITS.tracks) {
  const out = [], seen = new Set();
  if (!Array.isArray(list)) return out;
  for (const t of list) {
    if (out.length >= max) break;
    if (!t || typeof t !== 'object') continue;
    const url = safeUrl(t.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ title: clip(t.title, LIMITS.title) || titleFromUrl(url), url });
  }
  return out;
}

const STATES = new Set(['ok', 'error', 'hint']);

// Zapis z localStorage → lista źródeł. Zły kształt, obce pola i nadmiar wypadają; limit utworów łączny.
export function validateStored(data) {
  const src = data && typeof data === 'object' && data.v === 1 && Array.isArray(data.sources) ? data.sources : [];
  const out = [], seen = new Set();
  let left = LIMITS.tracks;
  for (const s of src) {
    if (out.length >= LIMITS.sources) break;
    if (!s || typeof s !== 'object') continue;
    const link = safeUrl(s.link);
    if (!link || seen.has(link)) continue;
    seen.add(link);
    const tracks = cleanTracks(s.tracks, left);
    left -= tracks.length;
    out.push({
      link,
      label: clip(s.label, LIMITS.title) || titleFromUrl(link),
      state: STATES.has(s.state) ? s.state : (tracks.length ? 'ok' : 'error'),
      message: clip(s.message, LIMITS.message),
      tracks,
    });
  }
  return out;
}

// Linki od innego gracza: same adresy i etykiety, nigdy gotowe utwory.
export function cleanShared(list) {
  const out = [], seen = new Set();
  if (!Array.isArray(list)) return out;
  for (const e of list) {
    if (out.length >= LIMITS.shared) break;
    const link = safeUrl(typeof e === 'string' ? e : e && typeof e === 'object' ? e.link : null);
    if (!link || seen.has(link)) continue;
    seen.add(link);
    out.push({ link, label: clip(e && typeof e === 'object' ? e.label : '', LIMITS.title) || titleFromUrl(link) });
  }
  return out;
}
