/**
 * Plugin `routing` (P41, FL-66, FL-67): registriert den Edge-Type `orthogonal` (rechtwinklige Pfade, die Nodes
 * ausweichen). Nutzung: `createFlow(el, { plugins: [routing()], defaultEdgeType: 'orthogonal' })` oder
 * `type: 'orthogonal'` je Edge.
 *
 * Neuberechnung: Der Store rechnet den Pfad einer Edge neu, wenn sich ihre Endpunkte bewegen (Drag: nur die Edges
 * der gezogenen Nodes). Dass ein Hindernis wandert, sieht der Pfad-Computed nicht (Routing-Kontext ist nicht
 * reaktiv, FL-65); dafuer hoert das Plugin auf nicht-transiente `changes` (Ende eines Drags, Resize, Hinzufuegen,
 * Entfernen, Layout, Undo) und markiert die betroffenen Cache-Eintraege. Die werden im Leerlauf gestueckelt neu
 * berechnet; das Signal des Eintrags weckt genau die betroffenen Edges (siehe `router.ts`).
 * Bei LOD `far` (`culling.suppress`) gibt es immer `smoothstep`. Pfade sind Laufzeitzustand, nicht im FlowJSON.
 */

import { smoothStepPath } from '../../geometry/paths.ts';
import type { FlowPlugin, Rect } from '../../types.ts';
import { createRouter, type RouterOptions } from './router.ts';

export { createRouter, type Router, type RouterOptions } from './router.ts';

export interface RoutingOptions extends RouterOptions {
  /** Name des Edge-Types. Default `'orthogonal'`. */
  name?: string;
}

export interface RoutingPlugin extends FlowPlugin {
  /** Berechnet alle Pfade neu (gestueckelt), z. B. nach Groessenaenderungen ohne Change (Inhalt gewachsen). */
  refresh(): void;
  /** Zahl der wartenden Neuberechnungen (Tests, Diagnose). */
  readonly pending: number;
}

/** Plugin `routing`; `padding` 16, `radius` 8, `bendPenalty` 24, `spread` 6 als Defaults. */
export function routing(options: RoutingOptions = {}): RoutingPlugin {
  let refresh = (): void => {};
  let pending = (): number => 0;
  return {
    name: 'routing',
    refresh: () => refresh(),
    get pending() {
      return pending();
    },
    install(flow, ctx) {
      const name = options.name ?? 'orthogonal';
      let timer = 0;
      const idle = typeof requestIdleCallback === 'function';
      const run = (): void => {
        timer = 0;
        if (router.work(8)) schedule();
      };
      const schedule = (): void => {
        if (timer) return;
        timer = idle
          ? requestIdleCallback(run, { timeout: 100 })
          : (setTimeout(run, 0) as unknown as number);
      };
      const router = createRouter(
        { spread: 6, ...options },
        {
          now: () => performance.now(),
          schedule,
          far: () => ctx.culling.suppress.value,
        },
      );
      refresh = () => router.refresh();
      pending = () => router.pending;
      flow.registerEdgeType(name, { path: (p, rc) => router.path(p, rc ?? ctx.routing) });

      const off = flow.on('changes', (set) => {
        if (set.transient) return;
        const ids: string[] = [];
        for (const c of set.changes) {
          if (c.type === 'node.add') ids.push(c.node.id);
          else if (c.type === 'node.remove') ids.push(c.id);
          else if (
            c.type === 'node.update' &&
            (c.patch.position || c.patch.width !== undefined || c.patch.height !== undefined)
          )
            ids.push(c.id);
        }
        if (!ids.length) return;
        const rects: Rect[] = [];
        for (const id of ids) {
          const r = ctx.routing.nodeRect(id);
          if (r) rects.push(r);
        }
        router.invalidate(rects, ids);
      });

      return () => {
        off();
        if (timer) (idle ? cancelIdleCallback : clearTimeout)(timer);
        refresh = () => {};
        pending = () => 0;
        flow.registerEdgeType(name, { path: smoothStepPath });
      };
    },
  };
}
