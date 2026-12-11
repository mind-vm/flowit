/**
 * Plugin export (P40, FL-63, FL-64): Flow als Vektor-SVG oder PNG.
 *
 * - `toSVG(opts)` liefert ein `SVGSVGElement` (einbetten, weiterbearbeiten), `toSVGString(opts)` den Text dazu,
 *   `toPNG(opts)` ein PNG-`Blob`, `download(name, opts)` speichert eine Datei (`.svg` oder PNG).
 * - Echtes SVG ohne `foreignObject`: Edges mit ihren Pfaden, Nodes als Rechteck mit Titel, Blueprint-Nodes mit
 *   Kopf und Pins, Kommentar-Rahmen, Reroute, Handles; Node-Typen mit `exportSVG` zeichnen sich selbst.
 * - PNG rastert dieses SVG ueber `Image` + `canvas`; ohne `foreignObject` bleibt das Canvas sauber (kein Tainting).
 * - API am Plugin und (nach `install`) additiv am Flow: `flow.toSVG(...)` usw.
 *
 * Node-Typen: Der Kontext gibt die Registry nicht heraus; das Plugin kennt `options.nodeTypes` und alles, was nach
 * der Installation ueber `flow.registerNodeType` dazukommt. Blueprint, Reroute und Kommentar zeichnet es selbst.
 */

import { h } from '../../render/dom.ts';
import type { Flow, FlowContext, FlowPlugin, NodeType } from '../../types.ts';
import { checkCanvas } from './model.ts';
import { buildSVG, type ExportOptions } from './svg.ts';

export type { ExportOptions } from './svg.ts';
export type { ExportTheme } from './theme.ts';

export interface ExportApi {
  /** Vektor-SVG des Flows (ohne `foreignObject`); Groesse = Inhalt x `scale`. */
  toSVG(opts?: ExportOptions): SVGSVGElement;
  /** Wie `toSVG`, als Text (XML). */
  toSVGString(opts?: ExportOptions): string;
  /** PNG des SVG; Groesse = Inhalt x `scale` x `pixelRatio`. Wirft `RangeError` ueber der Canvas-Grenze. */
  toPNG(opts?: ExportOptions): Promise<Blob>;
  /** Speichert eine Datei; `.svg` am Namen waehlt SVG, sonst PNG. Default-Name `flow.png`. */
  download(name?: string, opts?: ExportOptions): Promise<void>;
}

export type FlowWithExport = Flow & ExportApi;

export interface ExportPlugin extends FlowPlugin, ExportApi {}

const SVG_TYPE = { type: 'image/svg+xml' };

/** Legt das Plugin an; `defaults` gelten fuer jeden Aufruf (einzelne Optionen ueberschreiben sie). */
export function exporter(defaults: ExportOptions = {}): ExportPlugin {
  let ctx: FlowContext | null = null;
  const types = new Map<string, NodeType<any>>();
  const toSVG = (o?: ExportOptions) => {
    if (!ctx) throw new Error('[flowit] export: nicht installiert');
    return buildSVG(ctx, types, { ...defaults, ...o });
  };
  const ser = (el: Element) => new XMLSerializer().serializeToString(el);
  const toSVGString = (o?: ExportOptions) => ser(toSVG(o));
  const toPNG = async (o: ExportOptions = {}): Promise<Blob> => {
    const { pixelRatio: k = 1, maxPixels = 64e6 } = { ...defaults, ...o };
    const el = toSVG(o);
    const size = (a: string) => Math.round(Number(el.getAttribute(a)) * k) || 1;
    const w = size('width');
    const ht = size('height');
    checkCanvas(w, ht, maxPixels);
    const url = URL.createObjectURL(new Blob([ser(el)], SVG_TYPE));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = h('canvas', { width: w, height: ht });
      canvas.getContext('2d')?.drawImage(img, 0, 0, w, ht);
      return await new Promise<Blob>((res, rej) =>
        canvas.toBlob(
          (b) => (b ? res(b) : rej(new Error('[flowit] export: kein PNG'))),
          'image/png',
        ),
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  const api: ExportApi = {
    toSVG,
    toSVGString,
    toPNG,
    async download(name = 'flow.png', o) {
      const blob = /\.svg$/i.test(name) ? new Blob([toSVGString(o)], SVG_TYPE) : await toPNG(o);
      const url = URL.createObjectURL(blob);
      h('a', { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  };
  return {
    name: 'export',
    ...api,
    install(flow, c) {
      ctx = c;
      for (const [k, t] of Object.entries(c.options.nodeTypes ?? {})) types.set(k, t);
      const register = flow.registerNodeType;
      flow.registerNodeType = (name, t) => {
        types.set(name, t);
        register(name, t);
      };
      Object.assign(flow, api);
      return () => {
        flow.registerNodeType = register;
        for (const k in api) delete (flow as unknown as Record<string, unknown>)[k];
        ctx = null;
      };
    },
  };
}
