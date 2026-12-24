// Duża mapa: obsługa. Przesuwanie i powiększanie (mysz, dotyk, klawiatura, pad), ikony przeszkód,
// karta wybranego miejsca z „Przenieś tutaj” i „Postaw znacznik tutaj”. Czyste części są w map-view.js,
// map-paint.js i map-arrival.js; tutaj DOM i zdarzenia. Okno dużej mapy tworzy minimap.js.
import {
  MV, createView, fitView, resizeView, zoomAt, panBy, centerOn, frameOn, toWorld, toScreen, viewKey, minScale,
  buildIcons, visibleIcons, clusterIcons, sepFor, hitTest, cycleOrder, createGestures,
} from './map-view.js';
import { rasterView, paintVectors, drawOverlay } from './map-paint.js';
import { COLORS } from './minimap-draw.js';
import { crewRows, hitPlayer } from './crew-find.js';   // [znajdź] lista „Ekipa” i dotknięcie kropki gracza
import { VEHICLE_IDS, VEHICLE_TEXT } from '../vehicles/ids.js';

const MAX_DPR = 2;
const TOAST_MS = 2200;
const TEXT = Object.freeze({
  go: 'Przenieś tutaj', mark: 'Postaw znacznik tutaj', zoom: 'Przybliż', me: 'Pokaż mnie', all: 'Całe miasto',
  point: 'Miejsce na mapie', nearest: 'Najbliższe wolne miejsce', none: 'Tu nie ma gdzie stanąć',
  hint: 'Enter albo drugie dotknięcie przenosi',
  crew: 'Ekipa', crewNone: 'Przy tym graczu nie ma gdzie stanąć',
});
const CREW_MS = 500;        // lista „Ekipa” odświeża odległości najwyżej co tyle

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}

const dpr = () => Math.min(MAX_DPR, Math.max(1, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1));

function groupText(n) {
  const d = n % 10, t = n % 100;
  return `${n} ${n === 1 ? 'przeszkoda' : (d >= 2 && d <= 4 && !(t >= 12 && t <= 14) ? 'przeszkody' : 'przeszkód')}`;
}

// opts: stage (ramka mapy), canvas (jej płótno), getImage(): gotowa mapa rastrowa (albo null), layer (jej skala
// i granice), getHide(): koła tajnych spotów, getFound(): odkryte spoty,
// getState(): { x, z, heading, flag, others: [{ x, z, color, name }] | null } (others: pozostali gracze),
// travel: przeniesienia (map-travel.js) albo null, getObject(id), onClose(): zamknięcie okna, now(): zegar w ms.
export function createMapScreen(map, {
  stage, canvas, getImage = () => null, layer, getHide = () => [], getFound = () => [], getState = () => null,
  travel = null, getObject = null, onClose = () => {}, now = () => (typeof performance === 'object' ? performance.now() : Date.now()),
}) {
  const ctx = canvas.getContext('2d');
  const view = createView(map.bounds, 1, 1);
  const gestures = createGestures();
  let sized = false;
  let open = false;
  let icons = [];             // wszystkie
  let shown = [];             // bez nieodkrytych tajnych
  let cache = null;           // { scale, list } — grupy dla skali
  let sel = null;             // { clusterId, members, i, pose, point, group }
  let sharp = null;           // { canvas, ctx, key }
  let stale = 0;              // rośnie, gdy mapa rastrowa albo ikony się zmieniły
  let settleT = 0, holdT = 0, toastT = 0, raf = 0;
  let liveKey = '', liveAt = -Infinity;   // kropki pozostałych graczy z ostatniego rysunku
  let cursor = null;          // ostatnie położenie myszy nad mapą
  let buttons = new Set();    // wciśnięte przyciski myszy/palce na płótnie

  // --- DOM ---
  const tools = node(stage, 'div', 'mapview-tools');
  const mkTool = (text, label, fn) => {
    const b = node(tools, 'button', 'menu-value mapview-tool', text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); fn(); });
    return b;
  };
  mkTool('+', 'Przybliż', () => zoomStep(MV.step));
  mkTool('−', 'Oddal', () => zoomStep(1 / MV.step));
  mkTool(TEXT.me, TEXT.me, () => showMe());
  mkTool(TEXT.all, TEXT.all, () => showAll());

  const card = node(stage, 'div', 'mapview-card');
  card.setAttribute('role', 'status');
  const cardTitle = node(card, 'strong', 'mapview-card-title');
  const cardSub = node(card, 'span', 'mapview-card-sub');
  const actions = node(card, 'div', 'mapview-card-actions');
  const mkAction = (text, cls, fn) => {
    const b = node(actions, 'button', `menu-value ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); fn(); });
    return b;
  };
  const goBtn = mkAction(TEXT.go, 'mapview-go', () => confirm());
  const markBtn = mkAction(TEXT.mark, 'mapview-mark', () => mark());
  const nextBtn = mkAction('', 'mapview-next', () => nextMember(1));
  const toastEl = node(stage, 'div', 'mapview-toast');
  toastEl.setAttribute('role', 'alert');
  // [znajdź] lista „Ekipa”: wiersz na gracza (nazwa, odległość, sprzęt); dotknięcie przenosi obok niego
  const crewBox = node(stage, 'div', 'mapview-crew');
  node(crewBox, 'strong', 'mapview-crew-title', TEXT.crew);
  const crewList = node(crewBox, 'div', 'mapview-crew-list');
  const crewEls = [];         // { btn, dot, name, sub, slot }
  let crewKey = '', crewAt = -Infinity, crewData = [];
  const vehicleText = i => VEHICLE_TEXT[VEHICLE_IDS[i]] || '';
  function crewRow(i) {
    if (crewEls[i]) return crewEls[i];
    const btn = node(crewList, 'button', 'menu-value mapview-crew-row');
    btn.type = 'button';
    const r = { btn, dot: node(btn, 'span', 'mapview-crew-dot'), name: node(btn, 'span', 'mapview-crew-name'), sub: node(btn, 'span', 'mapview-crew-sub'), slot: -1 };
    btn.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); goPlayer(crewData[i] ? crewData[i].p : null); });
    crewEls[i] = r;
    return r;
  }
  function renderCrew(force = false) {
    const t = now();
    if (!force && t - crewAt < CREW_MS) return;
    crewAt = t;
    const st = getState();
    crewData = st && st.others && st.others.length ? crewRows(st.others, st.x, st.z, vehicleText) : [];
    const key = crewData.map(r => `${r.slot}|${r.name}|${r.sub}|${r.color}|${r.hoodie}`).join(';');
    if (key === crewKey) return;
    crewKey = key;
    crewBox.classList.toggle('on', crewData.length > 0);
    crewData.forEach((d, i) => {
      const r = crewRow(i);
      r.btn.classList.toggle('off', false);
      r.dot.setAttribute('style', `background:${d.hoodie};border-color:${d.color}`);   // kolory z palet gry, nie od gracza
      r.name.textContent = d.name;
      r.sub.textContent = d.sub;
      r.btn.setAttribute('aria-label', `Przenieś do: ${d.name}, ${d.sub}`);
    });
    for (let i = crewData.length; i < crewEls.length; i++) crewEls[i].btn.classList.toggle('off', true);
  }
  // Przeniesienie obok gracza: od razu, bez karty (miejsce wybiera map-travel.js: 2–3 m obok, twarzą do niego).
  function goPlayer(p) {
    if (!p || !travel || !travel.poseBeside) return false;
    const pose = travel.poseBeside(p.x, p.z, p.y);
    if (!pose) { toast(TEXT.crewNone); return false; }
    const r = travel.go(pose);
    if (!r.ok) { toast(r.message); return false; }
    sel = null;
    renderCard();
    onClose();
    return true;
  }

  // --- stan pochodny ---
  function clusters() {
    if (!cache || cache.scale !== view.scale || cache.stale !== stale) {
      cache = { scale: view.scale, stale, list: clusterIcons(shown, view.scale, sepFor(view.scale)) };
    }
    return cache.list;
  }
  const atMax = () => view.scale >= MV.maxScale * 0.999;
  const current = () => (sel && sel.members.length ? sel.members[sel.i] : null);

  function syncBenches() {
    if (!getObject) return;
    for (const ic of icons) {
      if (ic.type !== 'bench') continue;
      const o = getObject(ic.objId);
      if (o && o.p && (o.p[0] !== ic.x || o.p[1] !== ic.z)) { ic.x = o.p[0]; ic.z = o.p[1]; stale++; }
    }
  }

  function refresh() {
    shown = visibleIcons(icons, getFound());
    stale++;
    if (sel && sel.members.length && !sel.members.every(m => shown.includes(m))) sel = null;
    renderCard();
    if (open) paint(true);
  }

  // --- rysowanie ---
  function size() {
    const k = dpr();
    const w = Math.max(1, Math.floor(stage.clientWidth || innerWidth)), h = Math.max(1, Math.floor(stage.clientHeight || innerHeight));
    const pw = Math.round(w * k), ph = Math.round(h * k);
    if (canvas.width !== pw || canvas.height !== ph || !sized) {
      canvas.width = pw; canvas.height = ph;
      if (ctx) ctx.setTransform(k, 0, 0, k, 0, 0);
    }
    if (view.w !== w || view.h !== h || !sized) {
      if (sized) resizeView(view, w, h);
      else { view.w = w; view.h = h; fitView(view); sized = true; }
    }
    return k;
  }

  function renderSharp(k, key) {
    try {
      if (!sharp) {
        const c = document.createElement('canvas');
        sharp = { canvas: c, ctx: c.getContext('2d'), key: '' };
      }
      if (!sharp.ctx) return false;
      const hide = getHide();
      const img = rasterView(map, view, k, hide);
      sharp.canvas.width = img.w; sharp.canvas.height = img.h;
      sharp.ctx.putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
      sharp.ctx.setTransform(k, 0, 0, k, 0, 0);
      paintVectors(sharp.ctx, map, view, { hide, getObject });
      sharp.key = key;
      return true;
    } catch (err) {
      console.warn('Mapa: nie udało się narysować ostrej warstwy', err);
      sharp = null;
      return false;
    }
  }

  // crisp: narysuj ostrą warstwę teraz (otwarcie, koniec gestu); inaczej gotowy raster i ostra po chwili spokoju.
  function paint(crisp = false, keepSettle = false) {
    raf = 0;
    if (!open || !ctx) return;
    const k = size();
    const key = `${viewKey(view)}/${k}/${stale}`;
    let ok = !!sharp && sharp.key === key;
    if (!ok && crisp && !gestures.active()) ok = renderSharp(k, key);
    if (ok) {
      clearTimeout(settleT); settleT = 0;
      ctx.drawImage(sharp.canvas, 0, 0, view.w, view.h);
    } else {
      ctx.fillStyle = COLORS.void;
      ctx.fillRect(0, 0, view.w, view.h);
      const image = getImage();
      if (image) {
        const b = layer.bounds;
        const [x0, y0] = toScreen(view, b[0], b[1]);
        ctx.drawImage(image, x0, y0, (b[2] - b[0]) * view.scale, (b[3] - b[1]) * view.scale);
      }
      // przerysowanie dla kropek graczy nie odsuwa ostrej warstwy, na którą widok już czeka
      if (!keepSettle || !settleT) {
        clearTimeout(settleT);
        settleT = setTimeout(() => { settleT = 0; if (open && !gestures.active()) paint(true); }, MV.settle);
      }
    }
    const st = getState();
    const cur = current();
    const seed = sel && sel.clusterId != null ? clusters().find(c => c.id === sel.clusterId) : null;
    drawOverlay(ctx, {
      view, clusters: clusters(), selectedId: sel ? sel.clusterId : null,
      focusIcon: cur && seed && seed.icon !== cur ? cur : null,
      pose: sel ? sel.pose : null, point: sel ? sel.point : null,
      flag: st ? st.flag : null, rider: st, others: st ? st.others : null,
    });
    liveKey = othersKey(st);
    liveAt = now();
    renderCrew();
  }

  // Gra wspólna: pozostali jeżdżą dalej, gdy mapa jest otwarta. Wołane co klatkę; przerysowuje (tanio: gotowa
  // warstwa i nakładka) najwyżej MV.liveHz razy na sekundę i tylko wtedy, gdy któraś kropka się przesunęła.
  function othersKey(st) {
    const list = st && st.others;
    if (!list || !list.length) return '';
    let k = '';
    for (const o of list) {
      const [sx, sy] = toScreen(view, o.x, o.z);
      k += `${Math.round(sx)},${Math.round(sy)},${o.color},${o.name || ''};`;
    }
    return k;
  }
  function live() {
    const t = now();
    if (open) renderCrew();   // [znajdź] odległości na liście „Ekipa”
    if (!open || raf || gestures.active() || t - liveAt < 1000 / MV.liveHz) return false;
    if (othersKey(getState()) === liveKey) return false;
    paint(false, true);
    return true;
  }

  // Ruch widoku: rysunek w najbliższej klatce (w testach od razu).
  function invalidate() {
    if (!open) return;
    if (typeof requestAnimationFrame === 'function') { if (!raf) raf = requestAnimationFrame(() => paint(false)); }
    else paint(false);
  }

  // --- karta ---
  function renderCard() {
    const cur = current();
    const on = !!sel;
    card.classList.toggle('on', on);
    if (!on) return;
    if (sel.group) {
      cardTitle.textContent = groupText(sel.group.count);
      cardSub.textContent = '';
      goBtn.textContent = TEXT.zoom;
      goBtn.disabled = false;
      markBtn.classList.toggle('off', true);
      nextBtn.classList.toggle('off', true);
      return;
    }
    goBtn.textContent = TEXT.go;
    if (cur) {
      cardTitle.textContent = cur.title;
      cardSub.textContent = cur.sub || '';
    } else {
      const far = sel.pose && sel.point && Math.hypot(sel.pose.x - sel.point.x, sel.pose.z - sel.point.z) > 1;
      cardTitle.textContent = TEXT.point;
      cardSub.textContent = sel.pose ? (far ? TEXT.nearest : '') : TEXT.none;
    }
    const can = !!travel && !!sel.pose;
    goBtn.disabled = !can; markBtn.disabled = !can;
    goBtn.classList.toggle('off', !travel);
    markBtn.classList.toggle('off', !travel);
    const many = sel.members.length > 1;
    nextBtn.classList.toggle('off', !many);
    if (many) nextBtn.textContent = `Następna ${sel.i + 1}/${sel.members.length}`;
  }

  function toast(text) {
    if (!text) return;
    toastEl.textContent = text;
    toastEl.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove('on'), TOAST_MS);
  }

  // --- wybór ---
  function poseOf(icon) {
    return travel && icon && icon.objId ? travel.poseForObject(icon.objId) : null;
  }

  function select(c, i = 0) {
    if (!c.icon && !atMax()) {
      sel = { clusterId: c.id, members: [], i: 0, pose: null, point: null, group: c };
    } else {
      // przy największym powiększeniu ikony, które wciąż się zlewają, wybiera się po kolei z karty
      const members = atMax() ? c.members : [c.icon];
      sel = { clusterId: c.id, members, i: Math.min(i, members.length - 1), pose: null, point: null, group: null };
      sel.pose = poseOf(current());
    }
    renderCard();
    uncover(c);
    invalidate();
  }

  // Karta leży na dole mapy: wybrana ikona, która trafiłaby pod nią, przesuwa się nad kartę.
  function uncover(c) {
    const [, sy] = toScreen(view, c.x, c.z);
    const limit = view.h - (card.offsetHeight || 150) - 12 - MV.hit - 8;
    if (sy > limit && limit > MV.hit) panBy(view, 0, limit - sy);
  }

  function nextMember(dir) {
    if (!sel || sel.members.length < 2) return;
    sel.i = (sel.i + dir + sel.members.length) % sel.members.length;
    sel.pose = poseOf(current());
    renderCard();
    invalidate();
  }

  function selectPoint(sx, sy) {
    if (!travel) return;
    const [x, z] = toWorld(view, sx, sy);
    sel = { clusterId: null, members: [], i: 0, pose: travel.poseAt(x, z), point: { x, z }, group: null };
    renderCard();
    invalidate();
  }

  function deselect() {
    if (!sel) return false;
    sel = null;
    renderCard();
    invalidate();
    return true;
  }

  function zoomInto(c) {
    frameOn(view, c.members);
    sel = null;
    renderCard();
    invalidate();
  }

  function confirm() {
    if (!sel) return false;
    if (sel.group) { zoomInto(sel.group); return true; }
    if (!travel) return false;
    if (!sel.pose) { toast(TEXT.none); return false; }
    const r = travel.go(sel.pose);
    if (!r.ok) { toast(r.message); return false; }
    sel = null;
    renderCard();
    onClose();
    return true;
  }

  function mark() {
    if (!sel || !travel || sel.group) return false;
    if (!sel.pose) { toast(TEXT.none); return false; }
    const r = travel.mark(sel.pose);
    toast(r.message);
    invalidate();
    return r.ok;
  }

  function cycle(dir) {
    const st = getState();
    let [rx, rz] = [view.cx, view.cz];
    if (st && Number.isFinite(st.x) && Number.isFinite(st.z)) {
      const [sx, sy] = toScreen(view, st.x, st.z);
      if (sx >= 0 && sy >= 0 && sx <= view.w && sy <= view.h) { rx = st.x; rz = st.z; }
    }
    const order = cycleOrder(clusters(), view, rx, rz);
    if (!order.length) return;
    const at = sel && sel.clusterId != null ? order.findIndex(c => c.id === sel.clusterId) : -1;
    const next = at < 0 ? (dir > 0 ? 0 : order.length - 1) : (at + dir + order.length) % order.length;
    select(order[next]);
  }

  // --- widok ---
  function zoomStep(factor, at = null) {
    const p = at || [view.w / 2, view.h / 2];
    zoomAt(view, p[0], p[1], factor);
    invalidate();
  }
  function showMe() {
    const st = getState();
    if (!st || !Number.isFinite(st.x) || !Number.isFinite(st.z)) return;
    centerOn(view, st.x, st.z, Math.max(view.scale, Math.min(MV.maxScale, MV.focusScale)));
    invalidate();
  }
  function showAll() {
    fitView(view);
    invalidate();
  }

  // --- wskaźniki ---
  function at(e) {
    if (canvas.getBoundingClientRect) {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    }
    return [e.offsetX, e.offsetY];
  }

  function onTap(x, y, double) {
    // [znajdź] kropka gracza ma pierwszeństwo przed ikonami: jedno dotknięcie przenosi obok niego
    const st = getState();
    const who = travel && st && st.others ? hitPlayer(st.others, (px, pz) => toScreen(view, px, pz), x, y) : null;
    if (who) { if (!double) goPlayer(who); return; }
    const c = hitTest(clusters(), view, x, y);
    if (c) {
      // szybkie drugie dotknięcie ikony nic nie robi: przeniesienie potwierdza dopiero osobne dotknięcie
      if (double) return;
      if (sel && sel.clusterId === c.id && !sel.group) { confirm(); return; }
      if (!c.icon && !atMax()) { zoomInto(c); return; }
      select(c);
      return;
    }
    if (double) { zoomStep(MV.tapZoom, [x, y]); return; }
    deselect();
  }

  function apply(list) {
    let moved = false;
    for (const a of list) {
      if (a.type === 'pan') { panBy(view, a.dx, a.dy); moved = true; }
      else if (a.type === 'zoom') { zoomAt(view, a.x, a.y, a.factor); moved = true; }
      else if (a.type === 'tap') onTap(a.x, a.y, a.double);
      else if (a.type === 'hold') selectPoint(a.x, a.y);
    }
    if (moved) invalidate();
  }

  function release(e) {
    buttons.delete(e.pointerId);
    clearTimeout(holdT); holdT = 0;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;                    // prawy przycisk: menu kontekstowe niżej
    const [x, y] = at(e);
    buttons.add(e.pointerId);
    try { if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId); } catch { /* wskaźnik już puszczony */ }
    apply(gestures.down(e.pointerId, x, y, now()));
    clearTimeout(holdT);
    holdT = setTimeout(() => { holdT = 0; apply(gestures.tick(now())); }, MV.longPress + 5);
    if (e.preventDefault) e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = at(e);
    if (e.pointerType !== 'touch') cursor = [x, y];
    if (buttons.has(e.pointerId)) apply(gestures.move(e.pointerId, x, y));
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!buttons.has(e.pointerId)) return;
    const [x, y] = at(e);
    release(e);
    apply(gestures.up(e.pointerId, x, y, now()));
    if (!gestures.active()) invalidate();          // koniec gestu: ostra warstwa po chwili
  });
  canvas.addEventListener('pointercancel', (e) => { release(e); gestures.cancel(e.pointerId); invalidate(); });
  canvas.addEventListener('pointerleave', () => { cursor = null; });
  canvas.addEventListener('wheel', (e) => {
    if (e.preventDefault) e.preventDefault();
    const [x, y] = at(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    zoomStep(Math.exp(-Math.max(-600, Math.min(600, e.deltaY * unit)) * MV.wheel), [x, y]);
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => {
    if (e.preventDefault) e.preventDefault();
    const [x, y] = at(e);
    gestures.reset();
    selectPoint(x, y);
  });

  return {
    isOpen: () => open,
    open() {
      open = true;
      gestures.reset(); buttons = new Set();
      syncBenches();
      shown = visibleIcons(icons, getFound());
      stale++;
      sel = null;
      renderCard();
      crewKey = '?'; renderCrew(true);
      paint(true);
    },
    close() {
      open = false;
      clearTimeout(settleT); clearTimeout(holdT); settleT = 0; holdT = 0;
      if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      raf = 0;
      gestures.reset();
      sel = null;
      renderCard();
      toastEl.classList.remove('on');
    },
    resize() { if (open) paint(true); },
    setSpots(spots) { icons = buildIcons(map, spots); sel = null; refresh(); },
    refresh,
    live,
    // Klawisz przy otwartej mapie. Zwraca true, gdy okno ma się zamknąć.
    key(e) {
      switch (e.code) {
        case 'Escape': return !deselect();
        case 'KeyN': case 'KeyM': return !e.repeat;
        case 'Enter': case 'NumpadEnter':
          if (e.repeat) return false;
          if (sel) { confirm(); return false; }
          return true;
        case 'Tab': cycle(e.shiftKey ? -1 : 1); return false;
        case 'ArrowLeft': panBy(view, MV.keyPan, 0); break;
        case 'ArrowRight': panBy(view, -MV.keyPan, 0); break;
        case 'ArrowUp': panBy(view, 0, MV.keyPan); break;
        case 'ArrowDown': panBy(view, 0, -MV.keyPan); break;
        case 'Equal': case 'NumpadAdd': zoomAt(view, ...(cursor || [view.w / 2, view.h / 2]), MV.step); break;
        case 'Minus': case 'NumpadSubtract': zoomAt(view, ...(cursor || [view.w / 2, view.h / 2]), 1 / MV.step); break;
        case 'Home': case 'Digit0': fitView(view); break;
        case 'Space': showMe(); return false;
        default: return false;
      }
      invalidate();
      return false;
    },
    // Pad co krok gry: gałka przesuwa, spusty powiększają, krzyżak góra/dół wybiera ikonę, A potwierdza,
    // B cofa wybór albo zamyka, Start zamyka. active: pad jest bieżącym źródłem sterowania.
    pad(input, dt, active = true) {
      if (!open) return;
      if (input.pressed.menu) { onClose(); return; }
      if (input.pressed.grab) { if (!deselect()) onClose(); return; }
      if (!active) return;
      if (input.pressed.marker) cycle(-1);
      if (input.pressed.recall) cycle(1);
      if (input.pressed.jump && sel) { confirm(); return; }
      const z = (input.push || 0) - (input.brake || 0);
      let moved = false;
      if (input.steer || input.lean) { panBy(view, -input.steer * MV.padPan * dt, input.lean * MV.padPan * dt); moved = true; }
      if (z) { zoomAt(view, view.w / 2, view.h / 2, Math.exp(MV.padZoom * z * dt)); moved = true; }
      if (moved) invalidate();
    },
    // do testów i zrzutów ekranu
    view: () => view,
    selection: () => (sel ? { icon: current(), pose: sel.pose, point: sel.point, group: sel.group, index: sel.i, count: sel.members.length } : null),
    clusters,
    tap: (x, y, double = false) => onTap(x, y, double),
    hold: (x, y) => selectPoint(x, y),
    zoomTo(x, z, scale) { centerOn(view, x, z, scale); invalidate(); },
    minScale: () => minScale(view),
    crew: () => crewData,
    goPlayer,
  };
}
