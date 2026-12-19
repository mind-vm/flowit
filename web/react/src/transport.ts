import type { RunnerTransport, RunRequest } from '@mind-vm/flowit';

export type RunCommandName = 'stop' | 'step' | 'resume';

export interface StreamTransportOptions {
  /**
   * Startet den Lauf und liefert seine Nachrichten (z. B. ein Connect-Server-Stream, schon in `RunMessage`-Objekte
   * uebersetzt). `signal` bricht den Strom ab (Runner `close`, Seite verlassen).
   */
  start(req: RunRequest, signal: AbortSignal): AsyncIterable<unknown>;
  /** Rueckkanal: Stop, Einzelschritt, Weiterlaufen (z. B. ein unaerer Connect-Aufruf). */
  control(cmd: RunCommandName, runId: string): Promise<unknown>;
}

const TERMINAL = new Set(['run.end', 'run.error']);
const isTerminal = (m: unknown) =>
  typeof m === 'object' && m !== null && TERMINAL.has((m as { type?: unknown }).type as string);

/**
 * Runner-Transport ueber einen Nachrichtenstrom mit eigenem Rueckkanal (FL-100), passend zu Connect/gRPC:
 * Server-Streaming fuer das Laufprotokoll, unaere Aufrufe fuer die Steuerung. Endet der Strom ohne `run.end` bzw.
 * `run.error` oder bricht er ab, meldet er `connection lost`; scheitert ein Steuerbefehl, `control failed: …`
 * (`stop`: `stopped`). Gleiches Verhalten wie `sseTransport` mit `controlUrl`.
 */
export const streamTransport =
  (opts: StreamTransportOptions): RunnerTransport =>
  (req, sink) => {
    const abort = new AbortController();
    let open = true;
    const lost = (reason: string) => {
      if (!open) return;
      open = false;
      abort.abort();
      sink.fail(reason);
    };
    (async () => {
      try {
        for await (const m of opts.start(req, abort.signal)) {
          if (!open) return;
          sink.message(m);
          if (isTerminal(m)) {
            open = false;
            return;
          }
        }
        lost('connection lost');
      } catch (e) {
        lost(abort.signal.aborted ? 'connection lost' : `connection lost: ${errorText(e)}`);
      }
    })();
    const cmd = (c: RunCommandName) => () => {
      if (!open) return;
      opts
        .control(c, req.runId)
        .catch((e) => lost(c === 'stop' ? 'stopped' : `control failed: ${errorText(e)}`));
    };
    return {
      stop: cmd('stop'),
      step: cmd('step'),
      resume: cmd('resume'),
      close() {
        open = false;
        abort.abort();
      },
    };
  };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
