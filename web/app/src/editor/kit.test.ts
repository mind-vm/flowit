import { describe, expect, it } from 'vitest';
import { persists } from './kit';

const node = { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {} };
const move = {
  type: 'node.update' as const,
  id: 'a',
  patch: { position: { x: 1, y: 1 } },
  prev: {},
};

describe('persists', () => {
  it('speichert Dokumentaenderungen, aber keine Drag-Frames', () => {
    expect(
      persists({ origin: 'user', transient: false, changes: [{ type: 'node.add', node }] }),
    ).toBe(true);
    expect(persists({ origin: 'user', transient: true, changes: [move] })).toBe(false);
    expect(persists({ origin: 'user', transient: false, changes: [move] })).toBe(true);
    expect(persists({ origin: 'api', transient: false, changes: [] })).toBe(false);
  });
});
