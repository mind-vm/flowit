#!/usr/bin/env node
/**
 * Flowit-Build (FL-03, FL-14, FL-16, FL-23).
 *
 * Ausgaben in dist/:
 *   flowit.js        ESM (Core + alle Plugins als benannte Exporte, @preact/signals-core als Import)
 *   flowit.iife.js   IIFE `window.Flowit` (alles gebuendelt, minifiziert; Plugins unter `Flowit.plugins.<name>`)
 *   flowit.css       CSS-Partials in fester Reihenfolge, dann Plugin-CSS alphabetisch
 *   types/           d.ts (tsc) plus `types/flowit.d.ts` als Typ-Einstieg inkl. Plugins
 *   size/core.min.js Core ohne Plugins, minifiziert (nur fuer scripts/size.mjs)
 *
 * Auto-Discovery: jeder Ordner `src/plugins/<name>/` mit `index.ts` wird aufgenommen; seine CSS liegt
 * als `src/plugins/<name>/<name>.css`. Folge-PRs legen nur ihre eigenen Dateien an.
 *
 * Aufruf: `node scripts/build.mjs [--watch]` (Watch: ohne d.ts; neue Plugin-Ordner brauchen Neustart).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, watch } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const src = join(root, 'src');
const watchMode = process.argv.includes('--watch');

/** Feste Reihenfolge der Core-Partials (plan 1.7). */
export const CORE_CSS = [
  'tokens',
  'base',
  'node',
  'handle',
  'edge',
  'connect',
  'a11y',
  'blueprint',
  'blueprint-menu',
  'blueprint-reroute',
  'wc',
];

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

/** Findet Plugin-Ordner `src/plugins/<name>/index.ts`, alphabetisch. */
export function discoverPlugins() {
  const dir = join(src, 'plugins');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'index.ts')))
    .map((e) => e.name)
    .sort();
}

/** `box-select` -> `boxSelect` (Schluessel unter `Flowit.plugins`). */
const camel = (name) => name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
/** Gueltiger Bezeichner fuer Namespace-Imports. */
const ident = (name) => `plugin_${name.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

const plugins = discoverPlugins();

/** Lizenzhinweis am Anfang von JS und CSS (bleibt in eingebetteten Kopien erhalten). */
const banner = `/*! flowit v${pkg.version} | MIT */`;

const common = {
  banner: { js: banner },
  absWorkingDir: root,
  bundle: true,
  target: 'es2022',
  logLevel: 'info',
  define: { __FLOWIT_VERSION__: JSON.stringify(pkg.version) },
  legalComments: 'none',
};

function esmEntry() {
  const lines = ["export * from './src/index.ts';"];
  for (const p of plugins) lines.push(`export * from './src/plugins/${p}/index.ts';`);
  return lines.join('\n');
}

function iifeEntry() {
  const lines = ["export * from './src/iife.ts';"];
  for (const p of plugins)
    lines.push(`import * as ${ident(p)} from './src/plugins/${p}/index.ts';`);
  const members = plugins.map((p) => `  ${JSON.stringify(camel(p))}: ${ident(p)},`).join('\n');
  lines.push(`export const plugins = {\n${members}\n};`);
  return lines.join('\n');
}

const stdin = (contents) => ({ contents, resolveDir: root, loader: 'ts', sourcefile: 'entry.ts' });

const jsConfigs = {
  esm: {
    ...common,
    stdin: stdin(esmEntry()),
    format: 'esm',
    external: ['@preact/signals-core'],
    sourcemap: true,
    outfile: join(dist, 'flowit.js'),
  },
  iife: {
    ...common,
    stdin: stdin(iifeEntry()),
    format: 'iife',
    globalName: 'Flowit',
    minify: true,
    outfile: join(dist, 'flowit.iife.js'),
  },
  core: {
    ...common,
    entryPoints: [join(src, 'index.ts')],
    format: 'esm',
    minify: true,
    outfile: join(dist, 'size', 'core.min.js'),
  },
};

/** Fuegt die CSS-Partials zu dist/flowit.css zusammen. */
async function buildCss() {
  const files = CORE_CSS.map((n) => join(src, 'css', `${n}.css`));
  for (const p of plugins) {
    const f = join(src, 'plugins', p, `${p}.css`);
    if (existsSync(f)) files.push(f);
  }
  const parts = [];
  for (const f of files) {
    if (!existsSync(f)) throw new Error(`CSS-Partial fehlt: ${f}`);
    parts.push(await readFile(f, 'utf8'));
  }
  const out = await esbuild.transform(parts.join('\n'), {
    loader: 'css',
    minify: true,
    target: 'es2022',
  });
  await writeFile(join(dist, 'flowit.css'), `${banner}\n${out.code}`);
}

/** d.ts per tsc plus Einstiegsdatei `types/flowit.d.ts`. */
async function buildTypes() {
  const tsc = join(root, 'node_modules', '.bin', 'tsc');
  const r = spawnSync(tsc, ['-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('tsc (d.ts) fehlgeschlagen');
  const lines = ["export * from './index.js';"];
  for (const p of plugins) lines.push(`export * from './plugins/${p}/index.js';`);
  await mkdir(join(dist, 'types'), { recursive: true });
  await writeFile(join(dist, 'types', 'flowit.d.ts'), `${lines.join('\n')}\n`);
}

if (watchMode) {
  await mkdir(dist, { recursive: true });
  const ctxs = await Promise.all([jsConfigs.esm, jsConfigs.iife].map((c) => esbuild.context(c)));
  await Promise.all(ctxs.map((c) => c.watch()));
  await buildCss();
  let timer;
  watch(src, { recursive: true }, (_ev, file) => {
    if (!file?.endsWith('.css')) return;
    clearTimeout(timer);
    timer = setTimeout(() => buildCss().catch((e) => console.error(e)), 50);
  });
  console.log(`flowit: Watch aktiv (Plugins: ${plugins.join(', ') || '-'})`);
} else {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await Promise.all([
    esbuild.build(jsConfigs.esm),
    esbuild.build(jsConfigs.iife),
    esbuild.build(jsConfigs.core),
    buildCss(),
  ]);
  await buildTypes();
  console.log(`flowit ${pkg.version}: dist/ gebaut (Plugins: ${plugins.join(', ') || '-'})`);
}
