import type { BlueprintField, BlueprintNodeData, Flow, FlowNode } from '@mind-vm/flowit';
import { useFlow, useFlowState, useSelection } from '@mind-vm/flowit-react';
import { Trash2 } from 'lucide-react';
import { useId } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { BLUEPRINT_COLORS, dotOf, type FlowEdgeData } from './kinds';

function Field({ label, children, id }: { label: string; children: React.ReactNode; id?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  multiline,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      {multiline ? (
        <Textarea id={id} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

/** Eigenschaften der Auswahl; Eingaben gehen als Changes in den Store (Undo inklusive). */
export function Inspector() {
  const flow = useFlow();
  const sel = useSelection(flow);
  // Node neu lesen bei jeder Aenderung (Drag, Resizer, Undo): Felder folgen dem Store.
  const node = useFlowState(
    flow,
    (f) => (sel.nodes.length === 1 ? f.getNode(sel.nodes[0] ?? '') : undefined),
    undefined,
  );
  // Verbundene Eingaenge haben kein Inline-Feld.
  const connected = useFlowState(
    flow,
    (f) =>
      node
        ? f
            .getEdges()
            .filter((e) => e.target === node.id)
            .map((e) => e.targetHandle ?? '')
        : [],
    [] as string[],
  );

  // Eine Ablauf-Verbindung: Bedingung am Labelpunkt (FL-104, `ConditionLabel`).
  const edge = useFlowState(
    flow,
    (f) =>
      sel.nodes.length === 0 && sel.edges.length === 1
        ? f.getEdges().find((e) => e.id === sel.edges[0])
        : undefined,
    undefined,
  );

  if (!flow) return null;
  if (edge && flow.getNode(edge.source)?.type !== 'blueprint') {
    const data = (edge.data ?? {}) as FlowEdgeData;
    return (
      <form className="grid gap-4 p-4" autoComplete="off" onSubmit={(e) => e.preventDefault()}>
        <p className="text-sm font-medium">Verbindung</p>
        <TextField
          label="Bedingung"
          value={data.condition ?? ''}
          onChange={(v) => flow.updateEdge(edge.id, { data: { ...data, condition: v } })}
        />
        <p className="text-xs text-muted-foreground">
          Steht am Pfeil. Leer: „Ja“/„Nein“ am Ausgang einer Entscheidung. Entf löscht die
          Verbindung.
        </p>
      </form>
    );
  }
  if (sel.nodes.length > 1) {
    return (
      <div className="grid gap-3 p-4">
        <p className="text-sm text-muted-foreground">{sel.nodes.length} Nodes ausgewählt.</p>
        <Button
          variant="outline"
          className="text-destructive"
          onClick={() => flow.removeNodes(flow.getSelection().nodes)}
        >
          <Trash2 /> Auswahl löschen
        </Button>
      </div>
    );
  }
  if (!node) {
    return (
      <div className="p-4 text-sm">
        <p className="font-medium">
          {sel.edges.length ? 'Verbindung ausgewählt' : 'Nichts ausgewählt'}
        </p>
        <p className="mt-1 text-muted-foreground">
          {sel.edges.length
            ? 'Entf löscht sie.'
            : 'Einen Node anklicken, um seine Eigenschaften zu bearbeiten.'}
        </p>
      </div>
    );
  }
  return (
    <form className="grid gap-4 p-4" autoComplete="off" onSubmit={(e) => e.preventDefault()}>
      <div className="flex items-center gap-2">
        <Badge variant="secondary">
          {node.type === 'blueprint'
            ? String((node.data as { op?: unknown }).op ?? 'blueprint')
            : node.type}
        </Badge>
        <span className="truncate text-xs text-muted-foreground">{node.id}</span>
      </div>
      {node.type === 'blueprint' ? (
        <BlueprintFields
          flow={flow}
          node={node as FlowNode<BlueprintNodeData>}
          connected={connected}
        />
      ) : (
        <>
          <TextField
            label="Titel"
            value={String((node.data as { label?: unknown }).label ?? '')}
            onChange={(v) => flow.updateNodeData(node.id, { label: v })}
          />
          <TextField
            label="Notiz"
            multiline
            value={String((node.data as { note?: unknown }).note ?? '')}
            onChange={(v) => flow.updateNodeData(node.id, { note: v })}
          />
        </>
      )}
      <Field label="Position (X / Y)">
        <div className="grid grid-cols-2 gap-2">
          {(['x', 'y'] as const).map((axis) => (
            <Input
              key={axis}
              type="number"
              step={10}
              aria-label={axis.toUpperCase()}
              value={Math.round(node.position[axis])}
              onChange={(e) => {
                const v = e.target.valueAsNumber;
                if (Number.isFinite(v))
                  flow.updateNode(node.id, { position: { ...node.position, [axis]: v } });
              }}
            />
          ))}
        </div>
      </Field>
      <Button
        type="button"
        variant="outline"
        className="text-destructive"
        onClick={() => flow.removeNodes([node.id])}
      >
        <Trash2 /> Node löschen
      </Button>
    </form>
  );
}

function BlueprintFields({
  flow,
  node,
  connected,
}: {
  flow: Flow;
  node: FlowNode<BlueprintNodeData>;
  connected: string[];
}) {
  const d = node.data;
  const put = (pin: string, v: string | number | boolean | null) =>
    flow.updateNodeData(node.id, {
      values: {
        ...(flow.getNode(node.id)?.data as BlueprintNodeData | undefined)?.values,
        [pin]: v,
      },
    });
  const fields = (d.fields ?? []).filter((f) => !connected.includes(f.pin));
  return (
    <>
      <TextField
        label="Titel"
        value={String(d.title ?? '')}
        onChange={(v) => flow.updateNodeData(node.id, { title: v })}
      />
      <TextField
        label="Untertitel"
        value={String(d.subtitle ?? '')}
        onChange={(v) => flow.updateNodeData(node.id, { subtitle: v })}
      />
      <Field label="Farbe">
        <div className="flex flex-wrap gap-1.5">
          {BLUEPRINT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              aria-label={c}
              aria-pressed={d.color === c}
              onClick={() => flow.updateNodeData(node.id, { color: c })}
              className={cn(
                'size-6 rounded-md ring-offset-2 ring-offset-background',
                dotOf(c),
                d.color === c && 'ring-2 ring-ring',
              )}
            />
          ))}
        </div>
      </Field>
      {fields.map((f) => (
        <ValueField
          key={f.pin}
          field={f}
          label={d.pins.find((p) => p.id === f.pin)?.label || f.pin}
          value={d.values?.[f.pin] ?? f.initial}
          onChange={(v) => put(f.pin, v)}
        />
      ))}
    </>
  );
}

function ValueField({
  field,
  label,
  value,
  onChange,
}: {
  field: BlueprintField;
  label: string;
  value: unknown;
  onChange: (v: string | number | boolean | null) => void;
}) {
  const id = useId();
  if (field.kind === 'checkbox')
    return (
      <div className="flex items-center gap-2">
        <Switch
          id={id}
          checked={Boolean(value)}
          onCheckedChange={onChange}
          disabled={field.readonly}
        />
        <Label htmlFor={id}>{label}</Label>
      </div>
    );
  if (field.kind === 'select')
    return (
      <Field label={label} id={id}>
        <Select value={String(value ?? '')} onValueChange={onChange} disabled={field.readonly}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    );
  return (
    <Field label={label} id={id}>
      <Input
        id={id}
        type={field.kind === 'number' ? 'number' : 'text'}
        step="any"
        disabled={field.readonly}
        title={field.hint}
        value={String(value ?? '')}
        onChange={(e) => {
          if (field.kind !== 'number') return onChange(e.target.value);
          if (Number.isFinite(e.target.valueAsNumber)) onChange(e.target.valueAsNumber);
        }}
      />
    </Field>
  );
}
