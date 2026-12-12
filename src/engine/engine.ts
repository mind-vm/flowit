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
 * - Schleifen (FL-88, FL-89): eingebaute Typen `loop.for-each` und `loop.while` (nur Controlflow); reine Nodes, die vom
 *   Durchlauf abhaengen, werden je Durchlauf neu ausgewertet (`loopDeps`).
 * - Subflows (FL-90, FL-91): mit `resolve` fuehrt die Engine Nodes vom Typ `subflow` selbst aus, der Unter-Flow laeuft
 *   als eigene Ebene; deren Nachrichten tragen `path` (IDs der Subflow-Nodes von der Wurzel bis zur Ebene).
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
  /** Hoechstzahl der Durchlaeufe je Schleife (FL-88), Default 10000; je Lauf ueberschreibbar. */
  maxIterations?: number;
  /**
   * Unter-Flows (FL-90): liefert das Dokument zu `data.flowId` eines Nodes vom Typ `subflow` (auch als Promise).
   * Damit fuehrt die Engine Subflow-Nodes selbst aus (ein Node-Typ `subflow` in `nodeTypes` wird dann nie gerufen);
   * ohne `resolve` ist `subflow` ein gewoehnlicher Node-Typ. Werfen = Subflow-Node `error` (`resolve: <Meldung>`).
   */
  resolve?(
    flowId: string,
  ): Pick<FlowJSON, 'nodes' | 'edges'> | Promise<Pick<FlowJSON, 'nodes' | 'edges'>>;
  /** Hoechste Verschachtelung der Unter-Flows (FL-90), Default 16; je Lauf ueberschreibbar. */
  maxDepth?: number;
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
  /** Hoechstzahl der Durchlaeufe je Schleife fuer diesen Lauf (sonst `EngineOptions.maxIterations`, Default 10000). */
  maxIterations?: number;
  /** Hoechste Verschachtelung der Unter-Flows fuer diesen Lauf (sonst `EngineOptions.maxDepth`, Default 16). */
  maxDepth?: number;
  /** Unter-Flows fuer diesen Lauf aufloesen (statt `EngineOptions.resolve`; z. B. vom Plugin `runner`, P53). */
  resolve?: EngineOptions['resolve'];
}

export type EngineRunState = 'running' | 'paused' | 'done';

export interface EngineRun {
  readonly runId: string;
  /**
   * `paused`: Einzelschritt, kein Node laeuft gerade (ein Subflow-Node, dessen Ebene laeuft, zaehlt nicht als laufend).
   */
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

/** Eingebaute Schleifen-Typen (FL-88); der Namensraum `loop.` ist reserviert. */
export const LOOP_FOR_EACH = 'loop.for-each';
export const LOOP_WHILE = 'loop.while';
/** Default fuer `maxIterations`. */
export const MAX_ITERATIONS = 10000;
const iterLimit = (n: unknown): number | undefined =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : undefined;

/**
 * Reine Nodes, die je Durchlauf der Schleife `loop` neu ausgewertet werden (FL-89): alle reinen Nodes, die ueber
 * Daten-Edges (transitiv, nur ueber reine Nodes) von einem Daten-Ausgang der Schleife (`item`, `index`) oder eines
 * Exec-Nodes im Koerper abhaengen; bei `loop.while` zusaetzlich alle reinen Nodes, von denen `cond` abhaengt, und
 * deren reine Nachfolger. Koerper = alle Exec-Nodes, die ueber Exec-Edges vom Pin `body` erreichbar sind.
 */
export function loopDeps(
  flow: Pick<FlowJSON, 'nodes' | 'edges'>,
  loop: string,
  whileLoop: boolean,
): Set<string> {
  const pins = new Map(flow.nodes.map((n) => [n.id, execPins(n)]));
  const pure = (id: string) => {
    const p = pins.get(id);
    return !!p && p.in.length + p.out.length === 0;
  };
  const exec = (e: FlowEdge) => pins.get(e.source)?.out.includes(e.sourceHandle) === true;
  const seeds = new Set([loop]);
  const todo = flow.edges.filter((e) => e.source === loop && e.sourceHandle === 'body' && exec(e));
  while (todo.length) {
    const e = todo.pop() as FlowEdge;
    if (seeds.has(e.target) || !pins.has(e.target)) continue;
    seeds.add(e.target);
    for (const x of flow.edges) if (x.source === e.target && exec(x)) todo.push(x);
  }
  const deps = new Set<string>();
  if (whileLoop) {
    const up = [loop];
    while (up.length) {
      const id = up.pop() as string;
      for (const e of flow.edges)
        if (e.target === id && !exec(e) && pure(e.source) && !deps.has(e.source)) {
          deps.add(e.source);
          up.push(e.source);
        }
    }
  }
  const down = [...seeds, ...deps];
  while (down.length) {
    const id = down.pop() as string;
    for (const e of flow.edges)
      if (e.source === id && !exec(e) && pure(e.target) && !deps.has(e.target)) {
        deps.add(e.target);
        down.push(e.target);
      }
  }
  return deps;
}

/** Eingebaute Subflow-Ausfuehrung (FL-90): Node-Typ `subflow` (nur mit `resolve`), Ports im Unter-Flow. */
export const SUBFLOW = 'subflow';
export const SUBFLOW_INPUT = 'subflow-input';
export const SUBFLOW_OUTPUT = 'subflow-output';
/** Default fuer `maxDepth` (Ebenen unter der Wurzel). */
export const MAX_DEPTH = 16;

/**
 * Pins eines Port-Nodes (`subflow-input`/`subflow-output`) wie `portsOf` im Plugin `subflows`: `inner` = Handle im
 * Unter-Flow, `outer` = Pin am Subflow-Node, `exec` = Exec-Pin. Ohne `data.pins` ein Pin (`out` bzw. `in`, aussen die
 * Node-ID, Typ aus `data.dataType`), sonst je Eintrag dessen `id` (innen und aussen).
 */
export function subflowPorts(node: FlowNode): { inner: string; outer: string; exec: boolean }[] {
  const d = node.data as { pins?: unknown; dataType?: unknown } | undefined;
  if (Array.isArray(d?.pins))
    return (d.pins as Pin[]).flatMap((p) =>
      p && typeof p.id === 'string'
        ? [{ inner: p.id, outer: p.id, exec: p.dataType === 'exec' }]
        : [],
    );
  return [
    {
      inner: node.type === SUBFLOW_INPUT ? 'out' : 'in',
      outer: node.id,
      exec: d?.dataType === 'exec',
    },
  ];
}

let seq = 0;
const newRunId = () =>
  `run-${Date.now().toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type Graph = Pick<FlowJSON, 'nodes' | 'edges'>;
/** Ergebnis einer Ebene: Nodes mit `error`, Ausgaben der `subflow-output`-Ports, erreichte Exec-Ausgaenge. */
type LevelEnd = { failed: string[]; cycle: boolean; out: Out; fired: Set<string> };
/** Werte am Eingang einer Unter-Ebene: Eingaenge des Subflow-Nodes und der ausloesende Exec-Pin. */
type PortIn = { inputs: Out; via?: string };

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Legt eine Engine an. Verwendung: `createEngine({ nodeTypes: { add: (i) => ({ out: i.a + i.b }) } })`. */
export function createEngine(options: EngineOptions): Engine {
  const typeOf =
    options.typeOf ??
    ((n: FlowNode) => {
      const op = (n.data as { op?: unknown } | undefined)?.op;
      return typeof op === 'string' ? op : n.type;
    });
  const start = (flow: Graph, o: EngineRunOptions = {}): EngineRun => {
    const resolver = o.resolve ?? options.resolve;
    const runId = o.runId ?? newRunId();
    const maxIter =
      iterLimit(o.maxIterations) ?? iterLimit(options.maxIterations) ?? MAX_ITERATIONS;
    const maxDepth = iterLimit(o.maxDepth) ?? iterLimit(options.maxDepth) ?? MAX_DEPTH;
    const messages: RunMessage[] = [];
    const abort = new AbortController();
    let ended = false;
    let stopped = false;
    let stepMode = !!o.step;
    let credits = 0;
    /** Laufende Nodes (Subflow-Nodes nur, bis ihre Ebene gestartet ist): `paused` = Einzelschritt und 0. */
    let running = 0;
    const waiters: (() => void)[] = [];
    /** Ebenen, die gerade laufen (Stop schliesst sie, innere zuerst). */
    const active: { finish: () => void }[] = [];
    let resolveDone: (m: RunMessage) => void = () => {};
    const done = new Promise<RunMessage>((r) => {
      resolveDone = r;
    });

    const emit = (m: RunMessage): void => {
      messages.push(m);
      o.onMessage?.(m);
    };
    const endRun = (last: RunMessage) => {
      emit(last);
      resolveDone(last);
    };

    const gate = (): Promise<void> | undefined => {
      if (!stepMode) return undefined;
      if (credits > 0) {
        credits--;
        return undefined;
      }
      return new Promise((r) => waiters.push(r));
    };

    /**
     * Fuehrt einen Flow als Ebene aus (Wurzel: `path` leer, `port` null). `flows` sind die Flow-IDs der aufgeloesten
     * Ebenen darueber (Zyklen ueber Ebenen). `onEnd` bekommt das Ergebnis, sobald die Ebene zu Ende ist (nicht nach Stop).
     */
    const level = (
      flow: Graph,
      path: string[],
      flows: string[],
      port: PortIn | null,
      onEnd: (r: LevelEnd) => void,
    ): void => {
      const at = path.length ? { path } : {};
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
      /** Schleifen, deren Durchlaeufe gerade laufen (bei Stop `skipped`, auch zwischen zwei Pruefungen `done`). */
      const looping = new Set<string>();
      /** Ausgaben der `subflow-output`-Ports (nach Pin am Subflow-Node) und erreichte Exec-Ausgaenge. */
      const result: Out = {};
      const fired = new Set<string>();
      let closed = false;

      const set = (id: string, s: NodeStatus, extra?: { message?: string; progress?: number }) => {
        status.set(id, s);
        emit({ type: 'node.status', runId, id, status: s, ...at, ...extra });
      };
      const output = (id: string, handle: string, value: unknown) =>
        emit({ type: 'node.output', runId, id, handle, value, ...at });
      const edge = (e: FlowEdge, s: 'active' | 'done' | 'error') => {
        if (edgeSt.get(e.id) === s) return;
        edgeSt.set(e.id, s);
        emit({ type: 'edge.status', runId, id: e.id, status: s, ...at });
      };
      /** Eingehende aktive Edges enden mit dem Ergebnis des Ziels. */
      const settle = (id: string, ok: boolean) => {
        for (const e of ins.get(id) ?? [])
          if (edgeSt.get(e.id) === 'active') edge(e, ok ? 'done' : 'error');
      };
      const terminal = (id: string) => TERMINAL.has(status.get(id) as NodeStatus);

      /** `subflow-input` (innere Ebene): Eingaenge des Subflow-Nodes; Exec-Pin nur der ausloesende. */
      const portIn = (node: FlowNode, p: PortIn): Out => {
        const out: Out = {};
        for (const q of subflowPorts(node))
          if (q.exec) out[q.inner] = q.outer === p.via;
          else if (p.inputs[q.outer] !== undefined) out[q.inner] = p.inputs[q.outer];
        return out;
      };
      /** `subflow-output` (innere Ebene): merkt Werte und den erreichten Exec-Pin fuer den Subflow-Node. */
      const portOut = (node: FlowNode, inputs: Out, via: string | undefined): Out => {
        for (const q of subflowPorts(node))
          if (q.exec) {
            if (via === q.inner) fired.add(q.outer);
          } else if (inputs[q.inner] !== undefined) result[q.outer] = inputs[q.inner];
        return {};
      };

      /**
       * Subflow-Node (FL-90): Unter-Flow aufloesen und als eigene Ebene ausfuehren. `release` gibt den Node fuer den
       * Einzelschritt frei, sobald die Ebene gestartet ist (er bleibt `running`, zaehlt aber nicht mehr als laufend).
       */
      const subflow = async (
        id: string,
        node: FlowNode,
        inputs: Out,
        via: string | undefined,
        release: () => void,
        resolve: NonNullable<EngineOptions['resolve']>,
      ): Promise<Out | undefined> => {
        const flowId = (node.data as { flowId?: unknown } | undefined)?.flowId;
        if (typeof flowId !== 'string' || !flowId) throw new Error('missing flowId');
        if (flows.includes(flowId)) throw new Error('cycle');
        if (path.length >= maxDepth) throw new Error('max depth');
        let child: Graph;
        try {
          child = await resolve(flowId);
        } catch (err) {
          throw new Error(`resolve: ${errText(err)}`);
        }
        if (ended) return undefined;
        if (!child || !Array.isArray(child.nodes) || !Array.isArray(child.edges))
          throw new Error('resolve: invalid flow');
        const r = await new Promise<LevelEnd>((res) => {
          level(child, [...path, id], [...flows, flowId], { inputs, via }, res);
          release();
        });
        if (r.failed.length) throw new Error(`subflow: ${r.failed.join(', ')}`);
        const out: Out = { ...r.out };
        for (const pin of pins.get(id)?.out ?? []) out[pin] = r.fired.has(pin);
        return out;
      };

      /** Fuehrt einen Node aus (Status ist schon `queued`); `null` bei Fehler oder Abbruch. */
      const exec = async (id: string, inputs: Out, via?: string): Promise<Out | null> => {
        await gate();
        if (ended) return null;
        const node = byId.get(id) as FlowNode;
        ran.add(id);
        running++;
        let counted = true;
        const release = () => {
          if (counted) running--;
          counted = false;
        };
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
          let r: unknown;
          if (port && node.type === SUBFLOW_INPUT) r = portIn(node, port);
          else if (port && node.type === SUBFLOW_OUTPUT) r = portOut(node, inputs, via);
          else if (name === SUBFLOW && resolver)
            r = await subflow(id, node, inputs, via, release, resolver);
          else {
            const t = Object.hasOwn(options.nodeTypes, name) ? options.nodeTypes[name] : undefined;
            if (!t) throw new Error(`unknown node type "${name}"`);
            r = await (typeof t === 'function' ? t : t.run)(inputs, ctx);
          }
          out = r === undefined ? {} : isObj(r) ? r : { out: r };
        } catch (err) {
          if (ended) return null;
          release();
          set(id, 'error', { message: errText(err) });
          settle(id, false);
          return null;
        }
        if (ended) return null;
        release();
        const exe = pins.get(id)?.out ?? [];
        for (const h of Object.keys(out).sort(byCode))
          if (out[h] !== undefined && !exe.includes(h)) output(id, h, out[h]);
        if (warned === undefined) set(id, 'done');
        else set(id, 'warning', warned ? { message: warned } : undefined);
        settle(id, true);
        return out;
      };

      /** Eingaenge aus Inline-Werten (`data.values`), Lauf-Eingaben (nur Wurzel) und Edge-Werten (mehrere: Array). */
      const base = (id: string): Out => ({
        ...((byId.get(id)?.data as { values?: Out } | undefined)?.values ?? {}),
        ...(path.length ? {} : (o.inputs?.[id] ?? {})),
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

      /**
       * Ende der Ebene: bei Stop laufende/wartende Nodes `skipped`; nicht gelaufene Nachfolger `skipped`, aktive Edges
       * `error`; dann `onEnd` (nicht nach Stop).
       */
      const self = {
        finish: () => {
          if (closed) return;
          closed = true;
          const i = active.indexOf(self);
          if (i >= 0) active.splice(i, 1);
          if (stopped)
            for (const n of nodes) {
              const s = status.get(n.id);
              if (s === 'running' || looping.has(n.id))
                set(n.id, 'skipped', { message: 'stopped' });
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
          if (stopped) return;
          const failed = nodes
            .filter((n) => status.get(n.id) === 'error')
            .map((n) => n.id)
            .sort(byCode);
          onEnd({ failed, cycle: false, out: result, fired });
        },
      };
      const finish = () => {
        if (!ended) self.finish();
      };

      // --- Dataflow ----------------------------------------------------------------------------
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

      // --- Controlflow -------------------------------------------------------------------------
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
        const loops = new Map<string, { kind: string; deps: Set<string> }>();
        for (const n of nodes) {
          const kind = typeOf(n);
          if ((kind === LOOP_FOR_EACH || kind === LOOP_WHILE) && !pure(n.id))
            loops.set(n.id, { kind, deps: loopDeps({ nodes, edges }, n.id, kind === LOOP_WHILE) });
        }
        /** Vergisst die gemerkten Ergebnisse der reinen Nodes, die vom Durchlauf abhaengen (FL-89). */
        const fresh = (id: string) => {
          for (const d of loops.get(id)?.deps ?? []) pulls.delete(d);
        };
        /** Loest die Exec-Edges `list` nacheinander aus; liefert die IDs der Nodes, die dabei `error`/`skipped` wurden. */
        const fireAll = async (list: FlowEdge[]): Promise<string[]> => {
          const failed: string[] = [];
          for (const e of list) {
            if (ended) break;
            edge(e, 'active');
            failed.push(...(await fire(e.target, e.targetHandle)));
          }
          return failed;
        };
        const execOuts = (id: string, pin: string) =>
          (outs.get(id) ?? []).filter((e) => e.sourceHandle === pin && isExec(e));
        /**
         * Fuehrt eine Schleife aus (FL-88). Jede Pruefung ist ein Lauf des Schleifen-Nodes (`queued` → `running` →
         * `done`, ein Schritt), danach der Durchlauf ueber `body`; die letzte Pruefung endet `done` und feuert `done`.
         * Die eingehenden Edges bleiben bis zum Ende der Schleife `active`. Bei Aufruf ist der Status `queued`, die
         * Eingaenge der ersten Pruefung sind gezogen.
         */
        const loop = async (id: string, kind: string, first: Out): Promise<string[]> => {
          looping.add(id);
          const end = (s: 'done' | 'error' | 'skipped', message?: string) => {
            looping.delete(id);
            set(id, s, message ? { message } : undefined);
            settle(id, s === 'done');
            return s === 'done' ? fireAll(execOuts(id, 'done')) : Promise.resolve([id]);
          };
          let inputs: Out | null = first;
          let failed: string[] = [];
          for (let n = 0; ; n++) {
            if (n > 0) {
              set(id, 'queued');
              if (kind === LOOP_WHILE && !failed.length) {
                fresh(id);
                inputs = await data(id);
                if (ended) return [];
                if (inputs === null) return end('skipped');
              }
            }
            await gate();
            if (ended) return [];
            ran.add(id);
            set(id, 'running');
            if (failed.length)
              return end('error', `body: ${[...new Set(failed)].sort(byCode).join(', ')}`);
            const items = (inputs as Out).items;
            if (kind === LOOP_FOR_EACH) {
              if (!Array.isArray(items)) return end('error', 'items is not an array');
              if (items.length > maxIter) return end('error', 'max iterations');
              if (n >= items.length) return end('done');
              fresh(id);
              const out: Out = { index: n, item: items[n] };
              output(id, 'index', n);
              if (out.item !== undefined) output(id, 'item', out.item);
              last.set(id, out);
            } else {
              if (!(inputs as Out).cond) return end('done');
              if (n >= maxIter) return end('error', 'max iterations');
            }
            set(id, 'done');
            failed = await fireAll(execOuts(id, 'body'));
            if (ended) return [];
          }
        };
        /**
         * Loest einen Exec-Node aus (`via` = Ziel-Handle der ausloesenden Edge); liefert die IDs der Nodes seiner
         * Kette, die `error`/`skipped` wurden.
         */
        const fire = async (id: string, via?: string): Promise<string[]> => {
          if (ended) return [];
          const lp = loops.get(id);
          if (lp?.kind === LOOP_WHILE) fresh(id);
          set(id, 'queued');
          const i = await data(id);
          if (ended) return [];
          if (i === null) {
            set(id, 'skipped');
            settle(id, false);
            return [id];
          }
          if (lp) return loop(id, lp.kind, i);
          const out = await exec(id, i, via);
          if (out === null) return ended ? [] : [id];
          last.set(id, out);
          const list: FlowEdge[] = [];
          for (const pin of pins.get(id)?.out ?? [])
            if (out[pin] !== false)
              list.push(...(outs.get(id) ?? []).filter((e) => e.sourceHandle === pin));
          return fireAll(list);
        };
        // Start-Nodes; im Unter-Flow ein `subflow-input` mit Exec-Pin nur, wenn er den ausloesenden Pin traegt.
        const entries = nodes.filter((n) => {
          const p = pins.get(n.id);
          if (!p || p.out.length === 0 || p.in.length > 0) return false;
          if (port && n.type === SUBFLOW_INPUT)
            return subflowPorts(n).some((q) => q.exec && q.outer === port.via);
          return true;
        });
        // Im Unter-Flow danach die reinen `subflow-output`-Ports ziehen (Daten-Ausgaenge ohne Exec-Pin).
        const results = port
          ? nodes.filter((n) => n.type === SUBFLOW_OUTPUT && pure(n.id)).map((n) => n.id)
          : [];
        void Promise.all(entries.map((n) => fire(n.id)))
          .then(async () => {
            for (const id of results) {
              if (ended) return;
              await pull(id);
            }
          })
          .then(finish);
      };

      const cyc = cycleNodes(nodes, edges);
      if (cyc.length) {
        for (const n of nodes) if (cyc.includes(n.id)) set(n.id, 'error', { message: 'cycle' });
        onEnd({ failed: cyc, cycle: true, out: result, fired });
        return;
      }
      active.push(self);
      if (control) controlflow();
      else dataflow();
    };

    emit({ type: 'run.start', runId });
    level(flow, [], [], null, (r) => {
      ended = true;
      endRun(
        r.cycle
          ? { type: 'run.error', runId, message: `cycle: ${r.failed.join(', ')}` }
          : r.failed.length
            ? { type: 'run.error', runId, message: `failed: ${r.failed.join(', ')}` }
            : { type: 'run.end', runId },
      );
      for (const w of waiters.splice(0)) w();
    });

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
        ended = true;
        abort.abort();
        for (const w of waiters.splice(0)) w();
        for (const l of [...active].reverse()) l.finish();
        endRun({ type: 'run.error', runId, message: 'stopped' });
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
