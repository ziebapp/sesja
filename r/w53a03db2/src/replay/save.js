// Zapisywanie ujęć: nazwy plików, wybór formatu wideo, oddanie plików graczowi (pobranie albo arkusz
// udostępniania). Nic nie jest nigdzie wysyłane: pliki powstają i zostają na urządzeniu gracza.

export const CLIP = { maxW: 1280, maxH: 720, fps: 30, bits: 6_000_000 };
const MP4 = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];
const WEBM = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

// Format nagrania: Safari (i iOS) dostaje MP4, reszta WebM; null, gdy przeglądarka nie nagrywa żadnego.
export function pickMime(isSupported, preferMp4 = false) {
  if (typeof isSupported !== 'function') return null;
  for (const m of preferMp4 ? [...MP4, ...WEBM] : [...WEBM, ...MP4]) {
    try { if (isSupported(m)) return m; } catch { /* dalej */ }
  }
  return null;
}
export const mimeExt = mime => (String(mime).startsWith('video/mp4') ? 'mp4' : 'webm');

export function canRecord(canvas, win = globalThis) {
  return !!canvas && typeof canvas.captureStream === 'function' && typeof win.MediaRecorder === 'function'
    && !!pickMime(t => win.MediaRecorder.isTypeSupported(t));
}

export function isAppleTouch(nav = globalThis.navigator) {
  const ua = (nav && nav.userAgent) || '';
  return /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints || 0) > 1);
}
export function isSafari(nav = globalThis.navigator) {
  const ua = (nav && nav.userAgent) || '';
  return isAppleTouch(nav) || (/Safari\//.test(ua) && !/Chrom(e|ium)\/|Edg\/|OPR\//.test(ua));
}

// Rozmiar klipu: proporcje ekranu, najwyżej 1280 × 720 (w pionie 720 × 1280), wymiary parzyste.
export function clipSize(w, h) {
  const land = w >= h, mw = land ? CLIP.maxW : CLIP.maxH, mh = land ? CLIP.maxH : CLIP.maxW;
  const k = Math.min(1, mw / w, mh / h);
  const even = v => Math.max(2, Math.round(v * k / 2) * 2);
  return { w: even(w), h: even(h) };
}

// Nazwa pliku z nazwy linii: małe litery, bez polskich znaków i odstępów.
export function slug(text, max = 40) {
  const map = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
  const s = String(text || '').toLowerCase().replace(/[ąćęłńóśźż]/g, c => map[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, max).replace(/-+$/, '') || 'ujecie';
}

// Oddanie plików: na telefonie arkusz udostępniania (zapis do zdjęć), gdzie indziej pobranie.
// Zwraca 'shared' | 'downloaded' | 'opened' | 'cancelled' | 'needs-tap' (udostępnianie wymaga nowego dotknięcia).
export async function deliver(files, { title = 'Ujęcia', win = globalThis, doc = globalThis.document } = {}) {
  const nav = win.navigator || {};
  const touch = (nav.maxTouchPoints || 0) > 0;
  if (touch && nav.canShare && nav.share) {
    let can = false;
    try { can = nav.canShare({ files }); } catch { can = false; }
    if (can) {
      try { await nav.share({ files, title }); return 'shared'; }
      catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
        if (err && err.name === 'NotAllowedError') return 'needs-tap';
      }
    }
  }
  const apple = isAppleTouch(nav);
  let i = 0;
  for (const f of files) {
    const url = win.URL.createObjectURL(f);
    if (apple) win.open(url, '_blank');         // iOS bez udostępniania plików: obraz w nowej karcie, zapis przytrzymaniem
    else {
      const a = doc.createElement('a');
      a.href = url; a.download = f.name; a.style.display = 'none';
      doc.body.append(a); a.click(); a.remove();
    }
    win.setTimeout(() => win.URL.revokeObjectURL(url), 60_000);
    if (++i < files.length) await new Promise(r => win.setTimeout(r, 180));
  }
  return apple ? 'opened' : 'downloaded';
}

// Zdjęcie sekwencyjne: `frames` (ImageData tej samej wielkości) nałożone na tło `bg` tam, gdzie różnią się od
// niego o więcej niż `thr` (suma różnic kanałów) — rider z każdej chwili lotu na jednym zdjęciu. Późniejsze
// klatki przykrywają wcześniejsze. Zwraca największy ułamek pikseli podmienionych przez jedną klatkę
// (duża wartość = tło się ruszało, maska nie jest wiarygodna).
export function compositeSequence(bg, frames, thr = 42) {
  const out = bg.data, n = out.length;
  const base = new Uint8ClampedArray(out);
  let worst = 0;
  for (const fr of frames) {
    const d = fr.data;
    let hits = 0;
    for (let i = 0; i < n; i += 4) {
      const diff = Math.abs(d[i] - base[i]) + Math.abs(d[i + 1] - base[i + 1]) + Math.abs(d[i + 2] - base[i + 2]);
      if (diff > thr) { out[i] = d[i]; out[i + 1] = d[i + 1]; out[i + 2] = d[i + 2]; hits++; }
    }
    worst = Math.max(worst, hits / (n / 4));
  }
  return worst;
}
