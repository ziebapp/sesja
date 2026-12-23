// Bryły kolizyjne rampy analitycznej (obiekt `miniramp` z promieniem `r`): fasety po prawdziwym łuku i pełne bryły
// pod podestami. Jazdę po rampie liczy physics/ride-ramp.js ze wzoru; te bryły służą reszcie świata (cień w mapie
// światła, cień ridera, kamera, obrys przy wypieku mapy, ściana dla kogoś, kto podjeżdża z boku albo od tyłu).
// Rury copingu są w indeksie krawędzi (mapa, minimapa, reguła grindów), ale grind po nich i stalle prowadzi
// ride-ramp.js: w obrysie rampy lot i jazdę liczy on, także złapanie rury z lotu z trzymanym Grindem.
import { createPipe, profile } from '../physics/ramp-shape.js';
import { Surface } from '../vehicles/params.js';

export const PIPE_FACETS = 8;

export function pipeShapes(obj, f) {
  const pipe = createPipe({ ...obj, p: [0, 0], rot: 0, y: 0 });
  const w = obj.w / 2, out = [], a = {}, b = {};
  for (const dir of [-1, 1]) {
    for (let i = 0; i < PIPE_FACETS; i++) {
      profile(pipe, dir * (pipe.sA + pipe.arcLen * i / PIPE_FACETS), a);
      profile(pipe, dir * (pipe.sA + pipe.arcLen * (i + 1) / PIPE_FACETS), b);
      out.push(f.ramp([[-w, a.y, a.p], [w, a.y, a.p], [w, b.y, b.p], [-w, b.y, b.p]], Surface.OSB));
    }
    out.push(f.box(0, dir * (pipe.pC + pipe.D / 2), obj.w, pipe.H, pipe.D));
  }
  return out;
}

export const PIPE_COPING_Y = 0.03;      // oś rury nad krawędzią podestu (jak copingLift w params-ramp.js)

// Odcinki rur copingu: [[x, y, z], [x, y, z]] na każdą ścianę.
export function pipeCoping(obj, f) {
  const pipe = createPipe({ ...obj, p: [0, 0], rot: 0, y: 0 }), w = obj.w / 2, y = pipe.H + PIPE_COPING_Y;
  return [-1, 1].map((dir) => [f.pt(-w, y, dir * pipe.pC), f.pt(w, y, dir * pipe.pC)]);
}
