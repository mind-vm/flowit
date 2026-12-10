/**
 * Plugin `controls` (P11): Zoom +/-, Fit View und Lock (= `readonly`) als Tabler-artige Button-Gruppe in `ctx.layers.ui`.
 * Alles Zustandsbehaftete laeuft ueber Store-Signale; Icons sind per DOM-API gebaute Inline-SVGs.
 */

import { effect } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import type { FlowLayoutOptions } from '../../layout/layered.ts';
import { h, setClass, svg } from '../../render/dom.ts';
import type { FitViewOptions, FlowPlugin } from '../../types.ts';

const TEXTS = {
  en: {
    'controls.group': 'View',
    'controls.zoomIn': 'Zoom in',
    'controls.zoomOut': 'Zoom out',
    'controls.fitView': 'Fit view',
    'controls.lock': 'Lock editing',
    'controls.unlock': 'Unlock editing',
    'controls.layout': 'Arrange',
  },
  de: {
    'controls.group': 'Ansicht',
    'controls.zoomIn': 'Vergrößern',
    'controls.zoomOut': 'Verkleinern',
    'controls.fitView': 'Alles einpassen',
    'controls.lock': 'Bearbeiten sperren',
    'controls.unlock': 'Bearbeiten freigeben',
    'controls.layout': 'Anordnen',
  },
};

export type CornerPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface ControlsOptions {
  /** Ecke im Editor. Default `'bottom-left'`. */
  position?: CornerPosition;
  /** Zoom-Buttons (+/-). Default `true`. */
  showZoom?: boolean;
  /** Fit-View-Button. Default `true`. */
  showFitView?: boolean;
  /** Lock-Button (schaltet `readonly`). Default `true`. */
  showLock?: boolean;
  /** `'horizontal'` stellt die Buttons nebeneinander. Default `'vertical'`. */
  orientation?: 'vertical' | 'horizontal';
  /**
   * Button "Anordnen" (Auto-Layout, braucht das Plugin `layout`; ohne es tut er nichts). Default `false`.
   * Die Optionen gehen an `flow.layout`.
   */
  showLayout?: boolean | FlowLayoutOptions;
  /** Optionen fuer den Fit-View-Button. */
  fitViewOptions?: FitViewOptions;
  /** Beschriftungen (aria-label/title). */
  labels?: Partial<Record<'zoomIn' | 'zoomOut' | 'fitView' | 'lock' | 'unlock' | 'layout', string>>;
}

/** Tabler-Icons-artige Pfade (24x24, Strich 2). */
const ICONS = {
  plus: ['M12 5l0 14', 'M5 12l14 0'],
  minus: ['M5 12l14 0'],
  fit: [
    'M4 8v-2a2 2 0 0 1 2 -2h2',
    'M4 16v2a2 2 0 0 0 2 2h2',
    'M16 4h2a2 2 0 0 1 2 2v2',
    'M16 20h2a2 2 0 0 0 2 -2v-2',
  ],
  // Tabler "hierarchy-2"
  layout: ['M10 3h4v4h-4z', 'M3 17h4v4h-4z', 'M17 17h4v4h-4z', 'M7 17l5 -4l5 4', 'M12 7l0 6'],
  lock: ['M8 11v-4a4 4 0 1 1 8 0v4'],
  unlock: ['M8 11v-5a4 4 0 0 1 8 0'],
} as const;

function icon(kind: keyof typeof ICONS): SVGSVGElement {
  const s = svg('svg', {
    class: 'flowit-icon',
    viewBox: '0 0 24 24',
    width: 20,
    height: 20,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  if (kind === 'lock' || kind === 'unlock') {
    s.append(svg('rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }));
    s.append(svg('circle', { cx: 12, cy: 16, r: 1 }));
  }
  for (const d of ICONS[kind]) s.append(svg('path', { d }));
  return s;
}

function button(kind: string, label: string, ic: SVGSVGElement): HTMLButtonElement {
  return h(
    'button',
    {
      type: 'button',
      class: `flowit-controls-btn is-${kind} nodrag nopan`,
      'aria-label': label,
      title: label,
    },
    ic,
  );
}

/** Legt die Controls an. Verwendung: `flow.use(controls({ position: 'bottom-left' }))`. */
export function controls(options: ControlsOptions = {}): FlowPlugin {
  return {
    name: 'controls',
    install(flow, ctx) {
      const o = options;
      const t = translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages });
      const L = o.labels ?? {};
      const box = h('div', {
        class: `flowit-controls is-${o.position ?? 'bottom-left'} is-${o.orientation ?? 'vertical'}`,
        role: 'group',
        'aria-label': t('controls.group'),
      });
      const stops: (() => void)[] = [];
      const { viewport, readonly } = ctx.store;

      if (o.showZoom !== false) {
        const zin = button('zoom-in', L.zoomIn ?? t('controls.zoomIn'), icon('plus'));
        const zout = button('zoom-out', L.zoomOut ?? t('controls.zoomOut'), icon('minus'));
        zin.addEventListener('click', () => flow.zoomIn());
        zout.addEventListener('click', () => flow.zoomOut());
        box.append(zin, zout);
        stops.push(
          effect(() => {
            const z = viewport.value.zoom;
            zin.disabled = z >= (ctx.options.maxZoom ?? 4) - 1e-6;
            zout.disabled = z <= (ctx.options.minZoom ?? 0.1) + 1e-6;
          }),
        );
      }
      if (o.showFitView !== false) {
        const fit = button('fit-view', L.fitView ?? t('controls.fitView'), icon('fit'));
        fit.addEventListener('click', () => flow.fitView(o.fitViewOptions));
        box.append(fit);
      }
      if (o.showLayout) {
        const label = L.layout ?? t('controls.layout');
        const arr = button('layout', label, icon('layout'));
        arr.addEventListener('click', () => {
          void flow.layout?.(typeof o.showLayout === 'object' ? o.showLayout : undefined);
        });
        box.append(arr);
        stops.push(
          effect(() => {
            arr.disabled = readonly.value;
          }),
        );
      }
      if (o.showLock !== false) {
        const lock = button('lock', L.lock ?? t('controls.lock'), icon('unlock'));
        lock.addEventListener('click', () => flow.setReadonly(!readonly.peek()));
        box.append(lock);
        stops.push(
          effect(() => {
            const on = readonly.value;
            const label = on ? (L.unlock ?? t('controls.unlock')) : (L.lock ?? t('controls.lock'));
            lock.setAttribute('aria-pressed', String(on));
            lock.setAttribute('aria-label', label);
            lock.title = label;
            setClass(lock, 'is-active', on);
            lock.replaceChildren(icon(on ? 'lock' : 'unlock'));
          }),
        );
      }

      ctx.layers.ui.append(box);
      return () => {
        for (const s of stops) s();
        box.remove();
      };
    },
  };
}
