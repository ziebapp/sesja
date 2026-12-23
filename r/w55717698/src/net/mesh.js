// Siatka pokoju: zajęcie miejsca u brokera, połączenia z pozostałymi graczami, wykrywanie wyjść i powrotów,
// ponowne łączenie z brokerem. Bez DOM i bez zegarów: transport (PeerJS albo atrapa w testach) i czas są
// wstrzykiwane, a wszystko, co zależy od czasu, dzieje się w tick(now) wołanym co ok. sekundę.
//
// transport.create(id) → peer: on('open' | 'error' | 'disconnected' | 'close' | 'connection'), connect(id, opts),
//   reconnect(), destroy(), destroyed. Połączenie: peer (id drugiej strony), on('open' | 'data' | 'close' | 'error'),
//   send(text), close().
import { ROOM_MAX, slotId, parseSlot, resolveDuplicate, maskOf, slotsToDial, backoffMs } from './room.js';
import { decode, encodeHello, encodeOutfit, encodeSetup, encodeMusicHello, encodeShotHello, encodePing, encodeBye, encodeAway, createBucket, compatible, MUSIC_MAX,
  SHOT_NOTE_MS, SHOT_CHUNKS_MAX } from './protocol.js';
import { DEFAULT_OUTFIT, sameOutfit } from '../rider/outfit.js';
import { DEFAULT_SETUP, sameSetup } from '../rider/decks.js';

export const MESH = Object.freeze({
  pingMs: 2000,          // co tyle idzie znak życia z listą widzianych miejsc
  silentMs: 15000,       // tyle ciszy zamyka połączenie (ukryta karta wysyła znak życia rzadziej, ale wysyła)
  openMs: 15000,         // tyle czeka połączenie na otwarcie
  claimMs: 20000,        // tyle czeka zajęcie miejsca u brokera
  redialMs: 10000,       // najkrótszy odstęp prób połączenia z tym samym miejscem
  aloneScanMs: 60000,    // sam w pokoju: co tyle sprawdza wszystkie miejsca
  joinRetries: 2,        // ponowne próby wejścia, zanim pokaże się błąd
  rescanMs: 4000,        // po zerwanym połączeniu: tyle do ponownego sprawdzenia miejsc
  linksPerSlot: 3,
  strikes: 40,           // tyle błędnych wiadomości zamyka połączenie
});

const lastWord = s => (typeof s === 'string' ? s.trim().split(/\s+/).pop() : '');
const safe = (fn) => { try { return fn(); } catch { return undefined; } };

export function createMesh({ transport, room, self, now = () => Date.now(), on = {} }) {
  const emit = (name, ...args) => { if (on[name]) on[name](...args); };
  let state = 'idle';            // idle | joining | online | reconnecting | full | failed | left
  let peer = null, gen = 0, slot = -1;
  let claiming = false, claimSince = 0, claimRetryAt = Infinity, joinFails = 0;
  let brokerUp = false, retry = 0, retryAt = Infinity, recreate = false;
  let lastPing = -Infinity, lastScan = -Infinity, rescanAt = Infinity, watchdog = false;
  const links = new Set();
  const active = new Array(ROOM_MAX).fill(null);
  const lastDial = new Array(ROOM_MAX).fill(-Infinity);

  function setState(s) {
    if (state === s) return;
    state = s;
    emit('state', s);
  }
  const helloText = () => encodeHello(self());
  const outfitText = () => encodeOutfit(self().outfit);
  const setupText = () => encodeSetup(self().setup);
  const hasLink = (j) => { for (const l of links) if (l.slot === j) return true; return false; };
  const countLinks = (j) => { let n = 0; for (const l of links) if (l.slot === j) n++; return n; };
  const send = (link, text) => { if (link.open) safe(() => link.conn.send(text)); };
  const info = l => ({ slot: l.slot, nick: l.nick, away: l.away, sid: l.sid, compatible: l.compatible, outfit: l.outfit, setup: l.setup });

  // silent: zastąpione innym połączeniem z tym samym graczem; bye: gracz sam wyszedł (bez ponownego dzwonienia)
  function drop(link, silent = false, bye = false) {
    if (!links.delete(link)) return;
    safe(() => link.conn.close());
    if (active[link.slot] === link) {
      active[link.slot] = null;
      if (!silent) {
        emit('leave', link.slot);
        if (!bye && rescanAt === Infinity) rescanAt = now() + MESH.rescanMs;   // zerwane: próba powrotu
      }
    }
  }
  function dropAll() { for (const l of [...links]) drop(l); }

  function adopt(conn, incoming) {
    const j = parseSlot(conn && conn.peer, room);
    if (j < 0 || j === slot || countLinks(j) >= MESH.linksPerSlot) { safe(() => conn.close()); return; }
    const t = now();
    const link = { conn, slot: j, incoming, open: false, sid: '', nick: '', away: false, compatible: true,
      outfit: [...DEFAULT_OUTFIT], knowsOutfit: false, setup: { ...DEFAULT_SETUP }, knowsSetup: false, looks: createBucket(12, 10000),
      knowsMusic: false, music: createBucket(MUSIC_MAX, 30000),   // linki z muzyką: najwyżej MUSIC_MAX na 30 s od gracza
      // ujęcia: zapowiedź najwyżej jedna na 10 s od gracza; prośby i nagłówki rzadko; kawałki jednego przesłania na 15 s
      knowsShots: false, shotNote: createBucket(1, SHOT_NOTE_MS), shotAsk: createBucket(3, 15000),
      shotHead: createBucket(3, 15000), shotData: createBucket(SHOT_CHUNKS_MAX + 5, 15000),
      since: t, lastRx: t, strikes: 0, text: createBucket(6, 10000), snaps: createBucket(40, 1000) };
    links.add(link);
    const opened = () => {
      if (!links.has(link) || link.open) return;
      link.open = true;
      link.lastRx = now();
      send(link, helloText());
      send(link, outfitText());
      send(link, setupText());
      send(link, encodeMusicHello());
      send(link, encodeShotHello());
    };
    conn.on('open', opened);
    conn.on('data', d => receive(link, d));
    conn.on('close', () => drop(link));
    conn.on('error', () => drop(link));
    if (conn.open) opened();
  }

  function onHello(link, msg) {
    link.sid = msg.sid; link.nick = msg.nick; link.away = msg.away; link.compatible = compatible(msg);
    if (!link.compatible) link.knowsShots = false;
    const cur = active[link.slot];
    if (cur === link) { emit('update', info(link)); return; }
    if (!cur) { active[link.slot] = link; emit('join', info(link)); return; }
    const initiator = l => (l.incoming ? l.slot : slot);
    const verdict = resolveDuplicate(
      { sid: cur.sid, initiator: initiator(cur), stale: now() - cur.lastRx > MESH.pingMs * 2.5 },
      { sid: link.sid, initiator: initiator(link) });
    if (verdict !== 'replace') { drop(link); return; }
    const same = cur.sid === link.sid;
    if (same) link.setup = cur.setup;
    if (same) link.outfit = cur.outfit;                  // ten sam gracz na nowym połączeniu: strój zostaje do jego wiadomości
    active[link.slot] = link;
    drop(cur, true);
    if (same) emit('update', info(link));
    else { emit('leave', link.slot); emit('join', info(link)); }
  }

  function receive(link, data) {
    if (!links.has(link)) return;
    const msg = decode(data);
    if (!msg) { if (++link.strikes > MESH.strikes) drop(link); return; }
    const t = now();
    link.lastRx = t;
    if (msg.type === 'h') { onHello(link, msg); return; }
    if (msg.type === 'b') { drop(link, false, true); return; }
    if (active[link.slot] !== link) return;
    if (msg.type === 'p') { dial(slotsToDial({ mask: msg.mask, self: slot, has: hasLink, lastDial, now: t, minGap: MESH.redialMs })); return; }
    if (msg.type === 'a') { if (link.away !== msg.away) { link.away = msg.away; emit('update', info(link)); } return; }
    if (msg.type === 'o') {
      link.knowsOutfit = true;
      if (link.looks.take(t) && !sameOutfit(link.outfit, msg.outfit)) { link.outfit = msg.outfit; emit('update', info(link)); }
      return;
    }
    if (msg.type === 'd') {
      link.knowsSetup = true;
      if (link.looks.take(t) && !sameSetup(link.setup, msg.setup)) { link.setup = msg.setup; emit('update', info(link)); }
      return;
    }
    if (msg.type === 'm') {
      if (msg.hello) { link.knowsMusic = true; return; }
      if (link.music.take(t)) emit('message', link.slot, msg);
      return;
    }
    if (msg.type === 'u') {
      if (msg.hello) { link.knowsShots = link.compatible; return; }   // ujęcie niesie położenia z mapy nadawcy: z inną wersją gry (inne wysokości) ich nie wymieniamy
      if (!link.compatible) return;
      if (link.shotNote.take(t)) emit('message', link.slot, msg);
      return;
    }
    if (msg.type === 'w' || msg.type === 'y' || msg.type === 'x') {
      if (!link.compatible) return;
      const bucket = msg.type === 'w' ? link.shotAsk : msg.type === 'y' ? link.shotHead : link.shotData;
      if (bucket.take(t)) emit('message', link.slot, msg);
      return;
    }
    // migawka od gracza z inną wersją gry (np. mapa płaska, PROTO 1) nie trafia na scenę: jego wysokości są z innej mapy
    if (msg.type === 's') { if (!link.compatible || !link.snaps.take(t)) return; }
    else if (!link.text.take(t)) return;
    emit('message', link.slot, msg);
  }

  function dial(slots) {
    if (!brokerUp || !peer) return;
    const t = now();
    for (const j of slots) {
      lastDial[j] = t;
      const conn = safe(() => peer.connect(slotId(room, j), { serialization: 'raw' }));
      if (conn) adopt(conn, false);
    }
  }
  function scan(minGap = 0) {
    lastScan = now();
    rescanAt = Infinity;
    dial(slotsToDial({ self: slot, has: hasLink, lastDial, now: lastScan, minGap }));
  }

  function joinFailed() {
    gen++;
    claiming = false;
    brokerUp = false;
    if (peer) safe(() => peer.destroy());
    peer = null;
    if (state === 'joining' && joinFails >= MESH.joinRetries) { setState('failed'); return; }
    joinFails++;
    claimRetryAt = now() + backoffMs(state === 'joining' ? joinFails - 1 : retry++);
  }

  function claim(i) {
    if (i >= ROOM_MAX) { gen++; claiming = false; peer = null; setState('full'); return; }
    const g = ++gen;
    claiming = true;
    claimSince = now();
    claimRetryAt = Infinity;
    let p;
    try { p = transport.create(slotId(room, i)); } catch { joinFailed(); return; }
    peer = p;
    p.on('open', () => {
      if (g !== gen) return;
      claiming = false; slot = i; brokerUp = true; retry = 0; joinFails = 0; retryAt = Infinity; recreate = false; watchdog = false;
      setState('online');
      scan();
    });
    p.on('connection', (c) => { if (g === gen && !claiming) adopt(c, true); else safe(() => c.close()); });
    p.on('error', (err) => {
      if (g !== gen) return;
      const type = err && err.type;
      if (type === 'peer-unavailable') {
        const j = parseSlot(lastWord(err.message), room);
        for (const l of [...links]) if (l.slot === j && !l.open) drop(l);
        return;
      }
      if (type === 'webrtc' || type === 'disconnected') return;       // dotyczy jednego połączenia
      if (type === 'unavailable-id') {
        gen++;
        safe(() => p.destroy());
        // przy wejściu: następne miejsce; po utracie brokera: nasze miejsce ktoś zajął, szukamy od początku
        if (claiming && i !== slot) claim(i + 1);
        else { dropAll(); slot = -1; claim(0); }
        return;
      }
      if (claiming) joinFailed();
      // przy działającym pokoju błąd brokera kończy się zdarzeniem disconnected albo close
    });
    const lost = (closed) => {
      if (g !== gen) return;
      if (claiming) { joinFailed(); return; }
      brokerUp = false;
      recreate = recreate || closed || !!p.destroyed;
      if (state === 'reconnecting' && !watchdog && retryAt !== Infinity) return;   // próba już zaplanowana
      watchdog = false;
      retryAt = now() + backoffMs(retry++);
      setState('reconnecting');
    };
    p.on('disconnected', () => lost(false));
    p.on('close', () => lost(true));
  }

  const api = {
    start() {
      if (state !== 'idle' && state !== 'failed' && state !== 'full' && state !== 'left') return;
      joinFails = 0; retry = 0; slot = -1;
      setState('joining');
      claim(0);
    },
    // Co ok. sekundę: ponowne próby, znaki życia, zamykanie martwych połączeń.
    tick(t = now()) {
      if (state === 'idle' || state === 'left' || state === 'failed' || state === 'full') return;
      if (claiming && t - claimSince > MESH.claimMs) joinFailed();
      if (!claiming && !peer && t >= claimRetryAt) claim(state === 'joining' || slot < 0 ? 0 : slot);
      if (state === 'reconnecting' && peer && !claiming && t >= retryAt) {
        retryAt = Infinity;
        if (recreate || watchdog || peer.destroyed) {
          // obiekt brokera przepadł razem z połączeniami: wejście od nowa, najpierw na swoje miejsce
          gen++;
          safe(() => peer.destroy());
          peer = null;
          dropAll();
          recreate = false; watchdog = false;
          claim(slot < 0 ? 0 : slot);
        } else if (safe(() => { peer.reconnect(); return true; }) !== true) {
          recreate = true;
          retryAt = t + backoffMs(retry++);
        } else { watchdog = true; retryAt = t + MESH.claimMs; }   // broker nie odpowie wcale: wejście od nowa
      }
      if (brokerUp && t >= rescanAt) scan(MESH.rescanMs);
      for (const l of [...links]) {
        if (!l.open ? t - l.since > MESH.openMs : t - l.lastRx > MESH.silentMs) drop(l);
      }
      if (t - lastPing >= MESH.pingMs) {
        lastPing = t;
        let n = 0;
        const text = encodePing(maskOf(active.map((l, j) => (l ? j : -1)).concat(slot)));
        for (const l of active) if (l) { send(l, text); n++; }
        if (!n && brokerUp && t - lastScan > MESH.aloneScanMs) scan();
      }
    },
    broadcast(text) { for (const l of active) if (l) send(l, text); },
    sendTo(j, text) { if (active[j]) send(active[j], text); },
    // migawki ridera: tylko do graczy z tą samą wersją gry (inna wersja ma inne wysokości podłoża i rysowałaby nas pod ziemią albo w powietrzu)
    broadcastCompatible(text) { for (const l of active) if (l && l.compatible) send(l, text); },
    // nick albo stan „nieobecny” zmieniony: ponowne przedstawienie się wszystkim
    announce() { api.broadcast(helloText()); },
    // strój zmieniony: tylko do graczy, którzy sami przysłali strój (starsza wersja gry tej wiadomości nie zna)
    announceOutfit() { const text = outfitText(); for (const l of active) if (l && l.knowsOutfit) send(l, text); },
    // linki z muzyką (gotowe teksty wiadomości): tylko do graczy, którzy rozumieją tę wiadomość; zwraca, do ilu poszły
    sendMusic(texts) {
      let n = 0;
      for (const l of active) if (l && l.knowsMusic) { for (const text of texts) send(l, text); n++; }
      return n;
    },
    // ujęcia: zapowiedź do wszystkich, którzy je rozumieją (zwraca, do ilu poszła); reszta wiadomości ujęć do jednego gracza
    sendShot(text) {
      let n = 0;
      for (const l of active) if (l && l.knowsShots) { send(l, text); n++; }
      return n;
    },
    sendShotTo(j, text) {
      const l = active[j];
      if (!l || !l.knowsShots) return false;
      send(l, text);
      return true;
    },
    // deska zmieniona: tylko do graczy, którzy sami przysłali deskę
    announceSetup() { const text = setupText(); for (const l of active) if (l && l.knowsSetup) send(l, text); },
    setAway(away) { api.broadcast(encodeAway(away)); },
    // karta wróciła na wierzch albo wróciła sieć: sprawdzenie miejsc bez czekania
    rescan() { if (brokerUp && !claiming) scan(MESH.rescanMs); },
    leave() {
      if (state === 'idle' || state === 'left') return;
      api.broadcast(encodeBye());
      gen++;
      claiming = false; brokerUp = false; retryAt = Infinity; claimRetryAt = Infinity; rescanAt = Infinity;
      dropAll();
      if (peer) safe(() => peer.destroy());
      peer = null;
      slot = -1;
      setState('left');
    },
    get state() { return state; },
    get slot() { return slot; },
    get brokerUp() { return brokerUp; },
    peers() { return active.filter(Boolean).map(info); },
    count() { let n = 0; for (const l of active) if (l) n++; return n; },
  };
  return api;
}
