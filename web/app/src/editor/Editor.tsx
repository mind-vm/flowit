import type { Flow as FlowInstance, FlowJSON, FlowOptions } from '@mind-vm/flowit';
import {
  Flowit,
  FlowitProvider,
  useFlow,
  useFlowState,
  useHistoryState,
  useViewport,
} from '@mind-vm/flowit-react';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  Check,
  CircleAlert,
  Download,
  Loader2,
  Maximize,
  PanelLeft,
  PanelRight,
  Redo2,
  Undo2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { Flow, GetCatalogResponse } from '@/gen/flowit/v1/flowit_pb';
import { MODE_LABEL } from '@/lib/format';
import { Inspector } from './Inspector';
import { createKit, type EditorKit, insertTask, type Mode, persists } from './kit';
import { addFromPalette, PALETTE_MIME, Palette } from './Palette';
import { RunPanel } from './RunPanel';
import { type SaveState, useAutosave } from './useAutosave';

const parseDoc = (json: string): FlowJSON => {
  try {
    return JSON.parse(json) as FlowJSON;
  } catch {
    return { version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  }
};

/** Editor eines gespeicherten Flows: Palette | Flaeche | Eigenschaften/Ausfuehren. Neu aufgebaut je Flow (key). */
export function Editor({ record, catalog }: { record: Flow; catalog: GetCatalogResponse }) {
  const mode: Mode = record.mode === 'blueprint' ? 'blueprint' : 'standard';
  const [kit] = useState(() => createKit(mode, catalog));
  const autosave = useAutosave(record.id);
  const [options] = useState<FlowOptions>(() => {
    const doc = parseDoc(record.documentJson);
    return {
      nodes: doc.nodes,
      edges: doc.edges,
      nodeTypes: kit.nodeTypes,
      edgeTypes: kit.edgeTypes,
      defaultEdgeType: mode === 'blueprint' ? 'bezier' : 'flow',
      snapToGrid: [10, 10],
      background: mode === 'blueprint' ? 'lines' : 'dots',
      minZoom: 0.2,
      maxZoom: 2,
      replaceOnMax: mode === 'blueprint',
      ariaLabel: `${MODE_LABEL[mode]}-Editor: ${record.name}`,
      plugins: kit.plugins,
    };
  });
  const [panel, setPanel] = useState<'left' | 'right' | null>(null);

  const onReady = (flow: FlowInstance) => {
    autosave.attach(flow);
    const offs = [
      flow.on('changes', (cs) => persists(cs) && autosave.markDirty()),
      // Ablauf: „+“ an der Kante fuegt eine Aufgabe ein (Blueprint: Palette, macht das Plugin selbst).
      flow.on('edgeinsert', ({ edge }) => {
        if (mode === 'standard') insertTask(flow, edge.id);
      }),
      flow.on('drop', ({ position, dataTransfer }) => {
        const item = kit.palette.find((p) => p.id === dataTransfer?.getData(PALETTE_MIME));
        if (item) addFromPalette(flow, item, { x: position.x - 80, y: position.y - 30 });
      }),
    ];
    requestAnimationFrame(() =>
      requestAnimationFrame(() => flow.fitView({ padding: 0.12, maxZoom: 1 })),
    );
    return () => {
      for (const off of offs) off();
      autosave.detach();
    };
  };

  return (
    <FlowitProvider>
      <div className="flex h-full flex-col">
        <EditorBar
          record={record}
          kit={kit}
          save={autosave.state}
          onSave={() => void autosave.flush()}
          onPanel={setPanel}
        />
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)_20rem]">
          <aside className="hidden min-h-0 border-r bg-sidebar lg:block" aria-label="Bausteine">
            <Palette items={kit.palette} />
          </aside>
          <div className="relative min-h-0">
            <Flowit
              options={options}
              onReady={onReady}
              className="absolute inset-0"
              testId="canvas"
            />
          </div>
          <aside className="hidden min-h-0 border-l bg-sidebar lg:block" aria-label="Seitenleiste">
            <SidePanel kit={kit} />
          </aside>
        </div>
      </div>
      <Sheet open={panel !== null} onOpenChange={(o) => !o && setPanel(null)}>
        <SheetContent side={panel === 'left' ? 'left' : 'right'} className="w-80 gap-0 p-0">
          <SheetHeader className="border-b">
            <SheetTitle>{panel === 'left' ? 'Bausteine' : 'Eigenschaften'}</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1">
            {panel === 'left' ? (
              <Palette items={kit.palette} onAdded={() => setPanel(null)} />
            ) : (
              <SidePanel kit={kit} />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </FlowitProvider>
  );
}

function SidePanel({ kit }: { kit: EditorKit }) {
  if (!kit.runner) return <Inspector />;
  return (
    <Tabs defaultValue="props" className="flex h-full flex-col gap-0">
      <TabsList className="m-3 mb-0 grid grid-cols-2">
        <TabsTrigger value="props">Eigenschaften</TabsTrigger>
        <TabsTrigger value="run">Ausführen</TabsTrigger>
      </TabsList>
      <TabsContent value="props" className="min-h-0 overflow-y-auto">
        <Inspector />
      </TabsContent>
      <TabsContent value="run" className="min-h-0">
        <RunPanel runner={kit.runner} log={kit.log} />
      </TabsContent>
    </Tabs>
  );
}

const SAVE_LABEL: Record<SaveState, string> = {
  saved: 'Gespeichert',
  dirty: 'Ungespeichert',
  saving: 'Speichert …',
  error: 'Nicht gespeichert',
};

function SaveBadge({ state }: { state: SaveState }) {
  const Icon = state === 'saving' ? Loader2 : state === 'error' ? CircleAlert : Check;
  return (
    <span
      className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground"
      data-testid="save-state"
      data-state={state}
      title={SAVE_LABEL[state]}
    >
      <Icon className={state === 'saving' ? 'size-3.5 animate-spin' : 'size-3.5'} />
      <span className="hidden sm:inline">{SAVE_LABEL[state]}</span>
    </span>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function EditorBar({
  record,
  kit,
  save,
  onSave,
  onPanel,
}: {
  record: Flow;
  kit: EditorKit;
  save: SaveState;
  onSave: () => void;
  onPanel: (p: 'left' | 'right') => void;
}) {
  const flow = useFlow();
  const { canUndo, canRedo } = useHistoryState(kit.history);
  const zoom = Math.round(useViewport(flow).zoom * 100);
  const counts = useFlowState(
    flow,
    (f) => [f.getNodes().length, f.getEdges().length] as const,
    [0, 0] as const,
    ['changes'],
  );

  // Strg/Cmd+S speichert sofort (statt den Browser-Dialog zu oeffnen).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSave]);

  const download = () => {
    if (!flow) return;
    const blob = new Blob([JSON.stringify(flow.toJSON(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${record.name.replace(/[^\p{L}\p{N}_-]+/gu, '-')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b px-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" asChild>
            <Link to="/flows" aria-label="Zur Übersicht">
              <ArrowLeft />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Zur Übersicht</TooltipContent>
      </Tooltip>
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        aria-label="Bausteine"
        onClick={() => onPanel('left')}
      >
        <PanelLeft />
      </Button>
      <h1 className="min-w-0 truncate px-1 text-sm font-medium">{record.name}</h1>
      <Badge
        variant={kit.mode === 'blueprint' ? 'default' : 'secondary'}
        className="hidden sm:inline-flex"
      >
        {MODE_LABEL[kit.mode]}
      </Badge>
      <span className="hidden px-2 text-xs whitespace-nowrap text-muted-foreground xl:inline">
        {counts[0]} Nodes · {counts[1]} Verbindungen · <span data-testid="zoom">{zoom} %</span>
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <SaveBadge state={save} />
        <Separator orientation="vertical" className="mx-1 hidden h-5 sm:block" />
        <IconButton label="Rückgängig" onClick={() => kit.history.undo()} disabled={!canUndo}>
          <Undo2 />
        </IconButton>
        <IconButton label="Wiederholen" onClick={() => kit.history.redo()} disabled={!canRedo}>
          <Redo2 />
        </IconButton>
        <span className="hidden items-center gap-1 sm:flex">
          <IconButton
            label="Einpassen"
            onClick={() => flow?.fitView({ padding: 0.12, maxZoom: 1, duration: 200 })}
          >
            <Maximize />
          </IconButton>
          <IconButton label="Als JSON herunterladen" onClick={download}>
            <Download />
          </IconButton>
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label="Eigenschaften"
          onClick={() => onPanel('right')}
        >
          <PanelRight />
        </Button>
      </div>
    </div>
  );
}
