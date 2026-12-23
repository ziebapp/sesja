// Wczytanie mapy: maps/<id>.map.json i jej raster nawierzchni (RLE).
import { decodeRle } from './rle.js';

const FORMAT = 'sesja-map', VERSION = 1;

async function get(fetchFn, url, kind) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`Nie udało się wczytać ${url} (status ${res.status})`);
  return kind === 'json' ? res.json() : new Uint8Array(await res.arrayBuffer());
}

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
  return out;
}
