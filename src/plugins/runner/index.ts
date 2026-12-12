/**
 * Plugin runner (FL-72, P43): verbindet Editor und Ausfuehrungs-Engine ueber das Laufprotokoll (FL-71).
 *
 * - Transport `local` (JS-Engine aus `Flowit.plugins.engine`), `sse`, `websocket` oder eine eigene Funktion.
 * - Eingehende Nachrichten landen im Plugin `status` (Node-/Edge-Status, Meldung, Fortschritt); Ausgabewerte in
 *   `outputs`. Laufzustand bleibt ausserhalb des Dokuments (keine Changes, kein Undo).
 * - `run(inputs?)`, `stop()`, `step()`, `state` (`idle|running|paused`); `lockWhileRunning` setzt `readonly`.
 * - Events am Flow (`FlowEventMap`): `runmessage` (jede gueltige Nachricht) und `runstatechange` (`{ state, prev, runId }`).
 * - Ebenen (P53, FL-91): Status und Ausgaben je `path` + `id`; angezeigt wird die Ebene, die im Plugin `subflows` offen
 *   ist (`nodePath()`). `outputs` gilt der Start-Ebene, `outputsAt(path)` jeder Ebene. Option `resolve` fuehrt
 *   Subflow-Nodes in der Engine aus (`local`: je Lauf an die Engine; sonst als `flow.flows` mitgeschickt).
 */

import type { EngineInputs } from '../../engine/engine.ts';
import { type EdgeStatus, isRunMessage, type RunMessage } from '../../engine/protocol.ts';
import type { Flow, FlowContext, FlowEventMap, FlowJSON, FlowPlugin } from '../../types.ts';
import type { StatusApi, StatusInput } from '../status/index.ts';
import type { SubflowsPlugin } from '../subflows/index.ts';
import {
  type Control,
  type ControlUrl,
  type LocalEngine,
  localTransport,
  type Resolve,
  type RunnerTransport,
  type RunRequest,
  sseTransport,
  type Url,
  wsTransport,
} from './transports.ts';

export {
  type Control,
  type ControlUrl,
  controlUrlOf,
  type LocalEngine,
  localTransport,
  type Resolve,
  type RunConnection,
  type RunnerTransport,
  type RunRequest,
  type RunSink,
  sseTransport,
  type Url,
  wsTransport,
} from './transports.ts';

export type RunnerState = 'idle' | 'running' | 'paused';
export type RunOutputs = Record<string, Record<string, unknown>>;

export interface RunnerOptions {
  /** `'local'` (Default, braucht `engine`), `'sse'`, `'websocket'` (brauchen `url`) oder ein eigener Transport. */
  transport?: 'local' | 'sse' | 'websocket' | RunnerTransport;
  /** Engine fuer `local`, z. B. `Flowit.plugins.engine.createEngine({ nodeTypes })`. */
  engine?: LocalEngine;
  /** Server-URL fuer `sse`/`websocket`; als Funktion bekommt sie die Anfrage (Flow, Eingaben, Einzelschritt). */
  url?: Url;
  /** Rueckkanal fuer `sse` (`stop`/`step`/`resume`), z. B. ein `fetch` an den Server. */
  control?: Control;
  /**
   * Nur `sse`, JSON-tauglich statt `control`: Steuerbefehle per `fetch` POST an diese URL. Text mit den Platzhaltern
   * `{runId}` und `{cmd}` (URL-kodiert ersetzt, z. B. `'/runs/{runId}/{cmd}'`) oder Funktion `(cmd, runId) => url`.
   * `control` hat Vorrang. Schlaegt ein Befehl fehl, endet der Lauf (`stopped` bzw. `control failed: HTTP <status>`).
   */
  controlUrl?: ControlUrl;
  /**
   * Nur `sse`: den Lauf vorher per POST anlegen (`{ runId, flow, inputs, step }` als JSON), danach den Strom `url` mit
   * `?runId=…` oeffnen. Fuer Flows, die nicht in eine Query passen. Text oder Funktion der Anfrage.
   */
  startUrl?: Url;
  /** Waehrend eines Laufs `readonly` setzen, danach den vorigen Wert zurueck. Default `false`. */
  lockWhileRunning?: boolean;
  /** Vor jedem Lauf alle Status loeschen. Default `true`. */
  clearOnRun?: boolean;
  /** Ausgabewerte als Badge am fertigen Node; als Funktion eigener Text (`undefined` = kein Badge). */
  outputBadge?: boolean | ((id: string, outputs: Record<string, unknown>) => string | undefined);
  /** Jede gueltige Nachricht (auch als Event `runmessage`). */
  onMessage?: (m: RunMessage) => void;
  /**
   * Subflow-Nodes in der Engine ausfuehren (FL-90): Funktion `(flowId) => FlowJSON` (auch async) oder `true` = `resolve`
   * des Plugins `subflows`. `local`: geht je Lauf an `engine.start`; andere Transporte: der Runner laedt vor dem Start
   * alle erreichbaren Unter-Flows und schickt sie als `flow.flows = { [flowId]: FlowJSON }` mit.
   */
  resolve?: true | Resolve;
  /** Instanz des Plugins `subflows` (Ebene im Editor, `resolve: true`); Default: das Plugin `subflows` aus `plugins`. */
  subflows?: Pick<SubflowsPlugin, 'nodePath' | 'load'>;
}

/** Ergebnis von `run()`/`step()`: erfuellt sich mit dem Ende des Laufs. */
export interface RunResult {
  runId: string | undefined;
  /** `true` bei `run.end`. */
  ok: boolean;
  /** Text aus `run.error` (`stopped`, `failed: …`, `cycle: …`, `connection lost` …). */
  error?: string;
  outputs: RunOutputs;
}

export interface RunnerApi {
  /** Startet einen Lauf; im Einzelschritt (`paused`) laeuft er frei weiter. */
  run(inputs?: EngineInputs): Promise<RunResult>;
  /** Bricht den laufenden Lauf ab. */
  stop(): void;
  /** Einzelschritt: startet einen Lauf im Einzelschritt (mit `inputs`) oder laesst den naechsten Node laufen. */
  step(inputs?: EngineInputs): Promise<RunResult>;
  readonly state: RunnerState;
  /** ID des aktuellen bzw. letzten Laufs. */
  readonly runId: string | undefined;
  /** Ausgabewerte des aktuellen bzw. letzten Laufs auf der Start-Ebene: `{ [nodeId]: { [handle]: wert } }`. */
  readonly outputs: RunOutputs;
  /** Ausgabewerte einer Ebene (`path` wie im Laufprotokoll, `[]` = Start-Ebene). */
  outputsAt(path?: readonly string[]): RunOutputs;
}

export interface RunnerPlugin extends FlowPlugin, RunnerApi {}

/** @deprecated Die Runner-Events stehen seit P45a in `FlowEventMap`; dies ist nur noch ein Alias. */
export type RunnerEventMap = Pick<FlowEventMap, 'runmessage' | 'runstatechange'>;

/** Lauf-ID des Clients: UUID, ausserhalb sicherer Kontexte (kein `crypto.randomUUID`) Zeit + Zufall. */
const newRunId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const badgeText = (o: Record<string, unknown>): string => {
  const t = Object.values(o)
    .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
    .join(' · ');
  return t.length > 18 ? `${t.slice(0, 17)}…` : t;
};

type Cmd = 'stop' | 'step' | 'resume';
type NodeState = Exclude<StatusInput, string>;
/** Stand einer Ebene des Laufs. */
interface Level {
  path: readonly string[];
  nodes: Map<string, NodeState>;
  edges: Map<string, EdgeStatus>;
  outputs: RunOutputs;
}
const keyOf = (path: readonly string[]) => JSON.stringify(path);

/**
 * Laedt alle von `root` aus erreichbaren Unter-Flows (Nodes vom Typ `subflow`, Name wie in der Engine: `data.op`, sonst
 * `type`) je `flowId` einmal. Was `resolve` nicht liefert, fehlt; die Engine meldet es dann am Subflow-Node.
 */
const bundle = async (root: FlowJSON, resolve: Resolve): Promise<Record<string, FlowJSON>> => {
  const flows: Record<string, FlowJSON> = {};
  const seen = new Set<string>();
  const todo: Pick<FlowJSON, 'nodes'>[] = [root];
  for (let f = todo.pop(); f; f = todo.pop())
    for (const n of f.nodes ?? []) {
      const d = n.data as { op?: unknown; flowId?: unknown } | undefined;
      const id = d?.flowId;
      if ((typeof d?.op === 'string' ? d.op : n.type) !== 'subflow' || typeof id !== 'string')
        continue;
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const doc = await resolve(id);
        if (doc && Array.isArray(doc.nodes)) {
          flows[id] = doc;
          todo.push(doc);
        }
      } catch {
        // fehlt im Buendel: Engine meldet `resolve: …`
      }
    }
  return flows;
};

/** Legt das Plugin an. Verwendung: `createFlow(el, { plugins: [status(), runner({ engine })] })`. */
export function runner(options: RunnerOptions = {}): RunnerPlugin {
  let impl: RunnerApi | null = null;
  const need = (): RunnerApi => {
    if (!impl) throw new Error('[flowit] runner: not installed');
    return impl;
  };

  const plugin: RunnerPlugin = {
    name: 'runner',
    install(flow: Flow, ctx: FlowContext) {
      const st = flow as Flow & Partial<StatusApi>;
      let state: RunnerState = 'idle';
      let runId: string | undefined;
      /** Erste Nachricht des Laufs angekommen: deren `runId` gilt (Server ohne Uebernahme der Client-ID). */
      let confirmed = false;
      let conn: ReturnType<RunnerTransport> | null = null;
      /** Befehle, waehrend die Unter-Flows fuer einen Server-Transport geladen werden (`null` = verbunden). */
      let pending: Cmd[] | null = null;
      let stepMode = false;
      let locked: boolean | null = null;
      let finish: ((r: RunResult) => void) | null = null;
      let current: Promise<RunResult> | null = null;
      /**
       * Stand des Laufs je Ebene (P53, Schluessel `path` relativ zur Start-Ebene), unabhaengig von der Anzeige: mit
       * `subflows` zeigt das Plugin `status` nur die offene Ebene, `fromJSON` tauscht sie beim Wechsel.
       */
      const levels = new Map<string, Level>();
      /** Ebenen, deren Nachrichten seit dem letzten `running` ihres Subflow-Nodes eingetroffen sind. */
      const entered = new Set<string>();
      const level = (path: readonly string[]): Level => {
        const k = keyOf(path);
        let l = levels.get(k);
        if (!l) {
          l = { path, nodes: new Map(), edges: new Map(), outputs: {} };
          levels.set(k, l);
        }
        return l;
      };
      let outputs: RunOutputs = level([]).outputs;
      const sub = () =>
        options.subflows ??
        (ctx.options.plugins?.find((p) => p.name === 'subflows') as Partial<SubflowsPlugin>);
      /** Ebene im Editor (IDs der Subflow-Nodes) und Ebene beim Start des Laufs. */
      let view: string[] = [];
      let base: string[] = [];
      /** Angezeigte Ebene relativ zur Start-Ebene, `null` = ausserhalb des Laufs. */
      const shown = (): string | null =>
        view.length >= base.length && base.every((id, i) => view[i] === id)
          ? keyOf(view.slice(base.length))
          : null;
      const setNode = (l: Level, id: string, v: NodeState) => {
        l.nodes.set(id, v);
        if (keyOf(l.path) === shown()) st.setNodeStatus?.(id, v.status, v);
      };

      const sync = () => {
        let next: RunnerState = 'idle';
        if (current) {
          // `paused` wie in der Engine: kein Node laeuft ausser Subflow-Nodes, deren Ebene schon laeuft.
          let busy = false;
          for (const l of levels.values())
            for (const [id, v] of l.nodes)
              if (v.status === 'running' && !entered.has(keyOf([...l.path, id]))) busy = true;
          next = stepMode && !busy ? 'paused' : 'running';
        }
        if (next === state) return;
        const prev = state;
        state = next;
        ctx.emit('runstatechange', { state, prev, runId });
      };

      const end = (ok: boolean, error?: string) => {
        const done = finish;
        conn?.close();
        conn = null;
        pending = null;
        finish = null;
        current = null;
        stepMode = false;
        // Was noch laeuft oder wartet, ist nach einem Verbindungsabbruch uebersprungen.
        for (const l of levels.values())
          for (const [id, v] of l.nodes)
            if (v.status === 'running' || v.status === 'queued')
              setNode(l, id, { status: 'skipped' });
        if (locked !== null) flow.setReadonly(locked);
        locked = null;
        sync();
        done?.({ runId, ok, ...(error === undefined ? {} : { error }), outputs });
      };

      const handle = (raw: unknown) => {
        if (!current || !isRunMessage(raw)) return;
        const m = raw;
        if (!confirmed) {
          confirmed = true;
          runId = m.runId;
        } else if (m.runId !== runId) return;
        if (m.type === 'node.status' || m.type === 'edge.status' || m.type === 'node.output') {
          const path = Array.isArray(m.path) ? m.path.map(String) : [];
          const l = level(path);
          if (path.length > 0) entered.add(keyOf(path));
          if (m.type === 'node.status') {
            if (m.status === 'running' && l.nodes.get(m.id)?.status !== 'running')
              entered.delete(keyOf([...path, m.id]));
            const opts: NodeState = { status: m.status };
            if (m.message !== undefined) opts.message = m.message;
            if (m.progress !== undefined) opts.progress = m.progress;
            const ob = options.outputBadge;
            const out = l.outputs[m.id];
            if (ob && (m.status === 'done' || m.status === 'warning') && out) {
              const b = typeof ob === 'function' ? ob(m.id, out) : badgeText(out);
              if (b) opts.badge = b;
            }
            setNode(l, m.id, opts);
          } else if (m.type === 'edge.status') {
            l.edges.set(m.id, m.status);
            if (keyOf(path) === shown()) st.setEdgeStatus?.(m.id, m.status);
          } else {
            const o = l.outputs[m.id] ?? {};
            o[m.handle] = m.value;
            l.outputs[m.id] = o;
          }
        }
        options.onMessage?.(m);
        ctx.emit('runmessage', m);
        if (m.type === 'run.end') end(true);
        else if (m.type === 'run.error') end(false, m.message);
        else sync();
      };

      /** Steuerbefehl an die Verbindung; waehrend die Unter-Flows laden, gemerkt (Stop beendet sofort). */
      const ctl = (c: Cmd) => {
        if (!pending) conn?.[c]();
        else if (c === 'stop') end(false, 'stopped');
        else pending.push(c);
      };

      const resolver = (): Resolve | undefined => {
        const r = options.resolve;
        if (r !== true) return r;
        const s = sub();
        if (typeof s?.load !== 'function')
          throw new Error('[flowit] runner: `resolve: true` needs the plugin "subflows"');
        return (id) => (s as SubflowsPlugin).load(id);
      };

      const start = (inputs: EngineInputs, step: boolean): Promise<RunResult> => {
        if (typeof st.setNodeStatus !== 'function')
          throw new Error('[flowit] runner: needs the plugin "status" (install status() as well)');
        const t = options.transport ?? 'local';
        const resolve = resolver();
        let transport: RunnerTransport;
        if (typeof t === 'function') transport = t;
        else if (t === 'sse')
          transport = sseTransport(
            options.url,
            options.control,
            () => runId,
            options.startUrl,
            options.controlUrl,
          );
        else if (t === 'websocket') transport = wsTransport(options.url, () => runId);
        else if (options.engine) transport = localTransport(options.engine, resolve);
        else throw new Error('[flowit] runner: transport "local" needs `engine`');
        if (options.clearOnRun !== false) st.clearStatus?.();
        const id = newRunId();
        runId = id;
        confirmed = false;
        levels.clear();
        entered.clear();
        outputs = level([]).outputs;
        view = base = sub()?.nodePath?.() ?? [];
        stepMode = step;
        current = new Promise<RunResult>((r) => {
          finish = r;
        });
        const p = current;
        if (options.lockWhileRunning) {
          locked = ctx.store.readonly.peek();
          flow.setReadonly(true);
        }
        sync();
        const connect = (json: FlowJSON) => {
          const req: RunRequest = { runId: id, flow: json, inputs, step };
          conn = transport(req, {
            message: handle,
            fail: (reason) => {
              if (current === p) handle({ type: 'run.error', runId: runId ?? id, message: reason });
            },
          });
          // Ein synchroner Transport (local) kann schon fertig sein.
          if (current !== p) {
            conn?.close();
            conn = null;
          }
        };
        const json = flow.toJSON();
        if (resolve && t !== 'local') {
          // Server-Transport: Unter-Flows vorab laden und als `flow.flows` mitschicken.
          pending = [];
          void bundle(json, resolve).then((flows) => {
            const cmds = pending;
            if (current !== p || !cmds) return;
            pending = null;
            try {
              connect({ ...json, flows } as FlowJSON);
              for (const c of cmds) conn?.[c]();
            } catch (err) {
              end(false, err instanceof Error ? err.message : String(err));
            }
          });
          return p;
        }
        try {
          connect(json);
        } catch (err) {
          end(false, err instanceof Error ? err.message : String(err));
          throw err;
        }
        return p;
      };

      const api: RunnerApi = {
        run(inputs = {}) {
          if (current) {
            if (stepMode) {
              stepMode = false;
              ctl('resume');
              sync();
            }
            return current;
          }
          return start(inputs, false);
        },
        stop() {
          ctl('stop');
        },
        step(inputs = {}) {
          if (!current) {
            const p = start(inputs, true);
            ctl('step');
            return p;
          }
          stepMode = true;
          ctl('step');
          sync();
          return current;
        },
        get state() {
          return state;
        },
        get runId() {
          return runId;
        },
        get outputs() {
          return outputs;
        },
        outputsAt: (path = []) => levels.get(keyOf(path))?.outputs ?? {},
      };
      impl = api;
      // Ebenenwechsel (Plugin `subflows`): Status der bisher gezeigten Ebene entfernen (gleiche IDs im neuen Dokument
      // behielten ihn sonst), dann den gemerkten Stand der neuen Ebene zeigen, auch nach dem Ende des Laufs.
      const onLevel = () => {
        const was = shown();
        view = sub()?.nodePath?.() ?? [];
        const now = shown();
        if (was === now) return;
        const old = was === null ? undefined : levels.get(was);
        if (old) st.clearStatus?.([...old.nodes.keys(), ...old.edges.keys()]);
        const l = now === null ? undefined : levels.get(now);
        if (l && (l.nodes.size > 0 || l.edges.size > 0)) st.setStatuses?.(l.nodes, l.edges);
      };
      const offs = [flow.on('subflowenter', onLevel), flow.on('subflowleave', onLevel)];
      return () => {
        for (const off of offs) off();
        if (current) {
          ctl('stop');
          end(false, 'destroyed');
        }
        impl = null;
      };
    },
    run: (inputs) => need().run(inputs),
    stop: () => impl?.stop(),
    step: (inputs) => need().step(inputs),
    get state() {
      return impl?.state ?? 'idle';
    },
    get runId() {
      return impl?.runId;
    },
    get outputs() {
      return impl?.outputs ?? {};
    },
    outputsAt: (path) => impl?.outputsAt(path) ?? {},
  };
  return plugin;
}
