import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validate } from '../plugins/format/validate.ts';
import { checkCase, type EngineCase, runCase } from './cases.ts';
import { isRunMessage, type RunMessage } from './protocol.ts';

/** Konformitaetsfaelle (tests/engine-cases/*.json) gegen die JS-Referenz-Engine. */
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../tests/engine-cases');
const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
const cases = files.map((f) => [f, JSON.parse(readFileSync(join(dir, f), 'utf8'))] as const);

describe('Konformitaetsfaelle', () => {
  it('mindestens 8 Faelle, Namen eindeutig, Dateinamen nach README', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
    const names = cases.map(([, c]) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const f of files) expect(f).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.json$/);
  });

  for (const [file, c] of cases as (readonly [string, EngineCase])[]) {
    it(`${file}: ${c.name}`, async () => {
      // Handles definiert die Engine (Ops), nicht der Editor: nur die Struktur zaehlt.
      for (const f of [c.flow, ...Object.values(c.flows ?? {})]) {
        const errors = validate(f).errors.filter((e) => e.code !== 'unknown-handle');
        expect(errors).toEqual([]);
      }
      expect(c.inputs).toBeTypeOf('object');
      for (const m of c.expect) {
        expect(isRunMessage(m), JSON.stringify(m)).toBe(true);
        expect(m.runId).toBe('$run');
      }
      const { messages, steps } = await runCase(c);
      expect(checkCase(c, messages, steps)).toEqual([]);
    });
  }
});

describe('Vergleich (checkCase)', () => {
  const c = cases.find(([f]) => f === 'merge.json')?.[1] as EngineCase;
  const sub = (l: RunMessage[]) => l.map((m) => ({ ...m, runId: 'r1' }) as RunMessage);

  it('erlaubt andere Verschraenkung unabhaengiger Nodes', () => {
    const l = sub(c.expect);
    // x und y tauschen (unabhaengige Quellen)
    const ix = l.findIndex((m) => m.type === 'node.status' && m.id === 'x');
    const iy = l.findIndex((m) => m.type === 'node.status' && m.id === 'y');
    [l[ix], l[iy]] = [l[iy] as RunMessage, l[ix] as RunMessage];
    expect(checkCase(c, l)).toEqual([]);
  });

  it('erkennt fehlende, ueberzaehlige und falsch geordnete Nachrichten', () => {
    const l = sub(c.expect);
    expect(checkCase(c, l.slice(0, -1)).length).toBeGreaterThan(0);
    expect(
      checkCase(c, [...l.slice(0, -1), { type: 'run.end', runId: 'r1' }, l.at(-1) as RunMessage])
        .length,
    ).toBeGreaterThan(0);
    const swapped = [...l];
    const run = swapped.findIndex(
      (m) => m.type === 'node.status' && m.id === 'sum' && m.status === 'running',
    );
    const out = swapped.findIndex((m) => m.type === 'node.output' && m.id === 'x');
    [swapped[run], swapped[out]] = [swapped[out] as RunMessage, swapped[run] as RunMessage];
    expect(checkCase(c, swapped).join()).toMatch(/Ursache|Reihenfolge/);
  });

  it('ordnet wiederholte Nachrichten nach ihrer Zaehlung (Schleifen)', () => {
    const lc = cases.find(([f]) => f === 'loop-for-each.json')?.[1] as EngineCase;
    const l = sub(lc.expect);
    expect(checkCase(lc, l)).toEqual([]);
    // zwei Durchlaeufe vertauschen: Multimenge gleich, Folge je Node falsch
    const i10 = l.findIndex((m) => m.type === 'node.output' && m.id === 'show' && m.value === 10);
    const i20 = l.findIndex((m) => m.type === 'node.output' && m.id === 'show' && m.value === 20);
    [l[i10], l[i20]] = [l[i20] as RunMessage, l[i10] as RunMessage];
    expect(checkCase(lc, l).join()).toMatch(/Reihenfolge n:show/);
    // ein Durchlauf zu wenig
    const less = sub(lc.expect);
    less.splice(
      less.findIndex((m) => m.type === 'node.output' && m.id === 'show' && m.value === 30),
      1,
    );
    expect(checkCase(lc, less).join()).toMatch(/fehlt/);
  });

  it('trennt Ebenen ueber path (gleiche IDs auf verschiedenen Ebenen)', () => {
    const nc = cases.find(([f]) => f === 'subflow-nested.json')?.[1] as EngineCase;
    const l = sub(nc.expect);
    expect(checkCase(nc, l)).toEqual([]);
    // path: [] gilt als Wurzel
    expect(
      checkCase(
        nc,
        l.map((m) => ('path' in m ? m : { ...m, path: [] }) as RunMessage),
      ),
    ).toEqual([]);
    // innere Nachricht ohne path: fehlt auf der Ebene, zu viel auf der Wurzel
    const i = l.findIndex((m) => m.type === 'node.output' && m.id === 'dbl');
    const { path: _, ...root } = l[i] as RunMessage & { path?: string[] };
    const moved = [...l];
    moved[i] = root as RunMessage;
    expect(checkCase(nc, moved).join()).toMatch(/fehlt.*zu viel/);
    // Folge je Node gilt je Ebene: x der inneren Ebene vor x der aeusseren ist erlaubt, innerhalb einer Ebene nicht
    const x = (path: string, status: string) =>
      l.findIndex(
        (m) =>
          m.type === 'node.status' &&
          m.id === 'x' &&
          m.status === status &&
          (m as { path?: string[] }).path?.join('/') === path,
      );
    const sw = [...l];
    const [a, b] = [x('s1/s2', 'queued'), x('s1/s2', 'done')];
    [sw[a], sw[b]] = [sw[b] as RunMessage, sw[a] as RunMessage];
    expect(checkCase(nc, sw).join()).toMatch(/Reihenfolge n:s1\/s2#x/);
  });

  it('ignoriert Zwischenstaende mit Fortschritt', () => {
    const l = sub(c.expect);
    const i = l.findIndex(
      (m) => m.type === 'node.status' && m.id === 'sum' && m.status === 'running',
    );
    l.splice(i + 1, 0, {
      type: 'node.status',
      runId: 'r1',
      id: 'sum',
      status: 'running',
      progress: 0.5,
    });
    expect(checkCase(c, l)).toEqual([]);
  });
});
