import {
  type BlueprintTemplate,
  type EdgeType,
  edgePath,
  type HandleDef,
  type PinType,
} from '@mind-vm/flowit';
import {
  type ReactEdgeLabelProps,
  type ReactNodeProps,
  reactEdgeLabel,
  reactNodeType,
  useNodeConnections,
} from '@mind-vm/flowit-react';
import type { GetCatalogResponse } from '@/gen/flowit/v1/flowit_pb';

/** Ein Eintrag der Palette (Seitenleiste): Vorlage fuer einen neuen Node. */
export interface PaletteItem {
  id: string;
  title: string;
  text: string;
  category: string;
  /** Farbe des Punkts (Tailwind-Klasse). */
  dot: string;
  type: string;
  data: Record<string, unknown>;
}

// ---------------------------------------------------------------- Ablauf (Standard)

interface KindData {
  label?: string;
  note?: string;
}

/** Inhalt eines Ablauf-Nodes als React-Komponente (Titel und Notiz; bei Entscheidungen offene Zweige). */
function KindNode({ node }: ReactNodeProps<KindData>) {
  const outs = useNodeConnections(undefined, { kind: 'source' });
  const open =
    node.type === 'decision'
      ? (['yes', 'no'] as const).filter((h) => !outs.some((e) => e.sourceHandle === h))
      : [];
  return (
    <>
      <div className="flowit-node-title">{String(node.data.label ?? '')}</div>
      {node.data.note ? (
        <div className="mt-0.5 text-xs whitespace-pre-wrap opacity-70">{node.data.note}</div>
      ) : null}
      {open.length > 0 ? (
        <div
          className="mt-0.5 text-xs text-orange-600 dark:text-orange-400"
          data-testid="open-branch"
        >
          Offen: {open.map((h) => BRANCH[h]).join(', ')}
        </div>
      ) : null}
    </>
  );
}

const BRANCH: Record<string, string> = { yes: 'Ja', no: 'Nein' };

/** Daten einer Ablauf-Verbindung: optionale Bedingung (Inspector). */
export interface FlowEdgeData {
  condition?: string;
}

/** Bedingung am Labelpunkt (FL-104): eigener Text, sonst Ja/Nein am Ausgang einer Entscheidung. */
function ConditionLabel({ edge }: ReactEdgeLabelProps<FlowEdgeData>) {
  const text = edge.data?.condition?.trim() || BRANCH[edge.sourceHandle] || '';
  if (!text) return null;
  return (
    <span
      className="rounded-full border bg-background px-2 py-0.5 text-xs whitespace-nowrap shadow-xs"
      data-testid={`condition-${edge.id}`}
    >
      {text}
    </span>
  );
}

/** Kanten des Ablauf-Modus: `smoothstep` mit Bedingungslabel. */
export const standardEdgeTypes: Record<string, EdgeType> = {
  flow: { ...edgePath('smoothstep'), label: reactEdgeLabel(ConditionLabel) },
};

const IN: HandleDef = { id: 'in', kind: 'target', side: 'left' };
const OUT: HandleDef = { id: 'out', kind: 'source', side: 'right' };
const kind = (cls: string, handles: HandleDef[]) =>
  reactNodeType<KindData>(KindNode, { className: `is-kind ${cls}`, handles });

export const standardNodeTypes = {
  start: kind('is-kind-start', [OUT]),
  task: kind('is-kind-task', [IN, OUT]),
  decision: kind('is-kind-decision', [
    IN,
    { id: 'yes', kind: 'source', side: 'right', label: 'Ja' },
    { id: 'no', kind: 'source', side: 'bottom', label: 'Nein' },
  ]),
  end: kind('is-kind-end', [IN]),
};

export const standardPalette: PaletteItem[] = [
  {
    id: 'start',
    type: 'start',
    title: 'Start',
    text: 'Einstiegspunkt',
    category: 'Ablauf',
    dot: 'bg-green-500',
    data: { label: 'Start', note: '' },
  },
  {
    id: 'task',
    type: 'task',
    title: 'Aufgabe',
    text: 'Ein Arbeitsschritt',
    category: 'Ablauf',
    dot: 'bg-brand',
    data: { label: 'Aufgabe', note: '' },
  },
  {
    id: 'decision',
    type: 'decision',
    title: 'Entscheidung',
    text: 'Ja oder Nein',
    category: 'Ablauf',
    dot: 'bg-orange-500',
    data: { label: 'Entscheidung', note: '' },
  },
  {
    id: 'end',
    type: 'end',
    title: 'Ende',
    text: 'Abschluss',
    category: 'Ablauf',
    dot: 'bg-red-500',
    data: { label: 'Ende', note: '' },
  },
];

// ---------------------------------------------------------------- Blueprint (Katalog vom Server)

const DOT: Record<string, string> = {
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  purple: 'bg-purple-500',
  pink: 'bg-pink-500',
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  yellow: 'bg-yellow-500',
  green: 'bg-green-500',
  teal: 'bg-teal-500',
  cyan: 'bg-cyan-500',
};

export const BLUEPRINT_COLORS = Object.keys(DOT);
export const dotOf = (color: unknown) => DOT[String(color)] ?? 'bg-muted-foreground';

export interface BlueprintKit {
  pinTypes: PinType[];
  templates: BlueprintTemplate[];
  palette: PaletteItem[];
}

/** Pin-Typen, Such-Menue und Seitenleiste aus dem Katalog des Servers (FL-102). */
export function blueprintKit(catalog: GetCatalogResponse): BlueprintKit {
  const pinTypes: PinType[] = catalog.pinTypes.map((p) => ({
    id: p.id,
    label: p.label,
    ...(p.shape && { shape: p.shape as PinType['shape'] }),
    ...(p.accepts.length > 0 && { accepts: [...p.accepts] }),
  }));
  const templates: BlueprintTemplate[] = catalog.templates.map((t) => ({
    id: t.id,
    title: t.title,
    category: t.category,
    keywords: [...t.keywords],
    data: structuredClone(t.data ?? {}) as unknown as BlueprintTemplate['data'],
  }));
  const palette: PaletteItem[] = catalog.templates.map((t) => ({
    id: t.id,
    type: 'blueprint',
    title: t.title,
    text: String(t.data?.subtitle ?? t.category),
    category: t.category,
    dot: dotOf(t.data?.color),
    data: structuredClone(t.data ?? {}) as Record<string, unknown>,
  }));
  return { pinTypes, templates, palette };
}
