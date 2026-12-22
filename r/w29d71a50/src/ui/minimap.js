// Minimapa w rogu i duża mapa miasta: DOM i płótna 2D. Rysowanie i przeliczenia są w minimap-draw.js.
// Statyczna mapa (nawierzchnie, budynki, tory) powstaje raz na płótnie poza ekranem; klatka minimapy
// to jeden obrócony wycinek tego płótna i kilka glifów, najwyżej 30 razy na sekundę.
// Duża mapa (dotknięcie minimapy albo klawisz N) wstrzymuje grę tak jak menu; zamyka ją N, M, Esc,
// Enter, dotknięcie albo „Zamknij”.
import {
  MM, computeMinimapLayout, radiusForSpeed, approach, createThrottle, rasterGround, buildLayers, paintLayers,
  staticSize, projectSpots, notableObjects, visibleMarkers, revealSecrets, hiddenAreas, drawMinimap, drawFullMap,
  drawGlyph, drawArrow, LEGEND,
} from './minimap-draw.js';
import { loadDiscovered, saveDiscovered } from '../storage/discoveries.js';

const MAX_DPR = 2;
const OPEN_KEY = 'KeyN';
const CLOSE_KEYS = new Set(['KeyN', 'KeyM', 'Escape', 'Enter']);

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}

const dpr = () => Math.min(MAX_DPR, Math.max(1, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1));

// Statyczna mapa na płótnie poza ekranem. null, gdy przeglądarka nie da płótna tej wielkości.
function buildStatic(map, hide) {
  try {
    const img = rasterGround(map, MM.pxPerM, hide);
    const canvas = document.createElement('canvas');
    canvas.width = img.w; canvas.height = img.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
    paintLayers(ctx, buildLayers(map), { bounds: map.bounds, pxPerM: MM.pxPerM });
    return canvas;
  } catch (err) {
    console.warn('Minimapa: nie udało się przygotować mapy', err);
    return null;
  }
}

export async function loadSpots(mapId, fetchFn = fetch) {
  try {
    const res = await fetchFn(`maps/${mapId}.spots.json`);
    return res.ok ? await res.json() : [];
  } catch {
    return [];
  }
}

export function createMinimap(root, map, {
  enabled = true, storage = null, canOpen = () => true, onDiscover = () => {}, onClose = () => {},
  spots = null, fetchFn,
} = {}) {
  const layer = { bounds: map.bounds, pxPerM: MM.pxPerM, ...staticSize(map.bounds, MM.pxPerM) };
  let image = null;        // statyczna mapa; powstaje, gdy znane są spoty (tajne, nieodkryte są na niej zamaskowane)

  // --- minimapa w rogu ---
  const box = node(root, 'div', 'minimap');
  box.setAttribute('role', 'button');
  box.setAttribute('aria-label', 'Mapa miasta');
  box.title = 'Mapa miasta (N)';
  const mini = node(box, 'canvas');
  const miniCtx = mini.getContext('2d');
  let size = 0;

  // --- duża mapa ---
  const wrap = node(root, 'div', 'menu mapview');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Mapa miasta');
  const stage = node(wrap, 'div', 'mapview-stage');
  const full = node(stage, 'canvas');
  const fullCtx = full.getContext('2d');
  const bar = node(wrap, 'div', 'mapview-bar');
  node(bar, 'strong', 'mapview-title', map.name || 'Mapa');
  const legend = node(bar, 'ul', 'mapview-legend');
  for (const [type, text] of LEGEND) {
    const li = node(legend, 'li');
    const c = node(li, 'canvas');
    const k = dpr();
    c.width = c.height = Math.round(22 * k);
    const g = c.getContext('2d');
    if (g) {
      g.setTransform(k, 0, 0, k, 0, 0);
      if (type === 'rider') drawArrow(g, 11, 11, 8);
      else drawGlyph(g, type, 11, 11, 9, true);
    }
    node(li, 'span', null, text);
  }
  const close = node(bar, 'button', 'menu-value mapview-close', 'Zamknij');
  close.type = 'button';
  node(bar, 'span', 'menu-credit mapview-credit', map.attribution || '© autorzy OpenStreetMap');

  const found = new Set(loadDiscovered(storage, map.id));
  let all = [];            // spoty i ważniejsze obiekty
  let markers = [];        // widoczne (bez nieodkrytych tajnych)
  let secrets = [];        // tajne spoty jeszcze nieodkryte
  function refreshMarkers() {
    markers = visibleMarkers(all, found);
    secrets = all.filter(s => s.secret && !found.has(s.id));
  }
  function setSpots(list) {
    const major = projectSpots(list, map);
    all = [...notableObjects(map, major), ...major];    // spoty rysowane na wierzchu
    refreshMarkers();
    image = buildStatic(map, hiddenAreas(all, found));
    lastDraw = NaN;
    if (open) drawFull();
  }

  let on = false, open = false;
  let radius = MM.radius, lastDraw = NaN;
  const due = createThrottle(MM.hz);
  const last = { x: map.spawn ? map.spawn.p[0] : 0, z: map.spawn ? map.spawn.p[1] : 0, heading: 0, flag: null, others: null };
  // spots.json wczytuje się obok mapy; brak pliku daje mapę bez glifów spotów
  if (spots) setSpots(spots);
  else loadSpots(map.id, fetchFn).then(setSpots, () => setSpots([]));

  function resize() {
    const k = dpr();
    size = computeMinimapLayout({ w: innerWidth, h: innerHeight }).size;
    mini.width = mini.height = Math.round(size * k);
    if (miniCtx) miniCtx.setTransform(k, 0, 0, k, 0, 0);
    lastDraw = NaN;
    if (open) drawFull();
  }

  function drawFull() {
    if (!fullCtx) return;
    const k = dpr();
    const w = Math.max(1, Math.floor(stage.clientWidth || innerWidth)), h = Math.max(1, Math.floor(stage.clientHeight || innerHeight));
    full.width = Math.round(w * k); full.height = Math.round(h * k);
    fullCtx.setTransform(k, 0, 0, k, 0, 0);
    drawFullMap(fullCtx, image, { w, h, layer, markers, flag: last.flag, rider: last, others: last.others });
  }

  function setEnabled(v) {
    on = !!v;
    box.classList.toggle('on', on);
    document.body.classList.toggle('minimap-on', on);
    lastDraw = NaN;
  }

  const api = {
    // Co klatkę. s: { x, z, heading, speed, marker: { x, z } | null, hidden, others: [{ x, z, color }] | null }.
    // others: pozostali gracze (gra wspólna). Zwraca true, gdy narysowano.
    update(now, s) {
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) return false;
      last.x = s.x; last.z = s.z; last.flag = s.marker || null; last.others = s.others || null;
      if (Number.isFinite(s.heading)) last.heading = s.heading;
      if (s.hidden || open) return false;
      if (secrets.length) {
        const ids = revealSecrets(secrets, found, s.x, s.z);
        if (ids.length) {
          for (const id of ids) found.add(id);
          saveDiscovered(storage, map.id, found);
          refreshMarkers();
          image = buildStatic(map, hiddenAreas(all, found));   // raz: odkryte miejsce pojawia się na mapie
          for (const id of ids) onDiscover(all.find(m => m.id === id));
        }
      }
      if (!on || !miniCtx || !due(now)) return false;
      const dt = Number.isFinite(lastDraw) ? Math.min(0.25, Math.max(0, (now - lastDraw) / 1000)) : 0;
      lastDraw = now;
      const target = radiusForSpeed(s.speed);
      radius = dt > 0 ? approach(radius, target, dt, MM.zoomTau) : target;
      drawMinimap(miniCtx, image, { size, x: last.x, z: last.z, heading: last.heading, radius, layer, markers, flag: last.flag, others: last.others });
      return true;
    },
    setEnabled,
    isEnabled: () => on,
    isOpen: () => open,
    open() {
      if (open || !canOpen()) return false;
      open = true;
      wrap.classList.add('on');
      drawFull();
      return true;
    },
    close() {
      if (!open) return;
      open = false;
      wrap.classList.remove('on');
      lastDraw = NaN;
      onClose();
    },
    toggle() { if (open) api.close(); else api.open(); },
    setSpots,
    discovered: () => [...found],
    destroy() {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', resize);
      setEnabled(false);
      box.remove(); wrap.remove();
    },
  };

  // Klawiatura (faza przechwytywania, jak menu): N otwiera; przy otwartej mapie klawisze nie idą do gry.
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (open) {
      if (CLOSE_KEYS.has(e.code) && !e.repeat) api.close();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.code !== OPEN_KEY || e.repeat) return;
    if (api.open()) e.preventDefault();
  }
  box.addEventListener('click', () => api.open());
  wrap.addEventListener('click', () => api.close());       // dotknięcie gdziekolwiek, także „Zamknij”
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  resize();
  setEnabled(enabled);
  return api;
}
