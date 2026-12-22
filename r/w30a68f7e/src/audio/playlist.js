// Playlista odtwarzacza muzyki: czysta logika, bez API przeglądarki.
// Element to { name, type, size, ref }; ref to oryginalny plik (File) przekazany do add().

const EXTENSIONS = ['.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus'];

export function isAudioFile(file) {
  if (!file || typeof file !== 'object') return false;
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  if (type.startsWith('audio/')) return true;
  const name = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  return EXTENSIONS.some(ext => name.endsWith(ext));
}

const sameFile = (a, b) => a.name === b.name && a.size === b.size;

export function createPlaylist() {
  let list = [];
  let index = -1;                      // -1: brak bieżącego utworu

  const current = () => (index >= 0 && index < list.length ? list[index] : null);

  return {
    add(files) {
      let added = 0, skipped = 0;
      for (const file of files ? Array.from(files) : []) {
        if (!isAudioFile(file)) { skipped++; continue; }
        const item = { name: String(file.name || ''), type: String(file.type || ''), size: Number(file.size) || 0, ref: file };
        if (list.some(it => sameFile(it, item))) { skipped++; continue; }
        list.push(item);
        added++;
      }
      if (index < 0 && list.length > 0) index = 0;
      return { added, skipped };
    },
    remove(i) {
      if (!Number.isInteger(i) || i < 0 || i >= list.length) return;
      list.splice(i, 1);
      if (list.length === 0) index = -1;
      else if (i < index) index--;
      else if (i === index && index >= list.length) index = 0;   // usunięty bieżący był ostatni: zawinięcie
    },
    // Wybór utworu z listy (kliknięcie w panelu). Zwraca nowy bieżący albo null.
    select(i) {
      if (!Number.isInteger(i) || i < 0 || i >= list.length) return current();
      index = i;
      return current();
    },
    next() {
      if (list.length === 0) return null;
      index = (index + 1) % list.length;
      return current();
    },
    prev() {
      if (list.length === 0) return null;
      index = (index - 1 + list.length) % list.length;
      return current();
    },
    current,
    index: () => index,
    items: () => list.slice(),
    clear() { list = []; index = -1; },
  };
}
