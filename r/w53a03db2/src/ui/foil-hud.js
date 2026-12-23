// HUD pump foila (DOM, pointer-events: none): pierścień rytmu pulsujący w idealnym okresie i błyskający
// zielono / żółto / czerwono po każdym stuknięciu, wskaźnik przechyłu i wysokości, licznik „Foil ×N m”,
// podpowiedź sterowania oraz jednorazowa karta zgody na czujnik ruchu („Balans telefonem — Włącz”).
// Styl wstrzykiwany stąd (bez zmian w styles.css). Funkcje ringScale / heightMark / rollWarn są czyste.
import { FOIL } from '../vehicles/foil.js';

// Skala rosnącego krążka 0..1: 1 dokładnie w chwili idealnego stuknięcia (wiek = period).
export function ringScale(pumpAge, period = FOIL.pump.period) {
  if (!(pumpAge >= 0) || !Number.isFinite(pumpAge)) return 1;
  return Math.max(0, Math.min(1, pumpAge / period));
}
// Czy to dobry moment na stuknięcie (okno pełnej jakości).
export function ringReady(pumpAge, F = FOIL) {
  return !Number.isFinite(pumpAge) || pumpAge >= F.pump.period - F.pump.tol;
}
// Położenie znacznika wysokości 0..1 (0 = woda, 1 = breachH) i pasmo bezpieczne.
export function heightMark(h, F = FOIL) {
  const top = F.breachH, c = v => Math.max(0, Math.min(1, v / top));
  return { pos: c(h), lo: c(F.hMin), hi: c(F.hMax), warn: h < F.hMin || h > F.hMax };
}
export function rollWarn(roll, F = FOIL) { return Math.abs(roll) > 0.7 * F.roll.max; }
export const foilCounter = dist => `Foil ×${Math.max(0, Math.round(dist))} m`;

const CSS = `
.foil-hud{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .25s;font:600 15px/1.25 system-ui,-apple-system,sans-serif;color:#fff8ec;text-shadow:0 1px 2px rgba(20,14,8,.55)}
.foil-hud.on{opacity:1}
.foil-count{position:absolute;left:50%;top:calc(22% + env(safe-area-inset-top));transform:translateX(-50%);font-size:22px;font-variant-numeric:tabular-nums;white-space:nowrap}
.foil-hint{position:absolute;left:50%;top:calc(22% + 34px + env(safe-area-inset-top));transform:translateX(-50%);font-size:13px;font-weight:500;padding:4px 10px;border-radius:12px;background:rgba(30,22,14,.32);white-space:nowrap;opacity:0;transition:opacity .3s}
.foil-hint.on{opacity:1}
.foil-ring{position:absolute;right:calc(26px + env(safe-area-inset-right));top:40%;width:84px;height:84px;margin-top:-42px;border-radius:50%;box-sizing:border-box;border:3px solid rgba(255,248,236,.8);background:rgba(30,22,14,.18)}
.foil-ring i{position:absolute;inset:3px;border-radius:50%;background:rgba(255,248,236,.34);transform:scale(0);will-change:transform}
.foil-ring.ready{border-color:#fff8ec;box-shadow:0 0 0 4px rgba(255,248,236,.22)}
.foil-ring.ready i{background:rgba(255,248,236,.6)}
.foil-ring b{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:6px;font-size:12px;font-weight:600;letter-spacing:.04em;white-space:nowrap}
.foil-ring.good{border-color:#6fe08a;background:rgba(111,224,138,.5)}
.foil-ring.ok{border-color:#ffd36b;background:rgba(255,211,107,.5)}
.foil-ring.bad{border-color:#ff7a66;background:rgba(255,122,102,.55)}
.foil-bal{position:absolute;left:calc(22px + env(safe-area-inset-left));top:40%;width:74px;height:74px;margin-top:-37px}
.foil-roll{position:absolute;left:0;top:0;width:74px;height:74px;border-radius:50%;box-sizing:border-box;border:2px solid rgba(255,248,236,.45);background:rgba(30,22,14,.18)}
.foil-roll:before,.foil-roll:after{content:"";position:absolute;left:50%;top:50%;width:70px;height:2px;margin:-1px 0 0 -35px;background:rgba(255,122,102,.75);transform:rotate(32deg)}
.foil-roll:after{transform:rotate(-32deg)}
.foil-roll i{position:absolute;left:50%;top:50%;width:58px;height:4px;margin:-2px 0 0 -29px;border-radius:2px;background:#fff8ec;will-change:transform}
.foil-roll.warn i{background:#ff7a66}
.foil-h{position:absolute;left:86px;top:3px;width:8px;height:68px;border-radius:4px;background:rgba(30,22,14,.32);border:1px solid rgba(255,248,236,.45)}
.foil-h u{position:absolute;left:0;right:0;background:rgba(111,224,138,.55);border-radius:3px}
.foil-h i{position:absolute;left:-4px;width:16px;height:4px;margin-bottom:-2px;border-radius:2px;background:#fff8ec}
.foil-h.warn i{background:#ff7a66}
.foil-card{position:absolute;left:50%;top:calc(30% + env(safe-area-inset-top));transform:translateX(-50%);width:min(300px,84vw);box-sizing:border-box;padding:16px 16px 14px;border-radius:16px;background:rgba(30,22,14,.86);border:1px solid rgba(255,248,236,.25);text-align:center;text-shadow:none;display:none;pointer-events:auto;color:#fff8ec;font:500 14px/1.35 system-ui,-apple-system,sans-serif}
.foil-card.on{display:block}
.foil-card h3{margin:0 0 6px;font:700 18px/1.2 system-ui,-apple-system,sans-serif;color:#fff8ec}
.foil-card p{margin:0 0 12px;font-weight:500;font-size:14px;opacity:.85}
.foil-card button{font:700 16px/1 system-ui,-apple-system,sans-serif;border-radius:12px;padding:12px 18px;margin:0 4px;border:0;color:#1b1a18;background:#ffd36b;touch-action:manipulation}
.foil-card button.no{background:transparent;color:#fff8ec;font-weight:500;border:1px solid rgba(255,248,236,.4)}
@media (max-height:480px){.foil-count{top:calc(12% + env(safe-area-inset-top))}.foil-hint{top:calc(12% + 32px + env(safe-area-inset-top))}.foil-card{top:calc(10% + env(safe-area-inset-top))}.foil-ring{top:calc(66px + env(safe-area-inset-top));margin-top:0;width:64px;height:64px}.foil-ring b{display:none}.foil-bal{left:calc(150px + env(safe-area-inset-left));top:calc(20px + env(safe-area-inset-top));margin-top:0}}
`;

function el(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  parent.append(n);
  return n;
}

export function createFoilHud(root) {
  const style = el(document.head, 'style');
  style.textContent = CSS;
  const box = el(root, 'div', 'foil-hud');
  box.setAttribute('aria-hidden', 'true');
  const count = el(box, 'div', 'foil-count');
  const hint = el(box, 'div', 'foil-hint');
  const ring = el(box, 'div', 'foil-ring');
  const disc = el(ring, 'i');
  el(ring, 'b', '', 'POMPUJ');
  const bal = el(box, 'div', 'foil-bal');
  const roll = el(bal, 'div', 'foil-roll');
  const bar = el(roll, 'i');
  const hBox = el(bal, 'div', 'foil-h');
  const band = el(hBox, 'u');
  const hMark = el(hBox, 'i');
  const hm0 = heightMark(0);
  band.style.bottom = `${hm0.lo * 100}%`; band.style.top = `${(1 - hm0.hi) * 100}%`;
  const card = el(root, 'div', 'foil-card');
  card.setAttribute('role', 'dialog');
  const cardTitle = el(card, 'h3'), cardText = el(card, 'p');
  const yes = el(card, 'button', 'yes'), no = el(card, 'button', 'no');
  yes.type = 'button'; no.type = 'button';
  let onYes = null, onNo = null, flashTimer = 0, hintTimer = 0, last = '';
  yes.addEventListener('click', () => { const fn = onYes; api.hideCard(); if (fn) fn(); });
  no.addEventListener('click', () => { const fn = onNo; api.hideCard(); if (fn) fn(); });

  const api = {
    box, card,
    show(on) { box.classList.toggle('on', !!on); if (!on) api.setHint(null); },
    // co klatkę w trybie foil
    update({ pumpAge, roll: r, h, dist }) {
      const key = `${ringScale(pumpAge).toFixed(2)}|${(r * 57.3).toFixed(0)}|${(h * 50).toFixed(0)}|${Math.round(dist)}`;
      if (key === last) return;
      last = key;
      disc.style.transform = `scale(${ringScale(pumpAge).toFixed(3)})`;
      ring.classList.toggle('ready', ringReady(pumpAge));
      bar.style.transform = `rotate(${(r * 180 / Math.PI).toFixed(1)}deg)`;
      roll.classList.toggle('warn', rollWarn(r));
      const hm = heightMark(h);
      hMark.style.bottom = `${(hm.pos * 100).toFixed(1)}%`;
      hBox.classList.toggle('warn', hm.warn);
      const text = foilCounter(dist);
      if (count.textContent !== text) count.textContent = text;
    },
    // błysk oceny stuknięcia: 'good' | 'ok' | 'bad'
    flash(grade) {
      ring.classList.remove('good', 'ok', 'bad');
      void ring.offsetWidth;
      ring.classList.add(grade);
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => ring.classList.remove('good', 'ok', 'bad'), 180);
    },
    setHint(text, ms = 0) {
      clearTimeout(hintTimer);
      const on = typeof text === 'string' && text.length > 0;
      if (on) hint.textContent = text;
      hint.classList.toggle('on', on);
      if (on && ms) hintTimer = setTimeout(() => hint.classList.remove('on'), ms);
    },
    showCard({ title, text, yesText, noText }, yesFn, noFn) {
      cardTitle.textContent = title; cardText.textContent = text; yes.textContent = yesText; no.textContent = noText;
      onYes = yesFn; onNo = noFn;
      card.classList.add('on');
    },
    hideCard() { card.classList.remove('on'); onYes = null; onNo = null; },
    cardOpen: () => card.classList.contains('on'),
  };
  return api;
}
