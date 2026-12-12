import { describe, expect, it } from 'vitest';
import { EDGE_STATUSES, NODE_STATUSES } from '../plugins/status/model.ts';
import { isRunMessage, type RunMessage } from './protocol.ts';

describe('isRunMessage', () => {
  const valid: RunMessage[] = [
    { type: 'run.start', runId: 'r1' },
    { type: 'node.status', runId: 'r1', id: 'a', status: 'running' },
    {
      type: 'node.status',
      runId: 'r1',
      id: 'a',
      status: 'error',
      message: 'kaputt',
      progress: 0.5,
    },
    { type: 'edge.status', runId: 'r1', id: 'e1', status: 'active' },
    { type: 'node.output', runId: 'r1', id: 'a', handle: 'out', value: { n: 1 } },
    { type: 'node.output', runId: 'r1', id: 'a', handle: 'out', value: null },
    { type: 'run.end', runId: 'r1' },
    { type: 'run.error', runId: 'r1', message: 'Abbruch' },
    // Ebene eines Unter-Flows (FL-91)
    { type: 'node.status', runId: 'r1', id: 'a', status: 'done', path: ['s1', 's2'] },
    { type: 'edge.status', runId: 'r1', id: 'e1', status: 'done', path: ['s1'] },
    { type: 'node.output', runId: 'r1', id: 'a', handle: 'out', value: 1, path: [] },
  ];

  it('akzeptiert alle Nachrichtentypen', () => {
    for (const m of valid) expect(isRunMessage(m), m.type).toBe(true);
    // Zusaetzliche Felder sind erlaubt.
    expect(isRunMessage({ type: 'run.start', runId: 'r', at: 1 })).toBe(true);
  });

  it('kennt dieselben Status-Werte wie das Plugin status', () => {
    for (const status of NODE_STATUSES)
      expect(isRunMessage({ type: 'node.status', runId: 'r', id: 'a', status })).toBe(true);
    for (const status of EDGE_STATUSES)
      expect(isRunMessage({ type: 'edge.status', runId: 'r', id: 'e', status })).toBe(true);
  });

  it('lehnt Ungueltiges ab', () => {
    const bad: unknown[] = [
      null,
      'run.start',
      [],
      { type: 'run.start' },
      { type: 'run.start', runId: '' },
      { type: 'run.unknown', runId: 'r' },
      { type: 'run.error', runId: 'r' },
      { type: 'node.status', runId: 'r', id: 'a', status: 'flying' },
      { type: 'node.status', runId: 'r', status: 'done' },
      { type: 'node.status', runId: 'r', id: 'a', status: 'done', progress: 2 },
      { type: 'node.status', runId: 'r', id: 'a', status: 'done', message: 3 },
      { type: 'edge.status', runId: 'r', id: 'e', status: 'running' },
      { type: 'node.output', runId: 'r', id: 'a', handle: 'out' },
      { type: 'node.output', runId: 'r', id: 'a', value: 1 },
      { type: 'node.status', runId: 'r', id: 'a', status: 'done', path: 's1' },
      { type: 'edge.status', runId: 'r', id: 'e', status: 'done', path: [''] },
      { type: 'node.output', runId: 'r', id: 'a', handle: 'out', value: 1, path: [1] },
    ];
    for (const m of bad) expect(isRunMessage(m), JSON.stringify(m)).toBe(false);
  });
});
