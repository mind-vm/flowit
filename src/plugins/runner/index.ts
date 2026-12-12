/**
 * Plugin runner (FL-72, P43): verbindet Editor und Ausfuehrungs-Engine ueber das Laufprotokoll (FL-71).
 *
 * - Transport `local` (JS-Engine aus `Flowit.plugins.engine`), `sse`, `websocket` oder eine eigene Funktion.
 * - Eingehende Nachrichten landen im Plugin `status` (Node-/Edge-Status, Meldung, Fortschritt); Ausgabewerte in
 *   `outputs`. Laufzustand bleibt ausserhalb des Dokuments (keine Changes, kein Undo).
 * - `run(inputs?)`, `stop()`, `step()`, `state` (`idle|running|paused`); `lockWhileRunning` setzt `readonly`.
 * - Events am Flow (`FlowEventMap`): `runmessage` (jede gueltige Nachricht) und `runstatechange` (`{ state, prev, runId }`).
 */

import type { EngineInputs } from '../../engine/engine.ts';
import { type EdgeStatus, isRunMessage, type RunMessage } from '../../engine/protocol.ts';
import type { Flow, FlowContext, FlowEventMap, FlowPlugin } from '../../types.ts';
import type { StatusApi, StatusInput } from '../status/index.ts';
import {
  type Control,
  type ControlUrl,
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
  type ControlUrl,
  controlUrlOf,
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
      let outputs: RunOutputs = {};
      let conn: ReturnType<RunnerTransport> | null = null;
      let stepMode = false;
      let locked: boolean | null = null;
      let finish: ((r: RunResult) => void) | null = null;
      let current: Promise<RunResult> | null = null;
      /**
       * Status des Laufs je Node/Edge, unabhaengig von der Anzeige (P45a): mit `subflows` zeigt das Plugin `status`
       * nur die aktuelle Ebene, `fromJSON` leert es beim Wechsel. Angezeigt wird nur auf der Ebene, auf der der Lauf
       * gestartet wurde (`runLevel`); beim Zurueckkehren stellt `subflowenter`/`subflowleave` den Stand wieder her.
       */
      const nodes = new Map<string, Exclude<StatusInput, string>>();
      const edges = new Map<string, EdgeStatus>();
      let level = '';
      let runLevel = '';
      const here = () => level === runLevel;
      const setNode = (id: string, v: Exclude<StatusInput, string>) => {
        nodes.set(id, v);
        if (here()) st.setNodeStatus?.(id, v.status, v);
      };

      const sync = () => {
        let next: RunnerState = 'idle';
        if (current) {
          const busy = [...nodes.values()].some((v) => v.status === 'running');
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
        finish = null;
        current = null;
        stepMode = false;
        // Was noch laeuft oder wartet, ist nach einem Verbindungsabbruch uebersprungen.
        for (const [id, v] of nodes)
          if (v.status === 'running' || v.status === 'queued') setNode(id, { status: 'skipped' });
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
        if (m.type === 'node.status') {
          const opts: Exclude<StatusInput, string> = { status: m.status };
          if (m.message !== undefined) opts.message = m.message;
          if (m.progress !== undefined) opts.progress = m.progress;
          const ob = options.outputBadge;
          const out = outputs[m.id];
          if (ob && (m.status === 'done' || m.status === 'warning') && out) {
            const b = typeof ob === 'function' ? ob(m.id, out) : badgeText(out);
            if (b) opts.badge = b;
          }
          setNode(m.id, opts);
        } else if (m.type === 'edge.status') {
          edges.set(m.id, m.status);
          if (here()) st.setEdgeStatus?.(m.id, m.status);
        } else if (m.type === 'node.output') {
          const o = outputs[m.id] ?? {};
          o[m.handle] = m.value;
          outputs[m.id] = o;
        }
        options.onMessage?.(m);
        ctx.emit('runmessage', m);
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
        else if (t === 'sse')
          transport = sseTransport(
            options.url,
            options.control,
            () => runId,
            options.startUrl,
            options.controlUrl,
          );
        else if (t === 'websocket') transport = wsTransport(options.url, () => runId);
        else if (options.engine) transport = localTransport(options.engine);
        else throw new Error('[flowit] runner: transport "local" needs `engine`');
        if (options.clearOnRun !== false) st.clearStatus?.();
        const id = newRunId();
        runId = id;
        confirmed = false;
        outputs = {};
        nodes.clear();
        edges.clear();
        runLevel = level;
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
        const req: RunRequest = { runId: id, flow: flow.toJSON(), inputs, step };
        try {
          conn = transport(req, {
            message: handle,
            fail: (reason) => {
              if (current === p) handle({ type: 'run.error', runId: runId ?? id, message: reason });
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
      // Ebenenwechsel (Plugin `subflows`): Pfad merken, auf der Ebene des Laufs dessen Stand wieder anzeigen.
      const onLevel = ({ path }: { path: string[] }) => {
        const was = here();
        // Wurzel = '' (auch vor dem ersten Wechsel), sonst der Pfad.
        level = path.length > 1 ? path.join('/') : '';
        // Weg von der Ebene des Laufs: dessen Status entfernen (gleiche IDs im Unter-Flow behielten ihn sonst).
        if (was && !here()) st.clearStatus?.([...nodes.keys(), ...edges.keys()]);
        else if (here() && (nodes.size > 0 || edges.size > 0)) st.setStatuses?.(nodes, edges);
      };
      const offs = [flow.on('subflowenter', onLevel), flow.on('subflowleave', onLevel)];
      return () => {
        for (const off of offs) off();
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
