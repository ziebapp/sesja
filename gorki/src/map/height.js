// Pole wysokości terenu w grze: siatka węzłów co `cell` metrów, y = 0 to lustro rzeki.
// Czysty próbnik: heightAt(x, z) dwuliniowo i normalAt z różnic centralnych. Bez three.js.
// Mapa bez pola wysokości (ground.height) jest płaska: wszędzie 0.

// header: map.ground.height { x0, z0, cols, rows, cell, perMetre, offset }; data: Uint16Array węzłów wierszami.
export function createHeight(header, data) {
  if (!header || !data) return FLAT;
  const { x0, z0, cols, rows, cell, perMetre, offset, bed = 0 } = header;
  if (data.length !== cols * rows) throw new Error(`pole wysokości: ${data.length} próbek, nagłówek opisuje ${cols * rows}`);
  const node = (i, j) => data[(j < 0 ? 0 : j >= rows ? rows - 1 : j) * cols + (i < 0 ? 0 : i >= cols ? cols - 1 : i)] / perMetre - offset;
  function heightAt(x, z) {
    const fx = Math.min(cols - 1, Math.max(0, (x - x0) / cell)), fz = Math.min(rows - 1, Math.max(0, (z - z0) / cell));
    const i = Math.min(cols - 2, Math.floor(fx)), j = Math.min(rows - 2, Math.floor(fz));
    const tx = fx - i, tz = fz - j;
    const a = node(i, j), b = node(i + 1, j), c = node(i, j + 1), d = node(i + 1, j + 1);
    const p = a + (b - a) * tx, q = c + (d - c) * tx;
    return p + (q - p) * tz;
  }
  // Normalna jednostkowa [nx, ny, nz] (ny > 0) z różnic centralnych na odcinku jednej komórki.
  function normalAt(x, z, out = [0, 1, 0]) {
    const gx = (heightAt(x + cell / 2, z) - heightAt(x - cell / 2, z)) / cell;
    const gz = (heightAt(x, z + cell / 2) - heightAt(x, z - cell / 2)) / cell;
    const l = Math.sqrt(gx * gx + gz * gz + 1);
    out[0] = -gx / l; out[1] = 1 / l; out[2] = -gz / l;
    return out;
  }
  // bed: o tyle pole schodzi pod poziom wody w węzłach wody (dno; tafla jest osobno)
  return { flat: false, x0, z0, cols, rows, cell, bed, node, heightAt, normalAt };
}

const FLAT = {
  flat: true, x0: 0, z0: 0, cols: 0, rows: 0, cell: 2, bed: 0,
  node: () => 0, heightAt: () => 0,
  normalAt: (x, z, out = [0, 1, 0]) => { out[0] = 0; out[1] = 1; out[2] = 0; return out; },
};

// Pole wysokości mapy wczytanej przez loadMap (map.heightData) albo płaskie.
export const heightOf = (map) => (map.ground?.height && map.heightData ? createHeight(map.ground.height, map.heightData) : FLAT);
