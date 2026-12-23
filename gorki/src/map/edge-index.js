// Indeks krawędzi grindowych w siatce poziomej (x, z). edgeId to indeks krawędzi w tablicy wejściowej;
// krawędzie wstawione później przez replaceObject dostają kolejne edgeId (stare edgeId obiektu przestają działać).
// nearest: odległość `dist` i promień liczone poziomo (jak w atrapie świata); spośród krawędzi w promieniu
// wygrywa ta, której punkt jest najbliżej w 3D (pionowo najbliższa z kilku nad sobą).
const EPS = 1e-12;
const OFF = 1 << 20;

const cellKey = (ix, iz) => (ix + OFF) * 2097152 + (iz + OFF);

export function createEdgeIndex(edges, cell = 4) {
  const segEdge = [], segU0 = [], segLen = [], seg = [];   // seg: x0,y0,z0,x1,y1,z1; segEdge −1 = usunięty
  const edgeFirst = [], edgeCount = [], edgeLen = [];
  const slots = [];                                       // edgeId → krawędź albo null (wymieniona/usunięta)
  const byObj = new Map();                                // obj → [edgeId]
  const grid = new Map();
  let live = 0;

  function cellsOf(s, fn) {
    const o = s * 6;
    const ix0 = Math.floor(Math.min(seg[o], seg[o + 3]) / cell), ix1 = Math.floor(Math.max(seg[o], seg[o + 3]) / cell);
    const iz0 = Math.floor(Math.min(seg[o + 2], seg[o + 5]) / cell), iz1 = Math.floor(Math.max(seg[o + 2], seg[o + 5]) / cell);
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) fn(cellKey(ix, iz));
  }

  // Nowa krawędź dostaje kolejny edgeId; edgeId istniejących krawędzi się nie zmienia.
  function addEdge(e) {
    const id = slots.length, p = e.pts, n = p.length / 3;
    const segs = e.closed ? n : n - 1;
    slots.push(e);
    edgeFirst.push(segEdge.length);
    let u = 0;
    for (let i = 0; i < segs; i++) {
      const a = i * 3, b = ((i + 1) % n) * 3;
      const len = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
      if (!(len > EPS)) continue;
      const s = segEdge.length;
      segEdge.push(id); segU0.push(u); segLen.push(len);
      seg.push(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2]);
      u += len;
      cellsOf(s, k => {
        let list = grid.get(k);
        if (!list) grid.set(k, list = []);
        list.push(s);
      });
    }
    edgeCount.push(segEdge.length - edgeFirst[id]);
    edgeLen.push(u);
    let ids = byObj.get(e.obj);
    if (!ids) byObj.set(e.obj, ids = []);
    ids.push(id);
    live++;
  }

  function removeObject(objId) {
    const ids = byObj.get(objId);
    if (!ids) return;
    byObj.delete(objId);
    for (const id of ids) {
      for (let s = edgeFirst[id], end = s + edgeCount[id]; s < end; s++) {
        cellsOf(s, k => {
          const list = grid.get(k), i = list.indexOf(s);
          list.splice(i, 1);
          if (!list.length) grid.delete(k);
        });
        segEdge[s] = -1;
      }
      slots[id] = null;
      live--;
    }
  }

  function replaceObject(objId, newEdges) {
    removeObject(objId);
    for (const e of newEdges) addEdge(e);
  }

  edges.forEach(addEdge);

  let stamp = new Uint32Array(0);
  let query = 0;

  function fillPoint(s, t, out) {
    const o = s * 6, L = segLen[s];
    const dx = seg[o + 3] - seg[o], dy = seg[o + 4] - seg[o + 1], dz = seg[o + 5] - seg[o + 2];
    out.px = seg[o] + dx * t; out.py = seg[o + 1] + dy * t; out.pz = seg[o + 2] + dz * t;
    out.tx = dx / L; out.ty = dy / L; out.tz = dz / L;
    return out;
  }

  function nearest(x, y, z, radius, out) {
    if (!(radius >= 0) || !Number.isFinite(x + y + z)) return false;
    if (stamp.length < segEdge.length) { stamp = new Uint32Array(segEdge.length * 2); query = 0; }
    query = (query + 1) >>> 0;
    if (query === 0) { stamp.fill(0); query = 1; }
    let best = -1, bestT = 0, bestScore = Infinity, bestDist = 0;
    const r2 = radius * radius;
    const ix0 = Math.floor((x - radius) / cell), ix1 = Math.floor((x + radius) / cell);
    const iz0 = Math.floor((z - radius) / cell), iz1 = Math.floor((z + radius) / cell);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = grid.get(cellKey(ix, iz));
        if (!list) continue;
        for (const s of list) {
          if (stamp[s] === query) continue;
          stamp[s] = query;
          const o = s * 6;
          const x0 = seg[o], y0 = seg[o + 1], z0 = seg[o + 2];
          const dx = seg[o + 3] - x0, dy = seg[o + 4] - y0, dz = seg[o + 5] - z0;
          const h2 = dx * dx + dz * dz;
          let t = h2 > EPS ? ((x - x0) * dx + (z - z0) * dz) / h2
                           : ((x - x0) * dx + (y - y0) * dy + (z - z0) * dz) / (h2 + dy * dy);
          t = Math.min(1, Math.max(0, t));
          const ex = x0 + dx * t - x, ez = z0 + dz * t - z, ey = y0 + dy * t - y;
          const d2 = ex * ex + ez * ez;
          if (d2 > r2) continue;
          const score = d2 + ey * ey;
          if (score < bestScore || (score === bestScore && s < best)) {
            best = s; bestT = t; bestScore = score; bestDist = Math.sqrt(d2);
          }
        }
      }
    }
    if (best < 0) return false;
    const id = segEdge[best];
    fillPoint(best, bestT, out);
    out.edgeId = id; out.u = segU0[best] + bestT * segLen[best]; out.dist = bestDist;
    out.length = edgeLen[id]; out.type = slots[id].type; out.mat = slots[id].mat;
    return true;
  }

  function pointAt(edgeId, u, out) {
    if (!Number.isInteger(edgeId) || edgeId < 0 || edgeId >= slots.length || !slots[edgeId]) return false;
    const L = edgeLen[edgeId], count = edgeCount[edgeId];
    if (!(L > 0) || !Number.isFinite(u)) return false;
    if (slots[edgeId].closed) u = ((u % L) + L) % L;
    else if (u < 0 || u > L) return false;
    // ostatni segment krawędzi z u0 ≤ u
    let lo = edgeFirst[edgeId], hi = lo + count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segU0[mid] <= u) lo = mid; else hi = mid - 1;
    }
    fillPoint(lo, Math.min(1, Math.max(0, (u - segU0[lo]) / segLen[lo])), out);
    return true;
  }

  return {
    nearest, pointAt, replaceObject, removeObject,
    get count() { return live; },
  };
}
