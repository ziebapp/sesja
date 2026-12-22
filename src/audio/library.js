// Biblioteka muzyki w IndexedDB (baza sesja-music, magazyn tracks): pliki z playlisty
// przetrwają przeładowanie. Każda metoda zwraca Promise; brak IndexedDB albo błąd → odrzucenie,
// które odtwarzacz zamienia na komunikat „Lista zniknie po zamknięciu gry”.

const DB = 'sesja-music';
const STORE = 'tracks';

const done = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error || new Error('IndexedDB'));
});

const finished = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error || new Error('IndexedDB'));
  tx.onabort = () => reject(tx.error || new Error('IndexedDB: przerwano'));
});

export function createLibrary(indexedDB) {
  let opening = null;
  function open() {
    if (!indexedDB) return Promise.reject(new Error('IndexedDB niedostępne'));
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        let req;
        try { req = indexedDB.open(DB, 1); } catch (err) { reject(err); return; }
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { autoIncrement: true });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB'));
        req.onblocked = () => reject(new Error('IndexedDB zablokowane'));
      });
      opening.catch(() => { opening = null; });
    }
    return opening;
  }

  return {
    // Zastępuje całą zawartość: kolejność w magazynie = kolejność playlisty.
    async saveAll(files) {
      const db = await open();
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.clear();
      for (const f of files) store.add({ name: f.name, type: f.type, size: f.size, blob: f });
      await finished(tx);
    },
    async loadAll() {
      const db = await open();
      const rows = await done(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
      return rows
        .filter(r => r && r.blob)
        .map(r => (typeof File === 'function' && !(r.blob instanceof File)
          ? new File([r.blob], r.name, { type: r.type })
          : r.blob));
    },
    async clear() {
      const db = await open();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      await finished(tx);
    },
  };
}
