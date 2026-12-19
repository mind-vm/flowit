import { createQueryOptions, useSuspenseQuery } from '@connectrpc/connect-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Editor } from '@/editor/Editor';
import { CatalogService, FlowService, transport } from '@/lib/api';

export const Route = createFileRoute('/flows/$flowId')({
  // Flow und Bausteine vor dem Rendern laden; der Editor baut erst mit Dokument und Katalog auf.
  loader: async ({ context: { queryClient }, params }) => {
    await Promise.all([
      queryClient.ensureQueryData(
        createQueryOptions(FlowService.method.getFlow, { id: params.flowId }, { transport }),
      ),
      queryClient.ensureQueryData(
        createQueryOptions(CatalogService.method.getCatalog, {}, { transport }),
      ),
    ]);
  },
  component: FlowRoute,
  errorComponent: ({ error }) => (
    <div className="p-10 text-center">
      <p className="mb-2 font-medium">Flow konnte nicht geladen werden.</p>
      <p className="mb-4 text-sm text-muted-foreground">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <Link to="/flows" className="text-sm underline">
        Zurück zur Übersicht
      </Link>
    </div>
  ),
});

function FlowRoute() {
  const { flowId } = Route.useParams();
  const { data } = useSuspenseQuery(FlowService.method.getFlow, { id: flowId });
  const { data: catalog } = useSuspenseQuery(CatalogService.method.getCatalog, {});
  if (!data.flow) return null;
  // Neuer Aufbau je Flow (key): Optionen von <Flowit> gelten beim Aufbau.
  return <Editor key={data.flow.id} record={data.flow} catalog={catalog} />;
}
