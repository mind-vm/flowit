import type { RunRequest } from '@mind-vm/flowit';
import { describe, expect, it, vi } from 'vitest';
import { streamTransport } from './transport.ts';

const req: RunRequest = {
  runId: 'r1',
  flow: { version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
  inputs: {},
  step: false,
};

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('streamTransport', () => {
  it('reicht Nachrichten durch und endet mit run.end ohne fail', async () => {
    const sink = { message: vi.fn(), fail: vi.fn() };
    const t = streamTransport({
      async *start() {
        yield { type: 'run.start', runId: 'r1' };
        yield { type: 'run.end', runId: 'r1' };
        yield { type: 'node.status', runId: 'r1', id: 'x', status: 'done' };
      },
      control: vi.fn(async () => {}),
    });
    t(req, sink);
    await tick();
    expect(sink.message.mock.calls.map((c) => c[0].type)).toEqual(['run.start', 'run.end']);
    expect(sink.fail).not.toHaveBeenCalled();
  });

  it('meldet connection lost, wenn der Strom ohne Ende abbricht', async () => {
    const sink = { message: vi.fn(), fail: vi.fn() };
    const t = streamTransport({
      async *start() {
        yield { type: 'run.start', runId: 'r1' };
        throw new Error('boom');
      },
      control: async () => {},
    });
    t(req, sink);
    await tick();
    expect(sink.fail).toHaveBeenCalledWith('connection lost: boom');
  });

  it('schickt Steuerbefehle mit der Lauf-ID und bricht bei close ab', async () => {
    const sink = { message: vi.fn(), fail: vi.fn() };
    const control = vi.fn(async () => {});
    let signal: AbortSignal | undefined;
    const t = streamTransport({
      async *start(_r, s) {
        signal = s;
        yield { type: 'run.start', runId: 'r1' };
        await new Promise((r) => s.addEventListener('abort', r));
      },
      control,
    });
    const c = t(req, sink);
    await tick();
    c.step();
    c.stop();
    expect(control.mock.calls).toEqual([
      ['step', 'r1'],
      ['stop', 'r1'],
    ]);
    c.close();
    await tick();
    expect(signal?.aborted).toBe(true);
    expect(sink.fail).not.toHaveBeenCalled();
  });

  it('beendet den Lauf, wenn ein Steuerbefehl scheitert', async () => {
    const sink = { message: vi.fn(), fail: vi.fn() };
    const t = streamTransport({
      async *start(_r, s) {
        yield { type: 'run.start', runId: 'r1' };
        await new Promise((r) => s.addEventListener('abort', r));
      },
      control: async () => {
        throw new Error('nope');
      },
    });
    const c = t(req, sink);
    await tick();
    c.resume();
    await tick();
    expect(sink.fail).toHaveBeenCalledWith('control failed: nope');
  });
});
