// Panel „Graj razem”: nick, założenie pokoju, link do wysłania (kopiowanie, systemowe udostępnianie),
// lista graczy ze stanem połączenia, wyjście z pokoju. Obsługa jak w pozostałych panelach: mysz i dotyk (DOM),
// klawiatura (strzałki, Enter; Esc zamyka przez main.js) i pad przez pad(input).
import { NICK_MAX, cleanNick } from '../net/protocol.js';

export const STATUS_TEXT = {
  idle: 'Załóż pokój i wyślij link znajomym. Do 8 osób, łączycie się bezpośrednio między przeglądarkami.',
  invited: 'Masz zaproszenie do pokoju. Wpisz nick i dołącz.',
  loading: 'Łączenie…',
  joining: 'Łączenie…',
  online: 'Pokój działa. Wyślij link, żeby ktoś dołączył.',
  reconnecting: 'Ponowne łączenie z serwerem pośredniczącym… Połączeni gracze zostają.',
  full: 'Pokój pełny (8/8)',
  failed: 'Nie udało się połączyć — graj solo albo spróbuj ponownie',
};
const PLAYER_STATE = { me: 'Ty', on: 'połączony', away: 'nieobecny', old: 'inna wersja gry' };

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}

export function createRoomPanel(root, {
  onNick = () => {}, onCreate = () => {}, onJoin = () => {}, onLeave = () => {}, onClose = () => {},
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
  const nickLabel = node(nickLi, 'label', 'menu-label', 'Twój nick');
  const nick = node(nickLi, 'input', 'room-nick');
  Object.assign(nick, { type: 'text', maxLength: NICK_MAX, placeholder: 'np. hamer', id: 'room-nick', enterKeyHint: 'done' });
  nick.setAttribute('autocomplete', 'off');
  nick.setAttribute('autocapitalize', 'off');
  nick.setAttribute('spellcheck', 'false');
  nickLabel.htmlFor = 'room-nick';
  const nickRow = row(nick, nickLi);

  const createRow = button('Załóż pokój', () => { commitNick(); onCreate(); });
  const joinRow = button('Dołącz do pokoju', () => { commitNick(); onJoin(); });
  const retryRow = button('Spróbuj ponownie', () => { commitNick(); onJoin(); });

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
    'Czat: Enter albo ikona dymku pod minimapą. Dopisek &gracz=Imię na końcu linku ustawia nick zaproszonej osoby. Pad: krzyżak ↑ ↓ wybór, A wybiera, B zamyka.');
  void help;

  let open = false, focus = 0, state = { status: 'idle', room: null, link: '', nick: '', players: [] };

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
  }
  function focusRow(r) { const i = visible().indexOf(r); if (i >= 0) setFocus(i); }

  function commitNick() {
    const clean = cleanNick(nick.value);
    if (nick.value !== clean) nick.value = clean;
    if (clean !== state.nick) { state.nick = clean; onNick(clean); }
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
      const p = navigator.share({ title: 'Sesja', text: 'Wbijaj na sesję', url: state.link });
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
    createRow.li.hidden = inRoom || invited || s === 'failed' || s === 'full';
    joinRow.li.hidden = !invited;
    retryRow.li.hidden = !(s === 'failed' || s === 'full');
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
      setFocus(0);
      if (focusNick) { focusRow(nickRow); nick.focus(); }
      else {
        const first = [joinRow, retryRow, createRow, copyRow].find(shown);
        if (first) focusRow(first);
      }
    },
    close() {
      if (!open) return;
      commitNick();
      open = false;
      nick.blur();
      wrap.classList.remove('on');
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
      else r.el.click();
    },
    // Pad w otwartym panelu (input po stepInput): krzyżak ↑ ↓ wybór, A wybiera, B zamyka.
    pad(input) {
      if (!open) return;
      if (input.pressed.marker) api.navigate('up');
      if (input.pressed.recall) api.navigate('down');
      if (input.pressed.jump) api.select();
      if (input.pressed.grab) api.close();
    },
    nickValue: () => cleanNick(nick.value),
  };
  return api;
}
