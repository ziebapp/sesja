// Mały czat i lista zdarzeń gry wspólnej (pod minimapą): jednowierszowe pole (Enter na klawiaturze, ikona
// na dotyku) i wiersze znikające po kilku sekundach. Pisanie nie steruje grą: klawisze z pola nie idą dalej.
// Tekst od graczy trafia do strony wyłącznie przez textContent.
import { CHAT_MAX } from '../net/protocol.js';

export const FEED_MS = 8000;       // tyle widać wiadomość czatu
export const FEED_LINES = 5;

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}

export function createChat(root, { onSend = () => {}, canOpen = () => true } = {}) {
  const box = node(root, 'div', 'mp-chat');
  const btn = node(box, 'button', 'mp-chat-btn');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Czat');
  btn.title = 'Czat (Enter)';
  node(btn, 'span', 'mp-chat-ico');
  const form = node(box, 'form', 'mp-chat-form');
  const input = node(form, 'input', 'mp-chat-input');
  Object.assign(input, { type: 'text', maxLength: CHAT_MAX, placeholder: 'Napisz i wyślij Enterem', enterKeyHint: 'send' });
  input.setAttribute('aria-label', 'Wiadomość');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'sentences');
  const feed = node(box, 'ul', 'mp-feed');
  feed.setAttribute('aria-live', 'polite');
  let typing = false;

  const api = {
    open() {
      if (typing || !canOpen()) return false;
      typing = true;
      box.classList.add('typing');
      input.value = '';
      input.focus();
      return true;
    },
    close() {
      if (!typing) return;
      typing = false;
      box.classList.remove('typing');
      input.value = '';
      input.blur();
    },
    isTyping: () => typing,
    // w pokoju: widać ikonę czatu (na dotyku)
    setActive(on) { box.classList.toggle('on', !!on); if (!on) api.close(); },
    // wiersz: „nick: tekst” (nick w kolorze gracza) albo sam tekst (zdarzenie)
    push(text, { nick = '', color = '', ms = FEED_MS } = {}) {
      const li = node(feed, 'li', nick ? 'mp-line' : 'mp-line mp-note');
      if (nick) {
        const who = node(li, 'b', null, nick);
        if (color) who.style.color = color;
        node(li, 'span', null, `: ${text}`);
      } else li.textContent = text;
      while (feed.children.length > FEED_LINES) feed.firstChild.remove();
      setTimeout(() => li.classList.add('out'), Math.max(0, ms - 400));
      setTimeout(() => li.remove(), ms);
      return li;
    },
    lines: () => [...feed.children].map(li => li.textContent),
  };

  function submit() {
    const text = input.value;
    api.close();
    if (text.trim()) onSend(text);
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();                               // gra nie widzi klawiszy pisanych w polu
    if (e.isComposing) return;
    if (e.code === 'Escape') { e.preventDefault(); api.close(); }
    else if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); submit(); }
  });
  input.addEventListener('keyup', e => e.stopPropagation());
  input.addEventListener('blur', () => { if (typing) setTimeout(() => { if (document.activeElement !== input) api.close(); }, 0); });
  btn.addEventListener('click', () => { if (typing) api.close(); else api.open(); });
  // dotknięcie ikony albo pola nie zaczyna gałki sterowania
  for (const el of [btn, form]) el.addEventListener('pointerdown', e => e.stopPropagation());
  return api;
}
