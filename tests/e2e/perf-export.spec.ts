/**
 * P40: Export eines 10.000-Node-Flows (10.000 Nodes, 9.999 Edges, Culling aktiv). Das Plugin liest Daten und
 * Groessen aus dem Store, schaetzt nie gemessene Handles und baut ein SVG-Element je Node/Edge.
 *
 * Grenze: `toSVG` unter 2 s (Median aus drei Laeufen). Begruendung: Export ist eine einmalige Nutzeraktion
 * (Klick auf Download), kein Frame-Budget; gemessen sind auf einem aktuellen Laptop ca. 0,3 s (Chromium). Die Grenze
 * laesst Faktor 6 Luft fuer langsamere Maschinen und parallel laufende Tests, faengt aber Rueckfaelle wie
 * `getComputedStyle` je Node statt je Stilvariante (dann mehrere Sekunden) sicher ab.
 */
import { expect, test } from './fixtures';

type W = { Flowit: Record<string, any> };

test.describe.configure({ timeout: 120_000 });

test('10k-Flow: toSVG in vertretbarer Zeit, alle Nodes und Edges @perf', async ({ page }) => {
  await page.goto('/examples/export/');
  await expect(page.locator('#wf .flowit-node')).toHaveCount(5);
  const r = await page.evaluate(async () => {
    const { createFlow, plugins } = (window as unknown as W).Flowit;
    const host = document.createElement('div');
    host.style.cssText = 'height:500px;width:900px';
    document.body.append(host);
    const n = 10_000;
    const nodes = Array.from({ length: n }, (_, i) => ({
      id: `n${i}`,
      type: 'default',
      position: { x: (i % 100) * 220, y: Math.floor(i / 100) * 90 },
      data: { label: `Node ${i}` },
    }));
    const edges = nodes.slice(1).map((nd, i) => ({
      id: `e${i}`,
      source: `n${i}`,
      sourceHandle: 'out',
      target: nd.id,
      targetHandle: 'in',
      ...(i % 10 === 0 ? { label: `L${i}`, markerEnd: 'arrow-closed' } : {}),
    }));
    const f = createFlow(host, { nodes, edges, plugins: [plugins.export.exporter()] });
    await new Promise((res) => setTimeout(res, 1500)); // Erstaufbau
    const mounted = host.querySelectorAll('.flowit-node').length;
    const times: number[] = [];
    let svg: SVGSVGElement | null = null;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      svg = f.toSVG();
      times.push(performance.now() - t0);
    }
    const text = f.toSVGString();
    f.destroy();
    host.remove();
    times.sort((a, b) => a - b);
    return {
      mounted,
      median: Math.round(times[1] ?? 0),
      times: times.map(Math.round),
      kb: Math.round(text.length / 1024),
      nodes: svg?.querySelectorAll('[data-node]').length,
      edges: svg?.querySelectorAll('[data-edge]').length,
    };
  });
  console.log(`[perf-export] 10k: toSVG ${r.times.join('/')} ms (Median ${r.median}), ${r.kb} KB`);
  expect(r.mounted).toBeLessThan(10_000); // Culling aktiv: die meisten Nodes sind nicht gemountet
  expect(r.nodes).toBe(10_000);
  expect(r.edges).toBe(9_999);
  expect(r.median).toBeLessThan(2000);
});
