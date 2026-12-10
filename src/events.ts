/** Typisierter Emitter fuer `flow.on/off/once` (plan 1.6, FL-17). DOM-frei. */

import type { ChangeSet, Flow, FlowChange, FlowEventMap } from './types.ts';

export interface Emitter<M extends object> {
  /** Registriert `cb`; gibt die Abmeldefunktion zurueck. */
  on<K extends keyof M>(name: K, cb: (e: M[K]) => void): () => void;
  off<K extends keyof M>(name: K, cb: (e: M[K]) => void): void;
  /** Wie `on`, ruft `cb` aber hoechstens einmal auf. */
  once<K extends keyof M>(name: K, cb: (e: M[K]) => void): () => void;
  emit<K extends keyof M>(name: K, payload: M[K]): void;
  /** Ob mindestens ein Listener haengt. */
  has(name: keyof M): boolean;
  /** Wie `emit`, sammelt aber die Rueckgaben der Listener. */
  collect<K extends keyof M>(name: K, payload: M[K]): unknown[];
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

  const collect = <K extends keyof M>(name: K, payload: M[K]): unknown[] => {
    const out: unknown[] = [];
    const set = map.get(name);
    if (!set) return out;
    for (const cb of [...set]) {
      if (!set.has(cb)) continue;
      try {
        out.push((cb as (e: M[K]) => unknown)(payload));
      } catch (err) {
        console.error(`[flowit] Fehler im Listener von "${String(name)}"`, err);
      }
    }
    return out;
  };

  return {
    on,
    off,
    collect,
    has: (name) => map.has(name),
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

/** Leitet aus einem nicht-transienten ChangeSet die Einzel-Events ab (`nodeadd` ... `edgeupdate`), je Change eines. */
export function emitSingles(
  emit: <K extends keyof FlowEventMap>(name: K, payload: FlowEventMap[K]) => void,
  flow: Pick<Flow, 'getNode' | 'getEdge'>,
  set: ChangeSet,
): void {
  if (set.transient) return;
  const { origin } = set;
  for (const c of set.changes as (FlowChange & Record<string, any>)[]) {
    const [kind, op] = c.type.split('.') as ['node' | 'edge', string];
    const upd = op === 'update';
    const { patch, id } = c;
    const payload = upd
      ? {
          id,
          [kind]: kind === 'node' ? flow.getNode(id) : flow.getEdge(id),
          patch,
          prev: c.prev,
          fields: Object.keys(patch),
          origin,
        }
      : { [kind]: c[kind] ?? c.prev, origin };
    emit(`${kind}${op}` as 'nodeadd', payload as never);
  }
}
