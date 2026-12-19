import { createClient } from '@connectrpc/connect';
import { createConnectQueryKey } from '@connectrpc/connect-query';
import { createConnectTransport } from '@connectrpc/connect-web';
import type { QueryClient } from '@tanstack/react-query';
import { CatalogService, FlowService, RunService } from '@/gen/flowit/v1/flowit_pb';

/**
 * Connect-Transport zum Go-Server (FL-98). Im Dev-Server leitet Vite `/flowit.v1.*` weiter, in Produktion liefert der
 * Go-Server die App selbst aus: beides gleicher Origin. `VITE_FLOWIT_API` setzt einen anderen Server.
 */
export const transport = createConnectTransport({
  baseUrl: import.meta.env.VITE_FLOWIT_API ?? window.location.origin,
});

export const flowClient = createClient(FlowService, transport);
export const catalogClient = createClient(CatalogService, transport);
export const runClient = createClient(RunService, transport);

/** Alle Abfragen des FlowService neu laden (Liste und Einzel-Flows). */
export const invalidateFlows = (qc: QueryClient) =>
  qc.invalidateQueries({
    queryKey: createConnectQueryKey({ schema: FlowService, cardinality: undefined }),
  });

export { CatalogService, FlowService, RunService };
