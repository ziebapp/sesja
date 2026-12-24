// Interfejs ujęć: pionowa etykieta „REPLAY” przy prawej krawędzi po triku, odtwarzacz (dolna belka, podpis triku i gracza),
// lista „Moje ujęcia”. Sam DOM i style; logika w src/replay/shots.js.
import { SHOTS, SHOT_NAMES } from '../replay/clock.js';

const CSS = `
.uj-card{position:absolute;left:50%;top:calc(84px + env(safe-area-inset-top));transform:translateX(-50%);display:none;align-items:center;gap:10px;max-width:calc(100vw - 28px);box-sizing:border-box;padding:6px 6px 6px 14px;border-radius:22px;background:rgba(42,33,25,.9);border:1px solid rgba(255,211,107,.55);font:600 14px/1.2 system-ui,-apple-system,sans-serif;color:#fff8ec;pointer-events:auto;z-index:3}
.uj-card.on{display:flex}
body.touch-on .uj-card{top:calc(132px + env(safe-area-inset-top))}
body.minimap-on .uj-card{top:calc(176px + env(safe-area-inset-top))}
.uj-note{top:calc(130px + env(safe-area-inset-top));cursor:pointer;border-color:rgba(255,248,236,.45);touch-action:manipulation;-webkit-tap-highlight-color:transparent}
body.touch-on .uj-note{top:calc(178px + env(safe-area-inset-top))}
body.minimap-on .uj-note{top:calc(222px + env(safe-area-inset-top))}
.uj-note.plain{cursor:default;padding-right:14px}
.uj-card-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.uj-card-text b{color:#ffd36b;font-weight:700}
.uj-tag{position:absolute;pointer-events:auto;z-index:3;right:0;top:46%;transform:translateY(-50%);display:none;min-width:44px;min-height:92px;padding:0 0 0 14px;border:0;background:none;color:#fff8ec;font:700 12px/1 system-ui,-apple-system,sans-serif;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;opacity:.8}
.uj-tag.on{display:block}
@media (max-height:500px){.uj-tag{top:112px}}
.uj-tag span{display:flex;align-items:center;justify-content:center;box-sizing:content-box;width:calc(24px + env(safe-area-inset-right));height:84px;padding-right:0;margin-left:auto;writing-mode:vertical-rl;letter-spacing:.14em;border-radius:9px 0 0 9px;background:rgba(42,33,25,.78);border:1px solid rgba(255,248,236,.35);border-right:0}
.uj-tag:hover,.uj-tag:focus-visible{opacity:1}
.uj-btn{min-height:36px;padding:6px 14px;border-radius:18px;border:1px solid rgba(255,248,236,.5);background:rgba(30,22,14,.55);color:#fff8ec;font:700 14px/1 system-ui,-apple-system,sans-serif;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;white-space:nowrap}
.uj-btn:disabled{opacity:.45;cursor:default}
.uj-btn.go{color:#2a2119;background:#ffd36b;border-color:#ffd36b}
.uj-play{position:fixed;inset:0;display:none;z-index:6;pointer-events:none;font:600 14px/1.25 system-ui,-apple-system,sans-serif;color:#fff8ec}
.uj-play.on{display:block}
.uj-top{position:absolute;left:calc(14px + env(safe-area-inset-left));top:calc(12px + env(safe-area-inset-top));padding:4px 10px;border-radius:10px;background:rgba(30,22,14,.5);font-size:13px;letter-spacing:.04em;text-transform:uppercase}
.uj-top b{color:#ffd36b}
.uj-third{position:absolute;left:calc(18px + env(safe-area-inset-left));bottom:calc(84px + env(safe-area-inset-bottom));max-width:min(70vw,520px);padding:6px 12px 7px 12px;border-left:4px solid #ffd36b;background:rgba(30,22,14,.62);text-shadow:0 1px 2px rgba(20,14,8,.6)}
.uj-third-trick{font-size:20px;font-weight:800;letter-spacing:.01em;overflow-wrap:anywhere}
.uj-third-name{margin-top:1px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85}
.uj-bar{position:absolute;left:0;right:0;bottom:0;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px calc(14px + env(safe-area-inset-right)) calc(10px + env(safe-area-inset-bottom)) calc(14px + env(safe-area-inset-left));background:linear-gradient(rgba(20,14,8,0),rgba(20,14,8,.72) 45%);pointer-events:auto}
.uj-bar .uj-btn{min-width:44px;min-height:44px}
.uj-ico{padding:6px 0;font-size:17px}
.uj-scrub-wrap{position:relative;flex:1 1 160px;min-width:120px;height:44px}
.uj-scrub{position:absolute;inset:0;width:100%;height:100%;margin:0;accent-color:#ffd36b;touch-action:none}
.uj-tick{position:absolute;top:13px;width:2px;height:18px;margin-left:-1px;border-radius:1px;background:rgba(255,248,236,.75);pointer-events:none}
.uj-status{position:absolute;left:50%;top:calc(12px + env(safe-area-inset-top));transform:translateX(-50%);display:none;align-items:center;gap:10px;max-width:calc(100vw - 28px);padding:6px 12px;border-radius:12px;background:rgba(42,33,25,.92);color:#ffd36b;font-weight:700;text-align:center;pointer-events:auto}
.uj-status.on{display:flex}
.uj-rec .uj-top::after{content:' ● REC';color:#ff6b5a}
.uj-rec .uj-bar .uj-btn:not(.uj-close),.uj-rec .uj-scrub-wrap{opacity:.4;pointer-events:none}
.uj-list{z-index:6}
.uj-list-empty,.uj-list-note{margin:6px 8px;font-size:13px;opacity:.85}
.uj-list-sub{font-weight:500;font-size:12px;opacity:.75;margin-left:8px}
body.uj-on .hud,body.uj-on .minimap,body.uj-on .touch,body.uj-on .mp-chat,body.uj-on .mp-labels,body.uj-on .uj-card,body.uj-on .uj-tag{display:none!important}
@media (max-width:560px){
.uj-third{bottom:calc(172px + env(safe-area-inset-bottom));max-width:calc(100vw - 36px)}
.uj-third-trick{font-size:17px}
.uj-scrub-wrap{flex-basis:100%;order:-1}
.uj-bar .uj-btn{flex:1 1 auto;padding:6px 8px;font-size:13px}
.uj-bar .uj-ico{flex:0 0 44px}
.uj-top{top:calc(52px + env(safe-area-inset-top))}
}
`;

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}
function button(parent, cls, text, label, fn) {
  const b = node(parent, 'button', `uj-btn ${cls}`, text);
  b.type = 'button';
  if (label) { b.setAttribute('aria-label', label); b.title = label; }
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

export const CARD_MS = 6000;
export const NOTE_MS = 8000;      // tyle widać zapowiedź ujęcia od innego gracza

export function createShotsUi(root, on, { canClip = true } = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  // --- po triku: sama etykieta REPLAY z boku, bez nazwy triku (nie zasłania jazdy); czytnik ekranu dostaje nazwę ---
  const card = node(root, 'button', 'uj-tag');
  card.type = 'button';
  node(card, 'span', null, 'REPLAY');
  card.addEventListener('click', (e) => { e.stopPropagation(); const m = cardFor; hideCard(); if (m) on.view(m); });
  let cardFor = null, cardTimer = 0;
  function showCard(m) {
    cardFor = m;
    card.title = 'Replay (V)';
    card.setAttribute('aria-label', `Replay: ${m.name}`);
    card.classList.add('on');
    clearTimeout(cardTimer);
    cardTimer = setTimeout(hideCard, CARD_MS);
  }
  function hideCard() { clearTimeout(cardTimer); card.classList.remove('on'); cardFor = null; }

  // --- zapowiedź ujęcia od innego gracza: „<nick>: <trik> — ujęcie”, dotknięcie albo V prosi o nagranie ---
  const note = node(root, 'div', 'uj-card uj-note');
  note.setAttribute('role', 'status');
  const noteText = node(note, 'span', 'uj-card-text');
  const noteBtn = button(note, 'go', 'Zobacz', 'Zobacz ujęcie (V)', () => viewNote());
  let noteFor = null, noteTimer = 0;
  function viewNote() { const n = noteFor; if (n) on.note(n); }
  note.addEventListener('click', () => viewNote());
  function showNote(n) {
    noteFor = n;
    noteText.textContent = '';
    node(noteText, 'b', null, `${n.nick}: `);
    noteText.append(`${n.line} — ujęcie`);
    noteBtn.style.display = '';
    note.classList.remove('plain');
    note.classList.add('on');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(hideNote, NOTE_MS);
  }
  // sam tekst (pobieranie, błąd): bez przycisku; ms = 0 zostaje do następnej zmiany
  function setNoteText(text, ms = 0) {
    noteFor = null;
    noteText.textContent = text;
    noteBtn.style.display = 'none';
    note.classList.add('on', 'plain');
    clearTimeout(noteTimer);
    if (ms) noteTimer = setTimeout(hideNote, ms);
  }
  function hideNote() { clearTimeout(noteTimer); note.classList.remove('on'); noteFor = null; }

  // --- odtwarzacz ---
  const play = node(root, 'div', 'uj-play');
  play.setAttribute('role', 'dialog');
  play.setAttribute('aria-label', 'Ujęcia');
  const top = node(play, 'div', 'uj-top');
  const status = node(play, 'div', 'uj-status');
  const statusText = node(status, 'span');
  const statusBtn = button(status, 'go', 'Udostępnij', null, () => { const fn = statusFn; setStatus(''); if (fn) fn(); });
  let statusFn = null, statusTimer = 0;
  const third = node(play, 'div', 'uj-third');
  const thirdTrick = node(third, 'div', 'uj-third-trick');
  const thirdName = node(third, 'div', 'uj-third-name');
  const bar = node(play, 'div', 'uj-bar');
  button(bar, 'uj-ico', '⏮', 'Poprzednie ujęcie (←)', () => on.prev());
  const toggle = button(bar, 'uj-ico', '⏸', 'Odtwarzaj / pauza (spacja)', () => on.toggle());
  button(bar, 'uj-ico', '⏭', 'Następne ujęcie (→)', () => on.next());
  const scrubWrap = node(bar, 'div', 'uj-scrub-wrap');
  const ticks = [node(scrubWrap, 'i', 'uj-tick'), node(scrubWrap, 'i', 'uj-tick')];   // cięcia między ujęciami
  const scrub = node(scrubWrap, 'input', 'uj-scrub');
  Object.assign(scrub, { type: 'range', min: 0, max: 1000, step: 1, value: 0 });
  scrub.setAttribute('aria-label', 'Przewijanie');
  scrub.addEventListener('input', () => on.seek(Number(scrub.value) / 1000));
  const stills = button(bar, '', 'Zapisz zdjęcia', null, () => on.stills());
  const clip = button(bar, '', 'Zapisz klip', null, () => on.clip());
  if (!canClip) clip.style.display = 'none';
  button(bar, 'uj-close go', 'Zamknij', 'Zamknij (Esc)', () => on.close());
  let shown = { shot: -1, playing: null };

  function setStatus(text, { ms = 0, action = null, label = 'Udostępnij' } = {}) {
    clearTimeout(statusTimer);
    statusText.textContent = text || '';
    statusFn = action;
    statusBtn.textContent = label;
    statusBtn.style.display = action ? '' : 'none';
    status.classList.toggle('on', !!text);
    if (text && ms) statusTimer = setTimeout(() => setStatus(''), ms);
  }

  function showPlayer(m, { marks = [1 / 3, 2 / 3] } = {}) {
    hideCard();
    hideNote();
    hideList();
    thirdTrick.textContent = m.name;
    thirdName.textContent = m.player || '';
    thirdName.style.display = m.player ? '' : 'none';
    ticks.forEach((t, i) => { t.style.left = `calc(8px + (100% - 16px) * ${marks[i].toFixed(4)})`; });
    shown = { shot: -1, playing: null };
    setStatus(canClip ? '' : 'Ta przeglądarka nie nagrywa klipów — zostają zdjęcia', { ms: 4000 });
    play.classList.add('on');
    document.body.classList.add('uj-on');
  }
  function hidePlayer() {
    play.classList.remove('on', 'uj-rec');
    document.body.classList.remove('uj-on');
    setStatus('');
  }
  // Raz na klatkę: numer ujęcia, przycisk pauzy, pasek (gdy gracz go nie trzyma).
  function update(ph) {
    if (ph.shot !== shown.shot) {
      shown.shot = ph.shot;
      top.textContent = '';
      node(top, 'b', null, `${ph.shot + 1}/${SHOTS.length}`);
      top.append(` ${SHOT_NAMES[SHOTS[ph.shot]]}`);
    }
    if (ph.playing !== shown.playing) { shown.playing = ph.playing; toggle.textContent = ph.playing ? '⏸' : '▶'; }
    if (document.activeElement !== scrub || ph.playing) scrub.value = String(Math.round(ph.position() * 1000));
  }
  function setBusy(busy, rec = false) {
    stills.disabled = busy; clip.disabled = busy;
    play.classList.toggle('uj-rec', rec);
  }

  // --- lista „Moje ujęcia” (wygląd menu pauzy) ---
  const list = node(root, 'div', 'menu uj-list');
  list.setAttribute('role', 'dialog');
  list.setAttribute('aria-label', 'Moje ujęcia');
  const panel = node(list, 'div', 'menu-panel');
  node(panel, 'h2', 'menu-title', 'Moje ujęcia');
  const items = node(panel, 'ul', 'menu-items');
  node(panel, 'p', 'uj-list-note', 'Ostatnie 10 ujęć tej sesji. Są tylko w pamięci gry: po zamknięciu karty znikają, więc zapisz zdjęcia albo klip. Nic nie jest nigdzie wysyłane.');
  let listOpen = false, focus = 0, rows = [];
  function showList(moments, now) {
    hideCard();
    items.textContent = '';
    rows = [];
    const add = (label, sub, fn) => {
      const li = node(items, 'li', 'menu-item');
      const b = node(li, 'button', 'menu-action', label);
      b.type = 'button';
      if (sub) node(b, 'span', 'uj-list-sub', sub);
      b.addEventListener('click', fn);
      li.addEventListener('pointerenter', () => setFocus(rows.findIndex(r => r.li === li)));
      rows.push({ li, fn });
    };
    if (!moments.length) node(items, 'li', 'uj-list-empty', 'Jeszcze nic. Zeskocz z trikiem ze schodów, zrób coś na spocie albo weź ostatnie 6 sekund.');
    for (const m of moments.slice().reverse()) {
      const ago = Math.max(0, Math.round((now - m.at) / 1000));
      const when = ago < 60 ? `${ago} s temu` : `${Math.round(ago / 60)} min temu`;
      add(m.name, `${m.kind === 'manual' ? 'na życzenie' : 'po triku'} · ${when}`, () => on.view(m));
    }
    add('Ujęcie z ostatnich 6 sekund', 'klawisz C', () => on.manual(true));
    add('Wróć', null, () => on.listClose());
    list.classList.add('on');
    listOpen = true;
    setFocus(0);
  }
  function setFocus(i) {
    if (i < 0 || i >= rows.length) return;
    rows[focus]?.li.classList.remove('focus');
    focus = i;
    rows[focus].li.classList.add('focus');
  }
  function hideList() { list.classList.remove('on'); listOpen = false; }

  return {
    showCard, hideCard, cardMoment: () => cardFor,
    showNote, hideNote, setNoteText, noteShown: () => noteFor,
    showPlayer, hidePlayer, update, setStatus, setBusy,
    showList, hideList, listOpen: () => listOpen,
    listNavigate(d) { if (listOpen && rows.length) setFocus((focus + d + rows.length) % rows.length); },
    listSelect() { if (listOpen && rows[focus]) rows[focus].fn(); },
    scrubbing: () => document.activeElement === scrub,
  };
}
