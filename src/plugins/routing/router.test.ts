import { computed, effect } from '@preact/signals-core';
import { describe, expect, it } from 'vitest';
import type { EdgePathInput, Rect, RoutingContext } from '../../types.ts';
import { createRouter, keyOf } from './router.ts';

/** Routing-Kontext ueber eine veraenderliche Node-Liste. */
function scene(nodes: Record<string, Rect>): RoutingContext {
  const hit = (a: Rect, b: Rect) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  return {
    obstacles: (area) =>
      Object.entries(nodes)
        .filter(([, r]) => hit(r, area))
        .map(([id, rect]) => ({ id, rect })),
    nodeRect: (id) => nodes[id],
  };
}

const input: EdgePathInput = {
  sourceX: 100,
  sourceY: 20,
  sourcePosition: 'right',
  targetX: 400,
  targetY: 20,
  targetPosition: 'left',
};

function setup(nodes: Record<string, Rect>, clock = { t: 0, step: 0 }, spread = 0) {
  const ctx = scene(nodes);
  let scheduled = 0;
  const router = createRouter(
    { radius: 0, spread },
    {
      now: () => {
        clock.t += clock.step;
        return clock.t;
      },
      schedule: () => {
        scheduled++;
      },
    },
  );
  /** Edge wie im Store: Computed ueber den Pfad, ein Effect haelt ihn (gemountet). */
  const mount = (p: EdgePathInput) => {
    let runs = 0;
    const path = computed(() => router.path(p, ctx));
    const stop = effect(() => {
      path.value;
      runs++;
    });
    return { path, stop, runs: () => runs };
  };
  return { router, ctx, mount, scheduled: () => scheduled, clock };
}

const A = { x: 0, y: 0, width: 100, height: 40 };
const B = { x: 400, y: 0, width: 100, height: 40 };

describe('Routing-Cache', () => {
  it('routet sofort und liefert bei Treffern dasselbe Objekt', () => {
    const { router, mount, ctx } = setup({ a: A, b: B });
    const e = mount(input);
    expect(e.path.value.d).toBe('M 100,20 L 400,20');
    expect(router.path({ ...input }, ctx)).toBe(e.path.value);
    expect(router.size).toBe(1);
    e.stop();
  });

  it('Schluessel aus Endpunkten und Seiten', () => {
    expect(keyOf(input)).toBe('100,20,right,400,20,left');
    expect(keyOf({ ...input, targetPosition: 'top' })).not.toBe(keyOf(input));
  });

  it('rechnet nach invalidate nur betroffene Edges neu (im Leerlauf)', () => {
    const nodes: Record<string, Rect> = {
      a: A,
      b: B,
      c: { x: 200, y: 300, width: 100, height: 40 },
    };
    const { router, mount, scheduled } = setup(nodes);
    const e1 = mount(input);
    const far = mount({ ...input, sourceY: 1020, targetY: 1020 });
    expect(e1.path.value.d).toBe('M 100,20 L 400,20');
    // Hindernis c wandert zwischen a und b
    nodes.c = { x: 200, y: -20, width: 100, height: 80 };
    router.invalidate([nodes.c], ['c']);
    expect(scheduled()).toBe(1);
    expect(router.pending).toBe(1);
    expect(e1.path.value.d).toBe('M 100,20 L 400,20'); // noch der alte Weg
    expect(router.work(100)).toBe(false);
    expect(e1.runs()).toBe(2);
    expect(far.runs()).toBe(1);
    expect(e1.path.value.d).not.toBe('M 100,20 L 400,20');
    e1.stop();
    far.stop();
  });

  it('gleiches Ergebnis nach Neuberechnung: kein Neuzeichnen', () => {
    const { router, mount } = setup({ a: A, b: B });
    const e = mount(input);
    const before = e.path.value;
    router.refresh();
    router.work(100);
    expect(e.runs()).toBe(1);
    expect(e.path.value).toBe(before);
    e.stop();
  });

  it('ungenutzte Eintraege fallen beim Invalidieren weg', () => {
    const { router, mount } = setup({ a: A, b: B });
    const e = mount(input);
    e.stop(); // Edge ausgeblendet (Culling)
    router.invalidate([A], ['a']);
    expect(router.size).toBe(0);
    expect(router.pending).toBe(0);
  });

  it('ueber dem Zeitbudget: erst smoothstep, dann gestueckelt', () => {
    const clock = { t: 0, step: 5 };
    const { router, mount } = setup({ a: A, b: B }, clock);
    const edges = Array.from({ length: 6 }, (_, i) =>
      mount({ ...input, sourceY: 20 + i * 200, targetY: 20 + i * 200 }),
    );
    expect(router.pending).toBeGreaterThan(0);
    const waiting = router.pending;
    expect(edges[5]?.path.value.d).toContain('L 250,1020'); // smoothstep-Fallback (Knick in der Mitte)
    let rounds = 0;
    while (router.work(12)) rounds++;
    expect(rounds).toBeGreaterThan(0);
    expect(router.pending).toBe(0);
    expect(waiting).toBeLessThan(6);
    for (const e of edges) e.stop();
  });

  it('LOD far: immer smoothstep, ohne Cache', () => {
    const ctx = scene({ a: A, b: B });
    const router = createRouter({}, { now: () => 0, schedule() {}, far: () => true });
    expect(router.path(input, ctx).d).toMatch(/^M 100,20 L /);
    expect(router.size).toBe(0);
  });

  it('faechert parallele Edges im selben Kanal auf (spread), gleiche Endpunkte teilen sich den Eintrag', () => {
    const verticalX = (d: string) => {
      const pts = [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [
        Number(m[1]),
        Number(m[2]),
      ]);
      return pts.find((p, i) => i > 0 && pts[i - 1]?.[0] === p[0])?.[0];
    };
    const nodes = { a: A, a2: { ...A, y: 60 }, b: { ...B, y: 300 }, b2: { ...B, y: 360 } };
    const one = { ...input, targetY: 320 };
    const two = { ...input, sourceY: 80, targetY: 380 };
    for (const spread of [0, 6]) {
      const { mount, ctx, router } = setup(nodes, undefined, spread);
      const e1 = mount(one);
      const e2 = mount(two);
      const same = verticalX(e1.path.value.d) === verticalX(e2.path.value.d);
      expect(same).toBe(spread === 0);
      // Gleiche Endpunkte: derselbe Eintrag, dasselbe Ergebnis (Edges sind ohne ID nicht unterscheidbar)
      expect(router.path({ ...one }, ctx)).toBe(e1.path.value);
      e1.stop();
      e2.stop();
    }
  });
});
