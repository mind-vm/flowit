/**
 * Transporte des Plugins `runner` (FL-72, P43): `local` (Engine im selben Thread), `sse` (EventSource) und
 * `websocket`. Ein Transport startet einen Lauf und reicht eingehende Nachrichten roh an `sink.message` (der Runner
 * prueft sie mit `isRunMessage`); bricht die Verbindung vor dem Ende ab, meldet er `sink.fail(grund)`.
 */

import type { EngineInputs, EngineRunOptions } from '../../engine/engine.ts';
import type { RunMessage } from '../../engine/protocol.ts';
import type { FlowJSON } from '../../types.ts';

/** Was ein Lauf an die Engine schickt. */
export interface RunRequest {
  /**
   * Lauf-ID, vom Runner vor dem Start vergeben (P49): Server und Engine uebernehmen sie, damit Steuerbefehle schon vor
   * `run.start` die richtige ID tragen. Antwortet ein Server mit einer eigenen ID, gilt die aus der ersten Nachricht.
   */
  runId: string;
  flow: FlowJSON;
  inputs: EngineInputs;
  /** Im Einzelschritt starten (vor jedem Node auf `step` warten). */
  step: boolean;
}

export interface RunSink {
  /** Eine Nachricht (Objekt oder JSON-Text); Ungueltiges wird verworfen. */
  message(m: unknown): void;
  /** Verbindung vor dem Ende verloren: der Runner beendet den Lauf mit `run.error`. */
  fail(reason: string): void;
}

/** Steuerung eines laufenden Laufs. */
export interface RunConnection {
  stop(): void;
  step(): void;
  resume(): void;
  /** Verbindung schliessen (nach dem Ende oder bei `destroy`). */
  close(): void;
}

export type RunnerTransport = (req: RunRequest, sink: RunSink) => RunConnection;

/** Das, was `local` von einer Engine braucht (`createEngine` aus `Flowit.plugins.engine`). */
export interface LocalEngine {
  start(
    flow: Pick<FlowJSON, 'nodes' | 'edges'>,
    opts: EngineRunOptions,
  ): { stop(): void; step(): void; resume(): void };
}

/** Liefert das Dokument eines Unter-Flows (FL-90), auch als Promise. */
export type Resolve = (flowId: string) => FlowJSON | Promise<FlowJSON>;

/** Engine im selben Thread: Nachrichten kommen synchron an. `resolve` geht je Lauf an die Engine (Unter-Flows). */
export const localTransport =
  (engine: LocalEngine, resolve?: Resolve): RunnerTransport =>
  (req, sink) => {
    const r = engine.start(req.flow, {
      runId: req.runId,
      inputs: req.inputs,
      step: req.step,
      onMessage: (m: RunMessage) => sink.message(m),
      ...(resolve && { resolve }),
    });
    return { stop: () => r.stop(), step: () => r.step(), resume: () => r.resume(), close() {} };
  };

const parse = (s: unknown): unknown => {
  try {
    return JSON.parse(String(s));
  } catch {
    return undefined;
  }
};

export type Url = string | ((req: RunRequest) => string);
/** Rueckkanal fuer SSE (z. B. `fetch` an den Server): `stop`, `step`, `resume`. */
export type Control = (cmd: 'stop' | 'step' | 'resume', runId: string) => void;
/** Steuer-URL fuer SSE: Text mit `{runId}` und `{cmd}` (URL-kodiert ersetzt) oder Funktion `(cmd, runId) => url`. */
export type ControlUrl = string | ((cmd: 'stop' | 'step' | 'resume', runId: string) => string);

/** Ersetzt `{runId}` und `{cmd}` in `controlUrl` (URL-kodiert); eine Funktion bekommt beides roh. */
export const controlUrlOf = (u: ControlUrl, cmd: 'stop' | 'step' | 'resume', id: string): string =>
  typeof u === 'function'
    ? u(cmd, id)
    : u.replace(/\{(runId|cmd)\}/g, (_, k: string) => encodeURIComponent(k === 'cmd' ? cmd : id));

const urlOf = (url: Url | undefined, req: RunRequest): string => {
  const u = typeof url === 'function' ? url(req) : url;
  if (!u) throw new Error('[flowit] runner: transport needs `url`');
  return u;
};

/** Haengt `runId` als Query-Parameter an, falls die URL ihn nicht schon hat. */
const withRunId = (u: string, id: string): string =>
  /[?&]runId=/.test(u) ? u : `${u}${u.includes('?') ? '&' : '?'}runId=${encodeURIComponent(id)}`;

/**
 * Server-Sent Events: `new EventSource(url)`, jede `message` ist eine `RunMessage` als JSON. Die URL baut der Host
 * (Text oder `url(req)`); der Transport haengt `runId` als Query-Parameter an, falls sie fehlt. Mit `startUrl` legt er
 * den Lauf vorher per `fetch` POST an (Body `{ runId, flow, inputs, step }` als JSON, fuer grosse Flows) und oeffnet den
 * Strom erst nach einer 2xx-Antwort. Ohne `control` beendet `stop()` den Lauf lokal; mit `control` meldet der Server das
 * Ende. Ohne `control`, aber mit `controlUrl` sendet der Transport jeden Befehl per `fetch` POST an diese URL; schlaegt
 * das fehl (Netz oder kein 2xx), schliesst er den Strom und beendet den Lauf: `stop` mit `stopped`, `step`/`resume` mit
 * `control failed: HTTP <status>` bzw. `connection lost`.
 */
export const sseTransport =
  (
    url: Url | undefined,
    control: Control | undefined,
    runId: () => string | undefined,
    startUrl?: Url,
    controlUrl?: ControlUrl,
  ): RunnerTransport =>
  (req, sink) => {
    const src = withRunId(urlOf(url, req), req.runId);
    const post = startUrl === undefined ? undefined : urlOf(startUrl, req);
    let es: EventSource | undefined;
    let open = true;
    const close = () => {
      open = false;
      es?.close();
    };
    const lost = (reason: string) => {
      if (open) {
        close();
        sink.fail(reason);
      }
    };
    const connect = () => {
      if (!open) return;
      es = new EventSource(src);
      es.onmessage = (ev) => sink.message(parse(ev.data));
      es.onerror = () => lost('connection lost');
    };
    if (post === undefined) connect();
    else
      fetch(post, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }).then(
        (r) => (r.ok ? connect() : lost(`start failed: HTTP ${r.status}`)),
        () => lost('connection lost'),
      );
    const cmd = (c: 'stop' | 'step' | 'resume') => {
      const id = runId() ?? req.runId;
      if (control) control(c, id);
      else if (controlUrl !== undefined) {
        const fail = (reason: string) => lost(c === 'stop' ? 'stopped' : reason);
        fetch(controlUrlOf(controlUrl, c, id), { method: 'POST' }).then(
          (r) => r.ok || fail(`control failed: HTTP ${r.status}`),
          () => fail('connection lost'),
        );
      } else if (c === 'stop') lost('stopped');
      else throw new Error(`[flowit] runner: "${c}" over SSE needs \`control\` or \`controlUrl\``);
    };
    return { stop: () => cmd('stop'), step: () => cmd('step'), resume: () => cmd('resume'), close };
  };

/**
 * WebSocket: nach dem Oeffnen `{ type: 'run', runId, flow, inputs, step }`, danach Befehle `{ type: 'stop' | 'step' |
 * 'resume', runId }`; eingehend je Frame eine `RunMessage` als JSON. Befehle vor dem Oeffnen werden nachgereicht.
 */
export const wsTransport =
  (url: Url | undefined, runId: () => string | undefined): RunnerTransport =>
  (req, sink) => {
    const ws = new WebSocket(urlOf(url, req));
    const queue: string[] = [JSON.stringify({ type: 'run', ...req })];
    let open = true;
    const send = (s: string) => {
      if (ws.readyState === 1) ws.send(s);
      else queue.push(s);
    };
    ws.onopen = () => {
      for (const s of queue.splice(0)) ws.send(s);
    };
    ws.onmessage = (ev) => sink.message(parse(ev.data));
    ws.onclose = () => {
      if (open) {
        open = false;
        sink.fail('connection closed');
      }
    };
    const cmd = (type: string) => () => send(JSON.stringify({ type, runId: runId() ?? req.runId }));
    return {
      stop: cmd('stop'),
      step: cmd('step'),
      resume: cmd('resume'),
      close() {
        open = false;
        ws.close();
      },
    };
  };
