/**
 * Gemeinsame Messhilfen der Perf-Specs (FL-38, P22). Aus `perf.spec.ts` herausgeloest, damit P23, P25 und P26
 * dieselben Gesten und Zahlen verwenden. Messmethode: Long Tasks (PerformanceObserver) und Frame-Abstaende (rAF)
 * waehrend einer Mausgeste, je Geste ein Aufwaermlauf und zwei Messlaeufe (bester zaehlt), plus `TaskDuration`
 * je Mausbewegung ueber CDP (`Performance.getMetrics`).
 */
import type { Page } from '@playwright/test';
import { test } from './fixtures';

export type Pos = { x: number; y: number };
export type Stats = {
  frames: number;
  meanMs: number;
  p95Ms: number;
  maxMs: number;
  longTasks: number;
  maxLongTaskMs: number;
  wallMs: number;
};
type Meas = { frames: number[]; tasks: number[]; stop: boolean; po: PerformanceObserver };
type W = { __m: Meas };

/** Misst in der Seite Frame-Abstaende (rAF) und Long Tasks waehrend einer Mausgeste. */
export async function gesture(
  page: Page,
  steps: Pos[],
  kind: 'drag' | 'hover' | 'wheel' = 'drag',
): Promise<Stats> {
  await page.evaluate(() => {
    const m: Meas = { frames: [], tasks: [], stop: false, po: new PerformanceObserver(() => {}) };
    m.po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) m.tasks.push(e.duration);
    });
    m.po.observe({ entryTypes: ['longtask'] });
    let last = performance.now();
    const tick = (t: number) => {
      m.frames.push(t - last);
      last = t;
      if (!m.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    (window as unknown as W).__m = m;
  });
  const t0 = Date.now();
  await page.mouse.move(steps[0]?.x ?? 0, steps[0]?.y ?? 0);
  if (kind === 'wheel') {
    // 60 Wheel-Events: erst hinein-, dann herauszoomen
    for (let i = 0; i < 60; i++) await page.mouse.wheel(0, i < 30 ? -40 : 40);
  } else {
    if (kind === 'drag') await page.mouse.down();
    for (const s of steps.slice(1)) await page.mouse.move(s.x, s.y);
    if (kind === 'drag') await page.mouse.up();
  }
  const wallMs = Date.now() - t0;
  const stats = await page.evaluate(() => {
    const m = (window as unknown as W).__m;
    m.stop = true;
    m.po.disconnect();
    const f = m.frames.slice(1).sort((a, b) => a - b);
    const at = (q: number) => f[Math.min(f.length - 1, Math.floor(f.length * q))] ?? 0;
    return {
      frames: f.length,
      meanMs: Math.round((f.reduce((a, b) => a + b, 0) / Math.max(1, f.length)) * 10) / 10,
      p95Ms: Math.round(at(0.95) * 10) / 10,
      maxMs: Math.round((f[f.length - 1] ?? 0) * 10) / 10,
      longTasks: m.tasks.length,
      maxLongTaskMs: Math.round(Math.max(0, ...m.tasks)),
    };
  });
  return { ...stats, wallMs };
}

/** Wartet, bis >= 1 s lang kein Long Task mehr kam (Ladearbeit soll nicht ins Messfenster fallen). */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let timer = setTimeout(done, 1000);
        const po = new PerformanceObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(done, 1000);
        });
        po.observe({ entryTypes: ['longtask'] });
        const cap = setTimeout(done, 20_000);
        function done() {
          clearTimeout(timer);
          clearTimeout(cap);
          po.disconnect();
          resolve();
        }
      }),
  );
}

export const report = (name: string, s: unknown) => {
  const text = `${name}: ${JSON.stringify(s)}`;
  console.log(`[perf] ${text}`);
  test.info().annotations.push({ type: 'perf', description: text });
};

// Bester der zwei Laeufe: andere parallele Specs koennen einen einzelnen Lauf stoeren, eine echte
// Regression (Teilbaum-Recalc, >= 70 ms je Frame) trifft beide Laeufe.
export const best = (runs: Stats[]) => Math.min(...runs.map((r) => r.maxLongTaskMs));

/** Parameter der Stress-Demo (`examples/stress/`). */
export interface StressOptions {
  nodes?: number;
  edges?: number;
  /** `culling=0|1|auto`; ohne Angabe `auto` der Demo. */
  culling?: '0' | '1' | 'auto';
  lod?: boolean;
  minimap?: boolean;
  boxselect?: boolean;
  /** `false` = ohne Tabler (`tabler=0`). Default `true`. */
  tabler?: boolean;
}

/** Fensterobjekt der Stress-Demo. */
export interface StressWindow {
  stress: {
    nodes: number;
    edges: number;
    createMs: number;
    /** ms von `createFlow` bis Event `rendered`; `null` davor. */
    readyMs: number | null;
    /** Aktuell gemountete (nicht `hidden`) Nodes im DOM. */
    mountedNodes(): number;
    fps: number;
  };
}

/** Oeffnet die Stress-Demo und wartet auf `rendered` (nicht auf alle Nodes im DOM). Gibt die Wartezeit in ms. */
export async function openStress(page: Page, o: StressOptions = {}): Promise<number> {
  const q = new URLSearchParams();
  q.set('nodes', String(o.nodes ?? 2000));
  q.set('edges', String(o.edges ?? o.nodes ?? 2000));
  if (o.culling) q.set('culling', o.culling);
  if (o.lod) q.set('lod', '1');
  if (o.minimap) q.set('minimap', '1');
  if (o.boxselect) q.set('boxselect', '1');
  if (o.tabler === false) q.set('tabler', '0');
  const t0 = Date.now();
  await page.goto(`/examples/stress/?${q}`);
  await page.waitForFunction(
    () => (window as unknown as StressWindow).stress?.readyMs != null,
    undefined,
    { timeout: 60_000 },
  );
  return Date.now() - t0;
}

/**
 * Mittlere `TaskDuration` (ms) je Mausbewegung ohne Taste ueber `path` (CDP `Performance.getMetrics`):
 * misst Hit-Test, Style und Paint der Hover-Bewegung, nicht nur Long Tasks.
 */
export async function taskPerMove(page: Page, path: Pos[]): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Performance.enable');
    const read = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics');
      return metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0;
    };
    await page.mouse.move(path[0]?.x ?? 0, path[0]?.y ?? 0);
    await page.waitForTimeout(100);
    const before = await read();
    for (const p of path.slice(1)) await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(100);
    const after = await read();
    return Math.round((((after - before) * 1000) / Math.max(1, path.length - 1)) * 10) / 10;
  } finally {
    await cdp.detach();
  }
}
