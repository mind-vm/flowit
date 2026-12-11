/**
 * Referenz-Engine (FL-73, P43): fuehrt ein FlowJSON nach der Semantik aus `docs/runner.md` aus und meldet den Lauf als
 * `RunMessage`s (FL-71). DOM-frei, ohne Abhaengigkeiten, kein `eval`. Gebaut als eigene Datei
 * `dist/plugins/engine.iife.js` (`Flowit.plugins.engine`), nicht im Core.
 *
 * - Dataflow (kein Node hat einen Exec-Pin): ein Node laeuft, sobald alle verbundenen Eingaenge Werte haben; Quellen
 *   starten sofort. Ein Ausgang ohne Wert (oder ein Fehler) macht die Ziele `skipped`.
 * - Controlflow (mindestens ein Exec-Pin, Blueprint): Start-Nodes (Exec-Ausgang, kein Exec-Eingang) laufen zuerst;
 *   ein Exec-Ausgang loest seine Ziele der Reihe nach aus (Tiefe zuerst); Daten-Eingaenge werden bei Bedarf gezogen,
 *   reine Nodes (ohne Exec-Pin) dabei hoechstens einmal je Lauf ausgewertet.
 * - Zyklen (Daten und Exec) werden vor dem Start abgelehnt.
 * - `ctx.warn` (FL-87): Endstatus `warning` statt `done`, sonst wie `done` (Ausgaenge, Exec-Ausgaenge, Edge-Ende).
 * Die Konformitaetsfaelle `tests/engine-cases/*.json` sind die Spezifikation (auch fuer eine Go-Engine).
 */

import type { FlowEdge, FlowJSON, FlowNode } from '../types.ts';
import type { NodeStatus, RunMessage } from './protocol.ts';

/** Eingaben eines Laufs: `{ [nodeId]: { [handleId]: Wert } }`. */
export type EngineInputs = Record<string, Record<string, unknown>>;

/** Zweites Argument von `run(inputs, ctx)`. */
export interface EngineContext {
  readonly node: FlowNode;
  readonly runId: string;
  /** Wird bei `stop()` abgebrochen; lange Arbeit sollte darauf hoeren. */
  readonly signal: AbortSignal;
  /** Fortschritt 0..1 (`node.status: running` mit `progress`). */
  progress(p: number): void;
  /** Meldung am laufenden Node (`node.status: running` mit `message`). */
  message(text: string): void;
  /** Freies Protokoll an `onLog` (nicht im Laufprotokoll). */
  log(...args: unknown[]): void;
  /**
   * Warnung (FL-87): Endet der Node ohne Fehler, endet er mit `warning` statt `done` (`message` = letzte Warnung);
   * Ausgaenge fliessen normal weiter. Jede Warnung geht zusaetzlich an `onLog` (`['warning', text]`).
   */
  warn(text: string): void;
}

/**
 * Ein Node-Typ der Engine. `run` liefert ein Objekt `{ [ausgangsHandle]: Wert }` (auch als Promise); `undefined`-Werte
 * zaehlen als „kein Wert“. Ein anderer Rueckgabewert (Zahl, Text, Array …) gilt als `{ out: wert }`. Exec-Ausgaenge feuern,
 * sofern die Rueckgabe sie nicht mit `false` belegt. Werfen = Node `error`.
 */
export type EngineRunFn = (inputs: Record<string, unknown>, ctx: EngineContext) => unknown;
export type EngineNodeType = EngineRunFn | { run: EngineRunFn };

export interface EngineOptions {
  /** Node-Typen nach Name; der Name eines Nodes ist `data.op` (falls Text), sonst `node.type` (siehe `typeOf`). */
  nodeTypes: Record<string, EngineNodeType>;
  /** Eigene Zuordnung Node -> Name in `nodeTypes`. */
  typeOf?: (node: FlowNode) => string;
}

export interface EngineRunOptions {
  inputs?: EngineInputs;
  /** Einzelschritt: vor jedem `running` auf `step()` warten. */
  step?: boolean;
  /** Eigene Lauf-ID (Default: zufaellig). */
  runId?: string;
  /** Jede Nachricht, synchron in Protokollreihenfolge. */
  onMessage?: (m: RunMessage) => void;
  /** Ziel von `ctx.log`. */
  onLog?: (nodeId: string, args: unknown[]) => void;
}

export type EngineRunState = 'running' | 'paused' | 'done';

export interface EngineRun {
  readonly runId: string;
  /** `paused`: Einzelschritt, kein Node laeuft gerade. */
  readonly state: EngineRunState;
  /** Alle bisherigen Nachrichten. */
  readonly messages: readonly RunMessage[];
  /** Erfuellt sich mit der letzten Nachricht (`run.end` oder `run.error`). */
  readonly done: Promise<RunMessage>;
  /** Bricht ab: laufende und wartende Nodes werden `skipped`, Ende `run.error` mit `stopped`. */
  stop(): void;
  /** Schaltet in den Einzelschritt und laesst genau einen wartenden Node laufen. */
  step(): void;
  /** Verlaesst den Einzelschritt und laeuft frei weiter. */
  resume(): void;
}

export interface Engine {
  /** Startet einen Lauf auf einer Kopie des Dokuments. */
  start(flow: Pick<FlowJSON, 'nodes' | 'edges'>, opts?: EngineRunOptions): EngineRun;
  /** Wie `start`, erfuellt sich mit allen Nachrichten. */
  run(flow: Pick<FlowJSON, 'nodes' | 'edges'>, opts?: EngineRunOptions): Promise<RunMessage[]>;
}

type Out = Record<string, unknown>;
type Pin = { id?: unknown; kind?: unknown; dataType?: unknown };

const TERMINAL: ReadonlySet<NodeStatus> = new Set<NodeStatus>([
  'done',
  'warning',
  'error',
  'skipped',
]);
const isObj = (v: unknown): v is Out => typeof v === 'object' && v !== null && !Array.isArray(v);
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
};

/**
 * Exec-Pins eines Nodes: Eingaenge und Ausgaenge in Pin-Reihenfolge. Blueprint: `data.pins[]` mit `dataType: 'exec'`,
 * Richtung aus `kind` (`source` = Ausgang, sonst Eingang). Port-Nodes des Plugins `subflows` haben Pins ohne `kind`:
 * `subflow-input` hat nur Ausgaenge, `subflow-output` nur Eingaenge; ohne `data.pins` ist es ein Pin `out` bzw. `in`
 * mit `data.dataType` (wie `portsOf` im Plugin).
 */
export function execPins(node: FlowNode): { in: string[]; out: string[] } {
  const r = { in: [] as string[], out: [] as string[] };
  const d = node.data as { pins?: unknown; dataType?: unknown } | undefined;
  const port = node.type === 'subflow-input' ? r.out : node.type === 'subflow-output' ? r.in : null;
  if (Array.isArray(d?.pins)) {
    for (const p of d.pins as Pin[])
      if (p && p.dataType === 'exec' && typeof p.id === 'string')
        (port ?? (p.kind === 'source' ? r.out : r.in)).push(p.id);
  } else if (port && d?.dataType === 'exec') port.push(port === r.out ? 'out' : 'in');
  return r;
}

/** Nodes, die in einem Zyklus liegen (Tarjan; Selbstschleifen zaehlen), nach ID sortiert. */
export function cycleNodes(
  nodes: readonly { id: string }[],
  edges: readonly { source: string; target: string }[],
): string[] {
  const adj = new Map<string, string[]>();
  for (const e of edges) push(adj, e.source, e.target);
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[] = [];
  let i = 0;
  const visit = (v: string): void => {
    idx.set(v, i);
    low.set(v, i++);
    stack.push(v);
    on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) as number, low.get(w) as number));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v) as number, idx.get(w) as number));
    }
    if (low.get(v) === idx.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop() as string;
        on.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1 || adj.get(v)?.includes(v)) out.push(...scc);
    }
  };
  for (const n of nodes) if (!idx.has(n.id)) visit(n.id);
  return out.sort(byCode);
}

let seq = 0;
const newRunId = () =>
  `run-${Date.now().toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Legt eine Engine an. Verwendung: `createEngine({ nodeTypes: { add: (i) => ({ out: i.a + i.b }) } })`. */
export function createEngine(options: EngineOptions): Engine {
  const typeOf =
    options.typeOf ??
    ((n: FlowNode) => {
      const op = (n.data as { op?: unknown } | undefined)?.op;
      return typeof op === 'string' ? op : n.type;
    });

  const start = (flow: Pick<FlowJSON, 'nodes' | 'edges'>, o: EngineRunOptions = {}): EngineRun => {
    const runId = o.runId ?? newRunId();
    const messages: RunMessage[] = [];
    const nodes = flow.nodes;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const order = new Map(nodes.map((n, i) => [n.id, i]));
    const edges = flow.edges.filter((e) => byId.has(e.source) && byId.has(e.target));
    const pins = new Map(nodes.map((n) => [n.id, execPins(n)]));
    const control = [...pins.values()].some((p) => p.in.length + p.out.length > 0);
    const isExec = (e: FlowEdge) => pins.get(e.source)?.out.includes(e.sourceHandle) === true;
    const ins = new Map<string, FlowEdge[]>();
    const outs = new Map<string, FlowEdge[]>();
    for (const e of edges) {
      push(ins, e.target, e);
      push(outs, e.source, e);
    }
    const status = new Map<string, NodeStatus>();
    const edgeSt = new Map<string, string>();
    const ran = new Set<string>();
    const abort = new AbortController();
    let ended = false;
    let stopped = false;
    let stepMode = !!o.step;
    let credits = 0;
    let running = 0;
    const waiters: (() => void)[] = [];
    let resolveDone: (m: RunMessage) => void = () => {};
    const done = new Promise<RunMessage>((r) => {
      resolveDone = r;
    });

    const emit = (m: RunMessage): void => {
      messages.push(m);
      o.onMessage?.(m);
    };
    const set = (id: string, s: NodeStatus, extra?: { message?: string; progress?: number }) => {
      status.set(id, s);
      emit({ type: 'node.status', runId, id, status: s, ...extra });
    };
    const edge = (e: FlowEdge, s: 'active' | 'done' | 'error') => {
      if (edgeSt.get(e.id) === s) return;
      edgeSt.set(e.id, s);
      emit({ type: 'edge.status', runId, id: e.id, status: s });
    };
    /** Eingehende aktive Edges enden mit dem Ergebnis des Ziels. */
    const settle = (id: string, ok: boolean) => {
      for (const e of ins.get(id) ?? [])
        if (edgeSt.get(e.id) === 'active') edge(e, ok ? 'done' : 'error');
    };
    const terminal = (id: string) => TERMINAL.has(status.get(id) as NodeStatus);

    const gate = (): Promise<void> | undefined => {
      if (!stepMode) return undefined;
      if (credits > 0) {
        credits--;
        return undefined;
      }
      return new Promise((r) => waiters.push(r));
    };

    /** Fuehrt einen Node aus (Status ist schon `queued`); `null` bei Fehler oder Abbruch. */
    const exec = async (id: string, inputs: Out): Promise<Out | null> => {
      await gate();
      if (ended) return null;
      const node = byId.get(id) as FlowNode;
      ran.add(id);
      running++;
      set(id, 'running');
      const live = () => !ended && status.get(id) === 'running';
      let warned: string | undefined;
      const ctx: EngineContext = {
        node,
        runId,
        signal: abort.signal,
        progress: (p) => {
          if (live() && typeof p === 'number' && p >= 0 && p <= 1)
            set(id, 'running', { progress: p });
        },
        message: (text) => {
          if (live()) set(id, 'running', { message: String(text) });
        },
        log: (...args) => o.onLog?.(id, args),
        warn: (text) => {
          o.onLog?.(id, ['warning', String(text)]);
          if (live()) warned = String(text);
        },
      };
      let out: Out;
      try {
        const name = typeOf(node);
        const t = Object.hasOwn(options.nodeTypes, name) ? options.nodeTypes[name] : undefined;
        if (!t) throw new Error(`unknown node type "${name}"`);
        const r = await (typeof t === 'function' ? t : t.run)(inputs, ctx);
        out = r === undefined ? {} : isObj(r) ? r : { out: r };
      } catch (err) {
        if (ended) return null;
        running--;
        set(id, 'error', { message: err instanceof Error ? err.message : String(err) });
        settle(id, false);
        return null;
      }
      if (ended) return null;
      running--;
      const exe = pins.get(id)?.out ?? [];
      for (const h of Object.keys(out).sort(byCode))
        if (out[h] !== undefined && !exe.includes(h))
          emit({ type: 'node.output', runId, id, handle: h, value: out[h] });
      if (warned === undefined) set(id, 'done');
      else set(id, 'warning', warned ? { message: warned } : undefined);
      settle(id, true);
      return out;
    };

    /** Eingaenge aus Inline-Werten (`data.values`), Lauf-Eingaben und Edge-Werten (mehrere Edges: Array). */
    const base = (id: string): Out => ({
      ...((byId.get(id)?.data as { values?: Out } | undefined)?.values ?? {}),
      ...(o.inputs?.[id] ?? {}),
    });
    const gather = (id: string, values: Map<string, unknown>): Out => {
      const r = base(id);
      const list = (ins.get(id) ?? []).filter((e) => values.has(e.id));
      const arrays = new Set<string>();
      for (const e of list) {
        const h = e.targetHandle;
        const v = values.get(e.id);
        if (arrays.has(h)) (r[h] as unknown[]).push(v);
        else if (list.filter((x) => x.targetHandle === h).length > 1) {
          arrays.add(h);
          r[h] = [v];
        } else r[h] = v;
      }
      return r;
    };

    const finish = () => {
      if (ended) return;
      ended = true;
      for (const w of waiters.splice(0)) w();
      if (stopped)
        for (const n of nodes) {
          const s = status.get(n.id);
          if (s === 'running') set(n.id, 'skipped', { message: 'stopped' });
          else if (s === 'queued') set(n.id, 'skipped');
        }
      if (control) {
        // Nicht gelaufene Exec-Nachfolger von Fehlern und Uebersprungenen.
        const seen = new Set<string>();
        const todo = nodes
          .filter((n) => status.get(n.id) === 'error' || status.get(n.id) === 'skipped')
          .map((n) => n.id);
        while (todo.length) {
          const id = todo.pop() as string;
          for (const e of outs.get(id) ?? [])
            if (isExec(e) && !seen.has(e.target)) {
              seen.add(e.target);
              todo.push(e.target);
            }
        }
        for (const n of nodes)
          if (seen.has(n.id) && !ran.has(n.id) && !terminal(n.id)) set(n.id, 'skipped');
      } else for (const n of nodes) if (!terminal(n.id)) set(n.id, 'skipped');
      for (const e of edges) if (edgeSt.get(e.id) === 'active') edge(e, 'error');
      const failed = nodes.filter((n) => status.get(n.id) === 'error').map((n) => n.id);
      const last: RunMessage = stopped
        ? { type: 'run.error', runId, message: 'stopped' }
        : failed.length
          ? { type: 'run.error', runId, message: `failed: ${failed.sort(byCode).join(', ')}` }
          : { type: 'run.end', runId };
      emit(last);
      resolveDone(last);
    };

    // --- Dataflow ------------------------------------------------------------------------------
    const dataflow = () => {
      const values = new Map<string, unknown>();
      const dead = new Set<string>();
      let left = nodes.length;
      const fin = () => {
        if (--left === 0) finish();
      };
      const skip = (id: string) => {
        if (status.has(id)) return;
        set(id, 'skipped');
        settle(id, false);
        kill(id, {});
        fin();
      };
      /** Ausgaenge verteilen: Wert -> Edge `active`, sonst Edge tot; danach Ziele pruefen. */
      const kill = (id: string, out: Out) => {
        const list = outs.get(id) ?? [];
        for (const e of list) {
          const v = out[e.sourceHandle];
          if (v === undefined) dead.add(e.id);
          else {
            values.set(e.id, v);
            edge(e, 'active');
          }
        }
        const targets = [...new Set(list.map((e) => e.target))].sort(
          (a, b) => (order.get(a) as number) - (order.get(b) as number),
        );
        for (const t of targets) {
          const tin = ins.get(t) ?? [];
          if (tin.some((e) => dead.has(e.id))) skip(t);
          else if (tin.every((e) => values.has(e.id))) ready(t);
        }
      };
      const ready = (id: string) => {
        if (status.has(id)) return;
        set(id, 'queued');
        void exec(id, gather(id, values)).then((out) => {
          if (ended) return;
          kill(id, out ?? {});
          fin();
        });
      };
      if (left === 0) finish();
      for (const n of nodes) if (!ins.has(n.id)) ready(n.id);
    };

    // --- Controlflow ---------------------------------------------------------------------------
    const controlflow = () => {
      const pure = (id: string) => {
        const p = pins.get(id);
        return !p || p.in.length + p.out.length === 0;
      };
      const pulls = new Map<string, Promise<Out | null>>();
      const last = new Map<string, Out>();
      /** Daten-Eingaenge ziehen (Dokumentreihenfolge); `null`, wenn ein reiner Vorgaenger scheitert. */
      const data = async (id: string): Promise<Out | null> => {
        const values = new Map<string, unknown>();
        for (const e of ins.get(id) ?? []) {
          if (isExec(e)) continue;
          let out: Out | null | undefined;
          if (pure(e.source)) {
            out = await pull(e.source);
            if (out === null) return null;
          } else out = last.get(e.source);
          const v = out?.[e.sourceHandle];
          if (ended) return null;
          if (v !== undefined) {
            values.set(e.id, v);
            edge(e, 'active');
          }
        }
        return gather(id, values);
      };
      const pull = (id: string): Promise<Out | null> => {
        let p = pulls.get(id);
        if (!p) {
          p = (async () => {
            set(id, 'queued');
            const i = await data(id);
            if (ended) return null;
            if (i === null) {
              set(id, 'skipped');
              settle(id, false);
              return null;
            }
            return exec(id, i);
          })();
          pulls.set(id, p);
        }
        return p;
      };
      const fire = async (id: string): Promise<void> => {
        if (ended) return;
        set(id, 'queued');
        const i = await data(id);
        if (ended) return;
        if (i === null) {
          set(id, 'skipped');
          settle(id, false);
          return;
        }
        const out = await exec(id, i);
        if (out === null) return;
        last.set(id, out);
        for (const pin of pins.get(id)?.out ?? []) {
          if (out[pin] === false) continue;
          for (const e of outs.get(id) ?? []) {
            if (ended) return;
            if (e.sourceHandle !== pin) continue;
            edge(e, 'active');
            await fire(e.target);
          }
        }
      };
      const entries = nodes.filter((n) => {
        const p = pins.get(n.id);
        return p && p.out.length > 0 && p.in.length === 0;
      });
      void Promise.all(entries.map((n) => fire(n.id))).then(finish);
    };

    emit({ type: 'run.start', runId });
    const cyc = cycleNodes(nodes, edges);
    if (cyc.length) {
      for (const n of nodes) if (cyc.includes(n.id)) set(n.id, 'error', { message: 'cycle' });
      ended = true;
      const m: RunMessage = { type: 'run.error', runId, message: `cycle: ${cyc.join(', ')}` };
      emit(m);
      resolveDone(m);
    } else if (control) controlflow();
    else dataflow();

    return {
      runId,
      messages,
      done,
      get state(): EngineRunState {
        return ended ? 'done' : stepMode && running === 0 ? 'paused' : 'running';
      },
      stop() {
        if (ended) return;
        stopped = true;
        abort.abort();
        finish();
      },
      step() {
        stepMode = true;
        const w = waiters.shift();
        if (w) w();
        else credits++;
      },
      resume() {
        stepMode = false;
        credits = 0;
        for (const w of waiters.splice(0)) w();
      },
    };
  };

  return {
    start,
    run: (flow, opts) => {
      const r = start(flow, opts);
      return r.done.then(() => [...r.messages]);
    },
  };
}
