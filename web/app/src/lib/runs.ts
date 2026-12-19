import { toJson } from '@bufbuild/protobuf';
import { ValueSchema } from '@bufbuild/protobuf/wkt';
import type { RunMessage } from '@mind-vm/flowit';
import { type RunCommandName, streamTransport } from '@mind-vm/flowit-react';
import type { RunMessage as ProtoRunMessage } from '@/gen/flowit/v1/flowit_pb';
import { RunCommand } from '@/gen/flowit/v1/flowit_pb';
import { runClient } from './api';

/**
 * Laufprotokoll aus Protobuf zurueck in `RunMessage` (FL-100): nur die Felder, die zum Typ gehoeren, damit der Runner
 * (`isRunMessage`) dieselben Objekte sieht wie ueber SSE oder WebSocket.
 */
export function fromProto(m: ProtoRunMessage): RunMessage | Record<string, unknown> {
  const out: Record<string, unknown> = { type: m.type, runId: m.runId };
  if (m.id) out.id = m.id;
  if (m.status) out.status = m.status;
  if (m.message || m.type === 'run.error') out.message = m.message;
  if (m.progress !== undefined) out.progress = m.progress;
  if (m.handle) out.handle = m.handle;
  if (m.type === 'node.output') out.value = m.value ? toJson(ValueSchema, m.value) : null;
  if (m.path.length > 0) out.path = [...m.path];
  return out;
}

const COMMANDS: Record<RunCommandName, RunCommand> = {
  stop: RunCommand.STOP,
  step: RunCommand.STEP,
  resume: RunCommand.RESUME,
};

/** Runner-Transport ueber den RunService: StartRun als Server-Stream, ControlRun als Rueckkanal. */
export const connectRunTransport = streamTransport({
  async *start(req, signal) {
    const stream = runClient.startRun(
      {
        runId: req.runId,
        flowJson: JSON.stringify(req.flow),
        inputs: req.inputs as never,
        step: req.step,
      },
      { signal },
    );
    for await (const res of stream) if (res.message) yield fromProto(res.message);
  },
  control: (cmd, runId) => runClient.controlRun({ runId, command: COMMANDS[cmd] }),
});
