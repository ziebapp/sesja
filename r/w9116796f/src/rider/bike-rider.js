// Rider na BMX: ciało wspólne z deską (rider.js), sprzętem jest rower (bike-model.js),
// a ruch liczy motion-bike.js. Zwraca to samo api co createRiderModel.
import { createRiderModel } from './rider.js';
import { createBikeModel } from './bike-model.js';
import { createBikeMotion, stepBikeMotion, fitHands } from './motion-bike.js';
import { SHADOW } from './shadow-shape.js';
import { BIKE } from './bike-geometry.js';
import { Quaternion, Vector3 } from 'three';

const UP = new Vector3(0, 1, 0), Q = new Quaternion();

// Sprzęt dla createRiderModel({ gear }). colors: kolory roweru (BIKE_COLORS w bike-model.js).
export function createBikeGear({ colors } = {}) {
  const bike = createBikeModel({ colors });
  const motion = createBikeMotion();
  const at = { x: 0, z: 0, yaw: 0 };
  // rower odłożony na czas niesienia ławki: zostaje w miejscu podniesienia (położenie w świecie)
  const park = { on: false, x: 0, y: 0, z: 0, yaw: 0 };
  let hands = null;
  const drawn = [[0, 0, 0], [0, 0, 0]];
  return {
    group: bike.group, motion, bike,
    shadowLength: (BIKE.wheelbase + 2 * BIKE.wheelR * 0.8) / SHADOW.length,
    step(pose, rider, dt, group) {
      at.x = group.position.x; at.z = group.position.z; at.yaw = group.rotation.y;
      return stepBikeMotion(motion, pose, rider, dt, at);
    },
    place(rig, pose, group) {
      bike.pose(rig);
      const carrying = pose.carry > 0;
      if (carrying && !park.on) { park.x = group.position.x; park.y = group.position.y; park.z = group.position.z; park.yaw = group.rotation.y; }
      park.on = carrying;
      if (!carrying) return;
      const dx = park.x - group.position.x, dz = park.z - group.position.z, a = group.rotation.y, c = Math.cos(a), s = Math.sin(a);
      bike.group.position.set(dx * c - dz * s, park.y - group.position.y + rig.board.p[1], dx * s + dz * c);
      bike.group.quaternion.premultiply(Q.setFromAxisAngle(UP, park.yaw - a));
    },
    // po nałożeniu pozy na siatkę z pliku: gdzie naprawdę są dłonie
    after(rig, skin) {
      if (!hands) {
        hands = ['handL', 'handR'].map(n => skin.rig.entries.find(e => e.motion === n));
        if (!hands[0] || !hands[1]) return;
      }
      for (let i = 0; i < 2; i++) { const p = hands[i].p; drawn[i][0] = p.x; drawn[i][1] = p.y; drawn[i][2] = p.z; }
      fitHands(motion, drawn);
    },
    dispose: bike.dispose,
  };
}

export function createBikeRiderModel(opts = {}) {
  return createRiderModel({ ...opts, gear: createBikeGear(opts) });
}
