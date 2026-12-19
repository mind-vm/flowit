/**
 * Blueprint-Plugin (plan 1.9, FL-21): Node-Typ `blueprint`, Pin-Kompatibilitaet als Verbindungs-Validator,
 * Pin-Form/-Farbe per HandleDecorator, Edge-Farbe nach Quell-Pin per EdgeDecorator, Hervorhebung
 * passender Pins waehrend des Verbindens plus Hinweis mit Begruendung.
 *
 * Kardinalitaet laeuft ueber `HandleDef.maxConnections` (Exec-Ausgang 1, Daten-Eingang 1) und `replaceOnMax`.
 */

import { effect, untracked } from '@preact/signals-core';
import { flowToScreen } from '../geometry/coords.ts';
import { type Translate, translator } from '../i18n.ts';
import { h, setClass } from '../render/dom.ts';
import type {
  BlueprintNodeData,
  BlueprintOptions,
  Connection,
  ConnectionCheck,
  ConnectionDraft,
  EdgeDecorator,
  FlowContext,
  FlowPlugin,
  HandleRef,
  Store,
  XY,
} from '../types.ts';
import { checkPins, type GraphEdge, needsConversion, wouldCycle } from './compat.ts';
import { BP, bpT } from './messages.ts';
import { createBlueprintNodeType } from './node.ts';
import { installPalette } from './palette-menu.ts';
import {
  createPinRegistry,
  EXEC,
  type PinRegistry,
  pinColor,
  pinLabel,
  pinShape,
} from './pinTypes.ts';
import { installReroute } from './reroute.ts';

export { checkPins, needsConversion, wouldCycle } from './compat.ts';
export { definePinType } from './pinTypes.ts';
export { insertReroute } from './reroute.ts';

/** Pin-Typ-ID eines Handles anhand der Node-Daten; `undefined` bei Nodes ohne Pins. */
function pinType(
  store: Store,
  nodeId: string,
  handleId: string,
  track = false,
): string | undefined {
  const st = store.nodes.get(nodeId);
  if (!st) return undefined;
  const data = (track ? st.data.value : st.data.peek()) as Partial<BlueprintNodeData> | undefined;
  return Array.isArray(data?.pins) ? data.pins.find((p) => p.id === handleId)?.dataType : undefined;
}

/** Blueprint-Plugin mit API (P27). */
export interface BlueprintPlugin extends FlowPlugin {
  /** Oeffnet das Such-/Erstellmenue an `at` (Flow-Koordinaten), mit `from` verbindet die Auswahl den Pin. */
  openPalette(at: XY, from?: HandleRef): void;
}

export function blueprint(options: BlueprintOptions): BlueprintPlugin {
  let openPalette: (at: XY, from?: HandleRef) => void = () => {};
  let tr: Translate = bpT;
  let reg: PinRegistry = createPinRegistry(options.pinTypes, tr('bp.exec'));
  const cycles = { data: false, exec: true, ...options.allowCycles };

  const validate = (c: Connection, ctx: FlowContext): ConnectionCheck | true => {
    const { store } = ctx;
    const s = pinType(store, c.source, c.sourceHandle);
    const t = pinType(store, c.target, c.targetHandle);
    if (s === undefined || t === undefined) return true; // kein Blueprint-Pin: nicht zustaendig
    const r = checkPins(reg, s, t, tr);
    if (!r.ok) return { ok: false, ...(r.reason ? { reason: r.reason } : {}) };
    const exec = s === EXEC;
    if (!(exec ? cycles.exec : cycles.data)) {
      const edges: GraphEdge[] = ctx.flow.getEdges().map((e) => ({
        source: e.source,
        target: e.target,
        exec: pinType(store, e.source, e.sourceHandle) === EXEC,
      }));
      if (wouldCycle(edges, c.source, c.target, exec)) return { ok: false, reason: tr('bp.cycle') };
    }
    return true;
  };

  return {
    name: 'blueprint',
    openPalette: (at, from) => openPalette(at, from),
    install(flow, ctx) {
      const { store, layers } = ctx;
      tr = translator(BP, { locale: ctx.locale, messages: ctx.options.messages });
      reg = createPinRegistry(options.pinTypes, tr('bp.exec'));
      // Felder sperrt der Nur-Lese-Modus, ausser der Host laesst Werte darin aendern (FL-94).
      const nodeType = createBlueprintNodeType(
        () => store.readonly.peek() && options.valuesInReadonly !== true,
      );
      flow.registerNodeType('blueprint', nodeType);
      const stopLock = effect(() => {
        store.readonly.value;
        untracked(() => nodeType.sync());
      });
      // Ersetzen am belegten Eingang bzw. Exec-Ausgang gehoert zum Blueprint-Verhalten.
      const opts = ctx.options as { replaceOnMax?: boolean };
      if (opts.replaceOnMax === undefined) opts.replaceOnMax = true;

      const validator = (c: Connection) => validate(c, ctx);
      ctx.connectionValidators.push(validator);

      const handleDecorator = (
        handle: { nodeId: string; id: string; dataType?: string },
        el: HTMLElement,
      ) => {
        if (handle.dataType === undefined) return;
        el.classList.add('flowit-bp-handle');
        el.dataset.shape = pinShape(reg, handle.dataType);
        el.style.setProperty('--flowit-pin-color', pinColor(reg, handle.dataType));
      };
      ctx.handleDecorators.push(handleDecorator);

      const edgeDecorator: EdgeDecorator = (edge) => {
        const t = pinType(store, edge.source, edge.sourceHandle, true);
        if (t === undefined) return undefined;
        const tt = pinType(store, edge.target, edge.targetHandle, true);
        const conv = tt !== undefined && needsConversion(t, tt);
        return {
          className: `flowit-bp-edge ${t === EXEC ? 'is-exec' : 'is-data'}${conv ? ' is-converted' : ''}`,
          style: { '--flowit-edge-color': pinColor(reg, t) },
        };
      };
      ctx.edgeDecorators.push(edgeDecorator);

      // Hervorhebung beim Verbinden: passende Pins leuchten, unpassende werden abgeblendet.
      const hint = h('div', { class: 'flowit-bp-hint', role: 'status' });
      hint.hidden = true;
      layers.ui.append(hint);
      let marked: HTMLElement[] = [];
      let markedKey = '';
      let lastReason = '';
      const clear = () => {
        for (const el of marked) {
          el.classList.remove('is-compatible', 'is-incompatible');
        }
        marked = [];
        markedKey = '';
        // Zustand am Overlay statt am Root: siehe docs/performance.md
        setClass(layers.overlay, 'is-bp-connecting', false);
        layers.overlay.style.removeProperty('--flowit-bp-line');
        hint.hidden = true;
        lastReason = '';
      };
      // Markiert die passenden Pins eines Node-Elements (auch fuer Nodes, die waehrend der Geste gemountet werden).
      const markNode = (nodeEl: HTMLElement, d: ConnectionDraft): void => {
        const nodeId = nodeEl.dataset.id ?? '';
        const want = d.from.kind === 'source' ? 'target' : 'source';
        for (const el of nodeEl.querySelectorAll<HTMLElement>('.flowit-handle[data-pin]')) {
          if (el.dataset.kind !== want) continue;
          const other = { nodeId, handleId: el.dataset.handle ?? '' };
          const c: Connection =
            d.from.kind === 'source'
              ? {
                  source: d.from.nodeId,
                  sourceHandle: d.from.handleId,
                  target: other.nodeId,
                  targetHandle: other.handleId,
                }
              : {
                  source: other.nodeId,
                  sourceHandle: other.handleId,
                  target: d.from.nodeId,
                  targetHandle: d.from.handleId,
                };
          const r = nodeId === d.from.nodeId ? { ok: false } : validate(c, ctx);
          const ok = r === true || r.ok;
          el.classList.add(ok ? 'is-compatible' : 'is-incompatible');
          marked.push(el);
        }
      };
      const mark = (d: ConnectionDraft): void => {
        for (const nodeEl of layers.nodes.querySelectorAll<HTMLElement>('.flowit-node'))
          markNode(nodeEl, d);
      };
      const stopMount = ctx.culling.onMount((_id, el) => {
        const d = untracked(() => store.connection.value);
        if (d && markedKey !== '' && pinType(store, d.from.nodeId, d.from.handleId) !== undefined)
          markNode(el, d);
      });
      const stopHighlight = effect(() => {
        const d = store.connection.value;
        const vp = store.viewport.value;
        untracked(() => {
          if (!d) return clear();
          const fromType = pinType(store, d.from.nodeId, d.from.handleId);
          if (fromType === undefined) return clear();
          const key = `${d.from.nodeId}\0${d.from.handleId}`;
          if (key !== markedKey) {
            clear();
            markedKey = key;
            setClass(layers.overlay, 'is-bp-connecting', true);
            layers.overlay.style.setProperty('--flowit-bp-line', pinColor(reg, fromType));
            setClass(layers.overlay, 'is-bp-exec', fromType === EXEC);
            mark(d);
          }
          // Hinweis am Zeiger: Begruendung bei ungueltigem Ziel, Konvertierung bei gueltigem.
          let text = '';
          if (d.target && d.valid === false) text = d.reason ?? '';
          else if (d.target && d.valid) {
            const tt = pinType(store, d.target.nodeId, d.target.handleId);
            if (tt !== undefined && needsConversion(fromType, tt)) {
              const [a, b] = d.from.kind === 'source' ? [fromType, tt] : [tt, fromType];
              text = tr('bp.convert', { a: pinLabel(reg, a), b: pinLabel(reg, b) });
            }
          }
          hint.hidden = text === '';
          setClass(hint, 'is-invalid', d.valid === false);
          if (text) {
            hint.textContent = text;
            const p = flowToScreen(d.pointer, vp);
            hint.style.left = `${p.x + 14}px`;
            hint.style.top = `${p.y + 14}px`;
            if (text !== lastReason && d.valid === false) ctx.announce(text);
          }
          lastReason = text;
        });
      });

      const stopPalette = installPalette(ctx, options, tr);
      openPalette = stopPalette.open;
      const stopReroute = installReroute(ctx, options, tr);

      return () => {
        stopLock();
        stopReroute();
        stopPalette();
        openPalette = () => {};
        stopHighlight();
        stopMount();
        clear();
        hint.remove();
        for (const [list, fn] of [
          [ctx.connectionValidators, validator],
          [ctx.handleDecorators, handleDecorator],
          [ctx.edgeDecorators, edgeDecorator],
        ] as const) {
          const i = (list as unknown[]).indexOf(fn);
          if (i >= 0) list.splice(i, 1);
        }
      };
    },
  };
}
