import type { RunMessage, RunnerPlugin } from '@mind-vm/flowit';
import { useFlow, useRunnerState } from '@mind-vm/flowit-react';
import { Pause, Play, Square, StepForward } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { RunLog } from './kit';

const STATE_LABEL = { idle: 'bereit', running: 'läuft', paused: 'pausiert' } as const;

type Result = { ok: boolean; text: string } | null;

const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
};

/** Ausfuehren auf der Go-Engine (RunService): Start, Einzelschritt, Stopp, Ergebnis und Protokoll. */
export function RunPanel({ runner, log }: { runner: RunnerPlugin; log: RunLog }) {
  const flow = useFlow();
  const state = useRunnerState(flow, runner);
  const messages = useSyncExternalStore(log.subscribe, log.getSnapshot, log.getSnapshot);
  const [result, setResult] = useState<Result>(null);

  const done = (r: Awaited<ReturnType<RunnerPlugin['run']>>) => {
    const outs = Object.entries(r.outputs).flatMap(([id, o]) =>
      Object.entries(o).map(([h, v]) => `${id}.${h} = ${short(v)}`),
    );
    setResult(
      r.ok ? { ok: true, text: outs.at(-1) ?? 'fertig' } : { ok: false, text: r.error ?? 'Fehler' },
    );
  };
  const begin = () => {
    if (runner.state !== 'idle') return;
    log.clear();
    setResult(null);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <Button
          size="sm"
          onClick={() => {
            begin();
            void runner.run().then(done);
          }}
          disabled={state === 'running'}
        >
          <Play /> {state === 'paused' ? 'Weiter' : 'Ausführen'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            begin();
            void runner.step().then(done);
          }}
          disabled={state === 'running'}
          aria-label="Einzelschritt"
        >
          <StepForward /> Schritt
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => runner.stop()}
          disabled={state === 'idle'}
          aria-label="Stopp"
        >
          <Square />
        </Button>
        <Badge
          variant={state === 'idle' ? 'secondary' : 'default'}
          className="ml-auto"
          data-testid="run-state"
        >
          {state === 'paused' && <Pause />}
          {STATE_LABEL[state]}
        </Badge>
      </div>
      {result && (
        <p
          data-testid="run-result"
          className={cn(
            'mx-3 mb-2 rounded-md border px-2 py-1.5 font-mono text-xs',
            result.ok
              ? 'border-green-500/40 bg-green-500/10'
              : 'border-destructive/40 bg-destructive/10',
          )}
        >
          {result.ok ? result.text : `Fehler: ${result.text}`}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto border-t px-3 py-2">
        {messages.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Läuft auf der Go-Engine des Servers. Das Protokoll erscheint hier.
          </p>
        ) : (
          <ol
            className="grid gap-0.5 font-mono text-[11px] leading-tight"
            aria-label="Laufprotokoll"
            data-testid="run-log"
          >
            {messages.map((m, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Protokoll waechst nur hinten
              <li key={i} className="truncate text-muted-foreground">
                <span className="text-foreground">{m.type}</span> {describe(m)}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function describe(m: RunMessage): string {
  switch (m.type) {
    case 'node.status':
      return `${m.id} ${m.status}${m.progress !== undefined ? ` ${Math.round(m.progress * 100)}%` : ''}${m.message ? ` – ${m.message}` : ''}`;
    case 'edge.status':
      return `${m.id} ${m.status}`;
    case 'node.output':
      return `${m.id}.${m.handle} = ${short(m.value)}`;
    case 'run.error':
      return m.message;
    default:
      return '';
  }
}
