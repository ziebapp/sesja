// Rozmiar widoku 3D: zawsze z rzeczywistego pola płótna w układzie strony (clientWidth × clientHeight), nie z okna.
// Na telefonie z paskiem przeglądarki window.innerHeight i wysokość płótna z CSS (100dvh) potrafią się różnić;
// bufor i proporcje kamery liczone z okna dawały wtedy obraz rozciągnięty w pionie. Czysta logika bez DOM.

const px = v => (Number.isFinite(v) && v >= 1 ? Math.floor(v) : 0);

// el: płótno (clientWidth, clientHeight w px CSS); win: okno jako zapas, zanim płótno dostanie układ.
// Zwraca { w, h, aspect } z w, h ≥ 1 (całe px CSS). out: obiekt do nadpisania (bez nowych obiektów w pętli).
export function viewSize(el, win, out = { w: 1, h: 1, aspect: 1 }) {
  let w = el ? px(el.clientWidth) : 0, h = el ? px(el.clientHeight) : 0;
  if (!w || !h) { w = win ? px(win.innerWidth) : 0; h = win ? px(win.innerHeight) : 0; }
  out.w = w || 1; out.h = h || 1;
  out.aspect = out.w / out.h;
  return out;
}

// Rozmiar bufora rysowania (px urządzenia) dla pola w × h i gęstości pixelRatio — tak liczy go renderer.
export function bufferSize(w, h, pixelRatio) {
  const pr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  return { w: Math.max(1, Math.floor(w * pr)), h: Math.max(1, Math.floor(h * pr)) };
}

// Zniekształcenie obrazu: stosunek proporcji bufora (albo kamery) do proporcji pola na ekranie; 1 = koło jest kołem.
export function stretchOf(aspect, boxW, boxH) {
  return boxW > 0 && boxH > 0 && aspect > 0 ? aspect / (boxW / boxH) : NaN;
}
