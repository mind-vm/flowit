// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createFlow } from '../flow.ts';
import type { BeforeDeleteEvent, Flow, FlowOptions } from '../types.ts';

const make = (options: FlowOptions = {}): Flow => {
  const el = document.createElement('div');
  document.body.append(el);
  const flow = createFlow(el, {
    nodes: [
      { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {} },
      { id: 'b', type: 'default', position: { x: 0, y: 0 }, data: {} },
    ],
    ...options,
  });
  flow.setSelection({ nodes: ['a'] });
  return flow;
};

describe('beforedelete', () => {
  it('ohne Listener: sofort loeschen', async () => {
    const flow = make();
    expect(await flow.deleteSelection()).toBe(true);
    expect(flow.getNodes().map((n) => n.id)).toEqual(['b']);
  });

  it('sync: preventDefault verhindert', async () => {
    const flow = make();
    flow.on('beforedelete', (e) => e.preventDefault());
    expect(await flow.deleteSelection()).toBe(false);
    expect(flow.getNodes()).toHaveLength(2);
  });

  it('sync: Rueckgabe false verhindert, Payload nennt die Nodes', async () => {
    const flow = make();
    let seen: BeforeDeleteEvent | undefined;
    flow.on('beforedelete', ((e: BeforeDeleteEvent) => {
      seen = e;
      return false;
    }) as never);
    expect(await flow.deleteSelection()).toBe(false);
    expect(seen?.nodes.map((n) => n.id)).toEqual(['a']);
  });

  it('async: wartet, loescht erst nach Bestaetigung; doppelte Ausloesung wird verhindert', async () => {
    const flow = make();
    let resolve: (v: boolean) => void = () => {};
    const handler = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolve = r;
        }),
    );
    flow.on('beforedelete', handler as never);
    const p1 = flow.deleteSelection();
    const p2 = flow.deleteSelection();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(flow.getNodes()).toHaveLength(2);
    resolve(true);
    expect(await p1).toBe(true);
    await p2;
    expect(flow.getNodes().map((n) => n.id)).toEqual(['b']);
  });

  it('async abgelehnt: nichts geloescht, danach wieder moeglich', async () => {
    const flow = make();
    const off = flow.on('beforedelete', (() => Promise.resolve(false)) as never);
    expect(await flow.deleteSelection()).toBe(false);
    expect(flow.getNodes()).toHaveLength(2);
    off();
    expect(await flow.deleteSelection()).toBe(true);
  });

  it('waitUntil und onBeforeDelete', async () => {
    const flow = make({ onBeforeDelete: () => Promise.resolve(false) });
    expect(await flow.deleteSelection()).toBe(false);
    const flow2 = make();
    flow2.on('beforedelete', (e) => e.waitUntil(Promise.resolve(true)));
    expect(await flow2.deleteSelection()).toBe(true);
  });

  it('Einzel-Events: noderemove folgt auf changes, origin user', async () => {
    const flow = make();
    const order: string[] = [];
    flow.on('changes', () => order.push('changes'));
    flow.on('noderemove', (e) => order.push(`noderemove:${e.node.id}:${e.origin}`));
    await flow.deleteSelection();
    expect(order).toEqual(['changes', 'noderemove:a:user']);
  });
});
