import type { Flow, FlowEventMap, HistoryPlugin, RunnerPlugin, Selection } from '@mind-vm/flowit';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

type EventName = keyof FlowEventMap;

/** Abonniert ein Event des Flows; der Handler darf sich bei jedem Render aendern (kein neues Abo). */
export function useFlowEvent<K extends EventName>(
  flow: Flow | null,
  name: K,
  handler: (payload: FlowEventMap[K]) => void,
): void {
  const h = useRef(handler);
  h.current = handler;
  useEffect(() => {
    if (!flow) return;
    return flow.on(name, (p) => h.current(p));
  }, [flow, name]);
}

/** Gleich bis zur Tiefe 2: Werte, Arrays und Objekte aus Werten oder Arrays (z. B. `{ nodes: [], edges: [] }`). */
const equal = (a: unknown, b: unknown, depth = 2): boolean => {
  if (Object.is(a, b)) return true;
  if (depth === 0 || typeof a !== 'object' || typeof b !== 'object' || a === null || b === null)
    return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => equal((a as never)[k], (b as never)[k], depth - 1));
};

const DEFAULT_EVENTS: EventName[] = ['changes', 'selectionchange'];

/**
 * Leitet einen Wert aus dem Flow ab und rendert neu, wenn er sich aendert (verglichen bis Tiefe 2). Neu berechnet wird bei
 * den Events `events` (Default `changes` und `selectionchange`). Ohne Flow liefert er `fallback`.
 */
export function useFlowState<T>(
  flow: Flow | null,
  select: (flow: Flow) => T,
  fallback: T,
  events: EventName[] = DEFAULT_EVENTS,
): T {
  const sel = useRef(select);
  sel.current = select;
  const cache = useRef<{ flow: Flow | null; value: T } | null>(null);
  const key = events.join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: key steht fuer events
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!flow) return () => {};
      const offs = events.map((e) => flow.on(e, cb));
      return () => {
        for (const off of offs) off();
      };
    },
    [flow, key],
  );
  const getSnapshot = () => {
    if (!flow) return fallback;
    const next = sel.current(flow);
    const c = cache.current;
    if (c && c.flow === flow && equal(c.value, next)) return c.value;
    cache.current = { flow, value: next };
    return next;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const NO_SELECTION: Selection = { nodes: [], edges: [] };

/** Aktuelle Auswahl (IDs). */
export function useSelection(flow: Flow | null): Selection {
  const s = useFlowState(flow, (f) => f.getSelection(), NO_SELECTION, [
    'selectionchange',
    'changes',
  ]);
  return s;
}

/** `canUndo`/`canRedo` des Plugins `history`. */
export function useHistoryState(history: HistoryPlugin | null): {
  canUndo: boolean;
  canRedo: boolean;
} {
  const subscribe = useCallback(
    (cb: () => void) => (history ? history.subscribe(cb) : () => {}),
    [history],
  );
  const can = useSyncExternalStore(
    subscribe,
    () => (history ? Number(history.canUndo()) + 2 * Number(history.canRedo()) : 0),
    () => 0,
  );
  return { canUndo: (can & 1) === 1, canRedo: (can & 2) === 2 };
}

/** Zustand des Plugins `runner` (`idle`, `running`, `paused`). */
export function useRunnerState(flow: Flow | null, runner: RunnerPlugin | null) {
  return useFlowState(flow, () => runner?.state ?? 'idle', 'idle', ['runstatechange']);
}
