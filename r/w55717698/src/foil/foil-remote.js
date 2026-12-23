// Pump foil u zdalnych riderów (gra wspólna): rider z migawki ze znacznikiem foila (view.foil, view.foilRoll z
// net/interp.js) stoi na desce-foilu na swojej wysokości nad wodą, przechylony wokół skrzydła, z kilwaterem.
// Ta sama siatka i ta sama woda co u gracza (foil-board.js, foil-fx.js), ale oszczędnie: kilwater i bryzgi ma
// najwyżej REMOTE_FOIL.fxMax zdalnych naraz, tylko bliżej niż fxDist od kamery, z małą pulą kropel.
// Stan trzymany w r.foilView (r: wpis zdalnego ridera z net/remotes.js: { model, … }).
import { Surface } from '../vehicles/params.js';
import { FOIL } from '../vehicles/foil.js';
import { attachFoilBoard, WING_DEPTH, FOIL_BOARD } from './foil-board.js';
import { createFoilFx } from './foil-fx.js';

export const REMOTE_FOIL = { fxMax: 3, fxDist: 70, particles: 60, fade: 2, probeUp: 1.2, probeDown: 1.6 };

// Lustro wody pod zdalnym riderem: sonda świata w jego miejscu; bez wody pod spodem (brzeg, opóźnienie obrazu)
// zostaje ostatnie znane, a na samym początku wysokość jazdy z parametrów.
const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
export function remoteWaterY(world, view, last = null, C = REMOTE_FOIL) {
  if (world && world.probeGround(view.x, view.y, view.z, C.probeUp, C.probeDown, ground) && ground.surface === Surface.WATER) {
    // teren: sonda trafia w dno, tafla leży wyżej (world.waterLevel)
    const w = world.waterLevel ? world.waterLevel(view.x, view.z) : null;
    return w === null || !Number.isFinite(w) ? ground.y : w;
  }
  return last !== null && Number.isFinite(last) ? last : view.y - FOIL.rideH;
}

// Blednięcie zdalnego ridera (net/remotes.js: r.mats zebrane przy budowie modelu) ma objąć też deskę-foil,
// dokładaną później. true: materiał deski doszedł do listy i blednięcie trzeba nałożyć od nowa.
export function fadeMaterials(r) {
  const st = r.foilView, m = st && st.board && st.board.mesh ? st.board.mesh.material : null;
  if (!m || !r.mats || r.mats.includes(m)) return false;
  r.mats.push(m);
  r.faded = false;
  return true;
}

export function createRemoteFoil({ scene, attach = attachFoilBoard, makeFx = createFoilFx }) {
  let fxCount = 0;
  const mastAt = { x: 0, z: 0 };

  function freeFx(st) {
    if (!st.fx) return;
    st.fx.dispose(); st.fx = null; fxCount--;
  }

  return {
    get fxCount() { return fxCount; },
    // Co klatkę po model.apply zdalnego ridera. dt: s; dist: odległość od kamery, m.
    update(r, view, world, dt, dist) {
      const st = r.foilView || (r.foilView = { on: false, board: null, model: null, fx: null, waterY: null, idle: 0, splash: false });
      const on = !!view.visible && !!view.foil;
      const g = r.model.group;
      if (on) {
        if (st.model !== r.model) { st.board = attach(r.model); st.model = r.model; }   // nowy model po zmianie sprzętu
        st.board.set(true);
        st.waterY = remoteWaterY(world, view, st.on ? st.waterY : null);
        const splash = view.mode === 'bail', roll = view.foilRoll, yaw = g.rotation.y;
        // obrót wokół skrzydła pod wodą, jak u gracza (foil-game.js)
        g.rotation.z = roll;
        const side = Math.sin(roll) * WING_DEPTH, sy = Math.sin(yaw), cy = Math.cos(yaw);
        g.position.x += -cy * side; g.position.z += sy * side;
        g.position.y -= (1 - Math.cos(roll)) * WING_DEPTH;
        if (!st.fx && fxCount < REMOTE_FOIL.fxMax && dist < REMOTE_FOIL.fxDist) { st.fx = makeFx(scene, { particles: REMOTE_FOIL.particles }); fxCount++; }
        if (st.fx) {
          if (dist > REMOTE_FOIL.fxDist * 1.2) freeFx(st);   // odjechał daleko: miejsce dla bliższego
          else {
            mastAt.x = g.position.x + sy * FOIL_BOARD.mastZ; mastAt.z = g.position.z + cy * FOIL_BOARD.mastZ;
            const cut = !splash && view.y - st.waterY < FOIL.breachH;
            if (splash && !st.splash) st.fx.splash(view.x, st.waterY, view.z, 1);
            st.fx.update(dt, splash ? null : mastAt, st.waterY, yaw, view.speed, cut);
          }
        }
        st.splash = splash; st.idle = 0;
      } else {
        if (st.on) {
          if (st.board && st.model === r.model) st.board.set(false);
          g.rotation.z = 0;
          st.splash = false;
        }
        if (st.fx) {
          // kilwater dogasa po zejściu z wody, potem zwalnia miejsce
          st.fx.update(dt, null, 0, 0, 0, false);
          st.idle += dt;
          if (st.idle > REMOTE_FOIL.fade) freeFx(st);
        }
      }
      st.on = on;
      return st;
    },
    // Model zdalnego ridera zaraz zniknie (zmiana sprzętu): siatka foila idzie razem z nim.
    modelGone(r) {
      const st = r.foilView;
      if (st) { st.board = null; st.model = null; st.on = false; }
    },
    // Gracz wyszedł z pokoju.
    drop(r) {
      const st = r.foilView;
      if (!st) return;
      freeFx(st);
      r.foilView = null;
    },
  };
}
