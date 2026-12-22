export function createBus() {
  const map = new Map();
  return {
    on(type, fn) {
      let list = map.get(type);
      if (!list) map.set(type, list = []);
      list.push(fn);
    },
    emit(type, payload) {
      const list = map.get(type);
      if (!list) return;
      for (const fn of list.slice()) fn(payload);
    },
  };
}
