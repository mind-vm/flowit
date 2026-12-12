/**
 * Konformitaetsfaelle (P43): Test-Node-Typen (`op`) und der Vergleich nach `tests/engine-cases/README.md`.
 * Nur fuer Tests (`cases.test.ts`) und als Vorlage fuer Engines in anderen Sprachen; nicht in einem Bundle.
 */

import type { FlowJSON } from '../types.ts';
import { createEngine, type EngineNodeType, execPins } from './engine.ts';
import type { RunMessage } from './protocol.ts';

export interface EngineCase {
  name: string;
  description?: string;
  flow: Pick<FlowJSON, 'nodes' | 'edges'>;
  /** Unter-Flows nach Flow-ID (FL-90); mit `flows` laeuft der Fall mit `resolve`. */
  flows?: Record<string, Pick<FlowJSON, 'nodes' | 'edges'>>;
  inputs: Record<string, Record<string, unknown>>;
  expect: RunMessage[];
  options?: {
    step?: boolean;
    steps?: number;
    stopAt?: string;
    maxIterations?: number;
    maxDepth?: number;
  };
}

/** Lauf-Variablen der Operationen `set`/`get`, je Lauf-ID. */
const vars = new Map<string, Map<string, unknown>>();
const varsOf = (runId: string) => {
  const m = vars.get(runId) ?? new Map<string, unknown>();
  vars.set(runId, m);
  return m;
};
const nameOf = (data: unknown) => String((data as { name?: unknown } | undefined)?.name ?? '');

const flat = (i: Record<string, unknown>): unknown[] => Object.values(i).flat();

/** Die deklarativen Test-Operationen der Faelle (`data.op`), Bedeutung siehe README. */
export const CASE_OPS: Record<string, EngineNodeType> = {
  const: (i) => ({ out: i.value }),
  add: (i) => ({ out: flat(i).reduce((a: number, v) => a + Number(v), 0) }),
  mul: (i) => ({ out: flat(i).reduce((a: number, v) => a * Number(v), 1) }),
  divmod: (i) => ({
    q: Math.trunc(Number(i.a) / Number(i.b)),
    r: Number(i.a) % Number(i.b),
  }),
  fail: (_i, ctx) => {
    throw new Error(String((ctx.node.data as { message?: unknown }).message ?? 'fail'));
  },
  delay: (i, ctx) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(
        () => resolve({ out: i.in }),
        Number((ctx.node.data as { ms?: unknown }).ms ?? 0),
      );
      ctx.signal.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new Error('aborted'));
      });
    }),
  gate: (i) => (i.open ? { out: i.in } : {}),
  warn: (i, ctx) => {
    ctx.warn(String((ctx.node.data as { message?: unknown }).message ?? 'warn'));
    return { out: i.value };
  },
  sink: () => ({}),
  start: () => ({}),
  print: (i) => ({ out: i.value }),
  branch: (i) => ({ true: !!i.cond, false: !i.cond }),
  sequence: () => ({}),
  set: (i, ctx) => {
    varsOf(ctx.runId).set(nameOf(ctx.node.data), i.value);
    return { out: i.value };
  },
  get: (_i, ctx) => ({ out: varsOf(ctx.runId).get(nameOf(ctx.node.data)) }),
};

const RUN = '$run';
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Fuehrt einen Fall mit der JS-Engine aus; liefert die Nachrichten und die Zahl der `step()`-Aufrufe. */
export async function runCase(c: EngineCase): Promise<{ messages: RunMessage[]; steps: number }> {
  const flows = c.flows;
  const engine = createEngine({
    nodeTypes: CASE_OPS,
    ...(flows && {
      resolve: async (id: string) => {
        const f = Object.hasOwn(flows, id) ? flows[id] : undefined;
        if (!f) throw new Error(`unknown flow "${id}"`);
        return structuredClone(f);
      },
    }),
  });
  const o = c.options ?? {};
  const run = engine.start(c.flow, {
    inputs: c.inputs,
    step: o.step,
    maxIterations: o.maxIterations,
    maxDepth: o.maxDepth,
    onMessage: (m) => {
      if (o.stopAt && m.type === 'node.status' && m.id === o.stopAt && m.status === 'running')
        setTimeout(() => run.stop(), 0);
    },
  });
  let steps = 0;
  if (o.step) {
    while (run.state !== 'done') {
      await tick();
      if (run.state === 'paused') {
        run.step();
        steps++;
      }
    }
  }
  await run.done;
  vars.delete(run.runId);
  return { messages: [...run.messages], steps };
}

/** Ebene einer Nachricht (FL-91): `path` als Text, Wurzel leer. */
const levelOf = (m: RunMessage): string =>
  'path' in m && Array.isArray(m.path) ? m.path.join('/') : '';
/** Node bzw. Edge einer Nachricht, eindeutig ueber Ebenen (`n:` bzw. `e:`, Ebene, `#`, ID). */
const key = (m: RunMessage): string | undefined =>
  m.type === 'node.status' || m.type === 'node.output'
    ? `n:${levelOf(m)}#${m.id}`
    : m.type === 'edge.status'
      ? `e:${levelOf(m)}#${m.id}`
      : undefined;
const label = (k: string) => k.replace(/^([ne]):#/, '$1:');

/** `path: []` ist die Wurzel wie ein fehlendes `path`. */
const normalize = (m: RunMessage): RunMessage => {
  if (!('path' in m) || !Array.isArray(m.path) || m.path.length) return m;
  const { path: _, ...rest } = m;
  return rest as RunMessage;
};

/**
 * Ebenen eines Falls: Wurzel (`''`) und je `path` aus `expect` der Unter-Flow, den die Subflow-Nodes entlang des
 * Pfades ueber `data.flowId` und `flows` erreichen.
 */
function levelsOf(c: EngineCase): Map<string, { path: string[]; flow: EngineCase['flow'] }> {
  const out = new Map<string, { path: string[]; flow: EngineCase['flow'] }>([
    ['', { path: [], flow: c.flow }],
  ]);
  for (const m of c.expect) {
    const path = 'path' in m && Array.isArray(m.path) ? m.path : [];
    let flow: EngineCase['flow'] | undefined = c.flow;
    for (const id of path) {
      const fid: unknown = (
        flow?.nodes.find((n) => n.id === id)?.data as { flowId?: unknown } | undefined
      )?.flowId;
      flow =
        typeof fid === 'string' && c.flows && Object.hasOwn(c.flows, fid)
          ? c.flows[fid]
          : undefined;
    }
    if (flow) out.set(path.join('/'), { path, flow });
  }
  return out;
}

/** Feldweiser Vergleich; `message`/`progress` an `node.status` nur, wenn `expect` sie nennt. */
export function sameMessage(exp: RunMessage, act: RunMessage): boolean {
  const a = act as Record<string, unknown>;
  for (const [k, v] of Object.entries(exp)) {
    if (k === 'runId') continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(v)) return false;
  }
  for (const k of Object.keys(a)) {
    if (k === 'runId' || k in exp) continue;
    if (exp.type === 'node.status' && (k === 'message' || k === 'progress')) continue;
    return false;
  }
  return true;
}

/** Entfernt Zwischenstaende: `node.status`, das den vorigen Status desselben Nodes wiederholt. */
export function dropIntermediate(list: readonly RunMessage[]): RunMessage[] {
  const prev = new Map<string, string>();
  return list.filter((m) => {
    if (m.type !== 'node.status') return true;
    const k = key(m) as string;
    const p = prev.get(k);
    prev.set(k, m.status);
    return p !== m.status;
  });
}

/**
 * Prueft eine Nachrichtenfolge gegen einen Fall (Regeln 1–7 des README). Liefert die Verstoesse (leer = konform).
 */
export function checkCase(c: EngineCase, raw: readonly RunMessage[], steps = 0): string[] {
  const errs: string[] = [];
  const exp = c.expect.map(normalize);
  if (raw.length === 0) return ['keine Nachrichten'];
  const runId = raw[0]?.runId;
  if (raw.some((m) => m.runId !== runId)) errs.push('runId wechselt');
  // 1. Rahmen
  if (raw[0]?.type !== 'run.start') errs.push('erste Nachricht ist nicht run.start');
  const ends = raw.filter((m) => m.type === 'run.end' || m.type === 'run.error');
  const lastType = raw[raw.length - 1]?.type;
  if (ends.length !== 1 || (lastType !== 'run.end' && lastType !== 'run.error'))
    errs.push('nicht genau ein run.end/run.error am Ende');
  if (raw.filter((m) => m.type === 'run.start').length !== 1)
    errs.push('nicht genau ein run.start');
  const act = dropIntermediate(raw.map(normalize));
  // 6. Vollstaendig (Multimenge)
  const used = new Set<number>();
  const pos: number[] = [];
  for (const e of exp) {
    const i = act.findIndex((a, j) => !used.has(j) && sameMessage(e, a));
    if (i < 0) errs.push(`fehlt: ${JSON.stringify({ ...e, runId: RUN })}`);
    else used.add(i);
    pos.push(i);
  }
  act.forEach((a, j) => {
    if (!used.has(j)) errs.push(`zu viel: ${JSON.stringify({ ...a, runId: RUN })}`);
  });
  if (errs.length) return errs;
  // 2./3. Je Node und je Edge streng geordnet
  const groups = new Map<string, RunMessage[]>();
  for (const m of act) {
    const k = key(m);
    if (k) groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  for (const [k, list] of groups) {
    const want = exp.filter((m) => key(m) === k);
    if (!want.every((w, i) => list[i] && sameMessage(w, list[i] as RunMessage)))
      errs.push(
        `Reihenfolge ${label(k)}: ${list.map((m) => ('status' in m ? m.status : m.type)).join(' > ')}`,
      );
  }
  // 4. Ursache vor Wirkung (entlang jeder Edge, je Ebene)
  const at = (pred: (m: RunMessage) => boolean): [number, number] => {
    const ei = exp.findIndex(pred);
    return [ei, ei < 0 ? -1 : (pos[ei] as number)];
  };
  const levels = levelsOf(c);
  for (const [lv, { flow }] of levels) {
    const here = (m: RunMessage, id: string) => 'id' in m && m.id === id && levelOf(m) === lv;
    const pins = new Map(flow.nodes.map((n) => [n.id, execPins(n)]));
    for (const e of flow.edges) {
      const exec = pins.get(e.source)?.out.includes(e.sourceHandle);
      const cause = exec
        ? at(
            (m) =>
              m.type === 'node.status' &&
              here(m, e.source) &&
              (m.status === 'done' || m.status === 'warning'),
          )
        : at((m) => m.type === 'node.output' && here(m, e.source) && m.handle === e.sourceHandle);
      const effects = [
        at((m) => m.type === 'edge.status' && here(m, e.id)),
        at((m) => m.type === 'node.status' && here(m, e.target) && m.status === 'running'),
      ];
      for (const [ei, ai] of effects)
        if (cause[0] >= 0 && ei > cause[0] && ai < cause[1])
          errs.push(`Ursache vor Wirkung verletzt an Edge ${lv ? `${lv}#` : ''}${e.id}`);
    }
  }
  // 5. Streng geordnete running-Folgen: Einzelschritt (alle Ebenen) bzw. Controlflow (je Ebene und Start-Node
  // erreichbare Exec-Nodes)
  const runningOrder = (ids: Set<string> | null) => {
    const pick = (l: readonly RunMessage[]) =>
      l
        .filter(
          (m) =>
            m.type === 'node.status' &&
            m.status === 'running' &&
            (!ids || ids.has(key(m) as string)),
        )
        .map((m) => label(key(m) as string));
    const a = pick(act).join(',');
    const w = pick(exp).join(',');
    if (a !== w) errs.push(`running-Reihenfolge: ${a} statt ${w}`);
  };
  if (c.options?.step) runningOrder(null);
  for (const [lv, { flow }] of levels) {
    const pins = new Map(flow.nodes.map((n) => [n.id, execPins(n)]));
    for (const n of flow.nodes) {
      const p = pins.get(n.id);
      if (!p || p.in.length > 0 || p.out.length === 0) continue;
      const chain = new Set([n.id]);
      const todo = [n.id];
      while (todo.length) {
        const id = todo.pop() as string;
        for (const e of flow.edges)
          if (
            e.source === id &&
            pins.get(id)?.out.includes(e.sourceHandle) &&
            !chain.has(e.target)
          ) {
            chain.add(e.target);
            todo.push(e.target);
          }
      }
      runningOrder(new Set([...chain].map((id) => `n:${lv}#${id}`)));
    }
  }
  if (c.options?.steps !== undefined && steps !== c.options.steps)
    errs.push(`step()-Aufrufe: ${steps} statt ${c.options.steps}`);
  return errs;
}
