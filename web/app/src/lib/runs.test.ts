import { create } from '@bufbuild/protobuf';
import { ValueSchema } from '@bufbuild/protobuf/wkt';
import { isRunMessage } from '@mind-vm/flowit';
import { describe, expect, it } from 'vitest';
import { RunMessageSchema } from '@/gen/flowit/v1/flowit_pb';
import { fromProto } from './runs';

const msg = (init: Parameters<typeof create<typeof RunMessageSchema>>[1]) =>
  fromProto(create(RunMessageSchema, init));

describe('fromProto', () => {
  it('liefert gueltige RunMessages mit nur den Feldern des Typs', () => {
    expect(msg({ type: 'run.start', runId: 'r' })).toEqual({ type: 'run.start', runId: 'r' });
    const status = msg({
      type: 'node.status',
      runId: 'r',
      id: 'a',
      status: 'running',
      progress: 0.5,
      path: ['sub'],
    });
    expect(status).toEqual({
      type: 'node.status',
      runId: 'r',
      id: 'a',
      status: 'running',
      progress: 0.5,
      path: ['sub'],
    });
    expect(isRunMessage(status)).toBe(true);
    expect(msg({ type: 'run.error', runId: 'r', message: '' })).toEqual({
      type: 'run.error',
      runId: 'r',
      message: '',
    });
  });

  it('wandelt Ausgabewerte in JSON, auch null', () => {
    const v = create(ValueSchema, { kind: { case: 'numberValue', value: 84 } });
    expect(msg({ type: 'node.output', runId: 'r', id: 'show', handle: 'out', value: v })).toEqual({
      type: 'node.output',
      runId: 'r',
      id: 'show',
      handle: 'out',
      value: 84,
    });
    const nul = msg({ type: 'node.output', runId: 'r', id: 'show', handle: 'out' });
    expect(nul).toHaveProperty('value', null);
    expect(isRunMessage(nul)).toBe(true);
  });
});
