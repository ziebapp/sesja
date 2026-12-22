// Sterowanie dotykowe: DOM gałki i przycisków, zdarzenia wskaźnika → mapper z input/touch.js.
// Pojawia się po pierwszym dotknięciu (pointerdown typu touch), znika, gdy sterowanie przejmie
// klawiatura albo pad (update() co klatkę). Pozycje liczy computeTouchLayout z wcięciami ekranu.
import { createTouchMapper, computeTouchLayout } from '../input/touch.js';

const LABELS = {
  jump: ['Skok', 'Skok'], flip: ['Flip', 'Flip'], grab: ['Grab', 'Grab'], grind: ['Grind', 'Grind'],
  marker: ['⚑', 'Postaw znacznik'], recall: ['↺', 'Wróć do znacznika'],
  music: ['♪', 'Muzyka'], menu: ['≡', 'Menu'],
  carry: ['Ławka', 'Przenieś ławkę'],
};

function div(parent, cls, text = '') {
  const n = document.createElement('div');
  n.className = cls;
  n.textContent = text;
  parent.append(n);
  return n;
}

function readInsets(probe) {
  const cs = getComputedStyle(probe);
  const px = v => parseFloat(v) || 0;
  return { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
}

export function mountTouchControls(root, raw, sources) {
  const box = div(root, 'touch');
  const probe = div(box, 'touch-probe');
  const base = div(box, 'touch-stick');
  const knob = div(base, 'touch-knob');
  const els = {};
  for (const [name, [text, label]] of Object.entries(LABELS)) {
    const b = div(box, `touch-btn touch-${name}`, text);
    b.setAttribute('aria-label', label);
    b.setAttribute('role', 'button');
    els[name] = b;
  }

  const current = computeTouchLayout({ w: innerWidth, h: innerHeight });
  const mapper = createTouchMapper(current);
  const active = () => !sources || sources.isActive('touch');
  let visible = false;
  let carryOn = false;

  const place = (node, c) => {
    node.style.left = `${c.cx - c.r}px`; node.style.top = `${c.cy - c.r}px`;
    node.style.width = node.style.height = `${c.r * 2}px`;
  };

  function layout() {
    const next = computeTouchLayout({ w: innerWidth, h: innerHeight, inset: readInsets(probe) });
    Object.assign(current, next);              // mapper czyta ten sam obiekt
    for (const [name, el] of Object.entries(els)) place(el, current.buttons[name]);
    draw();
    return current;
  }

  function draw() {
    const v = mapper.view();
    const s = v.stick || { ox: current.stick.cx, oy: current.stick.cy, ax: 0, ay: 0 };
    place(base, { cx: s.ox, cy: s.oy, r: current.stick.r });
    base.classList.toggle('held', !!v.stick);
    knob.style.transform = `translate(${s.ax * current.stick.r}px, ${-s.ay * current.stick.r}px)`;
    for (const [name, el] of Object.entries(els)) el.classList.toggle('held', v.held.has(name));
  }

  function flush() {
    if (active()) mapper.apply(raw);
    draw();
  }

  function setVisible(on) {
    if (visible === on) return;
    visible = on;
    box.classList.toggle('on', on);
    document.body.classList.toggle('touch-on', on);
    if (!on) mapper.cancelAll();
  }

  const inMenu = e => e.target && e.target.closest && e.target.closest('.menu,.minimap');   // minimapa: dotknięcie otwiera mapę, nie gałkę

  function onDown(e) {
    if (e.pointerType !== 'touch' || inMenu(e)) return;
    if (sources) sources.activate('touch');
    setVisible(true);
    mapper.down(e.pointerId, e.clientX, e.clientY);
    flush();
  }
  function onMove(e) {
    if (e.pointerType !== 'touch') return;
    mapper.move(e.pointerId, e.clientX, e.clientY);
    flush();
  }
  function onUp(e) { if (e.pointerType === 'touch') { mapper.up(e.pointerId); flush(); } }
  function onCancel(e) { mapper.cancel(e.pointerId); flush(); }
  function onLost() { mapper.cancelAll(); flush(); }
  const prevent = e => e.preventDefault();

  const win = [
    ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp],
    ['pointercancel', onCancel], ['lostpointercapture', onCancel], ['blur', onLost],
    ['resize', layout], ['orientationchange', layout],
  ];
  const doc = [['visibilitychange', onLost], ['contextmenu', prevent], ['dblclick', prevent], ['gesturestart', prevent]];
  for (const [t, f] of win) window.addEventListener(t, f);
  for (const [t, f] of doc) document.addEventListener(t, f);
  layout();
  // telefon i tablet: sterowanie widać od razu, nie dopiero po pierwszym dotknięciu
  if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) {
    if (sources) sources.activate('touch');
    setVisible(true);
  }

  return {
    layout,
    // co klatkę: sterowanie znika, gdy aktywne jest inne źródło
    update() { if (visible && sources && !sources.isActive('touch')) setVisible(false); },
    isVisible: () => visible,
    // ikona carry tylko przy ławce w zasięgu i podczas niesienia; ukryta nie łapie dotknięć
    setCarryVisible(on) {
      on = !!on;
      if (carryOn === on) return;
      carryOn = on;
      mapper.setCarryVisible(on);
      els.carry.classList.toggle('shown', on);
      draw();
    },
    destroy() {
      for (const [t, f] of win) window.removeEventListener(t, f);
      for (const [t, f] of doc) document.removeEventListener(t, f);
      setVisible(false);
      box.remove();
    },
  };
}
