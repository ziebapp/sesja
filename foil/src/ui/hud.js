// HUD: linia kombo u dołu na środku, napis najlepszej linii, ikona znacznika,
// krótkie komunikaty, wskaźnik balansu i podpis OSM. Słucha zdarzeń kombo i trików przez bus.

const BEST_TEXT = 'Najlepsza linia sesji';
const LINE_HOLD = 1500;      // ms widoczności zakończonej linii
const TRICK_HOLD = 900;      // ms nazwy triku nad linią
const BEST_HOLD = 2200;
const MESSAGE_HOLD = 2000;
const BAL_WARN = 0.65;       // |bal| powyżej: znacznik w kolorze ostrzegawczym
const BAL_ZONE = 0.30;       // szerokość środkowej (bezpiecznej) strefy paska, ułamek długości

// Stan wskaźnika balansu (bez DOM): manual → pionowy, grind → poziomy, inne tryby → null (ukryty).
// pos 0..1 wzdłuż paska (0,5 = środek): w poziomym od lewej (bal > 0 w prawo), w pionowym od góry.
export function balanceMeter(mode, bal) {
  if (mode !== 'manual' && mode !== 'grind') return null;
  const b = Number.isFinite(bal) ? Math.max(-1, Math.min(1, bal)) : 0;
  return { vertical: mode === 'manual', pos: 0.5 + b / 2, warn: Math.abs(b) > BAL_WARN };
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

export function createHud(root, bus) {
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
    showMessage(text) { show(message, text, MESSAGE_HOLD); },
    // stała podpowiedź (np. „E: przenieś ławkę”); null chowa
    showHint(text) {
      const on = typeof text === 'string' && text.length > 0;
      if (on && hint.textContent !== text) hint.textContent = text;
      hint.classList.toggle('on', on);
    },
    // wskaźnik balansu, wołany co klatkę z trybem i rider.bal; poza manualem i grindem ukryty
    // view: widok kamery — pasek idzie za riderem na ekranie (bez niego zostaje w miejscu z CSS)
    setBalance(mode, value, view) {
      const m = balanceMeter(mode, value);
      const a = m && view ? balanceAnchor(view, window.innerWidth, window.innerHeight) : null;
      if (a) {
        const at = `${a.top},${a.mid},${a.x}`;
        if (at !== balAt) {
          balAt = at;
          bal.style.setProperty('--bal-top', `${a.top}px`);
          bal.style.setProperty('--bal-mid', `${a.mid}px`);
          bal.style.setProperty('--bal-x', `${a.x}px`);
        }
      }
      const key = m ? `${m.vertical ? 'v' : 'h'}${m.warn ? 'w' : ''}${m.pos.toFixed(3)}` : '';
      if (key === balKey) return;
      balKey = key;
      bal.classList.toggle('on', !!m);
      if (!m) return;
      bal.classList.toggle('v', m.vertical);
      bal.classList.toggle('h', !m.vertical);
      bal.classList.toggle('warn', m.warn);
      const pct = `${(m.pos * 100).toFixed(1)}%`;
      mark.style.top = m.vertical ? pct : '';
      mark.style.left = m.vertical ? '' : pct;
    },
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
