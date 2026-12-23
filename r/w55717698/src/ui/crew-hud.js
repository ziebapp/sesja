// [znajdź] Strzałki do ekipy przy krawędzi ekranu: DOM. Dla graczy poza kadrem albo dalej niż 40 m mała strzałka
// z nazwą i odległością w metrach (najwyżej 4, najbliżsi pierwsi). Wybór i rozkład liczy crew-find.js; tutaj
// tylko elementy i pomiar tego, czego strzałka nie może zasłonić (przyciski dotykowe, gałka, minimapa, ikony,
// linia trików, pasek balansu). Warstwa siedzi w .mp-labels, więc znika razem z podpisami na dużej mapie
// i w odtwarzaczu ujęć; w menu i panelach chowa ją hidden z update().
import { FIND, pickArrows, layoutArrows } from './crew-find.js';
import { balanceObstacles } from './balance-bar.js';

const MEASURE_EVERY = 15;      // klatek między pomiarami układu (pasek balansu, wcięcia, sterowanie dotykowe)

function readInsets(probe) {
  if (!probe) return { top: 0, right: 0, bottom: 0, left: 0 };
  const cs = getComputedStyle(probe);
  const px = v => parseFloat(v) || 0;
  return { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
}

export function createCrewHud(parent) {
  const box = document.createElement('div');
  box.className = 'mp-arrows';
  parent.append(box);
  const pool = [];
  for (let i = 0; i < FIND.arrows; i++) {
    const el = document.createElement('div');
    el.className = 'mp-arrow';
    const tip = document.createElement('i');
    tip.className = 'mp-arrow-tip';
    const name = document.createElement('span');
    name.className = 'mp-arrow-name';
    const dist = document.createElement('span');
    dist.className = 'mp-arrow-dist';
    el.append(tip, name, dist);
    box.append(el);
    pool.push({ el, tip, name, dist, key: '', text: '', on: false });
  }
  let tick = 0, obstacles = [], inset = { top: 0, right: 0, bottom: 0, left: 0 }, key = '';
  let shown = [];

  // Przeszkody dla strzałek: te same prostokąty co dla dużego paska balansu (balance-bar.js) + sam pasek, gdy widać.
  function measure(w, h) {
    const touch = document.body.classList.contains('touch-on');
    inset = readInsets(document.querySelector('.hud-probe') || document.querySelector('.touch-probe'));
    obstacles = balanceObstacles({ w, h, inset, touch });
    if (!document.body.classList.contains('minimap-on')) obstacles = obstacles.filter(o => o.name !== 'minimap');
    // przycisk „Ławka” jest na ekranie tylko przy ławce
    if (!document.querySelector('.touch-carry.shown')) obstacles = obstacles.filter(o => o.name !== 'carry');
    // napisy u góry (najlepsza linia, komunikat) i czat pod minimapą: pas, w którym strzałka by je zasłaniała
    const bal = document.querySelector('.hud-bal.on');
    if (bal) {
      const r = bal.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) obstacles.push({ name: 'bal', x0: r.left - 12, y0: r.top - 12, x1: r.right + 12, y1: r.bottom + 12 });
    }
    for (const sel of ['.mp-feed', '.hud-message.on', '.hud-best.on', '.uj-card.on']) {
      for (const n of document.querySelectorAll(sel)) {
        const r = n.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) obstacles.push({ name: sel, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
      }
    }
  }

  function hideAll() {
    for (const s of pool) if (s.on) { s.on = false; s.el.classList.remove('on'); }
    shown = [];
  }

  return {
    // Co klatkę. players: kropki z net/remotes.js; me: { x, z }; camera: kamera three.js; hidden: menu, panel, pauza.
    update(players, me, camera, w, h, hidden = false) {
      if (hidden || !players || !players.length || !me) { if (shown.length || pool.some(s => s.on)) hideAll(); return shown; }
      const picked = pickArrows(players, me.x, me.z);
      if (!picked.length) { if (shown.length) hideAll(); return shown; }
      const k = `${w}x${h}`;
      if (tick-- <= 0 || k !== key) { tick = MEASURE_EVERY; key = k; measure(w, h); }
      const cam = { tanY: Math.tan((camera.fov || 60) * Math.PI / 360), aspect: camera.aspect || w / h };
      shown = layoutArrows(picked, { w, h, cam, obstacles, inset });
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i], a = shown[i];
        if (!a) { if (s.on) { s.on = false; s.el.classList.remove('on'); } continue; }
        if (!s.on) { s.on = true; s.el.classList.add('on'); }
        const deg = Math.round(a.angle * 180 / Math.PI / 3) * 3;
        const at = `${a.x},${a.y},${deg},${a.color}`;
        if (at !== s.key) {
          s.key = at;
          s.el.style.transform = `translate(${a.x}px,${a.y}px) translate(-50%,-50%)`;
          s.el.style.setProperty('--c', a.color);
          s.tip.style.transform = `rotate(${deg}deg)`;
        }
        if (a.text !== s.text) {
          s.text = a.text;
          s.name.textContent = a.name;                 // nazwa gracza tylko jako tekst
          s.dist.textContent = a.text.slice(a.name.length + 1);
        }
      }
      return shown;
    },
    shown: () => shown,
    hide: hideAll,
  };
}
