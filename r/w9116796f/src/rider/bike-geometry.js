// Geometria BMX 20" do streetu (docs/koncept/bmx-projekt-szkic.md, pkt 6.1). Same liczby, bez three.js:
// korzysta z nich model (bike-model.js) i warstwa ruchu ridera na rowerze (motion-bike.js).
// Układ roweru = układ ridera: początek na podłożu w połowie rozstawu osi, +z przód, +x lewa strona, +y góra.
// Rower bez hamulców (brakeless), piasta freecoaster, cztery pegi.

const deg = Math.PI / 180;

export const BIKE = {
  wheelbase: 0.945,            // rozstaw osi (P.contact.wheelbase)
  wheelR: 0.26, tyreW: 0.060,  // koło z oponą 20 × 2,4"
  rimR: 0.212, rimIn: 0.190, rimW: 0.036,
  rearCentre: 0.335,           // oś tylna → suport, w poziomie
  bbY: 0.295,                  // wysokość suportu
  headAngle: 75 * deg, seatAngle: 71 * deg, forkOffset: 0.028,
  // odległości wzdłuż osi główki od punktu najbliższego przedniej osi
  crown: 0.300, headBottom: 0.312, headTop: 0.428, steererTop: 0.462,
  stemReach: 0.05, stemRise: 0.026,
  seatTube: 0.215, seatTop: 0.56,
  crank: 0.165, crankX: 0.072, pedalX: 0.125, pedalSize: 0.10, pedalThick: 0.022,
  development: 4.54,           // m drogi na obrót korby (25/9, koło Ø 0,52)
  barWidth: 0.74, barRise: 0.23, barBack: 11 * deg, barUp: 2 * deg, barR: 0.0111,
  grip: 0.15, gripR: 0.0165,
  pegR: 0.019, pegLen: 0.11, pegEnd: 0.165,
  hubRear: 0.110, hubFront: 0.100,
  sprocketR: 0.0505, cogR: 0.0185, chainX: -0.047,     // napęd po prawej (−x)
  mass: 11.5,
};

const B = BIKE;
const half = B.wheelbase / 2;
const sh = Math.sin(B.headAngle), ch = Math.cos(B.headAngle);
const ss = Math.sin(B.seatAngle), cs = Math.cos(B.seatAngle);

const rear = [0, B.wheelR, -half], front = [0, B.wheelR, half];
const bb = [0, B.bbY, -half + B.rearCentre];
// oś główki: kierunek u (w górę i do tyłu), n prostopadle do niej w przód; p — punkt osi najbliższy przedniej osi
const u = [0, sh, -ch], n = [0, ch, sh];
const p = [0, front[1] - B.forkOffset * n[1], front[2] - B.forkOffset * n[2]];
const axisAt = (t, f = 0) => [0, p[1] + u[1] * t + n[1] * f, p[2] + u[2] * t + n[2] * f];
const clamp = axisAt(B.steererTop + B.stemRise, B.stemReach);

// Kierownica czteroczęściowa: połowa (lewa) jako łamana w płaszczyźnie osi główki;
// [w bok, w górę wzdłuż osi, w przód]. Prawa połowa to odbicie w x.
const sweep = (x) => Math.max(0, x - 0.125);
const barHalf = [
  [0, 0, 0], [0.055, 0, 0], [0.082, 0.028, 0], [0.112, 0.190, 0], [0.140, 0.224, -0.003],
].map(([x, y, z]) => [x, y, z]);
const endX = B.barWidth / 2;
const barEnd = [endX, B.barRise + sweep(endX) * Math.tan(B.barUp), -sweep(endX) * Math.tan(B.barBack)];
barHalf.push(barEnd);
const barPoint = ([x, y, z]) => [x, clamp[1] + u[1] * y + n[1] * z, clamp[2] + u[2] * y + n[2] * z];
// środek chwytu: na ostatnim odcinku kierownicy
const gx = endX - B.grip / 2 - 0.004, a = barHalf[barHalf.length - 2], gt = (gx - a[0]) / (barEnd[0] - a[0]);
const gripL = barPoint([gx, a[1] + (barEnd[1] - a[1]) * gt, a[2] + (barEnd[2] - a[2]) * gt]);

const seatTubeTop = [0, bb[1] + ss * B.seatTube, bb[2] - cs * B.seatTube];

export const GEO = {
  rear, front, bb,
  axis: { p, u, n },
  axisAt, clamp, barHalf, barPoint,
  crossbar: 0.118,                                  // wysokość poprzeczki nad zaciskiem mostka (wzdłuż osi)
  grip: [gripL, [-gripL[0], gripL[1], gripL[2]]],   // [lewy, prawy]
  seatTubeTop,
  seat: [0, B.seatTop, seatTubeTop[2] - 0.035],     // środek wierzchu siodła
  // pedał (side: +1 lewy, −1 prawy) dla kąta korby tej strony: 0 = korba w przód, rośnie przy pedałowaniu w przód
  pedal(side, angle, out) {
    out[0] = side * B.pedalX; out[1] = bb[1] - Math.sin(angle) * B.crank; out[2] = bb[2] + Math.cos(angle) * B.crank;
    return out;
  },
  // pegi: [strona, oś] → środek pega
  pegs: [[1, rear], [-1, rear], [1, front], [-1, front]].map(([s, ax]) => [s * (B.pegEnd - B.pegLen / 2), ax[1], ax[2]]),
  topTubeLength: 0,
};
{
  const ht = axisAt(0.405);
  GEO.topTube = [ht, [0, seatTubeTop[1] - 0.012, seatTubeTop[2] + 0.004]];
  GEO.topTubeLength = Math.hypot(ht[1] - GEO.topTube[1][1], ht[2] - GEO.topTube[1][2]);
}
