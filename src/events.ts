/** Typisierter Emitter fuer `flow.on/off/once` (plan 1.6, FL-17). DOM-frei. */

export interface Emitter<M extends object> {
  /** Registriert `cb`; gibt die Abmeldefunktion zurueck. */
  on<K extends keyof M>(name: K, cb: (e: M[K]) => void): () => void;
  off<K extends keyof M>(name: K, cb: (e: M[K]) => void): void;
  /** Wie `on`, ruft `cb` aber hoechstens einmal auf. */
  once<K extends keyof M>(name: K, cb: (e: M[K]) => void): () => void;
  emit<K extends keyof M>(name: K, payload: M[K]): void;
  /** Entfernt alle Listener (bei `destroy`). */
  clear(): void;
}

export function createEmitter<M extends object>(): Emitter<M> {
  const map = new Map<keyof M, Set<(e: never) => void>>();

  const off = <K extends keyof M>(name: K, cb: (e: M[K]) => void): void => {
    const set = map.get(name);
    if (!set) return;
    set.delete(cb as (e: never) => void);
    if (set.size === 0) map.delete(name);
  };

  const on = <K extends keyof M>(name: K, cb: (e: M[K]) => void): (() => void) => {
    let set = map.get(name);
    if (!set) {
      set = new Set();
      map.set(name, set);
    }
    set.add(cb as (e: never) => void);
    return () => off(name, cb);
  };

  return {
    on,
    off,
    once(name, cb) {
      const wrapper = (e: M[typeof name]) => {
        off(name, wrapper);
        cb(e);
      };
      return on(name, wrapper);
    },
    emit(name, payload) {
      const set = map.get(name);
      if (!set) return;
      // Kopie: Listener duerfen sich waehrend des Emit an-/abmelden.
      for (const cb of [...set]) {
        if (!set.has(cb)) continue;
        try {
          (cb as (e: M[typeof name]) => void)(payload);
        } catch (err) {
          console.error(`[flowit] Fehler im Listener von "${String(name)}"`, err);
        }
      }
    },
    clear() {
      map.clear();
    },
  };
}
