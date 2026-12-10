import { describe, expect, it, vi } from 'vitest';
import { createEmitter, emitSingles } from './events.ts';
import { createId } from './ids.ts';

type M = { a: number; b: string };

describe('Emitter', () => {
  it('on/emit/off', () => {
    const em = createEmitter<M>();
    const cb = vi.fn();
    em.on('a', cb);
    em.emit('a', 1);
    em.off('a', cb);
    em.emit('a', 2);
    expect(cb).toHaveBeenCalledOnce();
    expect(cb).toHaveBeenCalledWith(1);
  });

  it('on liefert Unsubscribe', () => {
    const em = createEmitter<M>();
    const cb = vi.fn();
    const un = em.on('b', cb);
    un();
    em.emit('b', 'x');
    expect(cb).not.toHaveBeenCalled();
  });

  it('once feuert genau einmal und ist abmeldbar', () => {
    const em = createEmitter<M>();
    const cb = vi.fn();
    em.once('a', cb);
    em.emit('a', 1);
    em.emit('a', 2);
    expect(cb).toHaveBeenCalledOnce();
    const cb2 = vi.fn();
    em.once('a', cb2)();
    em.emit('a', 3);
    expect(cb2).not.toHaveBeenCalled();
  });

  it('ein werfender Listener blockiert die anderen nicht', () => {
    const em = createEmitter<M>();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cb = vi.fn();
    em.on('a', () => {
      throw new Error('x');
    });
    em.on('a', cb);
    em.emit('a', 1);
    expect(cb).toHaveBeenCalledOnce();
    err.mockRestore();
  });

  it('clear entfernt alles', () => {
    const em = createEmitter<M>();
    const cb = vi.fn();
    em.on('a', cb);
    em.clear();
    em.emit('a', 1);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('createId', () => {
  it('liefert eindeutige UUID-artige IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, createId));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('emitSingles', () => {
  const stub = {
    getNode: (id: string) => ({ id, type: 'default', position: { x: 1, y: 1 }, data: {} }),
    getEdge: (id: string) => ({
      id,
      source: 'a',
      sourceHandle: 'o',
      target: 'b',
      targetHandle: 'i',
    }),
  };
  const n = (id: string) => ({ id, type: 'default', position: { x: 0, y: 0 }, data: {} });
  const e = (id: string) => ({
    id,
    source: 'a',
    sourceHandle: 'o',
    target: 'b',
    targetHandle: 'i',
  });

  it('leitet je Change ein Event mit origin ab, in Reihenfolge', () => {
    const got: [string, unknown][] = [];
    emitSingles((name, p) => void got.push([name, p]), stub, {
      origin: 'history',
      transient: false,
      changes: [
        { type: 'node.add', node: n('a') },
        { type: 'node.remove', id: 'b', prev: n('b') },
        { type: 'node.update', id: 'c', patch: { position: { x: 1, y: 1 }, data: 1 }, prev: {} },
        { type: 'edge.add', edge: e('x') },
        { type: 'edge.remove', id: 'y', prev: e('y') },
        { type: 'edge.update', id: 'z', patch: { label: 'L' }, prev: { label: '' } },
      ],
    });
    expect(got.map(([k]) => k)).toEqual([
      'nodeadd',
      'noderemove',
      'nodeupdate',
      'edgeadd',
      'edgeremove',
      'edgeupdate',
    ]);
    expect(got[0]?.[1]).toMatchObject({ origin: 'history', node: { id: 'a' } });
    expect(got[1]?.[1]).toMatchObject({ node: { id: 'b' } });
    expect(got[2]?.[1]).toMatchObject({ id: 'c', fields: ['position', 'data'] });
    expect(got[5]?.[1]).toMatchObject({ fields: ['label'], prev: { label: '' } });
  });

  it('transiente Sets loesen nichts aus', () => {
    const emit = vi.fn();
    emitSingles(emit, stub, {
      origin: 'user',
      transient: true,
      changes: [{ type: 'node.update', id: 'a', patch: { position: { x: 1, y: 1 } }, prev: {} }],
    });
    expect(emit).not.toHaveBeenCalled();
  });
});
