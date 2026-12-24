// Menu pauzy: sprzęt (deskorolka / BMX), jakość grafiki, kamera, głośności, noga, ułatwienie balansu, samo odpychanie, ściąga sterowania,
// najlepsza linia sesji, podpis OSM. Obsługa myszą i dotykiem (DOM), klawiaturą
// (strzałki, Enter) i padem przez navigate()/select() wołane z main.js.
import { QUALITIES, STANCES, CAMERAS, BALANCE_BARS, STEER_SENS_LEVELS } from '../storage/settings.js';
import { TEMPOS } from '../vehicles/tempo.js';
import { SLOWMO_MODES } from '../core/timescale.js';
import { VEHICLE_IDS, VEHICLE_TEXT } from '../vehicles/ids.js';
import { BMX_CHEATS } from './cheats-bmx.js';
import { rampCheats } from './cheats-ramp.js';   // [rampy]
import { SHOT_MODES, SHOT_MODE_TEXT } from '../replay/modes.js';   // [ujęcia]

const QUALITY_TEXT = { auto: 'automatyczna', low: 'niska', medium: 'średnia', high: 'wysoka' };
const CAMERA_TEXT = { filmer: 'Filmer', classic: 'klasyczna', wide: 'szeroka', fisheye: 'rybie oko' };
const STANCE_TEXT = { regular: 'regular (lewa z przodu)', goofy: 'goofy (prawa z przodu)' };
const ON_OFF = { true: 'włączone', false: 'wyłączone' };
const TEMPO_TEXT = { real: 'Realne', fast: 'Szybkie', turbo: 'Turbo' };
const SLOWMO_TEXT = { off: 'Wyłączone', light: 'Lekkie', strong: 'Mocne' };
const MINIMAP_TEXT = { true: 'Włączona', false: 'Wyłączona' };
const BALANCE_BAR_TEXT = { small: 'Mały', big: 'Duży', off: 'Wyłączony' };
const STEER_SENS_TEXT = { low: 'Niska', mid: 'Średnia', high: 'Wysoka' };
const CHEATS = {
  keyboard: [
    ['← →', 'skręt, w powietrzu obrót'], ['↑', 'odpych (z samym odpychaniem: szybciej)'], ['↓', 'hamulec'],
    ['↓ ↑ szybko', 'manual (↑ ↓: nose manual)'],
    ['D / Spacja', 'ollie: przytrzymaj i puść'],
    ['Strzałka w przysiadzie', 'flip przy wybiciu: ← kickflip, → heelflip, ↓ pop shove-it, ↑ impossible'],
    ['Dwie strzałki', '↓← varial kickflip, ↓→ hardflip, ↑← 360 flip, ↑→ laser flip'],
    ['D / Spacja drugi raz', 'tuż po wybiciu: FS shove-it'],
    ['F', 'flip od razu w locie (ze strzałką jak wyżej, ↑ FS shove-it)'], ['G', 'grab'], ['S', 'grind: wymuś z dala, na krawędzi zejdź w bok'],
    ['Q / E', 'obrót w powietrzu'], ['E', 'przenieś / postaw ławkę'],
    ['2 4 6 8 (numeryczna)', 'ollie, flip, grab, grind'],
    ['T', 'znacznik'], ['R', 'powrót do znacznika'], ['M', 'muzyka'], ['N', 'mapa miasta'], ['Esc', 'menu'],
  ],
  gamepad: [
    ['Lewa gałka', 'skręt, obrót, balans'], ['RT / LT', 'odpych / hamulec'], ['A', 'ollie'],
    ['Gałka w przysiadzie', 'flip przy wybiciu: ← kickflip, → heelflip, ↓ pop shove-it, ↑ impossible, skosy: varial, hardflip, 360 flip, laser flip'],
    ['A drugi raz', 'tuż po wybiciu: FS shove-it'],
    ['X', 'flip od razu w locie'], ['B', 'grab'], ['Y', 'grind: wymuś z dala, na krawędzi zejdź w bok'], ['LB / RB', 'obrót w powietrzu'],
    ['Prawa gałka (wciśnij)', 'przenieś / postaw ławkę'],
    ['Krzyżak ↑ / ↓', 'znacznik / powrót'], ['Start', 'menu'],
    ['W menu', 'krzyżak ↑ ↓ wybór, A zmienia, B albo Start zamyka'],
  ],
  touch: [
    ['Lewa połowa ekranu', 'gałka: do przodu odpych, do tyłu hamulec'],
    ['Przyciski z prawej', 'dół skok, prawo grab, góra grind'],
    ['Obrót', 'w powietrzu drążek w bok = obrót'],
    ['Grind na krawędzi', 'stuknij jeszcze raz: zejście w bok; krawędź łapie się sama'],
    ['Skok: przytrzymaj i puść', 'ollie; przesuń palec przed puszczeniem: flip'],
    ['Kierunek palca', '← kickflip, → heelflip, ↓ pop shove-it, ↑ impossible, skosy: varial, hardflip, 360 flip, laser flip'],
    ['Skok drugi raz', 'tuż po wybiciu: FS shove-it'],
    ['Ławka nad przyciskami', 'przenieś / postaw ławkę (przy ławce)'],
    ['Ikony u góry', 'znacznik, powrót, muzyka, menu'],
    ['Minimapa w rogu', 'dotknij: mapa miasta'],
  ],
};

const CHEATS_BY_VEHICLE = { bmx: BMX_CHEATS };   // sprzęt bez własnej ściągi czyta CHEATS

function node(parent, tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  parent.append(n);
  return n;
}

export function createMenu(root, { settings, onChange = () => {}, getBest = () => null, getDevice = () => null, getNote = () => null, getCameraFallback = () => false, onClose = () => {} } = {}) {
  const s = { ...settings };
  const wrap = node(root, 'div', 'menu');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Menu');
  const panel = node(wrap, 'div', 'menu-panel');
  node(panel, 'h2', 'menu-title', 'Pauza');
  node(panel, 'p', 'menu-rotate', 'Obróć telefon, będzie wygodniej');
  const list = node(panel, 'ul', 'menu-items');
  const best = node(panel, 'p', 'menu-best');
  const note = node(panel, 'p', 'menu-note');
  node(panel, 'h3', 'menu-sub', 'Sterowanie');
  const cheat = node(panel, 'dl', 'menu-cheat');
  node(panel, 'p', 'menu-credit', '© autorzy OpenStreetMap');

  const items = [];
  let focus = 0, open = false;

  function set(key, value) {
    if (s[key] === value) return;
    s[key] = value;
    onChange({ ...s }, key);
    if (key === 'vehicle' && open) fill();   // inna ściąga sterowania i najlepsza linia tego sprzętu
    for (const it of items) it.refresh();   // np. jakość „niska” zmienia opis kamery
  }

  function row(label) {
    const li = node(list, 'li', 'menu-item');
    node(li, 'span', 'menu-label', label);
    li.addEventListener('pointerenter', () => setFocus(items.findIndex(it => it.li === li)));
    return li;
  }

  function choice(label, key, values, text) {
    const li = row(label);
    const btn = node(li, 'button', 'menu-value');
    btn.type = 'button';
    const show = () => { btn.textContent = typeof text === 'function' ? text(s[key]) : text[s[key]]; };
    const step = (d) => {
      const i = values.indexOf(s[key]);
      set(key, values[(i + d + values.length) % values.length]);
      show();
    };
    btn.addEventListener('click', () => step(1));
    show();
    items.push({ li, adjust: step, select: () => step(1), refresh: show });
  }

  function slider(label, key, min, max, stepSize, fmt) {
    const li = row(label);
    const input = node(li, 'input', 'menu-range');
    Object.assign(input, { type: 'range', min, max, step: stepSize });
    const out = node(li, 'span', 'menu-out');
    const show = () => { input.value = String(s[key]); out.textContent = fmt(s[key]); };
    const put = (v) => {
      const q = Math.round(Math.min(max, Math.max(min, v)) / stepSize) * stepSize;
      set(key, Math.round(q * 1000) / 1000);
      show();
    };
    input.addEventListener('input', () => put(Number(input.value)));
    show();
    items.push({
      li,
      adjust: d => put(s[key] + d * stepSize),
      select: () => put(s[key] + stepSize > max + 1e-9 ? min : s[key] + stepSize),
      refresh: show,
    });
  }

  function action(label, onSelect, before = null) {
    const li = node(list, 'li', 'menu-item');
    const btn = node(li, 'button', 'menu-action', label);
    btn.type = 'button';
    btn.addEventListener('click', () => onSelect());
    li.addEventListener('pointerenter', () => setFocus(items.findIndex(it => it.li === li)));
    const item = { li, adjust: () => {}, select: () => onSelect(), refresh: () => {} };
    if (before) { list.insertBefore(li, before.li); items.splice(items.indexOf(before), 0, item); }
    else items.push(item);
    return item;
  }

  const pct = v => `${Math.round(v * 100)}%`;
  choice('Sprzęt', 'vehicle', VEHICLE_IDS, VEHICLE_TEXT);
  choice('Jakość grafiki', 'quality', QUALITIES, QUALITY_TEXT);
  // rybie oko nie działa na najniższej jakości: pozycja mówi, co faktycznie widać
  choice('Kamera', 'camera', CAMERAS, v => ((v === 'fisheye' || v === 'filmer') && getCameraFallback() ? `${CAMERA_TEXT[v]} (od średniej jakości)` : CAMERA_TEXT[v]));
  slider('Głośność efektów', 'sfxVolume', 0, 1, 0.1, pct);
  slider('Głośność muzyki', 'musicVolume', 0, 1, 0.1, pct);
  choice('Noga', 'stance', STANCES, STANCE_TEXT);
  slider('Ułatwienie balansu (niżej łatwiej)', 'balanceAssist', 0.5, 1, 0.05, v => v.toFixed(2).replace('.', ','));
  choice('Samo odpychanie', 'autoPush', [true, false], ON_OFF);
  choice('Tempo', 'tempo', TEMPOS, TEMPO_TEXT);
  choice('Zwolnione tempo przy triku', 'slowmo', SLOWMO_MODES, SLOWMO_TEXT);
  choice('Minimapa', 'minimap', [true, false], MINIMAP_TEXT);
  choice('Pasek balansu', 'balanceBar', BALANCE_BARS, BALANCE_BAR_TEXT);
  choice('Czułość skrętu', 'steerSens', STEER_SENS_LEVELS, STEER_SENS_TEXT);
  choice('Automatyczne grindy', 'autoGrind', [true, false], ON_OFF);
  choice('Auto-pompowanie (rampa jedzie sama)', 'autoPump', [true, false], ON_OFF);   // [rampy]
  choice('Ujęcia po triku', 'shots', SHOT_MODES, SHOT_MODE_TEXT);   // [ujęcia]
  const back = action('Wróć do gry', () => api.close());

  function setFocus(i) {
    if (i < 0 || i >= items.length) return;
    items[focus]?.li.classList.remove('focus');
    focus = i;
    items[focus].li.classList.add('focus');
  }

  function fill() {
    const b = getBest();
    const on = VEHICLE_TEXT[s.vehicle] ? ` (${VEHICLE_TEXT[s.vehicle]})` : '';   // najlepsza linia jest osobna dla każdego sprzętu
    best.textContent = b && b.text
      ? `Najlepsza linia sesji${on}: ${b.text}${b.count > 1 ? `  ×${b.count}` : ''}`
      : `Najlepsza linia sesji${on}: jeszcze żadnej`;
    note.textContent = getNote() || '';
    cheat.textContent = '';
    const sheet = CHEATS_BY_VEHICLE[s.vehicle] || CHEATS;
    for (const [k, v] of [...(sheet[getDevice()] || sheet.keyboard), ...rampCheats(s.vehicle, getDevice())]) {   // [rampy] reguła copingu
      node(cheat, 'dt', null, k);
      node(cheat, 'dd', null, v);
    }
    for (const it of items) it.refresh();
  }

  // Klawiatura w menu: strzałki i Enter obsługuje menu, Escape idzie dalej (zamyka przez raw.down.menu).
  function onKey(e) {
    if (!open) return;
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right' };
    if (map[e.code]) api.navigate(map[e.code]);
    else if (e.code === 'Enter' || e.code === 'Space') { if (!e.repeat) api.select(); }
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();   // faza przechwytywania na window: keyboard.js tego nie zobaczy
  }
  window.addEventListener('keydown', onKey, true);

  const api = {
    open() {
      if (open) return;
      open = true;
      fill();
      setFocus(0);
      wrap.classList.add('on');
    },
    close() {
      if (!open) return;
      open = false;
      wrap.classList.remove('on');
      onClose();
    },
    isOpen: () => open,
    navigate(dir) {
      if (!open) return;
      if (dir === 'up' || dir === -1) setFocus((focus - 1 + items.length) % items.length);
      else if (dir === 'down' || dir === 1) setFocus((focus + 1) % items.length);
      else if (dir === 'left') items[focus].adjust(-1);
      else if (dir === 'right') items[focus].adjust(1);
    },
    select() { if (open) items[focus].select(); },
    addItem(label, onSelect) { action(label, onSelect, back); },
    // Wartość zmieniona poza menu (np. głośność w panelu muzyki): bez onChange.
    update(key, value) {
      s[key] = value;
      for (const it of items) it.refresh();
    },
    settings: () => ({ ...s }),
  };
  return api;
}

// Panel muzyki (klawisz M, ikona ♪, pozycja „Muzyka” w menu): wybór plików, lista,
// poprzedni, graj/pauza, następny, głośność. Klawiatura: ← → utwór, ↑ ↓ głośność,
// Enter/Spacja graj/pauza; M i Esc zamykają (przez raw.down w main.js). Pad: pad(input).
// „Muzyka z linku”: pole na adresy (Enter albo „Dodaj”), lista źródeł z liczbą utworów i stanem,
// „Odśwież listę” i „Usuń” przy każdym, linki od ekipy czekają na „Dodaj”. Klawisze pisane w polu
// nie dochodzą do gry. Cały tekst z linków i list trafia do panelu przez textContent.
// „Udostępnij ekipie” działa dopiero, gdy gra wspólna wystawi window.__sesjaShareMusic(lista linków).
const ACCEPT = '.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus';   // audio/* na iOS nie pozwala wybrać plików audio
const VOLUME_STEP = 0.1;
const PAD_STICK = 0.5;
const LINK_HELP = 'Link do pliku (mp3, m4a, ogg, wav, flac) albo do listy (lista.m3u, lista.txt). Kilka linków: każdy w nowej linii. '
  + 'Dropbox i Dysk Google: link do pliku, nie do folderu.';
const SOURCE_STATE = { loading: 'wczytuję…', error: 'nie działa', hint: 'folder', offered: 'od ekipy' };

function countText(n) {
  const d = n % 10, h = n % 100;
  if (n === 1) return '1 utwór';
  return `${n} ${d >= 2 && d <= 4 && !(h >= 12 && h <= 14) ? 'utwory' : 'utworów'}`;
}

export function createMusicPanel(root, player, { getVolume = () => 0.6, onVolume = () => {}, onClose = () => {} } = {}) {
  const wrap = node(root, 'div', 'menu music');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Muzyka');
  const panel = node(wrap, 'div', 'menu-panel');
  node(panel, 'h2', 'menu-title', 'Muzyka');

  const pick = node(panel, 'label', 'menu-action music-pick', 'Wybierz pliki z muzyką');
  const file = node(pick, 'input', 'music-file');
  Object.assign(file, { type: 'file', multiple: true, accept: ACCEPT });
  file.addEventListener('change', () => {
    if (file.files && file.files.length) player.pickFiles(file.files);
    file.value = '';
  });

  const remote = player.remote || null;
  const links = node(panel, 'div', 'music-links');
  if (!remote) links.hidden = true;
  node(links, 'h3', 'menu-sub', 'Muzyka z linku');
  const linkRow = node(links, 'div', 'music-link');
  const linkBox = node(linkRow, 'textarea', 'music-link-box');
  Object.assign(linkBox, { rows: 2, placeholder: 'Wklej link do muzyki', spellcheck: false, maxLength: 20000, enterKeyHint: 'done' });
  linkBox.setAttribute('aria-label', 'Wklej link do muzyki');
  linkBox.setAttribute('autocapitalize', 'off');
  linkBox.setAttribute('autocorrect', 'off');
  linkBox.setAttribute('autocomplete', 'off');
  const addBtn = node(linkRow, 'button', 'menu-value', 'Dodaj');
  addBtn.type = 'button';
  const linkMsg = node(links, 'p', 'music-msg');
  node(links, 'p', 'music-help', LINK_HELP);
  const srcList = node(links, 'ul', 'music-sources');
  const share = node(links, 'button', 'menu-action music-share', 'Udostępnij ekipie');
  share.type = 'button';
  const shareHook = () => (typeof window.__sesjaShareMusic === 'function' ? window.__sesjaShareMusic : null);

  function submitLinks() {
    if (!remote) return;
    if (!linkBox.value.trim()) { linkMsg.textContent = 'Najpierw wklej link w pole.'; return; }
    const { added, invalid } = remote.add(linkBox.value);
    if (added > 0) linkBox.value = '';
    linkMsg.textContent = added === 0 ? 'To nie wygląda na link. Potrzebny adres zaczynający się od https://'
      : invalid > 0 ? `Dodano ${added}, pominięto ${invalid} (to nie linki).` : '';
  }
  addBtn.addEventListener('click', submitLinks);
  linkBox.addEventListener('keydown', (e) => {
    e.stopPropagation();                                 // gra nie widzi klawiszy pisanych w polu (M, Esc, strzałki)
    if (e.code === 'Escape') linkBox.blur();
    else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitLinks(); }
  });
  linkBox.addEventListener('keyup', e => e.stopPropagation());
  share.addEventListener('click', () => {
    const hook = shareHook();
    if (!hook) return;
    const list = player.getSharedSources();
    if (!list.length) return;
    try {
      const res = hook(list) || { players: 1, sent: list.length };
      const n = Number.isFinite(res.sent) ? res.sent : list.length;
      linkMsg.textContent = res.wait ? 'Chwilę: linki poszły przed momentem.'
        : !res.players ? 'Nikt z ekipy nie odebrał: nikogo nie ma w pokoju albo ma starszą wersję gry.'
        : `Wysłano ekipie: ${n === 1 ? '1 link' : `linki (${n})`}.`;
    }
    catch { linkMsg.textContent = 'Nie udało się wysłać linków ekipie.'; }
  });

  const srcButton = (parent, text, label, fn) => {
    const b = node(parent, 'button', 'menu-value music-source-btn', text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
  };
  function renderSources(sources) {
    srcList.textContent = '';
    for (const src of sources) {
      const li = node(srcList, 'li', `music-source ${src.state}`);
      const head = node(li, 'div', 'music-source-head');
      node(head, 'span', 'music-source-name', src.label);
      node(head, 'span', 'music-source-count', src.state === 'ok' ? countText(src.count) : SOURCE_STATE[src.state] || '');
      if (src.host) node(li, 'p', 'music-source-host', src.host);
      if (src.message) node(li, 'p', 'music-source-msg', src.message);
      const acts = node(li, 'div', 'music-source-actions');
      if (src.state === 'offered') {
        srcButton(acts, 'Dodaj', `Dodaj ${src.label}`, () => remote.accept(src.id));
        srcButton(acts, 'Odrzuć', `Odrzuć ${src.label}`, () => remote.remove(src.id));
      } else {
        const again = srcButton(acts, 'Odśwież listę', `Odśwież listę ${src.label}`, () => remote.refresh(src.id));
        again.disabled = src.state === 'loading';
        if (src.origin !== 'site') srcButton(acts, 'Usuń', `Usuń ${src.label}`, () => remote.remove(src.id));
      }
    }
    const hook = shareHook();
    const can = !!hook && player.getSharedSources().length > 0;
    share.disabled = !can;
    share.textContent = !hook ? 'Udostępnij ekipie (wkrótce)' : can ? 'Udostępnij ekipie' : 'Udostępnij ekipie (najpierw dodaj link)';
  }

  const now = node(panel, 'p', 'music-now');
  const msg = node(panel, 'p', 'music-msg');
  const list = node(panel, 'ol', 'music-list');

  const controls = node(panel, 'div', 'music-controls');
  const button = (text, label, fn) => {
    const b = node(controls, 'button', 'menu-value', text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    return b;
  };
  button('⏮', 'Poprzedni', () => player.prev());
  const playBtn = button('▶', 'Graj', () => player.toggle());
  button('⏭', 'Następny', () => player.next());

  const volRow = node(panel, 'div', 'menu-item');
  node(volRow, 'span', 'menu-label', 'Głośność muzyki');
  const vol = node(volRow, 'input', 'menu-range');
  Object.assign(vol, { type: 'range', min: 0, max: 1, step: VOLUME_STEP });
  const volOut = node(volRow, 'span', 'menu-out');
  const setVol = (v) => {
    const q = Math.round(Math.min(1, Math.max(0, v)) / VOLUME_STEP) * VOLUME_STEP;
    onVolume(Math.round(q * 1000) / 1000);
    showVol();
  };
  const showVol = () => { vol.value = String(getVolume()); volOut.textContent = `${Math.round(getVolume() * 100)}%`; };
  vol.addEventListener('input', () => setVol(Number(vol.value)));

  const help = node(panel, 'p', 'music-help', 'Pad: A graj/pauza, gałka ← → utwór, krzyżak ↑ ↓ głośność, B zamyka. Pliki i linki dodajesz palcem albo myszą.');
  panel.insertBefore(links, help);            // odtwarzacz u góry, linki pod nim: do grania nie trzeba przewijać
  const close = node(panel, 'button', 'menu-action', 'Wróć do gry');
  close.type = 'button';
  close.addEventListener('click', () => api.close());

  let open = false, stickLatch = 0;

  function render() {
    const st = player.state();
    now.textContent = st.track ? `${st.playing ? 'Gra' : 'Pauza'}: ${st.track}` : 'Lista jest pusta';
    msg.textContent = [st.message, st.note].filter(Boolean).join(' · ');
    playBtn.textContent = st.playing ? '⏸' : '▶';
    playBtn.setAttribute('aria-label', st.playing ? 'Pauza' : 'Graj');
    list.textContent = '';
    if (remote) renderSources(st.sources || []);
    st.items.forEach((name, i) => {
      const bad = !!(st.tracks && st.tracks[i] && st.tracks[i].bad);
      const li = node(list, 'li', `music-track${i === st.index ? ' current' : ''}${bad ? ' bad' : ''}`);
      const sel = node(li, 'button', 'music-name', name);
      if (bad) node(sel, 'span', 'music-bad', 'nie da się odtworzyć');
      sel.type = 'button';
      sel.addEventListener('click', () => player.select(i));
      const rm = node(li, 'button', 'music-remove', '×');
      rm.type = 'button';
      rm.setAttribute('aria-label', `Usuń ${name}`);
      rm.addEventListener('click', () => player.remove(i));
    });
    showVol();
  }
  player.onChange(() => { if (open) render(); });

  function onKey(e) {
    if (!open) return;
    if (e.target === file || e.target === linkBox) return;
    // przycisk wybrany klawiszem Tab: Enter i Spacja naciskają go, gra tego klawisza nie widzi
    const t = e.target;
    if ((e.code === 'Enter' || e.code === 'Space') && t && t.tagName === 'BUTTON' && panel.contains(t) && t.matches(':focus-visible')) {
      e.stopImmediatePropagation();
      return;
    }
    const act = {
      ArrowLeft: () => player.prev(), ArrowRight: () => player.next(),
      ArrowUp: () => setVol(getVolume() + VOLUME_STEP), ArrowDown: () => setVol(getVolume() - VOLUME_STEP),
      Enter: () => player.toggle(), Space: () => player.toggle(),
    }[e.code];
    if (!act) return;                       // M i Esc idą dalej do klawiatury gry
    if (!e.repeat || e.code.startsWith('Arrow')) act();
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  window.addEventListener('keydown', onKey, true);

  const api = {
    open() {
      if (open) return;
      open = true;
      stickLatch = 0;
      render();
      wrap.classList.add('on');
    },
    close() {
      if (!open) return;
      open = false;
      wrap.classList.remove('on');
      onClose();
    },
    isOpen: () => open,
    // Pad w otwartym panelu (input po stepInput): A graj/pauza, gałka ← → utwór, krzyżak ↑ ↓ głośność, B zamyka.
    pad(input) {
      if (!open) return;
      if (input.pressed.jump) player.toggle();
      if (input.pressed.marker) setVol(getVolume() + VOLUME_STEP);
      if (input.pressed.recall) setVol(getVolume() - VOLUME_STEP);
      const dir = input.steer >= PAD_STICK ? 1 : input.steer <= -PAD_STICK ? -1 : 0;
      if (dir !== 0 && dir !== stickLatch) { if (dir > 0) player.next(); else player.prev(); }
      stickLatch = dir;
      if (input.pressed.grab) api.close();
    },
    refresh: () => { if (open) render(); },
  };
  return api;
}
