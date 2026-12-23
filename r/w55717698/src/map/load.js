// Wczytanie mapy: maps/<id>.map.json i jej raster nawierzchni (RLE).
import { decodeRle, decodePack } from './rle.js';

const FORMAT = 'sesja-map', VERSION = 1;

async function get(fetchFn, url, kind) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Nie udało się wczytać ${url} (status ${res.status})`);
  return kind === 'json' ? res.json() : new Uint8Array(await res.arrayBuffer());
}

// Pomost z pliku mapy (y0, y1: wierzch na końcach −len/2 i +len/2) z polami y, sl, base jak obiekt na stoku.
export const bridgeFrame = (b) => ({ ...b, y: (b.y0 + b.y1) / 2, sl: [0, (b.y1 - b.y0) / b.len], base: Math.min(b.y0, b.y1) - b.t });

export async function loadMap(id, fetchFn = fetch) {
  const map = await get(fetchFn, `maps/${id}.map.json`, 'json');
  if (!map || map.format !== FORMAT) {
    throw new Error(`Plik maps/${id}.map.json ma format ${map?.format}, oczekiwano ${FORMAT}`);
  }
  if (map.version !== VERSION) {
    throw new Error(`Mapa ${id}: wersja ${map.version} nie jest obsługiwana, oczekiwano wersja ${VERSION}`);
  }
  const s = map.ground.surface;
  if (s.encoding !== 'rle8') throw new Error(`Mapa ${id}: nieznane kodowanie rastra ${s.encoding}`);
  const bytes = await get(fetchFn, `maps/${s.file}`, 'bin');
  const out = { ...map, surfaceData: decodeRle(bytes, s.cols * s.rows) };
  // teren: pole wysokości (Uint16 little-endian) obok mapy; mapa bez niego jest płaska
  const h = map.ground.height;
  if (h) {
    if (h.encoding !== 'u16le') throw new Error(`Mapa ${id}: nieznane kodowanie pola wysokości ${h.encoding}`);
    const raw = await get(fetchFn, `maps/${h.file}`, 'bin');
    if (raw.length !== h.cols * h.rows * 2) throw new Error(`Mapa ${id}: plik ${h.file} ma ${raw.length} B, oczekiwano ${h.cols * h.rows * 2}`);
    const data = new Uint16Array(h.cols * h.rows);
    for (let k = 0; k < data.length; k++) data[k] = raw[2 * k] | (raw[2 * k + 1] << 8);
    out.heightData = data;
  }
  // pomosty: wysokości końców z pliku → wierzch w środku, spadek wzdłuż osi i spód płyty (układ obiektów mapy)
  if (map.bridges) out.bridges = map.bridges.map(bridgeFrame);
  // szczegóły podłoża: brzeg wody, granice nawierzchni, kierunki osi (shore.js)
  const d = map.ground.detail;
  if (d) {
    if (d.encoding !== 'pack8') throw new Error(`Mapa ${id}: nieznane kodowanie szczegółów podłoża ${d.encoding}`);
    out.detailData = decodePack(await get(fetchFn, `maps/${d.file}`, 'bin'), 4 * d.cols * d.rows);
  }
  return out;
}
