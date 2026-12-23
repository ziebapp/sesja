// Sterowanie dotykowe: DOM gałki i przycisków, zdarzenia wskaźnika → mapper z input/touch.js.
// Pojawia się po pierwszym dotknięciu (pointerdown typu touch), znika, gdy sterowanie przejmie
// klawiatura albo pad (update() co klatkę). Pozycje liczy computeTouchLayout z wcięciami ekranu.
// Skok działa jak gałka: przytrzymany pokazuje pierścień z ośmioma kreskami i nazwę flipa dla kierunku,
// w który odjechał palec (puszczenie = wybicie z tym trikiem). Obrót w powietrzu: gałka w bok (bez przycisku).
import { createTouchMapper, computeTouchLayout, TOUCH } from '../input/touch.js';
import { SKATEBOARD_TRICKS, FLICK_DIRS, flickMap } from '../tricks/table.js';

// Dotknięcia w tych elementach nie trafiają do gałki ani przycisków: menu, minimapa (dotknięcie otwiera mapę),
// odtwarzacz ujęć i karty ujęć — pod „Zamknij” leży ukryty przycisk Skok, więc puszczenie palca dawało ollie.
export const TOUCH_IGNORE = '.menu,.minimap,.uj-play,.uj-card';

const LABELS = {
  jump: ['Skok', 'Skok: przytrzymaj i puść; przesuń palec, żeby zrobić flipa'], grab: ['Grab', 'Grab'], grind: ['Grind', 'Grind'],
  marker: ['⚑', 'Postaw znacznik'], recall: ['↺', 'Wróć do znacznika'],
  music: ['♪', 'Muzyka'], menu: ['≡', 'Menu'],
  carry: ['Ławka', 'Przenieś ławkę'],
};

const FOIL_HIDDEN = ['grab', 'grind'];   // przyciski triku bez działania na pump foilu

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

  // pierścień flipa: 8 kresek wokół miejsca, w którym palec wcisnął Skok, i nazwa triku nad nim
  const ring = div(box, 'touch-flick');
  const ticks = {};
  FLICK_DIRS.forEach((d, i) => {
    const tk = div(ring, 'touch-tick');
    tk.style.transform = `rotate(${i * 45}deg) translateY(-${TOUCH.flick + 22}px)`;
    ticks[d] = tk;
  });
  const flickLabel = div(ring, 'touch-flick-name');
  let table = SKATEBOARD_TRICKS, names = flickMap(table, 1), stance = 1, plain = 'Ollie';

  const current = computeTouchLayout({ w: innerWidth, h: innerHeight });
  const mapper = createTouchMapper(current);
  const active = () => !sources || sources.isActive('touch');
  let visible = false;
  let carryOn = false, foilOn = false;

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
    const f = v.flick;
    ring.classList.toggle('on', !!f);
    if (f) {
      ring.style.left = `${f.ox}px`; ring.style.top = `${f.oy}px`;
      for (const d of FLICK_DIRS) ticks[d].classList.toggle('on', d === f.dir);
      const text = f.dir === 'C' ? plain : names[f.dir] || plain;
      if (flickLabel.textContent !== text) flickLabel.textContent = text;
      // nazwa nad palcem; przy górnej krawędzi ekranu schodzi pod pierścień
      flickLabel.classList.toggle('below', f.oy + Math.min(0, f.dy) < 150);
    }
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

  const inMenu = e => e.target && e.target.closest && e.target.closest(TOUCH_IGNORE);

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
    // noga ridera (stanceSign): goofy ma lustrzaną mapę kierunków flipa
    setStance(sign) {
      const next = sign < 0 ? -1 : 1;
      if (next === stance) return;
      stance = next;
      names = flickMap(table, stance);
    },
    // napisy przycisków triku z tabeli sprzętu: { jump, flip, grab, grind }. Przycisku „flip” na ekranie nie ma
    // (flipy i bary są w przycisku skoku), więc jego napis trafia do opisu skoku.
    setLabels(map) {
      const m = map || {};
      for (const [name, text] of Object.entries(m)) {
        if (!els[name] || !LABELS[name] || typeof text !== 'string') continue;
        els[name].textContent = text;
        els[name].setAttribute('aria-label', text);
      }
      if (typeof m.flip === 'string') {
        els.jump.setAttribute('aria-label', `${els.jump.textContent}: przytrzymaj i puść; przesuń palec: ${m.flip.toLowerCase()}`);
      }
    },
    // tabela trików sprzętu: nazwy kierunków w pierścieniu i nazwa samego wybicia (Ollie / Bunny Hop)
    setTable(next) {
      if (!next || next === table) return;
      table = next;
      names = flickMap(table, stance);
      plain = (table.naming && table.naming.bareHop) || 'Ollie';
    },
    // ikona carry tylko przy ławce w zasięgu i podczas niesienia; ukryta nie łapie dotknięć
    setCarryVisible(on) {
      on = !!on;
      if (carryOn === on) return;
      carryOn = on;
      mapper.setCarryVisible(on);
      els.carry.classList.toggle('shown', on);
      draw();
    },
    // pump foil: Grab i Grind nic tam nie robią, więc znikają (dotknięcie w ich miejscu to pompnięcie); Skok pompuje
    setFoil(on) {
      on = !!on;
      if (foilOn === on) return;
      foilOn = on;
      mapper.setHidden(on ? FOIL_HIDDEN : []);
      for (const name of FOIL_HIDDEN) els[name].classList.toggle('off', on);
      box.classList.toggle('foil', on);
      flush();
    },
    isFoil: () => foilOn,
    destroy() {
      for (const [t, f] of win) window.removeEventListener(t, f);
      for (const [t, f] of doc) document.removeEventListener(t, f);
      setVisible(false);
      box.remove();
    },
  };
}
