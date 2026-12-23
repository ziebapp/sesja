// Zdalni riderzy na scenie: jeden model na gracza (tworzony przy wejściu, zwalniany przy wyjściu),
// położenie i poza z bufora migawek, tani cień kontaktowy, podpis z nickiem nad głową.
// Nie zderzają się z lokalnym riderem (pierwsza wersja gry wspólnej).
import * as THREE from 'three';
import { createModelFor } from '../rider/models.js';
import { VEHICLE_IDS } from '../vehicles/ids.js';
import { lensParams, lensScreenFromSource } from '../scene/lens.js';
import { createInterp, createRemoteView, pushSnapshot, sampleInterp, trimInterp, LABEL } from './interp.js';
import { SLOT_COLORS, ROOM_MAX } from './room.js';
import { createRemoteFoil, fadeMaterials } from '../foil/foil-remote.js';   // FOIL: zdalny rider na pump foilu
import { tagStyle, tagName } from '../ui/crew-find.js';            // [znajdź] podpis czytelny z daleka
import { outfitColors, cssColor } from '../rider/outfit.js';   // [znajdź] kolor bluzy na kropkę mapy

const SHADOW_DIST = 60;      // m od kamery: dalej cień kontaktowy nie jest liczony
const AWAY_TEXT = ' (nieobecny)';

export function createRemotes({ scene, labelRoot }) {
  const bySlot = new Array(ROOM_MAX).fill(null);
  const dots = [];                                   // kropki na minimapę: ta sama tablica co klatkę
  // [znajdź] kropka niesie też: miejsce w pokoju, wysokość, kolor bluzy, sprzęt, nieobecność, czy ma podpis nad głową (tag),
  // rzut na ekran (front, sx, sy w px) i położenie w układzie kamery (cx, cy, cz) — z tego powstają strzałki przy krawędzi
  const dotPool = Array.from({ length: ROOM_MAX }, () => ({ x: 0, y: 0, z: 0, color: '#fff', name: '', slot: 0, hoodie: '#fff', vehicle: 0,
    away: false, tag: false, front: false, sx: 0, sy: 0, cx: 0, cy: 0, cz: 0 }));
  const v = new THREE.Vector3(), vc = new THREE.Vector3();
  const hoodieOf = outfit => cssColor(outfitColors(outfit)[0].hex);
  const foils = createRemoteFoil({ scene });         // FOIL
  let lastNow = null;

  function labelText(r) {
    r.name.textContent = tagName(r.nick, 16) + (r.away ? AWAY_TEXT : '');   // [znajdź] nazwa oczyszczona (crew-find.js)
  }

  // Model zdalnego ridera dla numeru sprzętu z migawki (vehicles/ids.js); bez cienia słońca.
  function build(r, vehicle) {
    const model = createModelFor(VEHICLE_IDS[vehicle]);
    model.setOutfit(r.outfit);                       // strój zostaje przy zmianie sprzętu (rama roweru w swoim kolorze)
    if (r.setup) model.setSetup(r.setup);            // deska gracza: najwyżej jedna tekstura więcej, wspólna dla tej samej grafiki
    const mats = new Set();
    model.group.traverse((o) => { if (o.isMesh) { o.castShadow = false; mats.add(o.material); } });
    model.group.visible = false;
    scene.add(model.group, model.shadow);
    r.model = model; r.mats = [...mats]; r.vehicle = vehicle; r.faded = false;
  }

  function dispose(r) {
    foils.drop(r);                                   // FOIL: kilwater zdalnego ridera
    disposeModel(r);
    r.label.remove();
  }

  function disposeModel(r) {
    foils.modelGone(r);                              // FOIL: siatka foila znika razem z modelem
    scene.remove(r.model.group, r.model.shadow);
    const mats = new Set();
    r.model.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.skeleton) o.skeleton.dispose();
      if (o.material) mats.add(o.material);
    });
    for (const m of mats) m.dispose();
    r.model.boardLook.dispose();                       // oddaje grafikę deski (wspólną dla graczy z tą samą deską)
    r.model.shadow.geometry.dispose();
    r.model.shadow.material.dispose();
  }

  function setAlpha(r, a) {
    const faded = a < 0.999;
    if (faded !== r.faded) {
      r.faded = faded;
      for (const m of r.mats) { m.transparent = faded; m.depthWrite = true; m.needsUpdate = true; if (!faded) m.opacity = 1; }
    }
    if (faded) for (const m of r.mats) m.opacity = a;
  }

  const api = {
    add({ slot, nick, away, outfit, setup }) {
      if (bySlot[slot]) api.remove(slot);
      const label = document.createElement('div');
      label.className = 'mp-label';
      label.style.setProperty('--c', SLOT_COLORS[slot]);
      const name = document.createElement('span');
      name.className = 'mp-label-name';
      const trick = document.createElement('span');
      trick.className = 'mp-label-trick';
      label.append(name, trick);
      labelRoot.append(label);
      const r = { slot, nick, away: !!away, outfit, setup, model: null, mats: null, vehicle: 0, faded: false, label, name, trick,
        interp: createInterp(), view: createRemoteView(), color: SLOT_COLORS[slot], shownTrick: '', shownAt: '', labelOn: false,
        hoodie: hoodieOf(outfit) };
      build(r, 0);
      labelText(r);
      bySlot[slot] = r;
      return r;
    },
    remove(slot) {
      const r = bySlot[slot];
      if (!r) return;
      bySlot[slot] = null;
      dispose(r);
    },
    setInfo({ slot, nick, away, outfit, setup }) {
      const r = bySlot[slot];
      if (!r) return;
      r.nick = nick; r.away = !!away;
      if (outfit) { r.outfit = outfit; r.model.setOutfit(outfit); r.hoodie = hoodieOf(outfit); }
      if (setup) { r.setup = setup; r.model.setSetup(setup); }
      labelText(r);
    },
    nick(slot) { return bySlot[slot] ? bySlot[slot].nick || 'Gracz' : 'Gracz'; },
    color(slot) { return SLOT_COLORS[slot]; },
    push(slot, msg, now) { const r = bySlot[slot]; if (r) pushSnapshot(r.interp, msg, now); },
    count() { let n = 0; for (const r of bySlot) if (r) n++; return n; },
    // Co klatkę: modele, cienie i podpisy. w, h: rozmiar widoku w pikselach CSS.
    // lensDiag: połowa kąta obiektywu po przekątnej (0 = bez obiektywu) — podpisy idą przez to samo odwzorowanie co obraz.
    update(now, camera, world, w, h, lensDiag = 0) {
      dots.length = 0;
      const dt = lastNow === null ? 0 : Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      const lp = lensDiag > 0 ? lensParams(w / h, lensDiag) : null;
      for (const r of bySlot) {
        if (!r) continue;
        const view = sampleInterp(r.interp, now, r.view);
        trimInterp(r.interp, now);
        // sprzęt z migawki: inny niż narysowany → nowy model (deska / BMX)
        if (view.visible && VEHICLE_IDS[view.vehicle] && view.vehicle !== r.vehicle) { disposeModel(r); build(r, view.vehicle); }
        const g = r.model.group;
        if (!view.visible) { foils.update(r, view, world, dt, Infinity); g.visible = false; r.model.shadow.visible = false; if (r.labelOn) { r.labelOn = false; r.label.classList.remove('on'); } continue; }
        g.visible = true;
        r.model.apply(view.pose, view, null, 1);
        const alpha = r.away ? Math.min(view.alpha, 0.45) : view.alpha;
        const cp = camera.position;
        const dist = Math.hypot(view.x - cp.x, view.y - cp.y, view.z - cp.z);
        foils.update(r, view, world, dt, dist);      // FOIL: deska-foil, przechył i kilwater zdalnego ridera
        fadeMaterials(r);                            // FOIL: deska-foil blednie razem z riderem
        setAlpha(r, alpha);
        if (dist < SHADOW_DIST && alpha > 0.5) r.model.placeShadow(world);
        else r.model.shadow.visible = false;
        const d = dotPool[dots.length];
        d.x = view.x; d.z = view.z; d.color = r.color; d.name = r.nick || 'Gracz';
        d.y = view.y; d.slot = r.slot; d.hoodie = r.hoodie; d.vehicle = r.vehicle; d.away = r.away;   // [znajdź]
        dots.push(d);

        // podpis: rzut punktu nad głową na ekran
        // [znajdź] podpis ma stały rozmiar od 25 m i blednie tuż przy kamerze; dalej niż 40 m i poza kadrem zastępuje go
        // strzałka przy krawędzi ekranu (ui/crew-hud.js), która czyta d.tag, d.front, d.sx, d.sy i d.cx, d.cy, d.cz
        const tag = tagStyle(dist), fade = tag.opacity;
        vc.set(view.x, view.y + LABEL.height, view.z).applyMatrix4(camera.matrixWorldInverse);
        d.cx = vc.x; d.cy = vc.y; d.cz = vc.z;
        v.set(view.x, view.y + LABEL.height, view.z).project(camera);
        if (lp && v.z > -1 && v.z < 1) lensScreenFromSource(v.x, v.y, w / h, lp, v);
        d.front = v.z > -1 && v.z < 1;
        d.sx = (v.x * 0.5 + 0.5) * w; d.sy = (-v.y * 0.5 + 0.5) * h;
        const on = fade > 0 && v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
        d.tag = on;
        if (on !== r.labelOn) { r.labelOn = on; r.label.classList.toggle('on', on); }
        if (!on) continue;
        const sx = Math.round((v.x * 0.5 + 0.5) * w), sy = Math.round((-v.y * 0.5 + 0.5) * h);
        const op = Math.round(fade * Math.max(0.4, alpha) * 20) / 20;
        const sc = Math.round(tag.scale * 20) / 20;
        const at = sx * 100000 + sy + op + sc * 1e10;
        if (at !== r.shownAt) {
          r.shownAt = at;
          r.label.style.transform = `translate(${sx}px,${sy}px) translate(-50%,-100%)${sc !== 1 ? ` scale(${sc})` : ''}`;
          r.label.style.opacity = String(op);
        }
        if (view.trick !== r.shownTrick) { r.shownTrick = view.trick; r.trick.textContent = view.trick; }
      }
      return dots;
    },
    dots: () => dots,
    clear() { for (let s = 0; s < ROOM_MAX; s++) api.remove(s); dots.length = 0; },
    get: slot => bySlot[slot],
    foils,
  };
  return api;
}
