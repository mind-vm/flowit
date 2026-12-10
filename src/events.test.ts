import { describe, expect, it, vi } from 'vitest';
import { createEmitter } from './events.ts';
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
