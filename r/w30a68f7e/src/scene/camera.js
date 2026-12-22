// Kamera podążająca za riderem. Czysta logika, bez three.js i API przeglądarki.
// Kierunek jazdy: z (vx, vz) przy speed > minSpeed, poniżej z yaw i travelSign;
// w locie bez prędkości kierunek się nie zmienia (obrót deski nie kręci kamerą).

export const CAM = {
  back: 4.2,          // m za riderem (w poziomie)
  up: 1.9,            // m nad riderem
  lookUp: 0.9,        // cel nad deską
  tau: 0.35,          // s, stała wygładzania obrotu i powrotu dystansu
  minSpeed: 0.5,      // m/s, poniżej kierunek z yaw
  fov: 55,            // pionowy kąt widzenia
  fovPortrait: 75,    // przy aspect < 1
  minDist: 1.5,       // m, najkrótszy dystans po skróceniu przez przeszkodę
  wallGap: 0.2,       // m odstępu od trafionej przeszkody wzdłuż promienia
};

const TAU2 = Math.PI * 2;
const wrap = (a) => a - TAU2 * Math.floor((a + Math.PI) / TAU2);

export function createFollowCam() {
  return {
    init: false,
    heading: 0,       // wygładzony kierunek, z którego patrzy kamera (przód = (sin, cos))
    dist: CAM.back,   // bieżący dystans poziomy
    view: { px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, fov: CAM.fov },
  };
}

function travelHeading(cam, r) {
  if (r.speed > CAM.minSpeed && Number.isFinite(r.vx) && Number.isFinite(r.vz)) return Math.atan2(r.vx, r.vz);
  if (r.mode === 'air' || !Number.isFinite(r.yaw)) return cam.init ? cam.heading : 0;
  return r.travelSign < 0 ? r.yaw + Math.PI : r.yaw;
}

// at: położenie, za którym idzie kamera — w grze interpolowane między krokami fizyki (to samo, w którym
// rysowany jest model), żeby nierówna liczba kroków na klatkę nie szarpała obrazem. Bez niego: rider.
export function stepFollowCam(cam, rider, world, dt, aspect, at = rider) {
  const v = cam.view;
  const x = at.x, y = at.y, z = at.z;
  if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return v;

  const want = travelHeading(cam, rider);
  const k = cam.init ? 1 - Math.exp(-Math.max(0, dt) / CAM.tau) : 1;
  cam.heading = wrap(cam.heading + wrap(want - cam.heading) * k);

  // promień od celu do pożądanej pozycji kamery
  const tx = x, ty = y + CAM.lookUp, tz = z;
  const sx = Math.sin(cam.heading), sz = Math.cos(cam.heading);
  const dx = -sx * CAM.back, dy = CAM.up - CAM.lookUp, dz = -sz * CAM.back;
  const len = Math.hypot(dx, dy, dz);
  let allowed = CAM.back;
  const hit = world && world.raycast ? world.raycast(tx, ty, tz, dx, dy, dz, len) : null;
  if (hit != null && Number.isFinite(hit)) {
    allowed = Math.max(CAM.minDist, Math.min(CAM.back, (hit - CAM.wallGap) * (CAM.back / len)));
  }
  // przybliżenie od razu, oddalanie z wygładzeniem
  cam.dist = !cam.init || allowed < cam.dist ? allowed : cam.dist + (allowed - cam.dist) * k;
  cam.init = true;

  const f = cam.dist / CAM.back;
  v.tx = tx; v.ty = ty; v.tz = tz;
  // skrócenie wzdłuż promienia: kamera zostaje na odcinku, który promień sprawdził
  v.px = tx + dx * f; v.py = ty + dy * f; v.pz = tz + dz * f;
  v.fov = aspect < 1 ? CAM.fovPortrait : CAM.fov;
  return v;
}
