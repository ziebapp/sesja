// Sterowanie kamerą orbitalną pod telefon: jeden palec obraca, dwa palce przybliżają (szczypanie)
// i przesuwają; mysz: lewy przycisk obraca, prawy albo Shift przesuwa, kółko przybliża.
// (Własne, bo w repozytorium gry nie ma OrbitControls, a strona ma działać bez pobierania czegokolwiek.)
export class Orbita {
  constructor(camera, dom, opts) {
    this.camera = camera; this.dom = dom;
    this.target = { x: 0, y: 0, z: 0 };
    this.az = 0; this.el = 0.3; this.dist = 300;
    this.minDist = 25; this.maxDist = 2600; this.minEl = 0.06; this.maxEl = 1.45;
    this.bounds = opts.bounds; this.ground = opts.ground; this.onChange = opts.onChange || (() => {}); this.onUser = opts.onUser || (() => {});
    this.ptr = new Map(); this.pinch = null;
    dom.addEventListener('pointerdown', (e) => this.down(e));
    dom.addEventListener('pointermove', (e) => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) dom.addEventListener(t, (e) => this.up(e));
    dom.addEventListener('wheel', (e) => { e.preventDefault(); this.onUser(); this.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004)); }, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const t of ['gesturestart', 'gesturechange']) dom.addEventListener(t, (e) => e.preventDefault());
  }
  down(e) {
    this.dom.setPointerCapture?.(e.pointerId);
    this.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey });
    this.pinch = null; this.onUser();
  }
  up(e) { this.ptr.delete(e.pointerId); this.pinch = null; }
  move(e) {
    const p = this.ptr.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this.ptr.size === 1) {
      if (p.pan) this.pan(dx, dy);
      else { this.az -= dx * 0.0055; this.el = Math.min(this.maxEl, Math.max(this.minEl, this.el + dy * 0.0045)); this.apply(); }
    } else if (this.ptr.size === 2) {
      const [a, b] = [...this.ptr.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (this.pinch) {
        if (d > 1 && this.pinch.d > 1) this.dist = Math.min(this.maxDist, Math.max(this.minDist, this.dist * this.pinch.d / d));
        this.pan(mx - this.pinch.mx, my - this.pinch.my);
      }
      this.pinch = { d, mx, my };
    }
  }
  zoom(f) { this.dist = Math.min(this.maxDist, Math.max(this.minDist, this.dist * f)); this.apply(); }
  pan(dx, dy) {
    const k = this.dist * 2 * Math.tan(this.camera.fov * Math.PI / 360) / this.dom.clientHeight;
    const sx = Math.sin(this.az), cz = Math.cos(this.az);          // kamera stoi w kierunku (sx, cz) od celu
    // prawo ekranu = (cz, −sx); „w głąb” = (−sx, −cz), rozciągnięte o nachylenie kamery
    const depth = 1 / Math.max(0.35, Math.sin(this.el));
    this.target.x += (-dx * cz - dy * sx * depth) * k;
    this.target.z += (dx * sx - dy * cz * depth) * k;
    this.apply();
  }
  apply() {
    const b = this.bounds, t = this.target;
    t.x = Math.min(b[2], Math.max(b[0], t.x)); t.z = Math.min(b[3], Math.max(b[1], t.z));
    t.y = this.ground(t.x, t.z);
    const ce = Math.cos(this.el), c = this.camera;
    let x = t.x + this.dist * ce * Math.sin(this.az), z = t.z + this.dist * ce * Math.cos(this.az), y = t.y + this.dist * Math.sin(this.el);
    const g = this.ground(x, z) + 2.5;
    if (y < g) y = g;
    c.position.set(x, y, z); c.lookAt(t.x, t.y, t.z);
    this.onChange();
  }
}
