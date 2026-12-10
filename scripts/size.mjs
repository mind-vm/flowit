#!/usr/bin/env node
/**
 * Groessenbudget (FL-24, FL-37), gzip. Laeuft nach `npm run build`.
 * Zusaetzlich: Groesse jedes Plugins (nur eigener Code, Core und Abhaengigkeiten ausgenommen) mit Grenze je Plugin.
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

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
  { label: 'Core-ESM (ohne Plugins)', file: 'size/core.min.js', max: 26 * kB },
  // FL-44 (Teamlead 10.12.2026): 60 kB; P35 setzt es ebenfalls, hier vorab fuer P33 (Layout-Engine).
  { label: 'IIFE gesamt', file: 'flowit.iife.js', max: 60 * kB },
  { label: 'CSS', file: 'flowit.css', max: 7 * kB },
];

/** Grenze je Plugin (FL-37): 5 kB, Blueprint 8 kB. */
const pluginMax = (name) => (name === 'blueprint' ? 8 : 5) * kB;
/** Ordner, die zum eigenen Code eines Plugins zaehlen. */
const ownDirs = (name) =>
  [
    join(root, 'src', 'plugins', name),
    ...(name === 'blueprint' ? [join(root, 'src', 'blueprint')] : []),
  ].map((d) => d + sep);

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

for (const name of discoverPlugins()) {
  const own = ownDirs(name);
  const entry = join(root, 'src', 'plugins', name, 'index.ts');
  const res = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    target: 'es2022',
    legalComments: 'none',
    logLevel: 'silent',
    absWorkingDir: root,
    plugins: [
      {
        name: 'own-code-only',
        setup(build) {
          build.onResolve({ filter: /.*/ }, async (args) => {
            if (args.kind === 'entry-point' || args.pluginData === 'inner') return undefined;
            const r = await build.resolve(args.path, {
              importer: args.importer,
              resolveDir: args.resolveDir,
              kind: args.kind,
              pluginData: 'inner',
            });
            if (r.errors.length > 0 || r.external) return { external: true, path: args.path };
            return own.some((d) => r.path.startsWith(d))
              ? { path: r.path }
              : { external: true, path: args.path };
          });
        },
      },
    ],
  });
  const code = res.outputFiles[0]?.contents ?? new Uint8Array();
  const size = gzipSync(code, { level: 9 }).length;
  line(size <= pluginMax(name), `Plugin ${name}`, size, pluginMax(name));
}
if (failed) process.exit(1);
