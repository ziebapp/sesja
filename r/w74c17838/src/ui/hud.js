// HUD: linia kombo u dołu na środku, napis najlepszej linii, ikona znacznika,
// krótkie komunikaty, wskaźnik balansu (mały przy riderze albo duży pas przez ekran) i podpis OSM.
// Słucha zdarzeń kombo i trików przez bus.
import { BIG, computeBalanceBars } from './balance-bar.js';

const BEST_TEXT = 'Najlepsza linia sesji';
const LINE_HOLD = 1500;      // ms widoczności zakończonej linii
const TRICK_HOLD = 900;      // ms nazwy triku nad linią
const BEST_HOLD = 2200;
const MESSAGE_HOLD = 2000;
const BAL_WARN = 0.65;       // |bal| powyżej: znacznik w kolorze ostrzegawczym
const BAL_ZONE = 0.35;       // szerokość środkowej (bezpiecznej) strefy paska, ułamek długości (= balance.safe w params.js)

// Stan wskaźnika balansu (bez DOM): manual → pionowy, grind → poziomy, inne tryby → null (ukryty).
// pos 0..1 wzdłuż paska (0,5 = środek): w poziomym od lewej (bal > 0 w prawo), w pionowym od góry.
// axis: oś balansu grinda z fizyki (rider.balAxis): 'fore' (slajd, przód–tył) rysuje się pionowo jak manual.
export function balanceMeter(mode, bal, axis = 'side') {
  if (mode !== 'manual' && mode !== 'grind') return null;
  const b = Number.isFinite(bal) ? Math.max(-1, Math.min(1, bal)) : 0;
  const vertical = mode === 'manual' || axis === 'fore';
  // pionowy pas liczy od góry: w slajdzie przechył w przód (bal > 0) idzie w górę paska
  const pos = mode === 'grind' && vertical ? 0.5 - b / 2 : 0.5 + b / 2;
  return { vertical, pos, warn: Math.abs(b) > BAL_WARN };
}

// Który wskaźnik pokazać: variant z ustawień ('small' | 'big' | 'off'), bars = computeBalanceBars(...) albo null.
// Wynik: null (nic), { big: false, ...meter } albo { big: true, box, ...meter }; duży bez miejsca na ekranie → mały.
// Położenie znacznika (pos) i ostrzeżenie (warn) są w obu wskaźnikach te same.
export function balanceView(variant, mode, bal, bars, axis = 'side') {
  if (variant === 'off') return null;
  const m = balanceMeter(mode, bal, axis);
  if (!m) return null;
  const box = variant === 'big' && bars ? (m.vertical ? bars.v : bars.h) : null;
  return box ? { ...m, big: true, box } : { ...m, big: false };
}

function readInsets(probe) {
  const cs = getComputedStyle(probe);
  const px = v => parseFloat(v) || 0;
  return { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
}

function el(parent, cls, text = '') {
  const node = document.createElement('div');
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}

// Miejsce wskaźnika balansu względem ridera na ekranie w × h (px). view: widok kamery (camera.js) z wysokością
// ekranu głowy i stóp (0..1) i skalą (połowy wysokości ekranu na 1 m przy riderze). Poziomy pasek (grind) stoi
// tuż nad głową, pionowy (manual) obok sylwetki na wysokości tułowia — w każdej kamerze i proporcji ekranu.
export const BAL_PLACE = { above: 34, beside: 0.55, pad: 30, minX: 70, edge: 24 };
export function balanceAnchor(view, w, h) {
  if (!view || !(w > 0) || !(h > 0) || !Number.isFinite(view.head) || !Number.isFinite(view.feet)) return null;
  const head = Math.max(0, Math.min(1, view.head)), feet = Math.max(head, Math.min(1, view.feet));
  const half = (Number.isFinite(view.scale) ? view.scale : 0.3) * h / 2 * BAL_PLACE.beside;
  return {
    top: Math.round(head * h - BAL_PLACE.above),
    mid: Math.round((head * 0.6 + feet * 0.4) * h),
    x: Math.round(Math.max(BAL_PLACE.minX, Math.min(w / 2 - BAL_PLACE.edge, half + BAL_PLACE.pad))),
  };
}

export function createHud(root, bus, { balanceBar = 'small' } = {}) {
  const hud = el(root, 'hud');
  const message = el(hud, 'hud-message');
  const trick = el(hud, 'hud-trick');
  const best = el(hud, 'hud-best');
  const line = el(hud, 'hud-line');
  const hint = el(hud, 'hud-hint');
  const marker = el(hud, 'hud-marker');
  marker.title = 'Znacznik sesji (T ustawia, R wraca)';
  marker.setAttribute('aria-label', 'Znacznik sesji');
  el(hud, 'hud-credit', '© autorzy OpenStreetMap');
  const bal = el(hud, 'hud-bal');
  bal.setAttribute('aria-hidden', 'true');
  const zone = el(bal, 'hud-bal-zone');
  zone.style.setProperty('--zone', `${BAL_ZONE * 100}%`);
  const mark = el(bal, 'hud-bal-mark');
  let balKey = '', balAt = '';
  // duży pasek: przezroczysty tor (strefy ryzyka na końcach, kreska środka) i nieprzezroczysty znacznik
  const big = el(hud, 'hud-big');
  big.setAttribute('aria-hidden', 'true');
  big.style.setProperty('--danger', `${(1 - BAL_WARN) * 50}%`);
  big.style.setProperty('--over', `${BIG.over}px`);
  big.style.setProperty('--mark', `${BIG.mark}px`);
  const track = el(big, 'hud-big-track');
  el(track, 'hud-big-danger a');
  el(track, 'hud-big-danger b');
  el(track, 'hud-big-tick');
  const bigMark = el(big, 'hud-big-mark');
  const probe = el(hud, 'hud-probe');
  let variant = balanceBar, bars = null, barsKey = '';
  const setVariant = (v) => {
    variant = v;
    balKey = '?';
    document.body.classList.toggle('bal-big', v === 'big');
  };
  setVariant(balanceBar);
  // układ dużego paska: liczony od nowa, gdy zmieni się rozmiar okna albo pojawi się sterowanie dotykowe
  function bigBars() {
    const touch = document.body.classList.contains('touch-on');
    const key = `${innerWidth}x${innerHeight}${touch ? 't' : ''}`;
    if (key !== barsKey) {
      barsKey = key;
      bars = computeBalanceBars({ w: innerWidth, h: innerHeight, inset: readInsets(probe), touch });
    }
    return bars;
  }
  if (typeof addEventListener === 'function') addEventListener('resize', () => { barsKey = ''; balKey = '?'; });

  const timers = new Map();
  function show(node, text, ms, cls = 'on') {
    if (text !== undefined) node.textContent = text;
    node.classList.add(cls);
    clearTimeout(timers.get(node));
    if (ms) timers.set(node, setTimeout(() => node.classList.remove(cls), ms));
  }

  const api = {
    setLine(text, count) {
      line.dataset.count = String(count || 0);
      line.classList.remove('ended', 'bailed');
      show(line, count > 1 ? `${text}  ×${count}` : text, 0);
    },
    flashBest(text) {
      show(best, text ? `${BEST_TEXT}: ${text}` : BEST_TEXT, BEST_HOLD);
    },
    showMarker(set) { marker.classList.toggle('on', !!set); },
    showMessage(text, ms = MESSAGE_HOLD) { show(message, text, ms); },   // ms: dłuższy komunikat (podpowiedź rampy)
    // stała podpowiedź (np. „E: przenieś ławkę”); null chowa
    showHint(text) {
      const on = typeof text === 'string' && text.length > 0;
      if (on && hint.textContent !== text) hint.textContent = text;
      hint.classList.toggle('on', on);
    },
    // wskaźnik balansu, wołany co klatkę z trybem i rider.bal; poza manualem i grindem ukryty
    // view: widok kamery — mały pasek idzie za riderem na ekranie (bez niego zostaje w miejscu z CSS)
    // axis: oś balansu grinda z fizyki (rider.balAxis)
    // screen: pole płótna { w, h } w px CSS (scena) — rzut ridera liczy się w nim, nie w oknie
    setBalance(mode, value, view, screen, axis = 'side') {
      const m = balanceView(variant, mode, value, variant === 'big' && (mode === 'manual' || mode === 'grind') ? bigBars() : null, axis);
      const a = m && !m.big && view ? balanceAnchor(view, screen ? screen.w : window.innerWidth, screen ? screen.h : window.innerHeight) : null;
      if (a) {
        const at = `${a.top},${a.mid},${a.x}`;
        if (at !== balAt) {
          balAt = at;
          bal.style.setProperty('--bal-top', `${a.top}px`);
          bal.style.setProperty('--bal-mid', `${a.mid}px`);
          bal.style.setProperty('--bal-x', `${a.x}px`);
        }
      }
      const key = m ? `${m.big ? `B${barsKey}` : 'S'}${m.vertical ? 'v' : 'h'}${m.warn ? 'w' : ''}${m.pos.toFixed(3)}` : '';
      if (key === balKey) return;
      balKey = key;
      const small = !!m && !m.big, large = !!m && m.big;
      bal.classList.toggle('on', small);
      big.classList.toggle('on', large);
      if (!m) return;
      const node = large ? big : bal, knob = large ? bigMark : mark;
      node.classList.toggle('v', m.vertical);
      node.classList.toggle('h', !m.vertical);
      node.classList.toggle('warn', m.warn);
      if (large) {
        const b = m.box;
        big.style.left = `${b.x}px`; big.style.top = `${b.y}px`; big.style.width = `${b.w}px`; big.style.height = `${b.h}px`;
      }
      const pct = `${(m.pos * 100).toFixed(1)}%`;
      knob.style.top = m.vertical ? pct : '';
      knob.style.left = m.vertical ? '' : pct;
    },
    // ustawienie „Pasek balansu”: 'small' | 'big' | 'off'
    setBalanceBar(v) { setVariant(v); },
  };

  if (bus) {
    bus.on('lineUpdate', e => api.setLine(e.text, e.count));
    bus.on('lineEnd', (e) => {
      line.classList.add(e.reason === 'bail' ? 'bailed' : 'ended');
      show(line, undefined, LINE_HOLD);
      if (e.isBest) api.flashBest();
    });
    bus.on('trickDone', e => show(trick, e.name, TRICK_HOLD));
  }
  return api;
}
