/**
 * Plugin node-toolbar (P13): Overlay ueber (oder neben) selektierten Nodes im `ui`-Layer.
 *
 * Position aus Viewport, Node-Position und -Groesse (Signals, kein DOM-Lesen); die Toolbar folgt daher
 * Pan, Zoom und Drag ohne eigenen Listener. Inhalt kommt aus `render(el, node, ctx)`.
 */

import { effect, untracked } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { h, svg } from '../../render/dom.ts';
import type { FlowContext, FlowNode, FlowPlugin, Side } from '../../types.ts';

const TEXTS = {
  en: { 'toolbar.label': 'Node actions' },
  de: { 'toolbar.label': 'Node-Aktionen' },
};

export interface NodeToolbarOptions {
  /** Fuellt das Toolbar-Element. Darf eine Cleanup-Funktion zurueckgeben (laeuft beim Ausblenden). */
  // biome-ignore lint/suspicious/noConfusingVoidType: render darf ohne Rueckgabe enden.
  render(el: HTMLElement, node: Readonly<FlowNode>, ctx: FlowContext): void | (() => void);
  /** Seite des Nodes. Default `top`. */
  position?: Side;
  /** Ausrichtung entlang der Seite. Default `center`. */
  align?: 'start' | 'center' | 'end';
  /** Abstand zum Node in Screen-Pixeln. Default 8. */
  offset?: number;
  /**
   * `single` (Default): nur bei genau einem selektierten Node; `selected`: an jedem selektierten Node;
   * `always`: an allen Nodes.
   */
  visible?: 'single' | 'selected' | 'always';
  /** Pro Node abschaltbar. */
  filter?: (node: FlowNode) => boolean;
  /** `aria-label` der Toolbar. Default `Node actions` (de: `Node-Aktionen`). */
  label?: string;
}

const ALIGN = { start: 0, center: 0.5, end: 1 } as const;

export function nodeToolbar(options: NodeToolbarOptions): FlowPlugin {
  return {
    name: 'node-toolbar',
    install(_flow, ctx) {
      return mount(ctx, options);
    },
  };
}

function mount(ctx: FlowContext, options: NodeToolbarOptions): () => void {
  const { store, layers } = ctx;
  const side = options.position ?? 'top';
  const a = ALIGN[options.align ?? 'center'];
  const gap = options.offset ?? 8;
  const t = translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages });
  const bars = new Map<string, { el: HTMLElement; stop: () => void; cleanup?: () => void }>();

  const create = (id: string) => {
    const state = store.nodes.get(id);
    const node = ctx.flow.getNode(id);
    if (!state || !node) return;
    const el = h('div', {
      class: `flowit-node-toolbar is-${side}`,
      role: 'toolbar',
      'aria-label': options.label ?? t('toolbar.label'),
      'data-node-id': id,
    });
    const cleanup = options.render(el, node, ctx) || undefined;
    const stop = effect(() => {
      const vp = store.viewport.value;
      const p = state.position.value;
      const s = state.size.value;
      if (!s) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      const z = vp.zoom;
      const left = p.x * z + vp.x;
      const top = p.y * z + vp.y;
      const w = s.width * z;
      const hh = s.height * z;
      let x: number;
      let y: number;
      let tx: string;
      let ty: string;
      if (side === 'top' || side === 'bottom') {
        x = left + w * a;
        y = side === 'top' ? top - gap : top + hh + gap;
        tx = `${-a * 100}%`;
        ty = side === 'top' ? '-100%' : '0';
      } else {
        x = side === 'left' ? left - gap : left + w + gap;
        y = top + hh * a;
        tx = side === 'left' ? '-100%' : '0';
        ty = `${-a * 100}%`;
      }
      el.style.transform = `translate(${x}px, ${y}px) translate(${tx}, ${ty})`;
    });
    layers.ui.append(el);
    bars.set(id, { el, stop, cleanup });
  };

  const drop = (id: string) => {
    const b = bars.get(id);
    if (!b) return;
    b.stop();
    try {
      b.cleanup?.();
    } catch (err) {
      console.error('[flowit] Fehler in nodeToolbar-Cleanup', err);
    }
    b.el.remove();
    bars.delete(id);
  };

  const stopSync = effect(() => {
    const ids = store.nodeIds.value;
    const selected = store.selectedNodeIds.value;
    untracked(() => {
      const mode = options.visible ?? 'single';
      const src =
        mode === 'always' ? ids : mode === 'single' && selected.length !== 1 ? [] : selected;
      const want = new Set<string>();
      for (const id of src) {
        const node = ctx.flow.getNode(id);
        if (node && (options.filter?.(node) ?? true)) want.add(id);
      }
      for (const id of [...bars.keys()]) if (!want.has(id)) drop(id);
      for (const id of want) if (!bars.has(id)) create(id);
    });
  });

  return () => {
    stopSync();
    for (const id of [...bars.keys()]) drop(id);
  };
}

// ---------------------------------------------------------------------------
// Hilfen fuer den Inhalt: Tabler-artige Buttons mit Inline-SVG-Icons (per DOM, kein innerHTML)
// ---------------------------------------------------------------------------

/** Pfade im Stil von Tabler Icons (24x24, Strich 2). */
const ICONS = {
  trash: [
    'M4 7l16 0',
    'M10 11l0 6',
    'M14 11l0 6',
    'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12',
    'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3',
  ],
  copy: [
    'M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z',
    'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1',
  ],
  pencil: ['M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4', 'M13.5 6.5l4 4'],
} as const;

export type ToolbarIcon = keyof typeof ICONS;

export interface ToolbarButtonOptions {
  /** Zugaenglicher Name und Tooltip. */
  label: string;
  /** Eingebautes Icon oder eigenes SVG-Element. */
  icon: ToolbarIcon | SVGElement;
  onClick(e: MouseEvent): void;
  /** Rote Hover-Farbe (z. B. Loeschen). */
  danger?: boolean;
}

/** Icon-Button der Toolbar (`.flowit-tb-btn`, Tabler-`btn-icon`-Optik). */
export function toolbarButton(o: ToolbarButtonOptions): HTMLButtonElement {
  const icon =
    typeof o.icon === 'string'
      ? svg(
          'svg',
          {
            viewBox: '0 0 24 24',
            width: 18,
            height: 18,
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': 2,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true',
          },
          ...ICONS[o.icon].map((d) => svg('path', { d })),
        )
      : o.icon;
  const btn = h(
    'button',
    {
      type: 'button',
      class: `flowit-tb-btn${o.danger ? ' is-danger' : ''}`,
      title: o.label,
      'aria-label': o.label,
    },
    icon,
  );
  btn.addEventListener('click', (e) => o.onClick(e));
  return btn;
}
