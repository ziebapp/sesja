import { DT } from '../vehicles/params.js';

// Pętla stałego kroku. Długa przerwa (karta w tle) nie jest nadrabiana:
// po przekroczeniu maxSteps reszta akumulatora jest porzucana.
export function createLoop({ step, render, dt = DT, maxSteps = 8 }) {
  let last = null, acc = 0;
  return {
    tick(nowMs) {
      if (last === null) { last = nowMs; render(0); return; }
      acc += Math.max(0, (nowMs - last) / 1000);
      last = nowMs;
      let n = 0;
      while (acc >= dt - 1e-9) {
        if (n >= maxSteps) { acc = 0; break; }
        step(dt); acc -= dt; n++;
      }
      if (acc < 0) acc = 0;
      render(Math.min(acc / dt, 0.999999));
    },
  };
}
