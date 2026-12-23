// Panel „Graj razem”: nick, strój (kolor bluzy, spodni i czapki), deska (grafika blatu, kółka, trucki), założenie pokoju, link do wysłania (kopiowanie, systemowe udostępnianie),
// lista graczy ze stanem połączenia, wyjście z pokoju. Obsługa jak w pozostałych panelach: mysz i dotyk (DOM),
// klawiatura (strzałki, Enter; Esc zamyka przez main.js) i pad przez pad(input). W wierszu stroju ← → zmienia kolor.
// Strój zmienia się na riderze od razu po wybraniu koloru (onOutfit), bez zatwierdzania; deska tak samo (onSetup),
// a gdy wybór stoi na wierszu deski, kółek albo trucków, gra pokazuje deskę spodem do kamery (onDeckPreview).
import { NICK_MAX, cleanNick } from '../net/protocol.js';
import { OUTFIT_PARTS, DEFAULT_OUTFIT, cleanOutfit, cssColor } from '../rider/outfit.js';
import { DECKS, WHEELS, TRUCKS, DEFAULT_SETUP, cleanSetup, deckIndex, deckFile } from '../rider/decks.js';

// Miniatury desek: pliki o połowie wymiaru, względem tego modułu (gra może leżeć w podfolderze).
const DECK_BASE = new URL('../../assets/deski/', import.meta.url).href;
const MARBLE_CSS = 'radial-gradient(circle at 32% 30%,#d9c2f2 0,#8a55c2 30%,#4a2478 62%,#2a1447 100%)';

export const STATUS_TEXT = {
  idle: 'Załóż pokój i wyślij link znajomym. Do 8 osób, łączycie się bezpośrednio między przeglądarkami.',
  invited: 'Wpisz swoją nazwę i dołącz do wspólnej sesji.',
  loading: 'Łączenie…',
  joining: 'Łączenie…',
  online: 'Pokój działa. Wyślij link, żeby ktoś dołączył.',
  reconnecting: 'Ponowne łączenie z serwerem pośredniczącym… Połączeni gracze zostają.',
  full: 'Pokój pełny (8/8)',
  failed: 'Nie udało się połączyć — graj solo albo spróbuj ponownie',
};
const PAD_STICK = 0.5;
const PLAYER_STATE = { me: 'Ty', on: 'połączony', away: 'nieobecny', old: 'inna wersja gry' };

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}

export function createRoomPanel(root, {
  onNick = () => {}, onOutfit = () => {}, onSetup = () => {}, onDeckPreview = () => {}, onCreate = () => {}, onJoin = () => {}, onLeave = () => {}, onClose = () => {}, onFind = () => {},
  canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
} = {}) {
  const wrap = node(root, 'div', 'menu room');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Graj razem');
  const panel = node(wrap, 'div', 'menu-panel');
  node(panel, 'h2', 'menu-title', 'Graj razem');
  const status = node(panel, 'p', 'room-status');
  status.setAttribute('aria-live', 'polite');

  const rows = [];                                     // pozycje do nawigacji: { li, el, show }
  const list = node(panel, 'ul', 'menu-items');
  function row(el, li) {
    const r = { li, el };
    rows.push(r);
    li.addEventListener('pointerenter', () => setFocus(visible().indexOf(r)));
    return r;
  }
  function button(label, fn) {
    const li = node(list, 'li', 'menu-item');
    const b = node(li, 'button', 'menu-action', label);
    b.type = 'button';
    b.addEventListener('click', fn);
    return row(b, li);
  }

  const nickLi = node(list, 'li', 'menu-item');
  const nickLabel = node(nickLi, 'label', 'menu-label', 'Twoja nazwa');
  const nick = node(nickLi, 'input', 'room-nick');
  Object.assign(nick, { type: 'text', maxLength: NICK_MAX, placeholder: 'nazwa', id: 'room-nick', enterKeyHint: 'done' });
  nick.setAttribute('autocomplete', 'off');
  nick.setAttribute('autocapitalize', 'off');
  nick.setAttribute('spellcheck', 'false');
  nickLabel.htmlFor = 'room-nick';
  const nickRow = row(nick, nickLi);

  // Strój: wiersz na część ubrania, w nim 8 kolorów do dotknięcia (grupa przycisków wyboru)
  const outfitRows = OUTFIT_PARTS.map((part, pi) => {
    const li = node(list, 'li', 'menu-item room-outfit');
    const label = node(li, 'span', 'menu-label', part.label);
    label.id = `room-outfit-${part.key}`;
    const group = node(li, 'div', 'room-swatches');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-labelledby', label.id);
    const swatches = part.colors.map((c, ci) => {
      const b = node(group, 'button', 'room-swatch');
      b.type = 'button';
      b.title = c.name;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', `${part.label}: ${c.name}`);
      b.style.setProperty('--c', cssColor(c.hex));
      b.addEventListener('click', () => { focusRow(r); pickColor(pi, ci); });
      return b;
    });
    const r = row(group, li);
    r.part = pi;
    r.swatches = swatches;
    r.step = dir => pickColor(pi, cleanOutfit(state.outfit)[pi] + dir);
    return r;
  });

  // Deska: kafelki z miniaturami grafik (przewijane w poziomie na wąskim ekranie), niżej kolor kółek i trucków
  const deckLi = node(list, 'li', 'menu-item room-outfit room-deck');
  const deckLabel = node(deckLi, 'span', 'menu-label', 'Deska');
  deckLabel.id = 'room-deck-label';
  const deckName = node(deckLi, 'span', 'room-deck-name');
  const deckGroup = node(deckLi, 'div', 'room-decks');
  deckGroup.setAttribute('role', 'radiogroup');
  deckGroup.setAttribute('aria-labelledby', deckLabel.id);
  const deckRow = row(deckGroup, deckLi);
  deckRow.board = true;
  deckRow.swatches = DECKS.map((d, i) => {
    const b = node(deckGroup, 'button', 'room-deck-tile');
    b.type = 'button';
    b.title = d.name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', `Deska: ${d.name}`);
    b.style.setProperty('--c', d.tile);
    if (d.file) b.style.backgroundImage = `url("${DECK_BASE}${deckFile(d.id, true)}")`;
    else b.classList.add('wood');
    b.addEventListener('click', () => { focusRow(deckRow); pickSetup('deck', i); });
    return b;
  });
  deckRow.step = dir => pickSetup('deck', deckIndex(state.setup.deck) + dir);
  const gearRow = (key, text, colors) => {
    const li = node(list, 'li', 'menu-item room-outfit');
    const label = node(li, 'span', 'menu-label', text);
    label.id = `room-gear-${key}`;
    const group = node(li, 'div', 'room-swatches');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-labelledby', label.id);
    const r = row(group, li);
    r.board = true;
    r.swatches = colors.map((c, i) => {
      const b = node(group, 'button', 'room-swatch');
      b.type = 'button';
      b.title = c.name;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', `${text}: ${c.name}`);
      b.style.setProperty('--c', c.marble ? MARBLE_CSS : cssColor(c.hex));
      b.addEventListener('click', () => { focusRow(r); pickSetup(key, i); });
      return b;
    });
    r.step = dir => pickSetup(key, state.setup[key] + dir);
    return r;
  };
  const wheelRow = gearRow('wheels', 'Kółka', WHEELS);
  const truckRow = gearRow('trucks', 'Trucki', TRUCKS);

  const createRow = button('Załóż pokój', () => { commitNick(); onCreate(); });
  const joinRow = button('Dołącz do pokoju', () => { commitNick(); onJoin(); });
  const retryRow = button('Spróbuj ponownie', () => { commitNick(); onJoin(); });

  const findRow = button('Do ekipy', () => onFind());   // [znajdź] jedno dotknięcie: przeniesienie do najbliższego gracza
  findRow.el.title = 'Przenosi obok najbliższego gracza';
  const linkLi = node(list, 'li', 'room-link-row');
  const link = node(linkLi, 'p', 'room-link');
  const copyRow = button('Kopiuj link', () => copy());
  const shareRow = button('Udostępnij…', () => share());
  const copied = node(list, 'li', 'room-copied');
  const playersTitle = node(list, 'li', 'menu-sub room-sub', 'Gracze');
  const players = node(list, 'li', 'room-players-row');
  const playerList = node(players, 'ul', 'room-players');
  const leaveRow = button('Wyjdź z pokoju', () => onLeave());
  const backRow = button('Wróć do gry', () => api.close());
  const help = node(panel, 'p', 'music-help',
    'Czat: Enter albo ikona dymku pod minimapą. Kolor stroju i deska: ← →. Pad: krzyżak ↑ ↓ wybór, gałka ← → kolor, A wybiera, B zamyka.');
  void help;

  let open = false, focus = 0, stickLatch = 0;
  let state = { status: 'idle', room: null, link: '', nick: '', outfit: [...DEFAULT_OUTFIT], setup: { ...DEFAULT_SETUP }, players: [], crew: 0 };
  let previewOn = false;
  function preview(on) { if (on !== previewOn) { previewOn = on; onDeckPreview(on); } }

  const shown = r => !r.li.hidden;
  const visible = () => rows.filter(shown);
  function setFocus(i) {
    const v = visible();
    if (!v.length) return;
    for (const r of rows) r.li.classList.remove('focus');
    focus = ((i % v.length) + v.length) % v.length;
    v[focus].li.classList.add('focus');
    if (open && v[focus].li.scrollIntoView) v[focus].li.scrollIntoView({ block: 'nearest' });
    if (document.activeElement === nick && v[focus] !== nickRow) nick.blur();
    preview(open && !!v[focus].board);                  // wiersz deski, kółek albo trucków: deska spodem do kamery
  }
  function focusRow(r) { const i = visible().indexOf(r); if (i >= 0) setFocus(i); }

  function commitNick() {
    const clean = cleanNick(nick.value);
    if (nick.value !== clean) nick.value = clean;
    if (clean !== state.nick) { state.nick = clean; onNick(clean); }
  }

  function renderOutfit() {
    const o = cleanOutfit(state.outfit);
    for (const r of outfitRows) {
      r.swatches.forEach((b, ci) => {
        const on = ci === o[r.part];
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
    }
  }
  function pickColor(part, color) {
    const next = cleanOutfit(state.outfit);
    const n = OUTFIT_PARTS[part].colors.length;
    next[part] = ((color % n) + n) % n;
    if (next[part] === cleanOutfit(state.outfit)[part]) return;
    state.outfit = next;
    renderOutfit();
    onOutfit(next);
  }
  function renderSetup() {
    const s = cleanSetup(state.setup);
    const mark = (r, at) => r.swatches.forEach((b, i) => {
      b.setAttribute('aria-checked', i === at ? 'true' : 'false');
      b.tabIndex = i === at ? 0 : -1;
    });
    mark(deckRow, deckIndex(s.deck));
    mark(wheelRow, s.wheels);
    mark(truckRow, s.trucks);
    deckName.textContent = DECKS[deckIndex(s.deck)].name;
  }
  // key: 'deck' (numer na liście DECKS), 'wheels' albo 'trucks' (numer koloru); poza zakresem zawija się.
  function pickSetup(key, value) {
    const n = key === 'deck' ? DECKS.length : key === 'wheels' ? WHEELS.length : TRUCKS.length;
    const i = ((value % n) + n) % n;
    const next = cleanSetup({ ...state.setup, [key]: key === 'deck' ? DECKS[i].id : i });
    if (next[key] === cleanSetup(state.setup)[key]) return;
    state.setup = next;
    renderSetup();
    if (key === 'deck' && deckRow.swatches[i].scrollIntoView) deckRow.swatches[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    onSetup(next);
  }
  // Kolor obok w wierszu stroju albo deski pod wyborem (klawiatura ← →, gałka pada); poza takim wierszem nic.
  function stepColor(dir) {
    const r = visible()[focus];
    if (!r || !r.step) return false;
    r.step(dir);
    return true;
  }

  function flash(text) {
    copied.textContent = text;
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { copied.textContent = ''; }, 2500);
  }
  async function copy() {
    const text = state.link;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      flash('Link skopiowany');
    } catch {
      // bez dostępu do schowka: zaznaczenie adresu do ręcznego skopiowania
      const sel = window.getSelection && window.getSelection();
      if (sel) { const range = document.createRange(); range.selectNodeContents(link); sel.removeAllRanges(); sel.addRange(range); }
      flash('Zaznacz i skopiuj adres powyżej');
    }
  }
  function share() {
    if (!state.link || !canShare()) return;
    try {
      const p = navigator.share({ title: '66300sport', text: 'Wbijaj na sesję', url: state.link });
      if (p && p.catch) p.catch(() => {});
    } catch { /* anulowane albo niedostępne */ }
  }

  function render() {
    const s = state.status;
    const inRoom = s === 'joining' || s === 'loading' || s === 'online' || s === 'reconnecting';
    const invited = !inRoom && !!state.room && s === 'idle';
    status.textContent = STATUS_TEXT[invited ? 'invited' : s] || '';
    status.classList.toggle('warn', s === 'failed' || s === 'full');
    if (document.activeElement !== nick) nick.value = state.nick || '';
    renderOutfit();
    renderSetup();
    createRow.li.hidden = inRoom || invited || s === 'failed' || s === 'full';
    joinRow.li.hidden = !invited;
    retryRow.li.hidden = !(s === 'failed' || s === 'full');
    findRow.li.hidden = !(s === 'online' || s === 'reconnecting') || !(state.crew > 0);   // [znajdź]
    linkLi.hidden = !inRoom;
    link.textContent = state.link || '';
    copyRow.li.hidden = !inRoom;
    shareRow.li.hidden = !inRoom || !canShare();
    playersTitle.hidden = !inRoom;
    players.hidden = !inRoom;
    leaveRow.li.hidden = !(inRoom || s === 'failed' || s === 'full');
    leaveRow.el.textContent = inRoom ? 'Wyjdź z pokoju' : 'Zrezygnuj z pokoju';
    playerList.textContent = '';
    for (const p of state.players || []) {
      const li = node(playerList, 'li', `room-player ${p.state}`);
      const dot = node(li, 'span', 'room-dot');
      dot.style.background = p.color;
      node(li, 'span', 'room-player-nick', p.nick || 'Gracz');
      node(li, 'span', 'room-player-state', PLAYER_STATE[p.state] || p.state);
    }
    if (open) setFocus(Math.min(focus, visible().length - 1));
  }

  nick.addEventListener('change', commitNick);
  nick.addEventListener('blur', commitNick);
  nick.addEventListener('focus', () => focusRow(nickRow));

  // Klawiatura (faza przechwytywania, jak menu). W polu nicku litery piszą, a nie sterują panelem ani grą.
  function onKey(e) {
    if (!open) return;
    if (e.target === nick) {
      if (e.code === 'Enter' || e.code === 'ArrowDown' || e.code === 'Escape' || e.code === 'ArrowUp') {
        e.preventDefault();
        commitNick();
        nick.blur();
        if (e.code === 'Enter' || e.code === 'ArrowDown') setFocus(focus + 1);
        else if (e.code === 'ArrowUp') setFocus(focus - 1);
      }
      e.stopImmediatePropagation();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onSwatch = e.target && e.target.classList && (e.target.classList.contains('room-swatch') || e.target.classList.contains('room-deck-tile'));
    if (onSwatch && (e.code === 'Enter' || e.code === 'Space')) { e.stopImmediatePropagation(); return; }   // przycisk koloru wybiera sam
    const side = { ArrowLeft: -1, ArrowRight: 1, KeyA: -1, KeyD: 1 }[e.code];
    if (side) {
      if (!stepColor(side)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const dir = { ArrowUp: -1, ArrowDown: 1, KeyW: -1, KeyS: 1 }[e.code];
    if (dir) setFocus(focus + dir);
    else if (e.code === 'Enter' || e.code === 'Space') { if (!e.repeat) api.select(); }
    else return;                                       // Esc idzie dalej do klawiatury gry (zamyka panel)
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  window.addEventListener('keydown', onKey, true);

  const api = {
    open({ focusNick = false } = {}) {
      if (open) return;
      open = true;
      render();
      wrap.classList.add('on');
      document.body.classList.add('room-open');       // obraz gry odsuwa się spod panelu (styles.css)
      setFocus(0);
      if (focusNick) { focusRow(nickRow); nick.focus(); }
      else {
        const first = [joinRow, retryRow, createRow, findRow, copyRow].find(shown);
        if (first) focusRow(first);
      }
    },
    close() {
      if (!open) return;
      commitNick();
      open = false;
      nick.blur();
      wrap.classList.remove('on');
      document.body.classList.remove('room-open');
      preview(false);
      onClose();
    },
    isOpen: () => open,
    set(next) { state = { ...state, ...next }; render(); },
    navigate(dir) { if (open) setFocus(focus + (dir === 'up' || dir === -1 ? -1 : 1)); },
    select() {
      if (!open) return;
      const r = visible()[focus];
      if (!r) return;
      if (r.el === nick) nick.focus();
      else if (r.step) stepColor(1);                     // wiersz stroju albo deski: następna pozycja
      else r.el.click();
    },
    // Pad w otwartym panelu (input po stepInput): krzyżak ↑ ↓ wybór, A wybiera, B zamyka.
    pad(input) {
      if (!open) return;
      if (input.pressed.marker) api.navigate('up');
      if (input.pressed.recall) api.navigate('down');
      if (input.pressed.jump) api.select();
      const dir = input.steer >= PAD_STICK ? 1 : input.steer <= -PAD_STICK ? -1 : 0;
      if (dir !== 0 && dir !== stickLatch) stepColor(dir);
      stickLatch = dir;
      if (input.pressed.grab) api.close();
    },
    nickValue: () => cleanNick(nick.value),
  };
  return api;
}
