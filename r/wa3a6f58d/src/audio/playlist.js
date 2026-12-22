// Playlista odtwarzacza muzyki: czysta logika, bez API przeglądarki.
// Element to { name, type, size, ref }; ref to oryginalny plik (File) przekazany do add().
// Utwór z linku to { name, url, source, viaGain } bez ref: najpierw pliki gracza, potem linki.
// Pole bad (ustawia odtwarzacz) oznacza utwór, którego nie dało się odtworzyć.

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
        const firstRemote = list.findIndex(it => it.url);
        if (firstRemote < 0) list.push(item);
        else { list.splice(firstRemote, 0, item); if (index >= firstRemote) index++; }
        added++;
      }
      if (index < 0 && list.length > 0) index = 0;
      return { added, skipped };
    },
    // Podmienia wszystkie utwory z linków (tracks: [{ title, url, source, viaGain }]). Znane adresy
    // zachowują swój element (i oznaczenie bad), bieżący utwór zostaje bieżącym, jeśli nadal jest na liście.
    setRemote(tracks) {
      const cur = current();
      const old = new Map(list.filter(it => it.url).map(it => [it.url, it]));
      const next = list.filter(it => !it.url);
      const seen = new Set();
      for (const t of Array.isArray(tracks) ? tracks : []) {
        if (!t || typeof t.url !== 'string' || !t.url || seen.has(t.url)) continue;
        seen.add(t.url);
        const item = old.get(t.url) || { name: '', type: '', size: 0, url: t.url, bad: false };
        item.name = String(t.title || '');
        item.source = t.source ?? null;
        item.viaGain = !!t.viaGain;
        next.push(item);
      }
      const was = index;
      list = next;
      index = cur ? list.indexOf(cur) : -1;
      if (index < 0) index = list.length === 0 ? -1 : Math.min(Math.max(was, 0), list.length - 1);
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
