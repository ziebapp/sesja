// Kształt rampy liczony ze wzoru (nie z faset siatki): płaskie dno, łuki o promieniu R, krótki pion, coping
// i podesty. Przekrój opisuje długość łuku s od środka płaskiego dna (s > 0: ściana po stronie lokalnego +z),
// w poprzek biegnie u (lokalne +x). Powierzchnia jest rozwijalna, więc (s, u) to płaska mapa bez zniekształceń:
// kierunek deski i prędkość liczone są w niej jak na płaskim, a nachylenie dochodzi przez kąt stycznej.
// Bez three.js i API przeglądarki.

const EPS = 1e-9;
export const SHEET = 0.03;     // m: blacha dna leży tyle nad podłożem (grubość arkusza na betonowej płycie)

// Rampa analityczna to obiekt mapy `miniramp` z podanym promieniem łuku `r` (m). Bez `r` zostaje stara
// minirampa z faset (furniture.js).
export const isPipe = (obj) => !!obj && obj.cls === 'miniramp' && obj.r > 0;

// Opis rampy z obiektu mapy: { p: [x, z], y, rot, w, h, r, flat, deck }.
//   w — szerokość jazdy, h — wysokość copingu nad dnem, r — promień łuku, flat — długość płaskiego dna,
//   deck — głębokość podestu. h > r daje pion o wysokości h − r; h < r kończy łuk przed pionem.
export function createPipe(obj) {
  const rot = obj.rot || 0, R = obj.r, H = obj.h, F = obj.flat, D = obj.deck;
  const top = H >= R ? Math.PI / 2 : Math.acos(1 - H / R);       // kąt stycznej na końcu łuku
  const vert = Math.max(0, H - R);
  const arcLen = R * top;
  const sA = F / 2, sV = sA + arcLen, sC = sV + vert;
  return {
    id: obj.id, x0: obj.p[0], z0: obj.p[1], y0: (obj.y || 0) + SHEET, rot,
    dirX: Math.sin(rot), dirZ: Math.cos(rot),                      // lokalne +z w świecie (w stronę ściany s > 0)
    latX: Math.cos(rot), latZ: -Math.sin(rot),                     // lokalne +x w świecie (u)
    W: obj.w, R, H, F, D, top, vert, arcLen,
    sA, sV, sC, sEnd: sC + D,                                      // granice stref wzdłuż s
    pA: F / 2, pC: F / 2 + R * Math.sin(top),                      // poziomo: stopa łuku i płaszczyzna copingu
  };
}

// Punkt przekroju dla długości łuku s. out: { p, y, th, k, sgn, zone }
//   p — poziomo wzdłuż osi rampy od środka, y — wysokość nad dnem, th — kąt stycznej (0 płasko, π/2 pion),
//   k — krzywizna (1/R na łuku), sgn — strona (±1), zone — 'flat' | 'arc' | 'vert' | 'deck'.
export function profile(pipe, s, out) {
  const sgn = s < 0 ? -1 : 1, a = Math.abs(s);
  out.sgn = sgn; out.k = 0;
  if (a <= pipe.sA) { out.p = s; out.y = 0; out.th = 0; out.zone = 'flat'; return out; }
  if (a <= pipe.sV) {
    const th = (a - pipe.sA) / pipe.R;
    out.p = sgn * (pipe.pA + pipe.R * Math.sin(th)); out.y = pipe.R * (1 - Math.cos(th)); out.th = th; out.k = 1 / pipe.R;
    out.zone = 'arc';
    return out;
  }
  if (a <= pipe.sC) {
    out.p = sgn * pipe.pC; out.y = pipe.R * (1 - Math.cos(pipe.top)) + (a - pipe.sV) * Math.sin(pipe.top); out.th = pipe.top;
    out.zone = 'vert';
    return out;
  }
  out.p = sgn * (pipe.pC + (a - pipe.sC)); out.y = pipe.H; out.th = 0; out.zone = 'deck';
  return out;
}

// Wysokość powierzchni nad dnem dla s (to samo co profile().y, bez obiektu).
export function heightAt(pipe, s) {
  const a = Math.abs(s);
  if (a <= pipe.sA) return 0;
  if (a <= pipe.sV) return pipe.R * (1 - Math.cos((a - pipe.sA) / pipe.R));
  if (a <= pipe.sC) return pipe.R * (1 - Math.cos(pipe.top)) + (a - pipe.sV) * Math.sin(pipe.top);
  return pipe.H;
}

const P0 = { p: 0, y: 0, th: 0, k: 0, sgn: 1, zone: 'flat' };

// Punkt powierzchni w świecie i normalna (do wnętrza rampy, w górę na płaskim). out: { x, y, z, nx, ny, nz }.
export function surfacePoint(pipe, s, u, out) {
  const q = profile(pipe, s, P0);
  out.x = pipe.x0 + pipe.dirX * q.p + pipe.latX * u;
  out.z = pipe.z0 + pipe.dirZ * q.p + pipe.latZ * u;
  out.y = pipe.y0 + q.y;
  const sn = Math.sin(q.th) * q.sgn, cs = Math.cos(q.th);
  out.nx = -sn * pipe.dirX; out.ny = cs; out.nz = -sn * pipe.dirZ;
  return out;
}

// Położenie w układzie rampy: p wzdłuż osi, u w poprzek.
export function locate(pipe, x, z, out) {
  const dx = x - pipe.x0, dz = z - pipe.z0;
  out.p = dx * pipe.dirX + dz * pipe.dirZ;
  out.u = dx * pipe.latX + dz * pipe.latZ;
  return out;
}

// s punktu powierzchni najbliższego (p, wysokość nad dnem y): dno i łuk z p, pion (i łuk tuż pod nim) z wysokości, podest z p.
// Na granicy pionu i podestu rozstrzyga wysokość: poniżej copingu to ściana.
export function sFromPY(pipe, p, y) {
  const sgn = p < 0 ? -1 : 1, a = Math.abs(p);
  if (a <= pipe.pA) return p;
  if (a < pipe.pC - EPS) {
    const sinT = Math.min(Math.sin(pipe.top), (a - pipe.pA) / pipe.R);
    return sgn * (pipe.sA + pipe.R * Math.asin(sinT));
  }
  if (pipe.vert > 0 && y < pipe.H - 0.02 && a <= pipe.pC + 0.35) {
    const base = pipe.R * (1 - Math.cos(pipe.top));
    if (y < base) return sgn * (pipe.sA + pipe.R * Math.acos(Math.min(1, Math.max(0, 1 - Math.max(0, y) / pipe.R))));   // pod pionem: łuk na tej wysokości
    return sgn * (pipe.sV + Math.max(0, Math.min(pipe.vert, y - base)));
  }
  return sgn * Math.min(pipe.sEnd, pipe.sC + Math.max(0, a - pipe.pC));
}

// Wysokość powierzchni nad dnem pod punktem p (patrząc z góry): dno, łuk, a od płaszczyzny copingu podest.
export function topAt(pipe, p) {
  const a = Math.abs(p);
  if (a <= pipe.pA) return 0;
  if (a < pipe.pC) return pipe.R - Math.sqrt(Math.max(0, pipe.R * pipe.R - (a - pipe.pA) * (a - pipe.pA)));
  return pipe.H;
}

// Czy punkt (x, z) leży w obrysie rampy (dno, łuki i podesty na szerokości jazdy), z zapasem m.
export function inFootprint(pipe, x, z, m = 0) {
  const dx = x - pipe.x0, dz = z - pipe.z0;
  const p = dx * pipe.dirX + dz * pipe.dirZ, u = dx * pipe.latX + dz * pipe.latZ;
  return Math.abs(u) <= pipe.W / 2 + m && Math.abs(p) <= pipe.pC + pipe.D + m;
}

// Rampy świata z listy obiektów mapy.
export function pipesFor(objects) {
  const out = [];
  for (const o of objects || []) if (isPipe(o)) out.push(createPipe(o));
  return out;
}

// Rampa, w której obrysie leży punkt, albo null.
export function pipeAt(pipes, x, z, m = 0) {
  if (!pipes) return null;
  for (const p of pipes) if (inFootprint(p, x, z, m)) return p;
  return null;
}

const L0 = { p: 0, u: 0 };
// side: zapas poza szerokość jazdy (fizyka trzyma ridera w |u| ≤ W/2 + 0,02) — dalej to już beton obok rampy
const TILT = { near: 0.6, wallBand: 0.9, air: 6, side: 0.05 };

// Normalna, z którą rysowany jest rider w punkcie świata (x, y, z): na powierzchni rampy normalna łuku, w locie
// nad copingiem przy ścianie normalna ściany (rider leży bokiem do ściany jak w prawdziwym airze), na copingu
// (tryb grind: stall, grind po rurze) i poza rampą — także na betonie tuż obok jej boku — pion. Liczona z samego położenia i trybu, więc tak samo
// wychodzi u zdalnych graczy i w odtwarzaczu ujęć. Zwraca true, gdy normalna różni się od pionu.
export function tiltAt(pipes, x, y, z, mode, out) {
  out.nx = 0; out.ny = 1; out.nz = 0;
  if (!pipes || mode === 'grind' || mode === 'bail') return false;
  for (const pipe of pipes) {
    const l = locate(pipe, x, z, L0);
    if (Math.abs(l.u) > pipe.W / 2 + TILT.side || Math.abs(l.p) > pipe.pC + TILT.wallBand) continue;
    const h = y - pipe.y0, a = Math.abs(l.p), sgn = l.p < 0 ? -1 : 1;
    let th = 0;
    if (a >= pipe.pC - 0.02) {
      // przy płaszczyźnie copingu: ściana (pion albo koniec łuku) do wysokości lotu nad copingiem
      if (a > pipe.pC + TILT.wallBand || h > pipe.H + TILT.air) continue;
      if (h < pipe.H - 0.02 || mode === 'air') th = pipe.top;
      else continue;                                  // stoi na podeście
    } else {
      const top = topAt(pipe, l.p);
      if (Math.abs(h - top) > TILT.near) continue;    // wysoko nad łukiem (zwykły lot) albo pod nim
      th = a <= pipe.pA ? 0 : Math.asin(Math.min(1, (a - pipe.pA) / pipe.R));
    }
    if (th < 1e-4) return false;
    const sn = Math.sin(th) * sgn;
    out.nx = -sn * pipe.dirX; out.ny = Math.cos(th); out.nz = -sn * pipe.dirZ;
    return true;
  }
  return false;
}
