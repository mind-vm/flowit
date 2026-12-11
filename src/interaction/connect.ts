/**
 * Verbinden (P7): Handle-Drag als Geste am Pointer-Arbiter (`targets: ['handle']`).
 *
 * Ablauf: Drag ab 3 px startet (`connectstart`, Draft in `store.connection`, den `render/overlay.ts` zeichnet),
 * Treffer = Handle unter dem Zeiger (`elementFromPoint`), sonst naechster Gegen-Handle im Fangradius.
 * Beim Loslassen: `connect`, dann EIN ChangeSet (`edge.remove` der ersetzten Edges + `edge.add`), `connectend`.
 *
 * Erweiterung (P8): `ctx.connectionValidators` (Kette, `boolean | {ok, reason}`), `options.isValidConnection`,
 * `ctx.handleDecorators` (erhalten `maxConnections`/`dataType` der HandleDef). `checkConnection` ist exportiert.
 *
 * Reconnect (P39, `reconnect.ts`) nutzt `findTarget`, `handleEl`, `toConnection` und wird hier mit installiert.
 */

import { effect, untracked } from '@preact/signals-core';
import { createId } from '../ids.ts';
import { setClass } from '../render/dom.ts';
import type {
  Connection,
  FlowChange,
  FlowContext,
  HandleRef,
  Interaction,
  PaneGestureSession,
  PointerTarget,
  XY,
} from '../types.ts';
import { reconnect } from './reconnect.ts';

const DEFAULT_RADIUS = 20;
export const START_SLOP = 3;
/** Handles ragen so weit (Flow-px) ueber die Node-Box hinaus, dass die Index-Abfrage Reserve braucht. */
const HANDLE_OVERHANG = 24;
const candidates: string[] = [];
const key = (nodeId: string, handleId: string) => `${nodeId}\0${handleId}`;

/** Ergebnis von `checkConnection`; `replace` = Edges, die beim Anlegen ersetzt werden (replaceOnMax). */
export interface ConnectionResult {
  ok: boolean;
  reason?: string;
  /** Stabiler Ablehnungsgrund (`connectreject.code`). */
  code?: string;
  replace: string[];
}

/** `maxConnections` je Handle, gefuellt ueber einen HandleDecorator (ctx kennt die Registry nicht). */
const maxByCtx = new WeakMap<FlowContext, Map<string, number>>();

/** Optionen von `checkConnection` fuer das Umhaengen einer bestehenden Edge (FL-61). */
export interface CheckOptions {
  /**
   * ID der umgehaengten Edge: zaehlt weder als Dublette noch bei `maxConnections`. Handles eines Nodes, der noch
   * nicht gemessen ist (keine Handle-Bounds), gelten dann als vorhanden (API-Update vor dem ersten Rendern).
   */
  edgeId?: string;
}

/**
 * Prueft eine Verbindung: Handles vorhanden und Richtung, kein Self-Loop, `connectable`, Duplikat,
 * `ctx.connectionValidators`, `options.isValidConnection`, zuletzt `maxConnections` (mit `replaceOnMax`).
 */
export function checkConnection(
  ctx: FlowContext,
  c: Connection,
  opts: CheckOptions = {},
): ConnectionResult {
  const { store, options, t } = ctx;
  const no = (code: string, reason: string): ConnectionResult => ({
    ok: false,
    code,
    reason,
    replace: [],
  });
  const sn = store.nodes.get(c.source);
  const tn = store.nodes.get(c.target);
  if (!sn || !tn) return no('node-missing', t('conn.nodeMissing'));
  const skip = opts.edgeId;
  const has = (n: typeof sn, id: string, kind: 'source' | 'target') => {
    const hs = n.handles.peek();
    return (
      (skip !== undefined && hs.length === 0) || hs.some((h) => h.id === id && h.kind === kind)
    );
  };
  if (!has(sn, c.sourceHandle, 'source') || !has(tn, c.targetHandle, 'target'))
    return no('direction', t('conn.direction'));
  if (c.source === c.target) return no('self', t('conn.self'));
  if (!sn.flags.peek().connectable || !tn.flags.peek().connectable)
    return no('not-connectable', t('conn.notConnectable'));
  const at = (nodeId: string, handleId: string) =>
    [...(store.edgesByNode.get(nodeId) ?? [])].flatMap((id) => {
      const e = id === skip ? undefined : store.edges.get(id);
      return e &&
        ((e.source === nodeId && e.sourceHandle === handleId) ||
          (e.target === nodeId && e.targetHandle === handleId))
        ? [e]
        : [];
    });
  const sEdges = at(c.source, c.sourceHandle);
  const tEdges = at(c.target, c.targetHandle);
  if (sEdges.some((e) => e.target === c.target && e.targetHandle === c.targetHandle))
    return no('exists', t('conn.exists'));

  for (const v of ctx.connectionValidators) {
    let r: ReturnType<typeof v>;
    try {
      r = v(c, ctx);
    } catch (err) {
      console.error('[flowit] Fehler in connectionValidator', err);
      return no('validator-error', t('conn.failed'));
    }
    if (r === false) return no('validator', t('conn.denied'));
    if (typeof r === 'object' && !r.ok)
      return no(r.code ?? 'validator', r.reason ?? t('conn.denied'));
  }
  if (options.isValidConnection && !options.isValidConnection(c, ctx.flow))
    return no('custom', t('conn.denied'));

  const max = maxByCtx.get(ctx);
  const replace: string[] = [];
  for (const [nodeId, handleId, edges] of [
    [c.source, c.sourceHandle, sEdges],
    [c.target, c.targetHandle, tEdges],
  ] as const) {
    const m = max?.get(key(nodeId, handleId));
    if (m === undefined || edges.length < m) continue;
    if (m === 1 && options.replaceOnMax) replace.push(...edges.map((e) => e.id));
    else return no('max', t('conn.max', { n: m }));
  }
  return { ok: true, replace: [...new Set(replace)] };
}

/**
 * Treffer zu `from`: Handle unter dem Zeiger, sonst naechster passender im Fangradius (Index). Auch fuer Reconnect.
 */
export function findTarget(
  ctx: FlowContext,
  from: HandleRef,
  e: PointerEvent,
  flowPoint: XY,
): HandleRef | null {
  const want = from.kind === 'source' ? 'target' : 'source';
  const el = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest<HTMLElement>('.flowit-handle');
  const nodeEl = el?.closest<HTMLElement>('.flowit-node');
  if (el && nodeEl && ctx.layers.root.contains(el) && el.dataset.kind === want) {
    return { nodeId: nodeEl.dataset.id ?? '', handleId: el.dataset.handle ?? '', kind: want };
  }
  const { store, options } = ctx;
  const zoom = store.viewport.peek().zoom || 1;
  const radius = (options.connectionRadius ?? DEFAULT_RADIUS) / zoom;
  let best: HandleRef | null = null;
  let bestD = radius ** 2;
  // Kandidaten per Index (FL-32): Nodes, deren Rechteck den Fangradius schneidet; Handles stehen am Rand des
  // Nodes, aber nie weiter als ein Radius ausserhalb -- der Index-Rand (Rechteck) deckt sie ab, sobald gemessen.
  // Handles ragen ueber die Node-Box hinaus (halbe Handle-Breite), daher zusaetzlich ein fester Rand.
  const pad = radius + HANDLE_OVERHANG;
  for (const nodeId of ctx.culling.nodes.query(
    { x: flowPoint.x - pad, y: flowPoint.y - pad, width: 2 * pad, height: 2 * pad },
    candidates,
  )) {
    if (nodeId === from.nodeId) continue;
    const n = store.nodes.get(nodeId);
    if (!n) continue;
    const p = n.position.peek();
    for (const hb of n.handles.peek()) {
      if (hb.kind !== want) continue;
      const d =
        (p.x + hb.x + hb.width / 2 - flowPoint.x) ** 2 +
        (p.y + hb.y + hb.height / 2 - flowPoint.y) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = { nodeId, handleId: hb.id, kind: want };
      }
    }
  }
  return best;
}

/** Handle-Element direkt per `data-id` (kein Durchlaufen aller Nodes). */
export const handleEl = (ctx: FlowContext, r: HandleRef): HTMLElement | null => {
  const node = ctx.layers.nodes.querySelector<HTMLElement>(
    `.flowit-node[data-id="${CSS.escape(r.nodeId)}"]`,
  );
  if (!node) return null;
  for (const h of node.querySelectorAll<HTMLElement>('.flowit-handle'))
    if (h.dataset.handle === r.handleId) return h;
  return null;
};

export const toConnection = (a: HandleRef, b: HandleRef): Connection => {
  const [s, t] = a.kind === 'source' ? [a, b] : [b, a];
  return {
    source: s.nodeId,
    sourceHandle: s.handleId,
    target: t.nodeId,
    targetHandle: t.handleId,
  };
};

/** Zeigerposition in Flow-Koordinaten. */
export const toFlowAt = (ctx: FlowContext, e: PointerEvent): XY => {
  const r = ctx.layers.root.getBoundingClientRect();
  return ctx.flow.screenToFlow({ x: e.clientX - r.left, y: e.clientY - r.top });
};

/** Vorschau einer Verbindungsgeste (Connect und Reconnect, P39). */
export interface Draft {
  target: HandleRef | null;
  res: ConnectionResult | null;
  /** Ziel (`null` = keins) und Zeiger (Flow): prueft, setzt `store.connection`, markiert das Ziel-Handle. */
  set(target: HandleRef | null, pointer: XY): ConnectionResult | null;
  /**
   * Raeumt auf. `drop` mit gueltigem Ziel: Verbindung und die `edge.remove` der Ersetzungen (replaceOnMax);
   * ungueltiges Ziel: `connectreject`, `null`.
   */
  end(drop: boolean): { c: Connection; changes: FlowChange[] } | null;
}

/** Startet die Vorschau ab `from`; `edgeId` = umgehaengte Edge (Reconnect, zaehlt nicht als Dublette). */
export function createDraft(ctx: FlowContext, from: HandleRef, edgeId?: string): Draft {
  const { store } = ctx;
  let marked: HTMLElement | null = null;
  const mark = (el: HTMLElement | null, ok: boolean | null) => {
    for (const m of [marked, el]) {
      if (!m) continue;
      setClass(m, 'is-valid', m === el && ok === true);
      setClass(m, 'is-invalid', m === el && ok === false);
    }
    marked = el;
  };
  store.interaction.value = 'connect';
  const d: Draft = {
    target: null,
    res: null,
    set(t, pointer) {
      const res = t ? checkConnection(ctx, toConnection(from, t), { edgeId }) : null;
      d.target = t;
      d.res = res;
      store.connection.value = {
        from,
        pointer,
        target: t,
        valid: res ? res.ok : null,
        ...(res && !res.ok && res.reason ? { reason: res.reason } : {}),
      };
      mark(t ? handleEl(ctx, t) : null, res ? res.ok : null);
      return res;
    },
    end(drop) {
      mark(null, null);
      store.connection.value = null;
      store.interaction.value = 'idle';
      const { target, res } = d;
      if (!drop || !target || !res) return null;
      const c = toConnection(from, target);
      if (!res.ok) {
        ctx.emit('connectreject', {
          connection: c,
          reason: res.reason ?? '',
          code: res.code ?? 'validator',
        });
        return null;
      }
      return {
        c,
        changes: res.replace.flatMap((id): FlowChange[] => {
          const prev = ctx.flow.getEdge(id);
          return prev ? [{ type: 'edge.remove', id, prev }] : [];
        }),
      };
    },
  };
  return d;
}

export const connect: Interaction = (ctx) => {
  const { store, layers } = ctx;
  const max = new Map<string, number>();
  maxByCtx.set(ctx, max);

  // maxConnections der HandleDef merken; Eintraege entfernter Nodes verfallen mit dem Node.
  const decorator = (h: { nodeId: string; id: string; maxConnections?: number }) => {
    if (h.maxConnections === undefined) max.delete(key(h.nodeId, h.id));
    else max.set(key(h.nodeId, h.id), h.maxConnections);
  };
  ctx.handleDecorators.unshift(decorator);
  const stopPrune = effect(() => {
    const ids = new Set(store.nodeIds.value);
    untracked(() => {
      for (const k of max.keys()) if (!ids.has(k.split('\0')[0] ?? '')) max.delete(k);
    });
  });

  let active: PaneGestureSession | null = null;

  const toFlow = (e: PointerEvent): XY => toFlowAt(ctx, e);

  const start = (e: PointerEvent, t: PointerTarget): PaneGestureSession | null => {
    if (store.readonly.peek() || !t.nodeId || !t.handleId || !t.el) return null;
    const node = store.nodes.get(t.nodeId);
    if (!node?.flags.peek().connectable) return null;
    const from: HandleRef = {
      nodeId: t.nodeId,
      handleId: t.handleId,
      kind: t.handleKind ?? 'source',
    };
    if (!node.handles.peek().some((h) => h.id === from.handleId && h.kind === from.kind))
      return null;

    let begun = false;
    let done = false;
    let dr: Draft | null = null;
    const x0 = e.clientX;
    const y0 = e.clientY;

    const update = (ev: PointerEvent) => {
      const pointer = toFlow(ev);
      dr?.set(findTarget(ctx, from, ev, pointer), pointer);
    };

    const finish = (ev: PointerEvent | null) => {
      if (!begun || done || !dr) return;
      done = true;
      const last = store.connection.peek();
      setClass(t.el as HTMLElement, 'is-connecting', false);
      setClass(layers.overlay, 'is-connecting', false);
      active = null;
      const r = dr.end(!!ev);
      let made: Connection | null = null;
      if (r) {
        ctx.emit('connect', r.c);
        const id = (ctx.options.generateId ?? createId)();
        r.changes.push({ type: 'edge.add', edge: { id, ...r.c } });
        ctx.flow.applyChanges(r.changes, 'user');
        if (ctx.flow.getEdge(id)) made = r.c;
      }
      ctx.emit('connectend', {
        connection: made,
        from,
        position: ev ? toFlow(ev) : last ? { ...last.pointer } : { x: 0, y: 0 },
        event: ev,
      });
    };

    const session: PaneGestureSession = {
      move(ev) {
        if (done) return;
        if (!begun) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) <= START_SLOP) return;
          begun = true;
          active = session;
          dr = createDraft(ctx, from);
          setClass(t.el as HTMLElement, 'is-connecting', true);
          setClass(layers.overlay, 'is-connecting', true);
          ctx.emit('connectstart', from);
        }
        update(ev);
      },
      end(ev) {
        if (!begun || done) return;
        update(ev);
        finish(ev);
      },
      cancel() {
        finish(null);
      },
    };
    return session;
  };

  const offGesture = ctx.pointer.register({
    id: 'connect',
    priority: 100,
    targets: ['handle'],
    start,
  });
  const offEsc = ctx.keymap.register('Escape', () => {
    if (!active) return false;
    active.cancel();
    return true;
  });

  // Reconnect (P39) haengt an derselben Interaktion: Keymap nach `keyboard` (Escape/Pfeile gehen vor).
  const offReconnect = reconnect(ctx);

  return () => {
    offReconnect();
    active?.cancel();
    offGesture();
    offEsc();
    stopPrune();
    const i = ctx.handleDecorators.indexOf(decorator);
    if (i >= 0) ctx.handleDecorators.splice(i, 1);
    maxByCtx.delete(ctx);
  };
};
