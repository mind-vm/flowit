/**
 * Plugin export: Token-Aufloesung ueber ein verstecktes Mess-Element (FL-64).
 *
 * Neben dem Editor entsteht fuer die Dauer des Exports ein unsichtbarer Baum `.flowit > .flowit-node > ...` mit
 * denselben Klassen wie im Editor; `getComputedStyle` liefert dann Farben, Rahmen und Schrift so, wie sie im
 * gewaehlten Theme aussehen. `theme: 'light' | 'dark'` setzt `data-bs-theme` nur am Mess-Element; `.flowit` und
 * `.flowit-viewport` des Editors bleiben unberuehrt (docs/performance.md).
 */

import { h, svg } from '../../render/dom.ts';
import { hex } from './model.ts';

export type ExportTheme = 'current' | 'light' | 'dark';

/** Farbe fuer SVG: Hex-Wert und Deckkraft (0 = keine Farbe). */
export type Paint = [color: string, alpha: number];

export interface Probe {
  /** `.flowit` des Mess-Baums. */
  root: HTMLElement;
  /** Node-Element mit Klassen, Attributen und Inline-Variablen (nur bei Aenderung neu gesetzt). */
  node(cls: string, attrs?: Record<string, string>, vars?: Record<string, string>): HTMLElement;
  /** `.flowit-node-title` und `.flowit-handle` im Node. */
  title: HTMLElement;
  handle: HTMLElement;
  /** Edge-Gruppe, sichtbarer Pfad, Label. */
  edge: SVGGElement;
  path: SVGPathElement;
  label: HTMLElement;
  /** Farbe eines CSS-Ausdrucks im Geltungsbereich `scope` (z. B. `var(--flowit-bp-c)`); `null`, wenn keine Farbe. */
  color(scope: Element, expr: string): Paint | null;
  /** Berechnete Farbe (`rgb()`, `color(srgb ...)`, ...) als Hex und Deckkraft. */
  paint(c: string): Paint;
  /** Textbreite in px fuer eine CSS-`font`-Angabe. */
  measure(text: string, font: string): number;
  dispose(): void;
}

const SENTINEL = 'rgb(1, 2, 3)';

/** Legt den Mess-Baum neben `root` an (gleiche Vorfahren, also gleiche Seiten-Styles). */
export function createProbe(root: HTMLElement, theme: ExportTheme): Probe {
  const cur = theme === 'current';
  const wrap = h('div', { 'data-bs-theme': cur ? null : theme });
  wrap.style.cssText = 'position:fixed;visibility:hidden;width:0;overflow:hidden';
  const flowit = h('div', {
    class: 'flowit',
    'data-bs-theme': cur ? root.getAttribute('data-bs-theme') : theme,
  });
  // Tabler rechnet mit `light-dark()`: `color-scheme` muss am Mess-Element selbst stehen.
  if (!cur) flowit.style.colorScheme = theme;
  const title = h('div', { class: 'flowit-node-title' });
  const handle = h('div');
  const node = h('div', undefined, title, handle);
  const path = svg('path', { class: 'flowit-edge-path' });
  const edge = svg('g', undefined, path);
  const label = h('div');
  // Farbtest: ungueltige Ausdruecke erben die Sentinel-Farbe von `sent`.
  const sample = h('div');
  const sent = h('div', undefined, sample);
  sent.style.color = SENTINEL;
  flowit.append(node, svg('svg', undefined, edge), label);
  wrap.append(flowit);
  (root.parentElement ?? document.body).append(wrap);

  const g = h('canvas', { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const paints = new Map<string, Paint>();
  const widths = new Map<string, number>();
  let nodeKey = '';

  const paint = (c: string): Paint => {
    let p = paints.get(c);
    if (!p) {
      p = [c, 1];
      if (g) {
        g.clearRect(0, 0, 1, 1);
        g.fillStyle = '#000';
        g.fillStyle = c;
        g.fillRect(0, 0, 1, 1);
        const [r = 0, gr = 0, b = 0, a = 255] = g.getImageData(0, 0, 1, 1).data;
        p = [hex(r, gr, b), Math.round((a / 255) * 1000) / 1000];
      }
      paints.set(c, p);
    }
    return p;
  };

  return {
    root: flowit,
    title,
    handle,
    edge,
    path,
    label,
    node(c, attrs = {}, vars = {}) {
      const key = c + JSON.stringify([attrs, vars]);
      if (key !== nodeKey) {
        nodeKey = key;
        for (const a of [...node.attributes]) node.removeAttribute(a.name);
        node.className = `flowit-node ${c}`;
        for (const k in attrs) node.setAttribute(k, attrs[k] as string);
        for (const k in vars) node.style.setProperty(k, vars[k] as string);
      }
      return node;
    },
    color(scope, expr) {
      scope.append(sent);
      sample.style.color = '';
      sample.style.color = expr;
      const c = getComputedStyle(sample).color;
      sent.remove();
      return c === SENTINEL || !c ? null : paint(c);
    },
    paint,
    measure(text, font) {
      const key = font + text;
      let w = widths.get(key);
      if (w === undefined) {
        if (g) g.font = font;
        w = g?.measureText(text).width ?? text.length * 8;
        widths.set(key, w);
      }
      return w;
    },
    dispose: () => wrap.remove(),
  };
}
