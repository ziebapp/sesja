// Wiadomości między graczami: kodowanie i sprawdzanie. Czyste funkcje, bez sieci i DOM.
// Każda wiadomość to krótki JSON z tablicą, pierwszy element to typ. Danym z sieci nie ufamy:
// za długie, źle zbudowane albo z liczbami spoza zakresu są odrzucane lub przycinane.
import { POSE_FIELDS } from '../rider/pose.js';
import { ROOM_MAX } from './room.js';
import { cleanOutfit, OUTFIT_LEN } from '../rider/outfit.js';
import { cleanSetup } from '../rider/decks.js';

// 2: wydanie z terenem (położenia mają wysokości terenu; wydanie płaskie, PROTO 1, odrzuca tych graczy i odwrotnie)
export const PROTO = 3;
export const MAX_MESSAGE = 900;       // znaków; migawka ma ok. 250
export const NICK_MAX = 16;
export const CHAT_MAX = 120;
export const LINE_MAX = 90;
export const TRICK_MAX = 40;
export const MUSIC_MAX = 10;          // linków z muzyką w jednym udostępnieniu
export const MUSIC_LINK_MAX = 700;    // znaków adresu (cała wiadomość mieści się w MAX_MESSAGE)
export const MUSIC_LABEL_MAX = 60;
// Ujęcia ekipy: zapowiedź ['u', …], prośba o obejrzenie ['w', id], nagłówek ['y', …] i kawałki nagrania ['x', …].
export const SHOT_KINDS = ['auto', 'manual'];
export const SHOT_ID_MAX = 1e9;
export const SHOT_BYTES_MAX = 1.5 * 1024 * 1024;   // bajtów nagrania w jednym przesłaniu
export const SHOT_CHUNK_CHARS = 12000;              // znaków base64 w jednym kawałku (9000 bajtów)
export const SHOT_CHUNKS_MAX = Math.ceil(SHOT_BYTES_MAX / (SHOT_CHUNK_CHARS / 4 * 3));
export const SHOT_CHUNK_MESSAGE = SHOT_CHUNK_CHARS + 64;   // najdłuższa wiadomość z kawałkiem (tylko typ 'x')
export const SHOT_META_LEN = 16;                    // liczby opisu ujęcia w nagłówku (replay/wire.js)
export const SHOT_NOTE_MS = 10000;                  // zapowiedź ujęcia: najwyżej jedna na tyle od gracza
export const MODES = ['ground', 'air', 'grind', 'manual', 'bail'];
export const VEHICLE_IDS = ['skateboard'];
export const SNAP_HZ = 13;

// Migawka ridera: ['s', t, x, y, z, yaw, vx, vy, vz, tryb, noga, pojazd, …poza, trik]
export const SNAP = Object.freeze({ T: 1, X: 2, Y: 3, Z: 4, YAW: 5, VX: 6, VY: 7, VZ: 8, MODE: 9, STANCE: 10, VEHICLE: 11, POSE: 12 });
export const POSE_COUNT = POSE_FIELDS.length;
export const SNAP_LEN = SNAP.POSE + POSE_COUNT + 1;
const TRICK_AT = SNAP_LEN - 1;
const POS_LIMIT = 20000, VEL_LIMIT = 60, POSE_LIMIT = 60, T_LIMIT = 1e12;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const fin = v => typeof v === 'number' && Number.isFinite(v);
const r2 = v => Math.round(v * 100) / 100;
const r3 = v => Math.round(v * 1000) / 1000;

// Tekst od gracza: bez znaków sterujących, niewidocznych i zmieniających kierunek pisma, pojedyncze odstępy,
// najwyżej max znaków. Zawsze wstawiany do strony jako tekst (textContent), nigdy jako HTML.
const BAD_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
export function cleanText(v, max) {
  if (typeof v !== 'string') return '';
  let s = v.length > max * 8 ? v.slice(0, max * 8) : v;
  try { s = s.normalize('NFC'); } catch { /* zostaje bez normalizacji */ }
  s = s.replace(BAD_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('').trim() : s;
}
export const cleanNick = v => cleanText(v, NICK_MAX);
export const cleanChat = v => cleanText(v, CHAT_MAX);

// Wiadro żetonów: capacity zdarzeń na perMs. take(now) zwraca false, gdy limit wyczerpany.
export function createBucket(capacity, perMs) {
  let tokens = capacity, last = null;
  return {
    take(now) {
      if (last !== null && now > last) tokens = Math.min(capacity, tokens + (now - last) * capacity / perMs);
      last = last === null ? now : Math.max(last, now);
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}

// --- kodowanie ---

export const encodeHello = ({ sid, nick, away }) => JSON.stringify(['h', PROTO, POSE_COUNT, String(sid), cleanNick(nick), away ? 1 : 0]);
export const encodePing = mask => JSON.stringify(['p', mask & ((1 << ROOM_MAX) - 1)]);
// Strój gracza: ['o', bluza, spodnie, czapka] — numery z palet (rider/outfit.js). Idzie zaraz po przedstawieniu się
// (osobna wiadomość, żeby starsza wersja gry nadal rozumiała przedstawienie) i po każdej zmianie.
export const encodeOutfit = outfit => JSON.stringify(['o', ...cleanOutfit(outfit)]);
// Muzyka ekipy: '["m"]' zaraz po przedstawieniu się mówi „rozumiem linki z muzyką” (starsza wersja gry odrzuca
// nieznaną wiadomość, więc linki idą tylko do tych, którzy to przysłali); ['m', adres, etykieta] to jeden link.
// Adres tylko http(s), bez odstępów, znaków sterujących i danych logowania, do MUSIC_LINK_MAX znaków.
const LINK_BAD = /[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff"<>\\]/;
export function cleanMusicLink(v) {
  if (typeof v !== 'string' || v.length < 10 || v.length > MUSIC_LINK_MAX || LINK_BAD.test(v)) return null;
  let u;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password) return null;
  return u.href.length > MUSIC_LINK_MAX ? null : u.href;
}
export const encodeMusicHello = () => '["m"]';
// Jeden link → tekst wiadomości albo null (zły adres).
export function encodeMusic(link, label = '') {
  const clean = cleanMusicLink(link);
  return clean ? JSON.stringify(['m', clean, cleanText(label, MUSIC_LABEL_MAX)]) : null;
}
// Ujęcia ekipy. '["u"]' zaraz po przedstawieniu się mówi „rozumiem ujęcia” (jak '["m"]' przy muzyce: starsza wersja
// gry odrzuca nieznaną wiadomość, więc reszta idzie tylko do tych, którzy to przysłali).
//   ['u', id, nick, linia, rodzaj]  — zapowiedź: gracz ma nowe ujęcie (id z jego pamięci ujęć)
//   ['w', id]                       — prośba o nagranie tego ujęcia
//   ['y', id, kawałki, bajty, krok, sprzęt, bluza, spodnie, czapka, …opis] — nagłówek; ['y', id, 0] = nie ma / zajęty
//   ['x', id, numer, base64]        — kawałek nagrania (jedyna wiadomość dłuższa niż MAX_MESSAGE)
const shotId = v => Number.isInteger(v) && v >= 1 && v <= SHOT_ID_MAX;
export const encodeShotHello = () => '["u"]';
export function encodeShot(id, nick, line, kind = 'auto') {
  const text = cleanText(line, LINE_MAX);
  if (!shotId(id) || !text) return null;
  return JSON.stringify(['u', id, cleanNick(nick), text, SHOT_KINDS.includes(kind) ? kind : 'auto']);
}
export const encodeWatch = id => (shotId(id) ? JSON.stringify(['w', id]) : null);
export const encodeShotRefuse = id => (shotId(id) ? JSON.stringify(['y', id, 0]) : null);
export function encodeShotHead(id, { chunks, bytes, stride, vehicle = 0, outfit, meta }) {
  if (!shotId(id) || !Array.isArray(meta) || meta.length !== SHOT_META_LEN) return null;
  const nums = meta.map(v => (fin(v) ? r3(v) : null));
  return JSON.stringify(['y', id, chunks, bytes, stride, vehicle, ...cleanOutfit(outfit), ...nums]);
}
export const encodeShotChunk = (id, i, b64) => JSON.stringify(['x', id, i, b64]);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// Deska gracza: ['d', nazwa grafiki, kółka, trucki] (rider/decks.js). Osobna wiadomość obok stroju: starsza wersja gry
// jej nie zna i ją pomija, więc numer zgodności PROTO zostaje. Idzie po stroju i po każdej zmianie.
export const encodeSetup = (setup) => { const s = cleanSetup(setup); return JSON.stringify(['d', s.deck, s.wheels, s.trucks]); };
export const encodeAway = away => JSON.stringify(['a', away ? 1 : 0]);
export const encodeBye = () => '["b"]';
export const encodeChat = text => JSON.stringify(['c', cleanChat(text)]);
export const encodeLine = (text, count) => JSON.stringify(['k', cleanText(text, LINE_MAX), clamp(Math.round(count) || 1, 1, 999)]);

export function createSnapshot() {
  const a = new Array(SNAP_LEN).fill(0);
  a[0] = 's';
  a[TRICK_AT] = '';
  return a;
}

// Pump foil w migawce, bez zmiany PROTO i długości migawki (starsza wersja gry dalej ją rozumie):
//  - bit FOIL_FLAG w polu „pojazd”: starsza gra nie zna takiego numeru sprzętu i zostawia model deski,
//  - tryb: 'grind' (poza balansu — tak rysuje foila także nadawca) albo 'bail' po upadku do wody,
//  - przechył deski (rad) w polu pozy walkPhase, które poza niesieniem ławki nic nie znaczy (carry = 0).
// Wysokość nad wodą wynika z y; lustro wody odbiorca sonduje u siebie. Starsza gra pokaże ridera na desce nad wodą.
export const FOIL_FLAG = 16;
export const VEHICLE_MASK = FOIL_FLAG - 1;
export const FOIL_ROLL_LIMIT = 1.5;   // rad
const WALK_AT = SNAP.POSE + POSE_FIELDS.indexOf('walkPhase');
export function markFoilSnapshot(out, roll, splash = false) {
  out[SNAP.VEHICLE] = (out[SNAP.VEHICLE] & VEHICLE_MASK) | FOIL_FLAG;
  out[SNAP.MODE] = MODES.indexOf(splash ? 'bail' : 'grind');
  out[WALK_AT] = fin(roll) ? r3(clamp(roll, -FOIL_ROLL_LIMIT, FOIL_ROLL_LIMIT)) : 0;
  return out;
}

// Wpisuje stan ridera i jego pozę do gotowej tablicy (bez nowych obiektów); wysyłka: JSON.stringify(out).
export function fillSnapshot(out, t, rider, pose, trick = '', vehicle = 0) {
  out[SNAP.T] = Math.round(t);
  out[SNAP.X] = r2(rider.x); out[SNAP.Y] = r2(rider.y); out[SNAP.Z] = r2(rider.z);
  out[SNAP.YAW] = r3(rider.yaw);
  out[SNAP.VX] = r2(rider.vx); out[SNAP.VY] = r2(rider.vy); out[SNAP.VZ] = r2(rider.vz);
  const m = MODES.indexOf(rider.mode);
  out[SNAP.MODE] = m < 0 ? 0 : m;
  out[SNAP.STANCE] = rider.stanceSign < 0 ? -1 : 1;
  out[SNAP.VEHICLE] = vehicle;
  for (let i = 0; i < POSE_COUNT; i++) {
    const v = pose[POSE_FIELDS[i]];
    out[SNAP.POSE + i] = Number.isFinite(v) ? r3(v) : 0;
  }
  out[TRICK_AT] = trick || '';
  return out;
}

// --- dekodowanie ---

function decodeSnapshot(a) {
  if (a.length !== SNAP_LEN) return null;
  const n = new Array(SNAP_LEN - 2);          // liczby od indeksu 1 do przedostatniego
  for (let i = 1; i < TRICK_AT; i++) {
    const v = a[i];
    if (!fin(v)) return null;
    let lim = POSE_LIMIT;
    if (i === SNAP.T) lim = T_LIMIT;
    else if (i >= SNAP.X && i <= SNAP.Z) lim = POS_LIMIT;
    else if (i >= SNAP.VX && i <= SNAP.VZ) lim = VEL_LIMIT;
    n[i - 1] = clamp(v, -lim, lim);
  }
  if (n[SNAP.T - 1] < 0) return null;
  n[SNAP.MODE - 1] = clamp(Math.round(n[SNAP.MODE - 1]), 0, MODES.length - 1);
  n[SNAP.STANCE - 1] = n[SNAP.STANCE - 1] < 0 ? -1 : 1;
  n[SNAP.VEHICLE - 1] = clamp(Math.round(n[SNAP.VEHICLE - 1]), 0, 31);
  return { type: 's', n, trick: cleanText(a[TRICK_AT], TRICK_MAX) };
}

// Wiadomość z sieci → obiekt { type, … } albo null (odrzucona). Przyjmuje tylko tekst do MAX_MESSAGE znaków.
export function decode(data) {
  if (typeof data !== 'string' || data.length < 5) return null;
  // jedyna długa wiadomość to kawałek nagrania ujęcia
  if (data.length > MAX_MESSAGE && !(data.length <= SHOT_CHUNK_MESSAGE && data.startsWith('["x",'))) return null;
  let a;
  try { a = JSON.parse(data); } catch { return null; }
  if (!Array.isArray(a) || typeof a[0] !== 'string') return null;
  switch (a[0]) {
    case 's': return decodeSnapshot(a);
    case 'h': {
      if (a.length !== 6 || !fin(a[1]) || !fin(a[2]) || typeof a[3] !== 'string' || typeof a[4] !== 'string') return null;
      const sid = a[3];
      if (!/^[A-Za-z0-9]{4,32}$/.test(sid)) return null;
      return { type: 'h', proto: a[1], poseCount: a[2], sid, nick: cleanNick(a[4]), away: a[5] === 1 };
    }
    case 'p':
      if (a.length !== 2 || !Number.isInteger(a[1]) || a[1] < 0 || a[1] >= 1 << ROOM_MAX) return null;
      return { type: 'p', mask: a[1] };
    case 'a':
      if (a.length !== 2) return null;
      return { type: 'a', away: a[1] === 1 };
    case 'b':
      return a.length === 1 ? { type: 'b' } : null;
    case 'o':
      // zła długość to nie ta wiadomość; zły numer koloru daje kolor domyślny tej części stroju
      return a.length === 1 + OUTFIT_LEN ? { type: 'o', outfit: cleanOutfit(a.slice(1)) } : null;
    case 'm': {
      if (a.length === 1) return { type: 'm', hello: true };
      if (a.length !== 3) return null;
      const link = cleanMusicLink(a[1]);
      return link ? { type: 'm', hello: false, link, label: cleanText(a[2], MUSIC_LABEL_MAX) } : null;
    }
    case 'u': {
      if (a.length === 1) return { type: 'u', hello: true };
      if (a.length !== 5 || !shotId(a[1]) || !SHOT_KINDS.includes(a[4])) return null;
      const line = cleanText(a[3], LINE_MAX);
      return line ? { type: 'u', hello: false, id: a[1], nick: cleanNick(a[2]), line, kind: a[4] } : null;
    }
    case 'w':
      return a.length === 2 && shotId(a[1]) ? { type: 'w', id: a[1] } : null;
    case 'y': {
      if (a.length === 3) return shotId(a[1]) && a[2] === 0 ? { type: 'y', id: a[1], chunks: 0 } : null;
      if (a.length !== 9 + SHOT_META_LEN || !shotId(a[1])) return null;
      if (!int(a[2], 1, SHOT_CHUNKS_MAX) || !int(a[3], 1, SHOT_BYTES_MAX) || !int(a[4], 1, 4096) || !int(a[5], 0, 31)) return null;
      const meta = a.slice(9);
      for (let i = 0; i < meta.length; i++) {
        if (meta[i] === null) continue;
        if (!fin(meta[i])) return null;
        meta[i] = clamp(meta[i], -POS_LIMIT, POS_LIMIT);
      }
      return { type: 'y', id: a[1], chunks: a[2], bytes: a[3], stride: a[4], vehicle: a[5], outfit: cleanOutfit(a.slice(6, 9)), meta };
    }
    case 'x': {
      if (a.length !== 4 || !shotId(a[1]) || !int(a[2], 0, SHOT_CHUNKS_MAX - 1)) return null;
      const s = a[3];
      if (typeof s !== 'string' || s.length < 4 || s.length > SHOT_CHUNK_CHARS || s.length % 4 !== 0 || !BASE64.test(s)) return null;
      return { type: 'x', id: a[1], i: a[2], data: s };
    }
    case 'd':
      // zła długość to nie ta wiadomość; nieznana deska albo zły numer koloru daje wartość domyślną
      return a.length === 4 ? { type: 'd', setup: cleanSetup({ deck: a[1], wheels: a[2], trucks: a[3] }) } : null;
    case 'c': {
      if (a.length !== 2) return null;
      const text = cleanChat(a[1]);
      return text ? { type: 'c', text } : null;
    }
    case 'k': {
      if (a.length !== 3 || !fin(a[2])) return null;
      const text = cleanText(a[1], LINE_MAX);
      return text ? { type: 'k', text, count: clamp(Math.round(a[2]), 1, 999) } : null;
    }
    default: return null;
  }
}

export const compatible = hello => hello.proto === PROTO && hello.poseCount === POSE_COUNT;
