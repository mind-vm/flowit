/**
 * Reconnect (P39, FL-62): ein Ende einer bestehenden Edge auf ein anderes Handle umhaengen.
 *
 * - Griffe zeichnet `render/overlay.ts` an beiden Enden der (einzigen) ausgewaehlten Edge (bei kurzen Edges mit
 *   kleineren Trefferkreisen, bei ueberlappenden gewinnt der naehere Griff); Ziehen an einem Griff
 *   ist eine Pane-Geste (Overlay liegt ueber der Flaeche), Treffer wie beim Verbinden (`findTarget`, Fangradius
 *   ueber den Spatial Index), Vorschau ueber `store.connection` (das feste Ende ist `from`).
 * - Loslassen auf gueltigem Handle: EIN ChangeSet (`edge.remove` der per `replaceOnMax` ersetzten Edges, dann
 *   `edge.update` mit den Endpunkten). Ungueltig: `connectreject`, die Edge bleibt. Im Leeren: `reconnectToEmpty`.
 * - Tastatur: eine ausgewaehlte Edge, `R` greift das Ziel-Ende, `Shift+R` das Quell-Ende; Pfeile/Tab waehlen
 *   gueltige Kandidaten (nach Abstand), Enter bestaetigt, Escape bricht ab. Ansagen ueber die Live-Region.
 *
 * Installiert wird das Modul von `connect.ts` (Keymap-Reihenfolge nach `keyboard`, flow.ts bleibt unveraendert).
 */

import { defaultNodeLabel } from '../a11y/live.ts';
import { setClass } from '../render/dom.ts';
import { endsOf, readNode } from '../store/store.ts';
import type {
  Connection,
  FlowContext,
  FlowEdge,
  FlowEventMap,
  HandleRef,
  Interaction,
  Side,
  Store,
  XY,
} from '../types.ts';
import { type ConnectionResult, createDraft, findTarget, START_SLOP, toFlowAt } from './connect.ts';
import { deleteSelection } from './keyboard.ts';

export type ReconnectEnd = 'source' | 'target';
export type ReconnectResult = FlowEventMap['reconnectend']['result'];

/** Ende, das stehen bleibt, wenn `end` gezogen wird (mit dem anderen `end` also das gezogene Ende selbst). */
export const fixedEnd = (c: Connection, end: ReconnectEnd): HandleRef =>
  end === 'target'
    ? { nodeId: c.source, handleId: c.sourceHandle, kind: 'source' }
    : { nodeId: c.target, handleId: c.targetHandle, kind: 'target' };

/**
 * Darf die Edge per Bedienung umgehaengt werden (nicht readonly, Option, `reconnectable`)? Liest Signale per
 * `.value`: das Overlay haengt seine Griffe daran.
 */
export const canReconnect = (ctx: FlowContext, id: string): boolean => {
  const s = ctx.store.edges.get(id);
  return (
    !!s &&
    !ctx.store.readonly.value &&
    ctx.options.edgesReconnectable !== false &&
    s.props.value.reconnectable !== false &&
    // Floating Edges (FL-109) enden an Nodes, nicht an Handles: keine Griffe zum Umhaengen.
    ctx.edgeType(s.props.value.type ?? ctx.options.defaultEdgeType ?? 'bezier')?.floating !== true
  );
};

/** Mitte und Seite eines gemessenen Handles in Flow-Koordinaten (reaktiv gelesen, auch fuer das Overlay). */
export const handleAt = (store: Store, r: HandleRef): (XY & { side: Side }) | null => {
  const n = store.nodes.get(r.nodeId);
  const hb = n?.handles.value.find((b) => b.id === r.handleId && b.kind === r.kind);
  if (!n || !hb) return null;
  const p = n.position.value;
  return { x: p.x + hb.x + hb.width / 2, y: p.y + hb.y + hb.height / 2, side: hb.side };
};

/**
 * Handle-Mitten eines Nodes relativ zu seiner Position: gemessen, sonst aus den Deklarationen des Typs (`handles`)
 * geschaetzt, mittig auf der Seite der Node-Groesse aus `culling.nodeRect` (wie das CSS). So kennt die Tastatur
 * auch Nodes, die das Culling nie gemountet hat; nach dem Mounten gilt die Messung.
 */
export function handlePoints(
  ctx: FlowContext,
  id: string,
): { id: string; kind: HandleRef['kind']; side: Side; x: number; y: number }[] {
  const n = ctx.store.nodes.get(id);
  const m = n?.handles.peek() ?? [];
  if (m.length) return m.map((b) => ({ ...b, x: b.x + b.width / 2, y: b.y + b.height / 2 }));
  const r = n && ctx.culling.nodeRect(id);
  const hs = n && (ctx.nodeType(n.type) ?? ctx.nodeType('default'))?.handles;
  if (!r || !hs) return [];
  const half = (s: Side, a: Side, b: Side, len: number) => (s === a ? 0 : s === b ? len : len / 2);
  return (typeof hs === 'function' ? hs(readNode(n)) : hs).map((d) => ({
    id: d.id,
    kind: d.kind,
    side: d.side,
    x: half(d.side, 'left', 'right', r.width),
    y: half(d.side, 'top', 'bottom', r.height),
  }));
}

/** Gegen-Handles zu `from` (ohne den eigenen Node), nach Abstand zu `near`; ungemessene Nodes geschaetzt. */
export function reconnectCandidates(ctx: FlowContext, from: HandleRef, near: XY): HandleRef[] {
  const kind: HandleRef['kind'] = from.kind === 'source' ? 'target' : 'source';
  const out: [number, HandleRef][] = [];
  for (const [nodeId, n] of ctx.store.nodes) {
    if (nodeId === from.nodeId || ctx.visibility.isHidden(nodeId, 'node')) continue;
    const p = n.position.peek();
    for (const hb of handlePoints(ctx, nodeId))
      if (hb.kind === kind)
        out.push([
          (p.x + hb.x - near.x) ** 2 + (p.y + hb.y - near.y) ** 2,
          { nodeId, handleId: hb.id, kind },
        ]);
  }
  return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** Mitte eines Handles in Flow-Koordinaten, gemessen oder geschaetzt (`handlePoints`); `null` = unbekannt. */
const pointOf = (ctx: FlowContext, r: HandleRef): XY | null => {
  const n = ctx.store.nodes.get(r.nodeId);
  const q = n && handlePoints(ctx, r.nodeId).find((b) => b.id === r.handleId && b.kind === r.kind);
  if (!n || !q) return null;
  const p = n.position.peek();
  return { x: p.x + q.x, y: p.y + q.y };
};

/** Endpunkte als Vergleichsschluessel. */
const key = (c: Connection) => [c.source, c.sourceHandle, c.target, c.targetHandle].join('\0');

const nodeName = (ctx: FlowContext, id: string): string => {
  const n = ctx.flow.getNode(id);
  return n ? (ctx.options.nodeAriaLabel ?? defaultNodeLabel)(n) : id;
};

/** Laufendes Umhaengen eines Endes; Zeiger und Tastatur steuern es ueber `set` und `end`. */
export interface ReconnectSession {
  /** Festes Ende (Start der Vorschau-Linie). */
  readonly from: HandleRef;
  /** Setzt Ziel (`null` = keins) und Zeigerposition (Flow); prueft mit `checkConnection(…, { edgeId })`. */
  set(target: HandleRef | null, pointer: XY): ConnectionResult | null;
  /** `drop` = loslassen/bestaetigen, sonst Abbruch. Loest `reconnectend` aus. */
  end(drop: boolean): ReconnectResult;
}

/** Beginnt das Umhaengen (`reconnectstart`); `null`, wenn die Edge nicht umgehaengt werden darf. */
export function beginReconnect(
  ctx: FlowContext,
  id: string,
  end: ReconnectEnd,
): ReconnectSession | null {
  if (!canReconnect(ctx, id)) return null;
  const { flow, layers } = ctx;
  const edge = flow.getEdge(id) as FlowEdge;
  const prev = endsOf(edge);
  const from = fixedEnd(prev, end);
  const edgeEl = layers.edges.querySelector(`.flowit-edge[data-id="${CSS.escape(id)}"]`);
  const mark = (on: boolean) => edgeEl && setClass(edgeEl, 'is-reconnecting', on);
  let done = false;
  const dr = createDraft(ctx, from, id);
  mark(true);
  ctx.emit('reconnectstart', { edge, end });

  return {
    from,
    set: dr.set,
    end(drop) {
      if (done) return 'cancelled';
      done = true;
      mark(false);
      const r = dr.end(drop);
      let result: ReconnectResult = 'cancelled';
      const next = r?.c;
      if (r && next && key(next) !== key(prev)) {
        ctx.emit('reconnect', { edge, prev, next });
        // Alle vier Endpunkte im Patch; das feste Ende bleibt gleich und zaehlt im Store nicht als Aenderung.
        r.changes.push({ type: 'edge.update', id, patch: next, prev });
        flow.applyChanges(r.changes, 'user');
        const now = flow.getEdge(id);
        if (now && key(now) === key(next)) {
          result = 'reconnected';
          ctx.announce(
            ctx.t('live.joined', {
              items: ctx.t('live.pair', {
                a: nodeName(ctx, next.source),
                b: nodeName(ctx, next.target),
              }),
            }),
          );
        }
      } else if (drop && !dr.target) {
        const mode = ctx.options.reconnectToEmpty;
        if (mode === 'delete') {
          flow.setSelection({ edges: [id] });
          if (deleteSelection(ctx) !== false) result = 'deleted';
        } else if (mode === 'palette') result = 'palette';
      }
      ctx.emit('reconnectend', { edge: flow.getEdge(id) ?? edge, end, result });
      return result;
    },
  };
}

/** Interaktion: Griff-Geste, Tastatur (`R`/`Shift+R`) und Escape. Installiert von `connect.ts`. */
export const reconnect: Interaction = (ctx) => {
  const { store, layers, flow } = ctx;
  /** Laufende Geste oder Tastatursitzung (nur eine). */
  let active: { cancel(): void } | null = null;
  const gripOf = (el: EventTarget | null) =>
    el instanceof Element ? el.closest<SVGGElement>('.flowit-reconnect-grip') : null;
  const gripEdge = (g: SVGGElement) => (g.parentNode as SVGGElement).dataset.id ?? '';

  // Griff-Geste direkt am Overlay, nicht ueber den Pointer-Arbiter: der saehe einen Pane-Tap und leerte die Auswahl
  // (doppeltes `selectionchange`). `stopPropagation` haelt den Root-Listener des Arbiters heraus.
  const onDown = (e: PointerEvent) => {
    let g = gripOf(e.target);
    // Ueberlappende Griffe (sehr kurze Edge): der naehere Punkt gewinnt, nicht der oben liegende.
    const dist = (x: Element) => {
      const r = (x.lastElementChild as Element).getBoundingClientRect();
      return Math.hypot(r.x + r.width / 2 - e.clientX, r.y + r.height / 2 - e.clientY);
    };
    for (const o of g?.parentNode?.children ?? []) if (g && dist(o) < dist(g)) g = o as SVGGElement;
    const id = g ? gripEdge(g) : '';
    if (!g || e.button || !canReconnect(ctx, id)) return;
    e.stopPropagation();
    active?.cancel();
    const end: ReconnectEnd = g.dataset.end === 'source' ? 'source' : 'target';
    let s: ReconnectSession | null = null;
    const upd = (ev: PointerEvent) => {
      const p = toFlowAt(ctx, ev);
      s?.set(findTarget(ctx, s.from, ev, p), p);
    };
    const finish = (ev: PointerEvent | null) => {
      for (const [n, f] of on) window.removeEventListener(n, f);
      if (active === me) active = null;
      if (ev) upd(ev);
      s?.end(!!ev);
      s = null;
    };
    const mine = (ev: PointerEvent) => ev.pointerId === e.pointerId;
    const on = [
      [
        'pointermove',
        (ev: PointerEvent) => {
          if (!mine(ev)) return;
          if (!s) {
            if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) <= START_SLOP) return;
            s = beginReconnect(ctx, id, end);
          }
          upd(ev);
        },
      ],
      ['pointerup', (ev: PointerEvent) => mine(ev) && finish(ev)],
      ['pointercancel', () => finish(null)],
    ] as const;
    const me = { cancel: () => finish(null) };
    active = me;
    for (const [n, f] of on) window.addEventListener(n, f);
  };
  layers.overlay.addEventListener('pointerdown', onDown);

  /** Tastatur: `R` (Ziel-Ende) bzw. `Shift+R` (Quell-Ende) an der einzigen ausgewaehlten Edge. */
  const keyStart = (end: ReconnectEnd) => (): boolean => {
    const sel = store.selectedEdgeIds.peek();
    const id = sel.length === 1 ? (sel[0] as string) : '';
    if (active || !canReconnect(ctx, id)) return false;
    const s = beginReconnect(ctx, id, end) as ReconnectSession;
    const cur = fixedEnd(
      endsOf(flow.getEdge(id) as FlowEdge),
      end === 'target' ? 'source' : 'target',
    );
    const at = (r: HandleRef): XY => pointOf(ctx, r) ?? { x: 0, y: 0 };
    const list = reconnectCandidates(ctx, s.from, at(cur));
    // Nach Abstand zum bisherigen Ende sortiert: Index 0 ist das bisherige Ende selbst.
    let i = 0;
    const offs: (() => void)[] = [];
    const stop = (drop: boolean): boolean => {
      for (const off of offs) off();
      layers.root.removeEventListener('pointerdown', cancel);
      active = null;
      s.end(drop);
      return true;
    };
    const cancel = () => stop(false);
    /** Naechster gueltiger Kandidat in Richtung `dir`; sagt ihn an und holt ihn ins Bild. */
    const go = (dir: number): boolean => {
      for (let k = 0; k < list.length; k++) {
        i = (i + dir + list.length) % list.length;
        const r = list[i] as HandleRef;
        if (!s.set(r, at(r))?.ok) continue;
        flow.ensureVisible(r.nodeId);
        // „Node n von N: Titel, Handle“ (Text aus P24).
        ctx.announce(
          ctx.t('live.position', {
            n: i + 1,
            total: list.length,
            label: `${nodeName(ctx, r.nodeId)}, ${r.handleId}`,
          }),
        );
        return true;
      }
      s.set(cur, at(cur));
      return true;
    };
    for (const [k, dir] of [
      ['ArrowRight', 1],
      ['ArrowDown', 1],
      ['Tab', 1],
      ['ArrowLeft', -1],
      ['ArrowUp', -1],
      ['Shift+Tab', -1],
    ] as const)
      offs.push(ctx.keymap.register(k, () => go(dir)));
    offs.push(ctx.keymap.register('Enter', () => stop(true)));
    // Ein vorher nie gemounteter Kandidat (geschaetzt) wird durch `ensureVisible` gemountet: Markierung nachziehen.
    offs.push(
      ctx.culling.onMount((nid) => {
        const r = store.connection.peek()?.target;
        if (r && r.nodeId === nid) s.set(r, at(r));
      }),
    );
    layers.root.addEventListener('pointerdown', cancel);
    active = { cancel };
    // Start auf dem bisherigen Ende (Enter ohne Auswahl aendert nichts); Escape: Handler unten.
    s.set(cur, at(cur));
    return true;
  };

  const offs = [
    () => layers.overlay.removeEventListener('pointerdown', onDown),
    ctx.keymap.register('r', keyStart('target')),
    ctx.keymap.register('Shift+r', keyStart('source')),
    ctx.keymap.register('Escape', () => {
      if (!active) return false;
      active.cancel();
      return true;
    }),
  ];
  return () => {
    active?.cancel();
    for (const off of offs) off();
  };
};
