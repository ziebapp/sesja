// Strefy mapy: domena (suma prostokątów stref i wielokątów łączników) i wybór stref widocznych
// oraz strefy rzucającej cień. Bez three.js.

export const VIEW = { show: 220, hide: 250, casterHyst: 5 };

// Odległość pozioma punktu od prostokąta [minX, minZ, maxX, maxZ]; 0 wewnątrz.
export function distToRect(rect, x, z) {
  const dx = Math.max(rect[0] - x, 0, x - rect[2]);
  const dz = Math.max(rect[1] - z, 0, z - rect[3]);
  return Math.hypot(dx, dz);
}

// Punkt w wielokącie [x0,z0,x1,z1,…] (brzeg należy do wnętrza).
export function pointInPoly(poly, x, z) {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = poly[i], zi = poly[i + 1], xj = poly[j], zj = poly[j + 1];
    const ex = xi - xj, ez = zi - zj, len2 = ex * ex + ez * ez;
    if (len2 > 0) {
      const t = ((x - xj) * ex + (z - zj) * ez) / len2;
      if (t >= 0 && t <= 1 && Math.abs((x - xj) * ez - (z - zj) * ex) <= 1e-9 * Math.sqrt(len2)) return true;
    }
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function inDomain(map, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  for (const zone of map.zones) {
    const r = zone.rect;
    if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) return true;
  }
  for (const link of map.links || []) if (pointInPoly(link.poly, x, z)) return true;
  return false;
}

// prev: poprzedni wynik albo null. Strefa jest widoczna w odległości ≤ show i znika dopiero powyżej hide.
// `caster` to strefa najbliższa (zawsze widoczna); zmiana dopiero, gdy druga jest bliżej o więcej niż casterHyst.
// Rysowanie (build.js) daje cień każdej widocznej strefie, żeby zmiana cienia nie działa się przy riderze.
export function zoneVisibility(zones, x, z, prev, cfg = VIEW) {
  if (zones.length === 1) return { visible: [zones[0].id], caster: zones[0].id };
  const dist = zones.map((zone) => distToRect(zone.rect, x, z));
  const wasVisible = new Set(prev ? prev.visible : []);
  const visible = [];
  zones.forEach((zone, i) => {
    if (dist[i] <= cfg.show || (wasVisible.has(zone.id) && dist[i] <= cfg.hide)) visible.push(zone.id);
  });
  let best = 0;
  for (let i = 1; i < zones.length; i++) if (dist[i] < dist[best]) best = i;
  let caster = zones[best].id;
  const cur = prev ? zones.findIndex((zone) => zone.id === prev.caster) : -1;
  if (cur >= 0 && !(dist[best] < dist[cur] - cfg.casterHyst)) caster = zones[cur].id;
  if (!visible.includes(caster)) visible.push(caster);
  visible.sort((a, b) => zones.findIndex((zone) => zone.id === a) - zones.findIndex((zone) => zone.id === b));
  return { visible, caster };
}
