/**
 * P80 (FL-114): 200 Kanten mit Verkehr (Demo `/examples/traffic/?edges=200`, alle sichtbar). Gemessen wird die Arbeit
 * des Main-Threads je Frame (CDP), nicht nur die Bildrate: die haengt auf einem ausgelasteten Rechner an fremder Last.
 */
import { expect, test } from './fixtures';
import { report, settle } from './perf-helpers';

test('200 Kanten mit Punkten: Main-Thread <= 8 ms je Frame', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/examples/traffic/?edges=200');
  await expect(page.locator('.flowit-edge-traffic').nth(150)).toBeAttached({ timeout: 20_000 });
  await settle(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const of = (n: string) => (metrics.find((m) => m.name === n)?.value ?? 0) * 1000;
    return { task: of('TaskDuration'), script: of('ScriptDuration') };
  };
  const runs = [];
  for (let i = 0; i < 2; i++) {
    const a = await read();
    const frames = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let n = 0;
          const start = performance.now();
          const tick = (t: number) => {
            n++;
            if (t - start < 3000) requestAnimationFrame(tick);
            else resolve(n);
          };
          requestAnimationFrame(tick);
        }),
    );
    const b = await read();
    const per = (v: number) => Math.round((v / frames) * 100) / 100;
    runs.push({
      fps: Math.round(frames / 3),
      taskMs: per(b.task - a.task),
      scriptMs: per(b.script - a.script),
    });
  }
  const dots = await page
    .locator('.flowit-edge-traffic')
    .evaluateAll((els) =>
      els.reduce((n, e) => n + (e.getAttribute('stroke-dasharray') ?? '').split(' ').length / 2, 0),
    );
  report('Verkehr auf 200 Kanten', { dots, runs });
  expect(dots).toBeLessThanOrEqual(600);
  expect(Math.min(...runs.map((r) => r.taskMs))).toBeLessThanOrEqual(8);
  expect(consoleErrors).toEqual([]);
});
