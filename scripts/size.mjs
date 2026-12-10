#!/usr/bin/env node
/** Groessenbudget (FL-24), gzip. Laeuft nach `npm run build`. */
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const dist = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist');
const kB = 1024;

const budgets = [
  { label: 'Core-ESM (ohne Plugins)', file: 'size/core.min.js', max: 24 * kB },
  { label: 'IIFE gesamt', file: 'flowit.iife.js', max: 35 * kB },
  { label: 'CSS', file: 'flowit.css', max: 6 * kB },
];

let failed = false;
for (const b of budgets) {
  const size = gzipSync(await readFile(join(dist, b.file)), { level: 9 }).length;
  const ok = size <= b.max;
  if (!ok) failed = true;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${b.label}: ${(size / kB).toFixed(2)} kB gzip (Budget ${b.max / kB} kB)`,
  );
}
if (failed) process.exit(1);
