import { create } from '@bufbuild/protobuf';
import { createConnectQueryKey } from '@connectrpc/connect-query';
import type { Flow } from '@mind-vm/flowit';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { GetFlowResponseSchema } from '@/gen/flowit/v1/flowit_pb';
import { FlowService, flowClient, transport } from '@/lib/api';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

/**
 * Speichert das Dokument kurz nach der letzten Aenderung auf dem Server (UpdateFlow) und beim Verlassen des Editors.
 * Das Dokument wird erst beim Speichern gelesen (`flow.toJSON()`), nicht bei jeder Aenderung.
 */
export function useAutosave(id: string, delay = 800) {
  const qc = useQueryClient();
  const [state, setState] = useState<SaveState>('saved');
  const flowRef = useRef<Flow | null>(null);
  const dirty = useRef(false);
  const inflight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const write = useCallback(
    async (json: string) => {
      inflight.current = true;
      setState('saving');
      try {
        const res = await flowClient.updateFlow({ id, documentJson: json });
        // Cache nachziehen: Wer den Flow erneut oeffnet, bekommt den gespeicherten Stand ohne Neuladen.
        qc.setQueryData(
          createConnectQueryKey({
            schema: FlowService.method.getFlow,
            input: { id },
            transport,
            cardinality: 'finite',
          }),
          create(GetFlowResponseSchema, { flow: res.flow }),
        );
        void qc.invalidateQueries({
          queryKey: createConnectQueryKey({
            schema: FlowService.method.listFlows,
            cardinality: undefined,
          }),
        });
        setState(dirty.current ? 'dirty' : 'saved');
      } catch (e) {
        dirty.current = true;
        setState('error');
        toast.error(`Speichern fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        inflight.current = false;
      }
    },
    [id, qc],
  );

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const flow = flowRef.current;
    if (!dirty.current || !flow) return;
    if (inflight.current) {
      timer.current = setTimeout(() => void flush(), delay);
      return;
    }
    dirty.current = false;
    await write(JSON.stringify(flow.toJSON()));
    if (dirty.current) timer.current = setTimeout(() => void flush(), delay);
  }, [delay, write]);

  const markDirty = useCallback(() => {
    dirty.current = true;
    setState('dirty');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), delay);
  }, [delay, flush]);

  /** Vor dem Abbau des Flows: offene Aenderung sofort schreiben (das Dokument jetzt lesen). */
  const detach = useCallback(() => {
    clearTimeout(timer.current);
    const flow = flowRef.current;
    flowRef.current = null;
    if (dirty.current && flow) {
      dirty.current = false;
      void write(JSON.stringify(flow.toJSON()));
    }
  }, [write]);

  const attach = useCallback((flow: Flow) => {
    flowRef.current = flow;
  }, []);

  // Tab schliessen mit ungespeicherter Aenderung: Browser fragt nach.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current || inflight.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  return { state, attach, detach, markDirty, flush };
}
