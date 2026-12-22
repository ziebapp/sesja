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
  return { ...map, surfaceData: decodeRle(bytes, s.cols * s.rows) };
}
