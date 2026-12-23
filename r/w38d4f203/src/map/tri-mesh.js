// Poprawianie triangulacji wielokąta (teren): z trójkątów „uszu” (długie drzazgi przez cały blok) robi
// triangulację Delaunaya z ograniczeniami i dokłada punkty wewnętrzne. Bez three.js.
//
// Krawędzie brzegu wielokąta (obrys i dziury) należą do jednego trójkąta, więc nigdy nie są przekładane:
// brzeg zostaje dokładnie taki, jak w pierścieniach krawężników, i dwa sąsiednie wielokąty (wierzch bloku
// i jezdnia) dalej mają wzdłuż niego te same wierzchołki.

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// > 0, gdy d leży wewnątrz okręgu opisanego na trójkącie a, b, c (przeciwnie do wskazówek zegara).
function inCircle(a, b, c, d) {
  const ax = a[0] - d[0], ay = a[1] - d[1], bx = b[0] - d[0], by = b[1] - d[1], cx = c[0] - d[0], cy = c[1] - d[1];
  return (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
}

// pts: [[x, z], …]; tris: [[i, j, k], …] (dowolna orientacja); steiner: [[x, z], …] punkty do wstawienia
// (leżące w wielokącie). Zwraca { pts, tris } — pts z dopisanymi punktami, tris przeciwnie do wskazówek zegara.
export function improveTriangulation(pts, tris, steiner = []) {
  const P = pts.slice();
  const T = [], N = [];
  for (const t of tris) {
    const o = orient(P[t[0]], P[t[1]], P[t[2]]);
    if (o === 0) continue;
    T.push(o > 0 ? [t[0], t[1], t[2]] : [t[0], t[2], t[1]]);
    N.push([-1, -1, -1]);
  }
  // sąsiedztwo: krawędź i trójkąta t to (T[t][i], T[t][i + 1])
  const edges = new Map(), n0 = P.length;
  for (let t = 0; t < T.length; t++) for (let i = 0; i < 3; i++) {
    const a = T[t][i], b = T[t][(i + 1) % 3], key = a < b ? a * n0 + b : b * n0 + a;
    const list = edges.get(key);
    if (list) list.push(t, i); else edges.set(key, [t, i]);
  }
  for (const list of edges.values()) {
    if (list.length !== 4) continue;                       // brzeg albo krawędź niejednoznaczna: zostaje
    const [t, i, u, j] = list;
    if (T[t][i] !== T[u][(j + 1) % 3] || T[t][(i + 1) % 3] !== T[u][j]) continue;
    N[t][i] = u; N[u][j] = t;
  }
  const edgeTo = (u, t) => (N[u][0] === t ? 0 : N[u][1] === t ? 1 : N[u][2] === t ? 2 : -1);

  // przekładanie krawędzi do warunku Delaunaya, od krawędzi ze stosu
  const stack = [];
  function legalize(limit) {
    let guard = limit;
    while (stack.length && guard-- > 0) {
      const i = stack.pop(), t = stack.pop();
      const u = N[t][i];
      if (u < 0) continue;
      const j = edgeTo(u, t);
      if (j < 0) continue;
      const a = T[t][i], b = T[t][(i + 1) % 3], c = T[t][(i + 2) % 3], d = T[u][(j + 2) % 3];
      if (T[u][j] !== b || T[u][(j + 1) % 3] !== a) continue;
      const pa = P[a], pb = P[b], pc = P[c], pd = P[d];
      // czworokąt a, d, b, c musi być ściśle wypukły, a d leżeć w okręgu opisanym na (a, b, c)
      const o1 = orient(pc, pa, pd), o2 = orient(pc, pd, pb);
      if (!(o1 > 1e-9 && o2 > 1e-9)) continue;
      const scale = (Math.abs(pa[0] - pd[0]) + Math.abs(pa[1] - pd[1]) + Math.abs(pb[0] - pd[0]) + Math.abs(pb[1] - pd[1])) ** 4;
      if (!(inCircle(pa, pb, pc, pd) > 1e-10 * scale)) continue;
      const nCA = N[t][(i + 2) % 3], nBC = N[t][(i + 1) % 3], nAD = N[u][(j + 1) % 3], nDB = N[u][(j + 2) % 3];
      T[t] = [c, a, d]; N[t] = [nCA, nAD, u];
      T[u] = [c, d, b]; N[u] = [t, nDB, nBC];
      if (nAD >= 0) { const k = edgeTo(nAD, u); if (k >= 0) N[nAD][k] = t; }
      if (nBC >= 0) { const k = edgeTo(nBC, t); if (k >= 0) N[nBC][k] = u; }
      stack.push(t, 0, t, 1, u, 1, u, 2);
    }
    stack.length = 0;
  }
  for (let t = 0; t < T.length; t++) for (let i = 0; i < 3; i++) if (N[t][i] > t) stack.push(t, i);
  legalize(T.length * 60 + 1000);

  // punkty wewnętrzne: trójkąt zawierający (marsz od ostatniego, w razie czego przegląd), podział 1 → 3
  const inside = (t, p) => orient(P[T[t][0]], P[T[t][1]], p) >= 0 && orient(P[T[t][1]], P[T[t][2]], p) >= 0 && orient(P[T[t][2]], P[T[t][0]], p) >= 0;
  let last = 0;
  const locate = (p) => {
    let t = last;
    for (let step = 0; step < 400 && t >= 0 && t < T.length; step++) {
      let moved = false;
      for (let i = 0; i < 3; i++) {
        if (orient(P[T[t][i]], P[T[t][(i + 1) % 3]], p) < 0) { t = N[t][i]; moved = true; break; }
      }
      if (!moved) return t;
    }
    for (let q = 0; q < T.length; q++) if (inside(q, p)) return q;
    return -1;
  };
  for (const p of steiner) {
    if (!T.length) break;
    const t = locate(p);
    if (t < 0) continue;
    const [a, b, c] = T[t];
    // punkt na krawędzi (albo tuż przy niej) zostaje pominięty: nie tworzy zwyrodniałych trójkątów
    const area = orient(P[a], P[b], P[c]);
    if (!(orient(P[a], P[b], p) > 1e-3 * area && orient(P[b], P[c], p) > 1e-3 * area && orient(P[c], P[a], p) > 1e-3 * area)) continue;
    const v = P.length;
    P.push(p);
    const nAB = N[t][0], nBC = N[t][1], nCA = N[t][2];
    const t1 = T.length, t2 = T.length + 1;
    T[t] = [a, b, v]; N[t] = [nAB, t1, t2];
    T.push([b, c, v]); N.push([nBC, t2, t]);
    T.push([c, a, v]); N.push([nCA, t, t1]);
    if (nBC >= 0) { const k = edgeTo(nBC, t); if (k >= 0) N[nBC][k] = t1; }
    if (nCA >= 0) { const k = edgeTo(nCA, t); if (k >= 0) N[nCA][k] = t2; }
    stack.push(t, 0, t1, 0, t2, 0);
    legalize(4000);
    last = t;
  }
  return { pts: P, tris: T };
}
