// Jedno źródło sterowania naraz: aktywne jest to, które ostatnio dało wejście.
// Zmiana źródła czyści Raw, żeby stan poprzedniego nie został w sterowaniu.
import { resetRaw } from './input.js';

export const SOURCES = ['keyboard', 'gamepad', 'touch'];

export function createSources(raw) {
  let current = null;
  return {
    activate(name) {
      if (current === name) return false;
      current = name;
      resetRaw(raw);
      return true;
    },
    isActive(name) { return current === name; },
    active() { return current; },
  };
}
