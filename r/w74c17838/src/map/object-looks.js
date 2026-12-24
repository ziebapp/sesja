// Wygląd obiektów małej architektury rysowany shaderem budynków (siatka detali strefy) zamiast gładkiego koloru.
//   fieldstone: murek oporowy z okrągłych kamieni polnych w ciemnej zaprawie, z płaską betonową nakrywą
//               (przy chodniku obok parku przy Rynku). Bryła i krawędzie grindu bez zmian (ledge z furniture.js).
// Układ atrybutów jak w landmarks.js: [kolor ×3, aBld ×4, aBld2 ×3, aTex ×4]. Bez three.js.
import { X } from './lm-glsl.js';
import { hexToRgb, srgbToLinear } from '../scene/palette.js';

export const OBJECT_LOOKS = ['fieldstone'];
export const FIELDSTONE = { coping: 0xb4b1a8 };
const lin = (h) => hexToRgb(h).map(srgbToLinear);

// shapes: bryły z collisionShapesFor(obj) (prostopadłościany { cx, cy, cz, sx, sy, sz, rot }).
export function drawFieldstoneLedge(obj, buf, shapes) {
  const cop = lin(FIELDSTONE.coping), seed = ((Math.abs(obj.p[0]) * 0.731 + Math.abs(obj.p[1]) * 0.377) % 1);
  for (const b of shapes) {
    if (b.kind !== 'box') continue;
    const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
    const at = (lx, ly, lz) => [b.cx + lx * c + lz * s, b.cy + ly, b.cz - lx * s + lz * c];
    const x = b.sx / 2, y = b.sy / 2, z = b.sz / 2, H = b.sy;
    const side = (u, v) => [...cop, u, v, 0, H, 13, X.FIELDSTONE, seed, 0, 0, 0, 0];
    const flat = [...cop, 0, 0, 0, 0, 5, 3, 0, 0, 0, 0, 0];
    buf.quad(at(-x, y, -z), at(x, y, -z), at(x, y, z), at(-x, y, z), [0, 1, 0], flat);
    const wall = (p, q, n, len, u0) => buf.quad(at(p[0], -y, p[1]), at(q[0], -y, q[1]), at(q[0], y, q[1]), at(p[0], y, p[1]), n,
      side(u0, 0), side(u0 + len, 0), side(u0 + len, H), side(u0, H));
    wall([x, -z], [x, z], [c, 0, -s], b.sz, 0);
    wall([-x, z], [-x, -z], [-c, 0, s], b.sz, b.sz + b.sx);
    wall([x, z], [-x, z], [s, 0, c], b.sx, b.sz);
    wall([-x, -z], [x, -z], [-s, 0, -c], b.sx, 2 * b.sz + b.sx);
  }
}
