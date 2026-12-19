import {
  blueprint,
  boxSelect,
  type ChangeSet,
  clipboard,
  comment,
  contextMenu,
  controls,
  type Flow,
  type FlowNode,
  type FlowPlugin,
  type HistoryPlugin,
  helperLines,
  history,
  lod,
  minimap,
  type NodeType,
  nodeResizer,
  nodeToolbar,
  type RunMessage,
  type RunnerPlugin,
  runner,
  status,
  toolbarButton,
} from '@mind-vm/flowit';
import type { GetCatalogResponse } from '@/gen/flowit/v1/flowit_pb';
import { connectRunTransport } from '@/lib/runs';
import { blueprintKit, type PaletteItem, standardNodeTypes, standardPalette } from './kinds';

export type Mode = 'standard' | 'blueprint';

/** Protokoll des letzten Laufs fuer das Lauf-Panel (externer Store fuer useSyncExternalStore). */
export class RunLog {
  private items: RunMessage[] = [];
  private listeners = new Set<() => void>();
  push(m: RunMessage) {
    this.items = [...this.items.slice(-299), m];
    this.emit();
  }
  clear() {
    this.items = [];
    this.emit();
  }
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getSnapshot = () => this.items;
  private emit() {
    for (const l of this.listeners) l();
  }
}

let counter = 0;
export const newId = (type: string) =>
  `${type}-${Date.now().toString(36)}${(counter++).toString(36)}`;

const duplicate = (flow: Flow, n: FlowNode) =>
  flow.addNodes({
    ...structuredClone(n),
    id: newId(n.type),
    position: { x: n.position.x + 30, y: n.position.y + 30 },
    selected: false,
  });

/** Alles, was ein Editor fuer einen Modus braucht; einmal je Aufbau erzeugt (Plugins sind Instanzen). */
export interface EditorKit {
  mode: Mode;
  palette: PaletteItem[];
  nodeTypes: Record<string, NodeType<any>>;
  plugins: FlowPlugin[];
  history: HistoryPlugin;
  runner: RunnerPlugin | null;
  log: RunLog;
}

export function createKit(mode: Mode, catalog: GetCatalogResponse): EditorKit {
  const hist = history();
  const log = new RunLog();
  const bp = mode === 'blueprint' ? blueprintKit(catalog) : null;
  const run = bp
    ? runner({
        transport: connectRunTransport,
        lockWhileRunning: true,
        outputBadge: true,
        onMessage: (m) => log.push(m),
      })
    : null;
  const plugins: FlowPlugin[] = [
    ...(bp ? [blueprint({ pinTypes: bp.pinTypes, palette: bp.templates }), status()] : []),
    ...(run ? [run] : []),
    controls({ position: 'bottom-left' }),
    minimap({ position: 'bottom-right', width: 160, height: 110 }),
    boxSelect(),
    helperLines(),
    nodeResizer({ minWidth: 100, minHeight: 36 }),
    clipboard(),
    comment(),
    // Detailstufen erst bei kleinem Zoom: Die Seitenleisten lassen der Flaeche weniger Breite als in den Demos.
    lod({ simple: 0.4, far: 0.2 }),
    hist,
    nodeToolbar({
      render(el, node, ctx) {
        el.append(
          toolbarButton({
            label: 'Duplizieren',
            icon: 'copy',
            onClick: () => duplicate(ctx.flow, node),
          }),
          toolbarButton({
            label: 'Löschen',
            icon: 'trash',
            danger: true,
            onClick: () => ctx.flow.removeNodes([node.id]),
          }),
        );
      },
    }),
    contextMenu({
      items: ({ target, id, flow }) => {
        if (target === 'node' && id) {
          return [
            {
              label: 'Duplizieren',
              icon: 'duplicate',
              onSelect: () => {
                const n = flow.getNode(id);
                if (n) duplicate(flow, n);
              },
            },
            {
              label: 'Löschen',
              icon: 'trash',
              danger: true,
              separatorBefore: true,
              onSelect: () => flow.removeNodes([id]),
            },
          ];
        }
        if (target === 'edge' && id)
          return [
            {
              label: 'Verbindung löschen',
              icon: 'trash',
              danger: true,
              onSelect: () => flow.removeEdges([id]),
            },
          ];
        return undefined;
      },
    }),
  ];
  return {
    mode,
    palette: bp ? bp.palette : standardPalette,
    nodeTypes: bp ? {} : standardNodeTypes,
    plugins,
    history: hist,
    runner: run,
    log,
  };
}

/**
 * Aenderungen, die gespeichert werden: alle nicht transienten Sets (Drag-Frames kommen am Ende als ein Set). Auswahl
 * ist kein Change (eigenes Event `selectionchange`), Laufstatus auch nicht (Plugin `status`).
 */
export const persists = (cs: ChangeSet): boolean => !cs.transient && cs.changes.length > 0;
