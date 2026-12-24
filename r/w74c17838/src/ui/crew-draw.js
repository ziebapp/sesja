// [znajdź] Gracze ekipy na płótnie mapy (minimapa i duża mapa): kropka w kolorze bluzy z obwódką w kolorze gracza
// (czarna bluza na ciemnej mapie zostaje widoczna), a poza promieniem minimapy grot na obwodzie w stronę gracza.
// Kontekst 2D podany z zewnątrz (w testach atrapa); bez DOM.
import { clampToCircle, tagName } from './crew-find.js';

const INK = '#2a2119', LIGHT = '#fff8ec';
const TAU = Math.PI * 2;

// Kropka gracza: wypełnienie hoodie (kolor bluzy), obwódka color (kolor gracza w pokoju).
export function drawPlayerDot(ctx, x, y, r, o) {
  const ring = (o && o.color) || LIGHT;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = (o && (o.hoodie || o.color)) || LIGHT;
  ctx.fill();
  ctx.lineWidth = 3.5; ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.lineWidth = 1.75; ctx.strokeStyle = ring;
  ctx.stroke();
}

// Grot na obwodzie: czubkiem w kierunku angle (0 = w górę, zgodnie z zegarem), w kolorze gracza.
export function drawPlayerPointer(ctx, x, y, s, angle, o) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -s); ctx.lineTo(0.8 * s, 0.7 * s); ctx.lineTo(-0.8 * s, 0.7 * s);
  ctx.closePath();
  ctx.fillStyle = (o && o.color) || LIGHT;
  ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = INK; ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

// Minimapa: toMini(x, z) → [sx, sy] w kole o promieniu R. Zwraca { dots, pointers }.
export function drawCrewMini(ctx, others, toMini, R) {
  let dots = 0, pointers = 0;
  for (const o of others || []) {
    if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.z)) continue;
    const [sx, sy] = toMini(o.x, o.z);
    const c = clampToCircle(sx, sy, R, R, R - 7);
    if (c.clamped) { drawPlayerPointer(ctx, c.x, c.y, 6, c.angle, o); pointers++; }
    else { drawPlayerDot(ctx, c.x, c.y, 4.5, o); dots++; }
  }
  return { dots, pointers };
}

// Duża mapa: kropka i nazwa nad nią przy każdym powiększeniu (podpisy spotów idą w bok, więc się nie nakładają).
// toScreen(x, z) → [sx, sy]; visible(sx, sy) → czy w kadrze. Zwraca liczbę kropek.
export function drawCrewMap(ctx, others, toScreen, visible) {
  let dots = 0;
  ctx.font = '700 12px system-ui,-apple-system,sans-serif';
  ctx.textAlign = 'center';
  for (const o of others || []) {
    if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.z)) continue;
    const [ox, oy] = toScreen(o.x, o.z);
    if (!visible(ox, oy)) continue;
    drawPlayerDot(ctx, ox, oy, 6, o);
    if (o.name) {
      const name = tagName(o.name);
      ctx.lineWidth = 3; ctx.strokeStyle = INK;
      ctx.strokeText(name, ox, oy - 15);
      ctx.fillStyle = o.color || LIGHT;
      ctx.fillText(name, ox, oy - 15);
    }
    dots++;
  }
  return dots;
}
