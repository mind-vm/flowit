import { useMutation, useQuery } from '@connectrpc/connect-query';
import { useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { MoreHorizontal, Pencil, Plus, Trash2, Workflow } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { FlowSummary } from '@/gen/flowit/v1/flowit_pb';
import { FlowService, invalidateFlows } from '@/lib/api';
import { MODE_LABEL, relative } from '@/lib/format';

export const Route = createFileRoute('/flows/')({
  component: FlowsPage,
});

function FlowsPage() {
  const { data, isPending, error } = useQuery(FlowService.method.listFlows, {});
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<FlowSummary | null>(null);
  const [deleting, setDeleting] = useState<FlowSummary | null>(null);

  return (
    <div className="mx-auto h-full max-w-5xl overflow-auto p-6">
      <div className="mb-6 flex items-center gap-3">
        <div>
          <h1 className="text-xl font-semibold">Flows</h1>
          <p className="text-sm text-muted-foreground">
            Abläufe und ausführbare Blueprints, gespeichert auf dem Server.
          </p>
        </div>
        <Button className="ml-auto" onClick={() => setCreating(true)}>
          <Plus /> Neuer Flow
        </Button>
      </div>

      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          Server nicht erreichbar: {error.message}
        </p>
      )}
      {isPending && <p className="text-sm text-muted-foreground">Lädt …</p>}
      {data && data.flows.length === 0 && (
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          Noch keine Flows. Leg den ersten an.
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data?.flows.map((f) => (
          <li
            key={f.id}
            className="group relative rounded-lg border bg-card p-4 shadow-xs transition hover:border-brand/50"
          >
            <Link
              to="/flows/$flowId"
              params={{ flowId: f.id }}
              className="absolute inset-0 rounded-lg"
              aria-label={`${f.name} öffnen`}
            />
            <div className="flex items-start gap-2">
              <Workflow className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{f.name}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant={f.mode === 'blueprint' ? 'default' : 'secondary'}>
                    {MODE_LABEL[f.mode] ?? f.mode}
                  </Badge>
                  <span>
                    {f.nodeCount} Nodes · {f.edgeCount} Verbindungen
                  </span>
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  geändert {relative(f.updatedAt)}
                </div>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="relative z-10 -mt-1 -mr-2"
                    aria-label={`Aktionen für ${f.name}`}
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setRenaming(f)}>
                    <Pencil /> Umbenennen
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(f)}>
                    <Trash2 /> Löschen
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </li>
        ))}
      </ul>

      <CreateDialog open={creating} onOpenChange={setCreating} />
      <RenameDialog flow={renaming} onClose={() => setRenaming(null)} />
      <DeleteDialog flow={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}

function CreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState('blueprint');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation(FlowService.method.createFlow, {
    onSuccess: async (res) => {
      await invalidateFlows(qc);
      onOpenChange(false);
      setName('');
      if (res.flow) navigate({ to: '/flows/$flowId', params: { flowId: res.flow.id } });
    },
    onError: (e) => toast.error(`Anlegen fehlgeschlagen: ${e.message}`),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) create.mutate({ name, mode });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Neuer Flow</DialogTitle>
            <DialogDescription>
              Ein Ablauf zum Skizzieren oder ein Blueprint, den der Server ausführt.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="flow-name">Name</Label>
            <Input
              id="flow-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="grid gap-2">
            <Label>Art</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={mode}
              onValueChange={(v) => v && setMode(v)}
              className="justify-start"
            >
              <ToggleGroupItem value="blueprint">Blueprint</ToggleGroupItem>
              <ToggleGroupItem value="standard">Ablauf</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              Anlegen
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({ flow, onClose }: { flow: FlowSummary | null; onClose: () => void }) {
  const [name, setName] = useState('');
  const qc = useQueryClient();
  const update = useMutation(FlowService.method.updateFlow, {
    onSuccess: async () => {
      await invalidateFlows(qc);
      onClose();
    },
    onError: (e) => toast.error(`Umbenennen fehlgeschlagen: ${e.message}`),
  });
  return (
    <Dialog open={flow !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent onOpenAutoFocus={() => setName(flow?.name ?? '')}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (flow && name.trim()) update.mutate({ id: flow.id, name });
          }}
        >
          <DialogHeader>
            <DialogTitle>Umbenennen</DialogTitle>
            <DialogDescription>Neuer Name für „{flow?.name}“.</DialogDescription>
          </DialogHeader>
          <Input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || update.isPending}>
              Speichern
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ flow, onClose }: { flow: FlowSummary | null; onClose: () => void }) {
  const qc = useQueryClient();
  const del = useMutation(FlowService.method.deleteFlow, {
    onSuccess: async () => {
      await invalidateFlows(qc);
      toast.success('Flow gelöscht.');
      onClose();
    },
    onError: (e) => toast.error(`Löschen fehlgeschlagen: ${e.message}`),
  });
  return (
    <AlertDialog open={flow !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>„{flow?.name}“ löschen?</AlertDialogTitle>
          <AlertDialogDescription>
            Der Flow wird auf dem Server entfernt. Das lässt sich nicht rückgängig machen.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Abbrechen</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={() => flow && del.mutate({ id: flow.id })}
          >
            Löschen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
