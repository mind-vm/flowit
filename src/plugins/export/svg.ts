/**
 * Plugin export: baut das Vektor-SVG (FL-64) aus dem Store, nicht aus dem DOM. So kommen auch gecullte Nodes mit;
 * nie gemessene Handles werden geschaetzt (`model.ts`). Kein `foreignObject`, kein `innerHTML`: Elemente ueber
 * `render/dom.ts`, Texte als Textknoten. Farben und Masse liefert der Mess-Baum (`theme.ts`) als Inline-Attribute,
 * das SVG braucht also kein Stylesheet.
 *
 * Reihenfolge wie im Editor: Nodes mit `zIndex < 0` (Kommentar-Rahmen), Edges, Nodes, Edge-Labels.
 */

import { builtinEdgeTypes } from '../../registry.ts';
import { svg } from '../../render/dom.ts';
import { readEdge, readNode } from '../../store/store.ts';
import type {
  BlueprintNodeData,
  EdgeType,
  FlowContext,
  FlowNode,
  HandleDef,
  HandleInfo,
  PathResult,
  Rect,
  SvgAttrs,
  SvgExportApi,
} from '../../types.ts';
import {
  BP_ROW,
  bpHeader,
  estimate,
  fitText,
  grow,
  type HandlePoint,
  measured,
  topRounded,
  union,
  viewRect,
} from './model.ts';
import { createProbe, type ExportTheme, type Paint } from './theme.ts';

/** Optionen von `toSVG`, `toPNG` und `download`. */
export interface ExportOptions {
  /** Bereich: alle Nodes (Default), der sichtbare Ausschnitt oder die ausgewaehlten Nodes (leer: alle). */
  area?: 'all' | 'viewport' | 'selection';
  /** Rand um den Inhalt in Flow-Pixeln (nicht bei `viewport`). Default `20`. */
  padding?: number;
  /** Massstab: Ausgabegroesse = Inhalt x `scale`. Default `1`. */
  scale?: number;
  /** Hintergrundfarbe (CSS-Farbe, auch `var(--...)`); `false` = durchsichtig. Default: `--flowit-bg` des Themes. */
  background?: string | false;
  /** Farben aus dem aktuellen, dem hellen oder dem dunklen Theme. Default `'current'`. */
  theme?: ExportTheme;
  /** Status aus dem Plugin `status` mitzeichnen (Rand, Leiste, Punkt, Edge-Farbe). Default `false`. */
  includeStatus?: boolean;
  /** Nur PNG: zusaetzlicher Faktor fuer die Pixeldichte, z. B. `window.devicePixelRatio`. Default `1`. */
  pixelRatio?: number;
  /** Nur PNG: hoechstens so viele Pixel (Breite x Hoehe). Default `64_000_000`; je Seite hoechstens 16.384. */
  maxPixels?: number;
}

/** Berechnete Box-Styles eines Elements (Node, Label). */
interface Box {
  bg: Paint;
  bc: Paint;
  bw: number;
  r: number;
  fg: Paint;
  fs: number;
  ff: string;
  pl: number;
  pt: number;
  tw: string;
}

let seq = 0;

/** SVG-Farbattribut: `fill`/`stroke` plus Deckkraft; durchsichtig = `none`. */
const pa = (k: 'fill' | 'stroke', c: Paint | null): SvgAttrs =>
  !c || c[1] === 0 ? { [k]: 'none' } : { [k]: c[0], [`${k}-opacity`]: c[1] < 1 ? c[1] : null };

const num = (v: string): number => Number.parseFloat(v) || 0;
const r2 = (v: number): number => Math.round(v * 100) / 100;
/** Berechneter Style; laufende Transitions und Animationen (z. B. `stroke` an Edges) erst abbrechen, sonst kommt der alte Wert. */
const css = (el: Element) => {
  for (const a of el.getAnimations?.() ?? []) a.cancel();
  return getComputedStyle(el);
};

/** Baut das SVG. Node-Typen (`exportSVG`, `handles`, `className`) kommen aus `ctx.nodeType`. */
export function buildSVG(ctx: FlowContext, o: ExportOptions = {}): SVGSVGElement {
  const { store, culling, options } = ctx;
  const getStatus = (ctx.flow as { getStatus?: (id: string) => { status: string } }).getStatus;
  const vis = ctx.visibility;
  let ids = store.nodeIds.peek().filter((id) => !vis.isHidden(id, 'node'));
  let area: Rect | null = null;
  let edgeIds = store.edgeIds.peek().filter((id) => !vis.isHidden(id, 'edge'));
  if (o.area === 'viewport') {
    const el = ctx.layers.root;
    area = viewRect(store.viewport.peek(), el.clientWidth, el.clientHeight);
    const hit = new Set([...culling.nodes.query(area), ...culling.edges.query(area)]);
    ids = ids.filter((id) => hit.has(id));
    edgeIds = edgeIds.filter((id) => hit.has(id));
  } else {
    const sel = o.area === 'selection' ? store.selectedNodeIds.peek() : [];
    if (sel.length > 0) ids = [...sel];
    for (const id of ids) {
      const r = culling.nodeRect(id);
      if (r) area = union(area, r);
    }
    area = grow(area, o.padding ?? 20);
    const set = new Set(ids);
    edgeIds = edgeIds.filter((id) => {
      const e = store.edges.get(id);
      return !!e && set.has(e.source) && set.has(e.target);
    });
  }
  const p = createProbe(ctx.layers.root, o.theme ?? 'current');
  try {
    const P = p.paint;
    const read = (el: Element, t: Element = el): Box => {
      const s = css(el);
      const q = css(t);
      return {
        bg: P(s.backgroundColor),
        bc: P(s.borderTopColor),
        bw: num(s.borderTopWidth),
        r: num(s.borderTopLeftRadius),
        fg: P(s.color),
        fs: num(s.fontSize) || 14,
        ff: s.fontFamily,
        pl: num(s.paddingLeft),
        pt: num(s.paddingTop),
        tw: q.fontWeight,
      };
    };
    const font = (b: Box, w = b.tw, fs = b.fs) => `${w} ${fs}px ${b.ff}`;
    const clip = (s: string, max: number, f: string) => fitText(s, max, (x) => p.measure(x, f));
    const cache = new Map<string, any>();
    const memo = <T>(key: string, make: () => T): T => {
      if (!cache.has(key)) cache.set(key, make());
      return cache.get(key);
    };
    const N = p.node('');
    const box = (cls: string, attrs?: Record<string, string>, vars?: Record<string, string>) => {
      const n = p.node(cls, attrs, vars);
      return memo(`n${cls}${JSON.stringify([attrs, vars])}`, () => read(n, p.title)) as Box;
    };
    const text = (x: number, y: number, s: string, fs: number, fill: Paint | null, a?: SvgAttrs) =>
      svg('text', { x: r2(x), y: r2(y), 'font-size': fs, ...pa('fill', fill), ...a }, s);
    const rect = (x: number, y: number, w: number, h: number, rx: number, a: SvgAttrs) =>
      svg('rect', { x, y, width: w, height: h, rx: rx > 0 ? rx : null, ...a });
    const line = (c: Paint, w: number): SvgAttrs => ({ ...pa('stroke', c), 'stroke-width': w });
    /** Rechteck mit Rahmen wie im CSS (Rahmen innen). */
    const frame = (b: Box, w: number, h: number) =>
      rect(b.bw / 2, b.bw / 2, w - b.bw, h - b.bw, b.r - b.bw / 2, {
        ...pa('fill', b.bg),
        ...line(b.bc, b.bw),
      });

    // Nodes: Daten und Groesse aus dem Store; Handles gemessen, sonst geschaetzt (Culling).
    // Wie `registry.handlesOf`: unbekannte Typen verhalten sich wie `default`.
    const defsOf = (n: FlowNode): HandleDef[] => {
      const hs = (ctx.nodeType(n.type) ?? ctx.nodeType('default'))?.handles;
      return (typeof hs === 'function' ? hs(n) : hs) ?? [];
    };
    const info = (id: string) =>
      memo(`i${id}`, () => {
        const st = store.nodes.get(id);
        const r = culling.nodeRect(id);
        if (!st || !r) return undefined;
        const node = readNode(st);
        const w = r.width;
        let h = r.height;
        const m = st.handles.peek();
        let pts: HandlePoint[];
        if (m.length > 0) pts = measured(m);
        else {
          const defs = defsOf(node);
          const d = node.data as Partial<BlueprintNodeData>;
          if (node.type === 'bp-reroute')
            pts = estimate(defs, w, h).map((q) => ({ ...q, x: w / 2 }));
          else if (Array.isArray(d?.pins)) {
            // Kompakt (FL-96): ohne Kopf, nur Rand (1) und Innenabstand des Koerpers (8).
            const top =
              node.type === 'blueprint' && d.compact === true ? 9 : bpHeader(14, !!d.subtitle) + 8;
            const ins = defs.filter((q) => q.kind === 'target').length;
            const rows = Math.max(ins, defs.length - ins);
            if (!st.size.peek()) h = Math.max(h, top + rows * BP_ROW + 4);
            pts = estimate(defs, w, h, { top });
          } else pts = estimate(defs, w, h);
        }
        return { node, w, h, pts };
      }) as { node: FlowNode; w: number; h: number; pts: HandlePoint[] } | undefined;

    // Edges: Pfad aus dem Store, sonst mit dem Edge-Typ aus geschaetzten Handles.
    const pathOf = (id: string): PathResult | null => {
      const st = store.edges.get(id);
      const ready = st?.path.peek();
      if (!st || ready) return ready ?? null;
      const e = st.ends.peek();
      const end = (nid: string, hid: string, kind: string) => {
        const n = info(nid);
        const q = n?.pts.find((x) => x.id === hid && x.kind === kind);
        return n && q
          ? { x: n.node.position.x + q.x, y: n.node.position.y + q.y, s: q.side }
          : null;
      };
      const a = end(e.source, e.sourceHandle, 'source');
      const b = end(e.target, e.targetHandle, 'target');
      const name = st.props.peek().type ?? options.defaultEdgeType ?? 'bezier';
      // Auch per `flow.registerEdgeType` registrierte Typen (z. B. `orthogonal` aus `routing`).
      const t = ctx.edgeType(name) ?? (builtinEdgeTypes.bezier as EdgeType);
      return a && b
        ? t.path(
            {
              sourceX: a.x,
              sourceY: a.y,
              sourcePosition: a.s,
              targetX: b.x,
              targetY: b.y,
              targetPosition: b.s,
            },
            ctx.routing,
          )
        : null;
    };

    const connected = new Set<string>();
    for (const st of store.edges.values()) {
      const e = st.ends.peek();
      connected.add(`${e.source}\0${e.sourceHandle}`);
      connected.add(`${e.target}\0${e.targetHandle}`);
    }

    /** Handle-Style je Node-Klasse, Pin-Typ und Verbindungszustand (Handle-Decorators laufen am Mess-Element). */
    const hstyle = (cls: string, hi: HandleInfo, on: boolean) =>
      memo(`h${cls}|${hi.dataType}|${on}`, () => {
        p.node(cls);
        const el = p.handle;
        for (const a of [...el.attributes]) el.removeAttribute(a.name);
        el.className = `flowit-handle${on ? ' is-connected' : ''}`;
        for (const dec of ctx.handleDecorators) dec(hi, el);
        const c = css(el);
        const shape = el.dataset.shape;
        return {
          w: num(c.width),
          h: num(c.height),
          bg: P(c.backgroundColor),
          bc: P(c.borderTopColor),
          bw: num(c.borderTopWidth),
          shape,
          mix: p.color(
            el,
            `color-mix(in srgb, var(--flowit-pin-color, var(--flowit-edge-color)) ${shape === 'exec' ? (on ? 100 : 50) : 35}%, var(--flowit-handle-bg))`,
          ),
        };
      });
    const drawHandle = (q: HandlePoint, s: ReturnType<typeof hstyle>) => {
      const { x, y } = q;
      const i = s.w / 2 - s.bw / 2;
      const a = { ...pa('fill', s.bg), ...line(s.bc, s.bw) };
      if (s.shape === 'exec') {
        // Chevron wie `clip-path: polygon(0 0, 55% 0, 100% 50%, 55% 100%, 0 100%)`
        const k = s.w * 0.45;
        const v = s.h / 2;
        return svg('path', {
          d: `M${x - s.w / 2} ${y - v}h${s.w - k}l${k} ${v}l${-k} ${v}h${k - s.w}z`,
          ...pa('fill', s.mix),
        });
      }
      // Quadrat und Raute (gedreht, 0,85) wie im CSS, sonst Kreis.
      const dia = s.shape === 'diamond';
      const k = dia ? i * 0.85 : i;
      return s.shape === 'square' || dia
        ? rect(x - k, y - k, 2 * k, 2 * k, 2, {
            ...a,
            transform: dia ? `rotate(45 ${r2(x)} ${r2(y)})` : null,
          })
        : svg('circle', { cx: r2(x), cy: r2(y), r: i, ...a });
    };

    const scale = o.scale ?? 1;
    const root = svg('svg', {
      width: r2(area.width * scale),
      height: r2(area.height * scale),
      viewBox: [area.x, area.y, area.width, area.height].map(r2).join(' '),
      'font-family': box('').ff,
    });
    const defs = svg('defs');
    const back = svg('g');
    const edgesG = svg('g');
    const front = svg('g');
    const labels = svg('g');
    root.append(defs);
    if (o.background !== false)
      root.append(
        rect(area.x, area.y, area.width, area.height, 0, {
          ...pa('fill', p.color(p.root, o.background ?? 'var(--flowit-bg)')),
        }),
      );
    root.append(back, edgesG, front, labels);

    // Stabile Sortierung nach `zIndex`: gleiche Ebene behaelt die Reihenfolge des Stores.
    const z = (id: string) => store.nodes.get(id)?.zIndex.peek() ?? 0;
    for (const id of [...ids].sort((a, b) => z(a) - z(b))) {
      const c = info(id);
      if (!c) continue;
      const { node, w, h, pts } = c;
      const st = o.includeStatus ? getStatus?.(id) : undefined;
      const status = st && st.status !== 'idle' ? st.status : '';
      const sa: Record<string, string> = status ? { 'data-flowit-status': status } : {};
      const g = svg('g', {
        'data-node': id,
        transform: `translate(${node.position.x} ${node.position.y})`,
      });
      const type = ctx.nodeType(node.type);
      const cls = type?.className ?? '';
      const d = node.data as BlueprintNodeData & { label?: unknown; color?: string };
      let b = box(cls, sa);
      let handles = true;
      if (type?.exportSVG) {
        const n = N;
        const bb = b;
        g.append(
          type.exportSVG(node, {
            el: svg as SvgExportApi['el'],
            text: (x, y, s, a) => text(x, y, s, bb.fs, bb.fg, a),
            token(name) {
              const k = p.color(n, `var(${name})`);
              return k && k[1] === 1 ? k[0] : css(n).getPropertyValue(name).trim();
            },
            rect: { x: node.position.x, y: node.position.y, width: w, height: h },
          }),
        );
      } else if (node.type === 'comment') {
        handles = false;
        const col = /^[a-z]+$/.test(d.color ?? '') && d.color;
        if (col)
          b = box(cls, sa, {
            '--flowit-comment-c': `var(--tblr-${col}, var(--flowit-comment-${col}))`,
            '--flowit-comment-bg': `var(--tblr-${col}-lt, color-mix(in srgb, var(--flowit-comment-c) 14%, transparent))`,
          });
        g.append(
          frame(b, w, h),
          svg('path', {
            d: topRounded(b.bw, b.bw, w - 2 * b.bw, 32, b.r - 2), // Kopf: --flowit-comment-head (2rem)
            ...pa('fill', b.bc),
          }),
          text(
            b.bw + 12,
            b.bw + 16 + b.fs * 0.35,
            clip(d.title ?? '', w - 24, font(b, '500')),
            b.fs,
            ['#fff', 1],
            {
              'font-weight': 500,
            },
          ),
        );
      } else if (node.type === 'bp-reroute') {
        handles = false;
        const q = pts.find((x) => x.kind === 'source') ?? pts[0];
        const s = hstyle(cls, { ...q, nodeId: id } as HandleInfo, false);
        g.append(
          svg('circle', {
            cx: w / 2,
            cy: h / 2,
            r: w / 2 - 5,
            ...pa('fill', s.mix),
            ...line(s.bc, 2),
          }),
        );
      } else if (/\bflowit-bp\b/.test(cls)) {
        const ba = { 'data-color': d.color ?? 'secondary', ...sa };
        const compact = node.type === 'blueprint' && d.compact === true;
        b = box(compact ? `${cls} is-compact` : cls, ba);
        const n = N;
        const hc = p.color(n, 'var(--flowit-bp-c)');
        if (compact) {
          // Kompakt (FL-96): Rand in der Node-Farbe (CSS `is-compact`), kein Kopf, Titel gross und mittig zwischen den
          // Spalten wie im DOM: Spalte = Innenabstand 2 x 12 + Beschriftung (+ 8 + Feld an unverbundenen Eingaengen).
          const col = (kind: 'target' | 'source') => {
            let m = 0;
            for (const pin of defsOf(node).filter((q) => q.kind === kind)) {
              const f = kind === 'target' && d.fields?.find((x) => x.pin === pin.id);
              const fw =
                f && pin.dataType !== 'exec' && !connected.has(`${id}\0${pin.id}`)
                  ? f.kind === 'checkbox'
                    ? 24
                    : 104
                  : 0;
              const lw = pin.label ? p.measure(pin.label, font(b, '400')) : 0;
              m = Math.max(m, 24 + lw + (lw && fw ? 8 : 0) + fw);
            }
            return m;
          };
          const l = b.bw + col('target') + 4;
          const r = w - b.bw - col('source') - 4;
          const fs = b.fs * 1.5;
          g.append(
            frame(b, w, h),
            text(
              (l + r) / 2,
              h / 2 + fs * 0.35,
              clip(String(d.title ?? ''), r - l - 8, font(b, '600', fs)),
              fs,
              b.fg,
              { 'font-weight': 600, 'text-anchor': 'middle' },
            ),
          );
        } else {
          const pinY = Math.min(...pts.map((q) => q.y));
          const hb = Number.isFinite(pinY) ? pinY - 22 : bpHeader(b.fs, !!d.subtitle);
          const iw = w - 2 * b.bw;
          const ir = b.r - b.bw;
          const ty = b.bw + 11 + b.fs * 0.95;
          const head = topRounded(b.bw, b.bw, iw, hb - b.bw, ir);
          g.append(
            frame(b, w, h),
            // Kopf wie im CSS: Hintergrund `--flowit-bp-lt` ueber dem Node, darauf der 3-px-Rand oben (evenodd-Ring).
            svg('path', { d: head, ...pa('fill', p.color(n, 'var(--flowit-bp-lt)')) }),
            svg('path', {
              d: head + topRounded(b.bw, b.bw + 3, iw, hb - b.bw - 3, ir - 3),
              'fill-rule': 'evenodd',
              ...pa('fill', hc),
            }),
            rect(b.bw, hb - 1, iw, 1, 0, pa('fill', b.bc)),
            // Subflow-Nodes und ihre Ports (Plugin subflows) tragen `label` statt `title`; Port-Nodes nennen ihren Kopf
            // selbst (`exportTitle`, ein Pin: „Eingang“/„Ausgang“ wie im DOM).
            text(
              b.bw + 12,
              ty,
              clip(
                String((type as any)?.exportTitle?.(node) ?? d.title ?? d.label ?? ''),
                iw - 24,
                font(b, '600'),
              ),
              b.fs,
              hc,
              {
                'font-weight': 600,
              },
            ),
          );
        }
        // Beschriftung aus den Handle-Definitionen des Node-Typs (wie im DOM): Blueprint-Pins, Subflow-Pins und
        // Port-Nodes ohne `kind` in `data.pins` oder ganz ohne `data.pins`.
        for (const pin of defsOf(node)) {
          const q = pts.find((x) => x.id === pin.id && x.kind === pin.kind);
          const inp = pin.kind === 'target';
          if (q && pin.label)
            g.append(
              text(inp ? b.bw + 12 : w - b.bw - 12, q.y + b.fs * 0.35, pin.label, b.fs, b.fg, {
                'text-anchor': inp ? null : 'end',
              }),
            );
        }
      } else {
        const v = d?.label ?? d?.title;
        const t = clip(v === undefined || v === null ? '' : String(v), w - 2 * b.pl, font(b));
        g.append(
          frame(b, w, h),
          text(b.pl, b.pt + b.fs * 1.1, t, b.fs, b.fg, {
            'font-weight': b.tw,
          }),
        );
      }
      // Status: Rand ueber `data-flowit-status` am Mess-Element (in `b`), dazu der Punkt oben rechts.
      if (status)
        g.append(
          svg('circle', {
            cx: w - 18,
            cy: 0,
            r: 8,
            ...pa('fill', p.color(p.node(cls, sa), 'var(--flowit-status-c)')),
          }),
        );
      if (handles)
        for (const q of pts)
          g.append(
            drawHandle(
              q,
              hstyle(cls, { ...q, nodeId: id } as HandleInfo, connected.has(`${id}\0${q.id}`)),
            ),
          );
      (z(id) < 0 ? back : front).append(g);
    }

    const uid = `fx${++seq}m`;
    for (const id of edgeIds) {
      const pr = pathOf(id);
      const st = store.edges.get(id);
      if (!pr || !st) continue;
      const edge = readEdge(st);
      const cl: string[] = edge.animated ? ['is-animated'] : [];
      const vars: Record<string, string> = {};
      for (const dec of ctx.edgeDecorators) {
        const x = dec(edge);
        for (const c of x?.className?.split(/\s+/) ?? [])
          if (o.includeStatus || !c.startsWith('is-status-')) cl.push(c);
        Object.assign(vars, x?.style);
      }
      const cn = cl.join(' ');
      const es = memo(`e${cn}${JSON.stringify(vars)}`, () => {
        const l = p.label;
        p.edge.removeAttribute('style');
        l.removeAttribute('style');
        p.edge.setAttribute('class', `flowit-edge ${cn}`);
        l.className = `flowit-edge-label ${cn}`;
        for (const k in vars) {
          p.edge.style.setProperty(k, vars[k] as string);
          l.style.setProperty(k, vars[k] as string);
        }
        const s = css(p.path);
        return {
          stroke: P(s.stroke),
          sw: num(s.strokeWidth),
          dash: s.strokeDasharray,
          lb: read(l),
        };
      });
      const mk = edge.markerEnd;
      let mid: string | null = null;
      if (mk === 'arrow' || mk === 'arrow-closed') {
        const closed = mk === 'arrow-closed';
        mid = memo(`m${closed}${es.stroke}`, () => {
          const m = uid + defs.childElementCount;
          defs.append(
            svg(
              'marker',
              {
                id: m,
                viewBox: '0 0 10 10',
                refX: 9,
                refY: 5,
                markerWidth: 10,
                markerHeight: 10,
                markerUnits: 'userSpaceOnUse',
                orient: 'auto',
              },
              svg('path', {
                d: closed ? 'M1 1L9 5L1 9Z' : 'M1.5 1.5L8.5 5L1.5 8.5',
                ...line(es.stroke, 1.5),
                ...pa('fill', closed ? es.stroke : null),
              }),
            ),
          );
          return m;
        });
      }
      edgesG.append(
        svg('path', {
          'data-edge': id,
          d: pr.d,
          fill: 'none',
          ...line(es.stroke, es.sw),
          'stroke-dasharray': es.dash === 'none' ? null : es.dash,
          'marker-end': mid && `url(#${mid})`,
        }),
      );
      const own = ctx.edgeType(edge.type ?? options.defaultEdgeType ?? 'bezier')?.label?.exportSVG;
      if (own) {
        const lb = es.lb;
        const L = p.label;
        labels.append(
          svg(
            'g',
            { transform: `translate(${pr.labelX} ${pr.labelY})` },
            own(edge, {
              el: svg as SvgExportApi['el'],
              text: (x, y, s, a) => text(x, y, s, lb.fs, lb.fg, a),
              token(name) {
                const k = p.color(L, `var(${name})`);
                return k && k[1] === 1 ? k[0] : css(L).getPropertyValue(name).trim();
              },
              rect: { x: pr.labelX, y: pr.labelY, width: 0, height: 0 },
            }),
          ),
        );
      } else if (edge.label) {
        const lb = es.lb;
        const f = font(lb);
        const pad = 2 * (lb.pl + lb.bw);
        const t = clip(edge.label, 220 - pad, f);
        const lw = p.measure(t, f) + pad;
        const lh = lb.fs * 1.3 + 2 * (lb.pt + lb.bw);
        labels.append(
          rect(pr.labelX - lw / 2, pr.labelY - lh / 2, lw, lh, lb.r, {
            ...pa('fill', lb.bg),
            ...line(lb.bc, lb.bw),
          }),
          text(pr.labelX, pr.labelY + lb.fs * 0.35, t, lb.fs, lb.fg, { 'text-anchor': 'middle' }),
        );
      }
    }
    return root;
  } finally {
    p.dispose();
  }
}
