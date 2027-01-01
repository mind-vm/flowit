#!/usr/bin/env node
/**
 * Groessenbudget (FL-24, FL-37), gzip. Laeuft nach `npm run build`.
 * Zusaetzlich (P37): Core-IIFE (34 kB seit P79, 35 kB seit P75, 34 kB seit P72, 33 kB seit P70, 32 kB seit P45a; vorher 31 kB, FL-75, und 30 kB, FL-74) und jede Plugin-Datei in dist/plugins/ (6 kB, Blueprint 9 kB).
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const kB = 1024;

/** Plugin-Ordner `src/plugins/<name>/index.ts` (wie in build.mjs; dort laeuft beim Import der Build). */
const discoverPlugins = () => {
  const dir = join(root, 'src', 'plugins');
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'index.ts')))
    .map((e) => e.name)
    .sort();
};

const budgets = [
  { label: 'Core-ESM (ohne Plugins)', file: 'size/core.min.js', max: 33 * kB }, // P79 (2026-12-24): zurueck auf 33 kB, Floating-Geometrie im Plugin floating-edges, bei 32,57 kB; P75 (2026-12-23): 34 kB (plan-etappe9 Kap. 3), Floating Edges bei 33,22 kB; P70: 33 kB (plan-etappe8 Kap. 5), 31,36 kB; P45a, Web Component fuer subflows/runner (vorher 31 kB, FL-75)
  { label: 'IIFE gesamt', file: 'flowit.iife.js', max: 98 * kB }, // P80 (2027-01-01): 98 kB (plan-etappe10 Kap. 3), Plugins edge-traffic und edge-width bei 97,44 kB; P79 (2026-12-24): 96 kB bei 95,57 kB (die IIFE buendelt alle Plugins, das Auslagern spart hier nichts; P77/P78 kamen dazu); P75 (2026-12-23): 95 kB (plan-etappe9 Kap. 3), Floating Edges und Netzwerk-Layout bei 94,26 kB; P72 (2026-12-20): 92 kB (plan-etappe8 Kap. 5, Nachtrag) bei 90,20 kB; P69 (2026-12-20): 90 kB (plan-etappe8 Kap. 5, Frage 3), Plugin edge-actions bei 87,34 kB; P58 (2026-12-20): 87 kB (plan-etappe6 Kap. 5), Rahmen per parentId (FL-95) bei 85,09 kB, mit P59 85,42 kB; 0.6.2: 85 kB (FL-77 Wachstum ok; 0.6.1 lag mit Node 24 bei 83,98 kB); P45a 84 kB (vorher 80 kB, davor 75 kB, FL-76): mit Web Component fuer subflows/runner ca. 80,4 kB
  { label: 'CSS', file: 'flowit.css', max: 8 * kB }, // P56 (2026-12-19): 8 kB, Felder mit Ausgangswert (FL-92) bei 6,94 kB; P59 bringt kompakte Nodes (plan-etappe6 Kap. 5)
  { label: 'Thema shadcn', file: 'themes/shadcn.css', max: 1 * kB }, // P80 (2027-01-01), FL-116
];

/** Grenze je Plugin-Datei (FL-56): 6 kB, Blueprint 9 kB; format (dupliziert Blueprint-Kompatibilitaet) 10 kB, layout 7 kB. */
// P79 (2026-12-24): format 10 kB, layout 7 kB wieder (Netzwerk-Layout im Plugin network-layout), bei 9,71 bzw. 6,91 kB.
// layout 11 kB: P77 (2026-12-23), kompakte Rahmen (FL-111) bei 10,07 kB.
// format 13 kB, layout 10 kB: P75 (2026-12-23), Netzwerk-Layout (FL-110, plan-etappe9 Kap. 3) bei 12,31 bzw. 9,49 kB (vorher 9,58 bzw. 6,75 kB).
// export 7 kB: P59 (2026-12-20), kompakte Nodes im Export (FL-96, plan-etappe6 Kap. 5) bei 6,11 kB (vorher 5,84 kB).
const pluginMax = (name) => (({ blueprint: 9, export: 7, format: 10, layout: 7 })[name] ?? 6) * kB;

let failed = false;
const line = (ok, label, size, max) => {
  if (!ok) failed = true;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${label}: ${(size / kB).toFixed(2)} kB gzip (Budget ${max / kB} kB)`,
  );
};

for (const b of budgets) {
  const size = gzipSync(await readFile(join(dist, b.file)), { level: 9 }).length;
  line(size <= b.max, b.label, size, b.max);
}

// Core-IIFE (FL-56): ohne die eingebettete SRI-Tabelle gemessen; sie waechst mit der Zahl der Plugins und steht gesondert.
const integrity = JSON.parse(await readFile(join(dist, 'integrity.json'), 'utf8'));
let coreText = await readFile(join(dist, 'flowit.core.iife.js'), 'utf8');
const names = discoverPlugins();
let sriBytes = 0;
for (const n of names) {
  const h = integrity[`plugins/${n}.iife.js`];
  if (h && coreText.includes(h)) {
    coreText = coreText.replace(h, '');
    sriBytes += h.length;
  }
}
line(
  gzipSync(coreText, { level: 9 }).length <= 34 * kB, // P79 (2026-12-24): zurueck auf 34 kB bei 33,76 kB; P75 (2026-12-23): 35 kB (plan-etappe9 Kap. 3), Floating Edges bei 34,38 kB; P72 (2026-12-20): 34 kB (plan-etappe8 Kap. 5, Nachtrag), translateExtent/dragHandle bei 33,26 kB; P70 (2026-12-20): 33 kB (plan-etappe8 Kap. 5, Frage 3), hidden/visibility bei 32,52 kB; P45a 32 kB (vorher 31 kB, FL-75)
  'Core-IIFE (flowit.core.iife.js, ohne SRI-Tabelle)',
  gzipSync(coreText, { level: 9 }).length,
  34 * kB,
);
console.log(
  `     SRI-Tabelle im Core: ${names.length} Hashes, ${sriBytes} Zeichen (ca. ${(sriBytes / kB).toFixed(1)} kB roh)`,
);

for (const name of names) {
  const file = join(dist, 'plugins', `${name}.iife.js`);
  const size = gzipSync(await readFile(file), { level: 9 }).length;
  line(size <= pluginMax(name), `Plugin-Datei ${name}`, size, pluginMax(name));
}
if (failed) process.exit(1);
