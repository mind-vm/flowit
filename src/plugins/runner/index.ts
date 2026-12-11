/**
 * Plugin runner (FL-72, P43): verbindet Editor und Ausfuehrungs-Engine ueber das Laufprotokoll (FL-71).
 *
 * - Transport `local` (JS-Engine aus `Flowit.plugins.engine`), `sse`, `websocket` oder eine eigene Funktion.
 * - Eingehende Nachrichten landen im Plugin `status` (Node-/Edge-Status, Meldung, Fortschritt); Ausgabewerte in
 *   `outputs`. Laufzustand bleibt ausserhalb des Dokuments (keine Changes, kein Undo).
 * - `run(inputs?)`, `stop()`, `step()`, `state` (`idle|running|paused`); `lockWhileRunning` setzt `readonly`.
 * - Events am Flow: `runmessage` (jede gueltige Nachricht) und `runstatechange` (`{ state, prev }`).
 */

import type { EngineInputs } from '../../engine/engine.ts';
import { isRunMessage, type NodeStatus, type RunMessage } from '../../engine/protocol.ts';
import type { Flow, FlowContext, FlowPlugin } from '../../types.ts';
import type { StatusApi } from '../status/index.ts';
import {
  type Control,
  type LocalEngine,
  localTransport,
  type RunnerTransport,
  type RunRequest,
  sseTransport,
  type Url,
  wsTransport,
} from './transports.ts';

export {
  type Control,
  type LocalEngine,
  localTransport,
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
  /** Waehrend eines Laufs `readonly` setzen, danach den vorigen Wert zurueck. Default `false`. */
  lockWhileRunning?: boolean;
  /** Vor jedem Lauf alle Status loeschen. Default `true`. */
  clearOnRun?: boolean;
  /** Ausgabewerte als Badge am fertigen Node; als Funktion eigener Text (`undefined` = kein Badge). */
  outputBadge?: boolean | ((id: string, outputs: Record<string, unknown>) => string | undefined);
  /** Jede gueltige Nachricht (auch als Event `runmessage`). */
  onMessage?: (m: RunMessage) => void;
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
  /** Ausgabewerte des aktuellen bzw. letzten Laufs: `{ [nodeId]: { [handle]: wert } }`. */
  readonly outputs: RunOutputs;
}

export interface RunnerPlugin extends FlowPlugin, RunnerApi {}

/** Typen der Runner-Events (`flow.on('runmessage', …)`); nicht in `FlowEventMap`. */
export interface RunnerEventMap {
  runmessage: RunMessage;
  runstatechange: { state: RunnerState; prev: RunnerState };
}

const badgeText = (o: Record<string, unknown>): string => {
  const t = Object.values(o)
    .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
    .join(' · ');
  return t.length > 18 ? `${t.slice(0, 17)}…` : t;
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
      const emit = ctx.emit as (name: string, payload: unknown) => void;
      let state: RunnerState = 'idle';
      let runId: string | undefined;
      let outputs: RunOutputs = {};
      let conn: ReturnType<RunnerTransport> | null = null;
      let stepMode = false;
      let locked: boolean | null = null;
      let finish: ((r: RunResult) => void) | null = null;
      let current: Promise<RunResult> | null = null;
      const nodes = new Map<string, NodeStatus>();

      const sync = () => {
        let next: RunnerState = 'idle';
        if (current) {
          const busy = [...nodes.values()].includes('running');
          next = stepMode && !busy ? 'paused' : 'running';
        }
        if (next === state) return;
        const prev = state;
        state = next;
        emit('runstatechange', { state, prev });
      };

      const end = (ok: boolean, error?: string) => {
        const done = finish;
        conn?.close();
        conn = null;
        finish = null;
        current = null;
        stepMode = false;
        // Was noch laeuft oder wartet, ist nach einem Verbindungsabbruch uebersprungen.
        for (const [id, s] of nodes)
          if (s === 'running' || s === 'queued') st.setNodeStatus?.(id, 'skipped');
        if (locked !== null) flow.setReadonly(locked);
        locked = null;
        sync();
        done?.({ runId, ok, ...(error === undefined ? {} : { error }), outputs });
      };

      const handle = (raw: unknown) => {
        if (!current || !isRunMessage(raw)) return;
        const m = raw;
        if (runId === undefined) runId = m.runId;
        else if (m.runId !== runId) return;
        if (m.type === 'node.status') {
          nodes.set(m.id, m.status);
          const opts: { message?: string; progress?: number; badge?: string } = {};
          if (m.message !== undefined) opts.message = m.message;
          if (m.progress !== undefined) opts.progress = m.progress;
          const ob = options.outputBadge;
          const out = outputs[m.id];
          if (ob && m.status === 'done' && out) {
            const b = typeof ob === 'function' ? ob(m.id, out) : badgeText(out);
            if (b) opts.badge = b;
          }
          st.setNodeStatus?.(m.id, m.status, opts);
        } else if (m.type === 'edge.status') st.setEdgeStatus?.(m.id, m.status);
        else if (m.type === 'node.output') {
          const o = outputs[m.id] ?? {};
          o[m.handle] = m.value;
          outputs[m.id] = o;
        }
        options.onMessage?.(m);
        emit('runmessage', m);
        if (m.type === 'run.end') end(true);
        else if (m.type === 'run.error') end(false, m.message);
        else sync();
      };

      const start = (inputs: EngineInputs, step: boolean): Promise<RunResult> => {
        if (typeof st.setNodeStatus !== 'function')
          throw new Error('[flowit] runner: needs the plugin "status" (install status() as well)');
        const t = options.transport ?? 'local';
        let transport: RunnerTransport;
        if (typeof t === 'function') transport = t;
        else if (t === 'sse') transport = sseTransport(options.url, options.control, () => runId);
        else if (t === 'websocket') transport = wsTransport(options.url, () => runId);
        else if (options.engine) transport = localTransport(options.engine);
        else throw new Error('[flowit] runner: transport "local" needs `engine`');
        if (options.clearOnRun !== false) st.clearStatus?.();
        runId = undefined;
        outputs = {};
        nodes.clear();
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
        const req: RunRequest = { flow: flow.toJSON(), inputs, step };
        try {
          conn = transport(req, {
            message: handle,
            fail: (reason) => {
              if (current === p)
                handle({ type: 'run.error', runId: runId ?? 'local', message: reason });
            },
          });
        } catch (err) {
          end(false, err instanceof Error ? err.message : String(err));
          throw err;
        }
        // Ein synchroner Transport (local) kann schon fertig sein.
        if (current !== p) {
          conn?.close();
          conn = null;
        }
        return p;
      };

      const api: RunnerApi = {
        run(inputs = {}) {
          if (current) {
            if (stepMode) {
              stepMode = false;
              conn?.resume();
              sync();
            }
            return current;
          }
          return start(inputs, false);
        },
        stop() {
          conn?.stop();
        },
        step(inputs = {}) {
          if (!current) {
            const p = start(inputs, true);
            conn?.step();
            return p;
          }
          stepMode = true;
          conn?.step();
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
      };
      impl = api;
      return () => {
        if (current) {
          conn?.stop();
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
  };
  return plugin;
}
