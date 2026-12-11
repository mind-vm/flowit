// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { FlowChange } from '../../types.ts';
import { createHistoryStack, history, mergeChanges } from './index.ts';

const upd = (id: string, data: unknown, prev: unknown): FlowChange => ({
  type: 'node.update',
  id,
  patch: { data },
  prev: { data: prev },
});
const mv = (id: string, x: number, px: number): FlowChange => ({
  type: 'node.update',
  id,
  patch: { position: { x, y: 0 } },
  prev: { position: { x: px, y: 0 } },
});

describe('HistoryStack', () => {
  it('undo liefert invertierte Changes, redo die originalen', () => {
    const s = createHistoryStack({ maxSize: 10, mergeMs: 0 });
    const c = [mv('a', 10, 0)];
    s.push(c);
    expect(s.canUndo()).toBe(true);
    expect(s.undo()).toEqual([mv('a', 0, 10)]);
    expect(s.canRedo()).toBe(true);
    expect(s.redo()).toEqual(c);
    expect(s.canRedo()).toBe(false);
  });
  it('neuer Eintrag leert Redo; maxSize begrenzt', () => {
    const s = createHistoryStack({ maxSize: 2, mergeMs: 0 });
    s.push([mv('a', 1, 0)]);
    s.undo();
    s.push([mv('a', 2, 0)]);
    expect(s.canRedo()).toBe(false);
    s.push([mv('a', 3, 2)]);
    s.push([mv('a', 4, 3)]);
    expect(s.sizes().undo).toBe(2);
  });
  it('fasst data-Aenderungen im Zeitfenster zusammen, Positionen nie', () => {
    let t = 0;
    const s = createHistoryStack({ maxSize: 10, mergeMs: 500, now: () => t });
    s.push([upd('a', 'x', '')]);
    t = 200;
    s.push([upd('a', 'xy', 'x')]);
    expect(s.sizes().undo).toBe(1);
    expect(s.undo()).toEqual([upd('a', '', 'xy')]);
    s.redo();
    t = 2000;
    s.push([upd('a', 'xyz', 'xy')]);
    expect(s.sizes().undo).toBe(2);
    t = 2100;
    s.push([mv('a', 5, 0)]);
    t = 2200;
    s.push([mv('a', 9, 5)]);
    expect(s.sizes().undo).toBe(4);
  });
  it('mergeChanges verlangt gleiches Objekt und Feld', () => {
    expect(mergeChanges([upd('a', 1, 0)], [upd('b', 2, 1)])).toBeNull();
    expect(mergeChanges([upd('a', 1, 0)], [mv('a', 1, 0)])).toBeNull();
  });
});

const setup = () => {
  const h = history({ mergeMs: 0 });
  const el = document.createElement('div');
  const flow = createFlow(el, {
    nodes: [
      { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {} },
      { id: 'b', type: 'default', position: { x: 100, y: 0 }, data: {} },
    ],
    edges: [{ id: 'e1', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
    plugins: [h],
  });
  return { h, flow };
};

describe('history-Plugin', () => {
  it('Loeschen mit Kaskade ist ein Schritt, Redo wiederholt ihn', () => {
    const { h, flow } = setup();
    flow.applyChanges([{ type: 'node.remove', id: 'a', prev: flow.getNode('a') as never }], 'user');
    expect(flow.getEdges()).toHaveLength(0);
    expect(h.undo()).toBe(true);
    expect(flow.getNodes()).toHaveLength(2);
    expect(flow.getEdges()).toHaveLength(1);
    expect(h.canUndo()).toBe(false);
    expect(h.redo()).toBe(true);
    expect(flow.getNodes()).toHaveLength(1);
    expect(flow.getEdges()).toHaveLength(0);
  });
  it('zeichnet eigene Anwendung nicht auf; transiente Sets und remote ignoriert', () => {
    const { h, flow } = setup();
    flow.updateNode('a', { position: { x: 5, y: 5 } });
    h.undo();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);
    flow.applyChanges([mv('b', 1, 100)], 'remote');
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);
  });
  it('fromJSON leert den Stapel', () => {
    const { h, flow } = setup();
    flow.updateNode('a', { position: { x: 5, y: 5 } });
    expect(h.canUndo()).toBe(true);
    flow.fromJSON(flow.toJSON());
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
  });
  it('onChange/subscribe melden Aenderungen von canUndo/canRedo', () => {
    const seen: string[] = [];
    const h = history({ onChange: (s) => seen.push(`${s.canUndo}/${s.canRedo}`) });
    const flow = createFlow(document.createElement('div'), {
      nodes: [{ id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {} }],
      plugins: [h],
    });
    flow.updateNode('a', { position: { x: 1, y: 1 } });
    h.undo();
    h.clear();
    expect(seen).toEqual(['false/false', 'true/false', 'false/true', 'false/false']);
  });
  it('Keymap Mod+Z, Mod+Shift+Z, Mod+Y', () => {
    const { flow } = setup();
    const root = flow.container.querySelector('.flowit') ?? flow.container;
    flow.updateNode('a', { position: { x: 5, y: 5 } });
    const key = (init: KeyboardEventInit) =>
      root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true, ...init }));
    key({ key: 'z' });
    expect(flow.getNode('a')?.position.x).toBe(0);
    key({ key: 'Z', shiftKey: true });
    expect(flow.getNode('a')?.position.x).toBe(5);
    key({ key: 'z' });
    key({ key: 'y' });
    expect(flow.getNode('a')?.position.x).toBe(5);
  });
  it('snapshot/restore setzt den Stand nach fromJSON wieder ein (Undo je Ebene)', () => {
    const { flow, h } = setup();
    flow.updateNode('a', { position: { x: 5, y: 5 } });
    flow.updateNode('a', { position: { x: 9, y: 9 } });
    h.undo();
    const snap = h.snapshot();
    const json = flow.toJSON();
    flow.fromJSON(json);
    expect(h.canUndo()).toBe(false);
    h.restore(snap);
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(true);
    h.redo();
    expect(flow.getNode('a')?.position.x).toBe(9);
    h.undo();
    h.undo();
    expect(flow.getNode('a')?.position.x).toBe(0);
    // Der Snapshot ist eine Kopie: spaetere Schritte aendern ihn nicht.
    expect(snap.undo).toHaveLength(1);
  });
});
