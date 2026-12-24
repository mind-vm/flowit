/**
 * Plugin `layout` (P33): Auto-Layout als ein ChangeSet (ein Undo-Schritt), optional animiert.
 *
 *   flow.use(layout({ direction: 'LR' }));
 *   await flow.layout({ direction: 'TB', animate: true, fitView: true });
 *   flow.layout({ selectionOnly: true });
 *   flow.use(layout({ direction: 'LR', frameFlow: 'TB' })); // Rahmen untereinander, darin links nach rechts
 *   flow.use(layout({ algorithms: networkLayout() }));      // Netzwerk-Verfahren (Plugin network-layout, FL-113)
 *   flow.layout({ algorithm: 'force' });                    // dann auch 'circular'
 *
 * Die Rechenarbeit steckt in `src/layout/layered.ts` (pur). Das Plugin liest Dokument und Messwerte, rechnet und
 * schreibt die Positionen (bei Kommentar-Rahmen auch die Groesse) in einem `node.update`-ChangeSet zurueck.
 * Animiert werden die Positionen ueber transiente ChangeSets (~250 ms); am Ende steht ein nicht-transientes Set
 * mit `prev` = Startzustand. Tastenkuerzel `Mod+Shift+L`. `prefers-reduced-motion` schaltet die Animation ab.
 * Controls (`showLayout`) und Kontextmenue nutzen `flow.layout`, wenn es existiert.
 */

import { translator } from '../../i18n.ts';
import { layoutInput } from '../../layout/document.ts';
import {
  type FlowLayoutOptions,
  type FlowLayoutResult,
  type LayoutAlgorithm,
  type LayoutAlgorithms,
  type LayoutDirection,
  type LayoutOptions,
  layoutGraph,
  type NetworkLayoutOptions,
} from '../../layout/layered.ts';
import { applyChanges } from '../../store/changes.ts';
import type {
  FitViewOptions,
  Flow,
  FlowChange,
  FlowContext,
  FlowNode,
  FlowPlugin,
} from '../../types.ts';

export type {
  FlowLayoutOptions,
  FlowLayoutResult,
  LayoutAlgorithm,
  LayoutAlgorithms,
  LayoutDirection,
  NetworkLayoutOptions,
};

/** Flow mit installiertem Plugin `layout` (wie `FlowWithStatus`, `FlowWithExport`): `flow.layout` ist gesetzt. */
export type FlowWithLayout = Flow & {
  layout(opts?: FlowLayoutOptions): Promise<FlowLayoutResult>;
};

const TEXTS = {
  en: { 'layout.done': 'Layout applied' },
  de: { 'layout.done': 'Angeordnet' },
};

export interface LayoutPluginOptions {
  /** Standard-Richtung (Default `'LR'`). */
  direction?: LayoutDirection;
  /**
   * Standard-Verfahren (FL-110): `'layered'` (Default) oder ein Name aus `algorithms`; `'force'`/`'circular'` brauchen
   * `algorithms: networkLayout()` (Plugin `network-layout`, FL-113).
   */
  algorithm?: LayoutAlgorithm;
  /** Weitere Verfahren nach Name (FL-113), z. B. `networkLayout()`. */
  algorithms?: LayoutAlgorithms;
  /** Standard-Optionen der Netzwerk-Verfahren (`edgeLength`, `gap`, `iterations`, `seed`). */
  network?: NetworkLayoutOptions;
  /**
   * Richtung der Wurzelebene, also der Kommentar-Rahmen und losen Nodes (FL-95), z. B. `'TB'`: Abschnitte untereinander,
   * darin der Ablauf in `direction`. Default: `direction`.
   */
  frameFlow?: LayoutDirection;
  /** Standard-Abstaende. */
  spacing?: FlowLayoutOptions['spacing'];
  /** Standard fuer `animate` (Default `false`). */
  animate?: boolean;
  /** Standard fuer `fitView` nach dem Layout (Default `false`). */
  fitView?: boolean | FitViewOptions;
  /** Dauer der Animation in ms (Default 250). */
  duration?: number;
  /** Tastenkuerzel (Default `'Mod+Shift+l'`), `false` schaltet es ab. */
  shortcut?: string | false;
  /**
   * `flow.layout()` aus Code auch im Nur-Lese-Modus (FL-94), etwa fuer eine Ansicht, deren Dokument ohne Positionen
   * kommt. Tastenkuerzel, Controls-Button und Kontextmenue bleiben gesperrt. Default `false`.
   */
  allowReadonly?: boolean;
}

export interface LayoutPlugin extends FlowPlugin {
  /** Ordnet an. Ohne Animation sind die Positionen gesetzt, wenn der Aufruf zurueckkehrt. */
  layout(opts?: FlowLayoutOptions): Promise<FlowLayoutResult>;
}

const EMPTY: FlowLayoutResult = { changed: 0, warnings: [] };
// Sonst verweigert das Layout still, und der Host erfaehrt nicht, warum nichts geschah (M5).
const READONLY: FlowLayoutResult = {
  changed: 0,
  warnings: [
    { code: 'readonly', id: '', message: 'flow is readonly; use layout({ allowReadonly: true })' },
  ],
};
const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Erzeugt das Layout-Plugin. */
export function layout(options: LayoutPluginOptions = {}): LayoutPlugin {
  let ctx: FlowContext | null = null;
  let t = translator(TEXTS);
  /** Beendet eine laufende Animation (mit `apply`: sofort mit dem Endzustand). */
  let stopAnimation: ((apply: boolean) => void) | null = null;

  const run = (o: FlowLayoutOptions = {}): Promise<FlowLayoutResult> => {
    const c = ctx;
    if (!c) return Promise.resolve(EMPTY);
    if (c.store.readonly.peek() && options.allowReadonly !== true)
      return Promise.resolve({ ...READONLY, warnings: READONLY.warnings.map((w) => ({ ...w })) });
    stopAnimation?.(true);
    const { store } = c;
    const nodes = c.flow.getNodes();
    const input = layoutInput(nodes, c.flow.getEdges(), {
      sizeOf: (n: FlowNode) => {
        const r = c.culling.nodeRect(n.id);
        return r ? { width: r.width, height: r.height } : undefined;
      },
      anchorOf: (n: FlowNode) => {
        const hs = store.nodes.get(n.id)?.handles.peek() ?? [];
        const h = hs.find((x) => x.dataType === 'exec');
        return h ? h.y + h.height / 2 : undefined;
      },
    });

    if (o.selectionOnly) {
      const sel = new Set(store.selectedNodeIds.peek());
      if (sel.size === 0) return Promise.resolve(EMPTY);
      // Ein gewaehlter Rahmen nimmt seinen Inhalt mit.
      for (let grew = true; grew; ) {
        grew = false;
        for (const n of input.nodes) {
          if (n.group && sel.has(n.group) && !sel.has(n.id)) {
            sel.add(n.id);
            grew = true;
          }
        }
      }
      for (const n of input.nodes) if (!sel.has(n.id)) n.layout = { ...n.layout, fixed: true };
    }

    const spacing: LayoutOptions = { ...options.spacing, ...o.spacing };
    const res = layoutGraph(input.nodes, input.edges, {
      ...spacing,
      direction: o.direction ?? options.direction ?? 'LR',
      frameFlow: o.frameFlow ?? options.frameFlow,
      algorithm: o.algorithm ?? options.algorithm ?? 'layered',
      algorithms: { ...options.algorithms, ...o.algorithms },
      network: { ...options.network, ...o.network },
    });

    // Start- und Zielzustand je Node, nur was sich aendert.
    interface Move {
      id: string;
      from: { x: number; y: number };
      to: { x: number; y: number };
      fromSize?: { width: number; height: number };
      toSize?: { width: number; height: number };
    }
    const moves: Move[] = [];
    for (const [id, to] of res.positions) {
      const s = store.nodes.get(id);
      if (!s) continue;
      const from = s.position.peek();
      const toSize = res.sizes.get(id);
      const fromSize = s.size.peek() ?? undefined;
      const sizeChanged =
        !!toSize && (fromSize?.width !== toSize.width || fromSize?.height !== toSize.height);
      if (from.x === to.x && from.y === to.y && !sizeChanged) continue;
      moves.push({
        id,
        from: { ...from },
        to,
        ...(fromSize ? { fromSize } : {}),
        ...(toSize ? { toSize } : {}),
      });
    }
    const result: FlowLayoutResult = { changed: moves.length, warnings: res.warnings };
    const after = () => {
      const fv = o.fitView ?? options.fitView;
      if (fv) c.flow.fitView(fv === true ? undefined : fv);
      if (moves.length > 0) c.announce(t('layout.done'));
    };
    if (moves.length === 0) return Promise.resolve(result);

    const change = (m: Move, p: number): FlowChange => {
      const at = (a: number, b: number) => Math.round(a + (b - a) * p);
      const patch: Record<string, unknown> = {
        position: { x: at(m.from.x, m.to.x), y: at(m.from.y, m.to.y) },
      };
      if (m.toSize) {
        const f = m.fromSize ?? m.toSize;
        patch.width = at(f.width, m.toSize.width);
        patch.height = at(f.height, m.toSize.height);
      }
      return { type: 'node.update', id: m.id, patch, prev: {} } as FlowChange;
    };
    const finalSet = (): FlowChange[] =>
      moves.map((m) => {
        const c2 = change(m, 1) as Extract<FlowChange, { type: 'node.update' }>;
        const prev: Record<string, unknown> = { position: m.from };
        if (m.toSize) {
          prev.width = m.fromSize?.width;
          prev.height = m.fromSize?.height;
        }
        return { ...c2, prev };
      });
    const commit = () =>
      applyChanges(store, finalSet(), {
        origin: 'api',
        transient: false,
        filterChanges: c.options.filterChanges,
        emit: (set) => c.emit('changes', set),
      });

    const reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = options.duration ?? 250;
    if (!(o.animate ?? options.animate) || reduced || duration <= 0) {
      commit();
      after();
      return Promise.resolve(result);
    }

    return new Promise<FlowLayoutResult>((resolve) => {
      const t0 = performance.now();
      let raf = 0;
      const restore = () =>
        applyChanges(
          store,
          moves.map((m) => ({
            type: 'node.update' as const,
            id: m.id,
            patch: {
              position: m.from,
              ...(m.toSize ? { width: m.fromSize?.width, height: m.fromSize?.height } : {}),
            },
            prev: {},
          })),
          { origin: 'api', transient: true },
        );
      const end = (apply: boolean) => {
        cancelAnimationFrame(raf);
        stopAnimation = null;
        if (apply) {
          restore();
          commit();
          after();
        }
        resolve(result);
      };
      stopAnimation = end;
      const frame = (now: number) => {
        const p = Math.min(1, (now - t0) / duration);
        if (p >= 1) {
          end(true);
          return;
        }
        applyChanges(
          store,
          moves.map((m) => change(m, ease(p))),
          { origin: 'api', transient: true },
        );
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    });
  };

  const api: LayoutPlugin = {
    name: 'layout',
    layout: run,
    install(flow, c) {
      ctx = c;
      t = translator(TEXTS, { locale: c.locale, messages: c.options.messages });
      flow.layout = run;
      const offKey =
        options.shortcut === false
          ? () => {}
          : c.keymap.register(options.shortcut ?? 'Mod+Shift+l', () => {
              if (c.store.readonly.peek()) return false;
              void run();
              return true;
            });
      return () => {
        stopAnimation?.(false);
        offKey();
        if (flow.layout === run) delete flow.layout;
        ctx = null;
      };
    },
  };
  return api;
}
