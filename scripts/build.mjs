#!/usr/bin/env node
/**
 * Flowit-Build (FL-03, FL-14, FL-16, FL-23).
 *
 * Ausgaben in dist/:
 *   flowit.js        ESM (Core + alle Plugins als benannte Exporte, @preact/signals-core als Import)
 *   flowit.iife.js   IIFE `window.Flowit` (alles gebuendelt, minifiziert; Plugins unter `Flowit.plugins.<name>`)
 *   flowit.core.iife.js    IIFE nur Core (P37): `Flowit.plugins = {}`, `Flowit.__internal`, `Flowit.loadPlugins`
 *   plugins/<name>.iife.js je Plugin eine IIFE, meldet sich als `Flowit.plugins.<camelName>` an; Core-Module
 *                    (alles, was auch im Core steckt) kommen zur Laufzeit aus `Flowit.__internal`, nicht aus der Datei
 *   integrity.json   SHA-384 (SRI) je Datei; die der Plugins ist zusaetzlich in den Core eingebettet
 *   flowit.css       CSS-Partials in fester Reihenfolge, dann Plugin-CSS alphabetisch
 *   themes/<name>.css  Themen aus src/themes/ (FL-116), zusaetzlich zu flowit.css zu laden
 *   types/           d.ts (tsc) plus `types/flowit.d.ts` als Typ-Einstieg inkl. Plugins
 *   size/core.min.js Core ohne Plugins, minifiziert (nur fuer scripts/size.mjs)
 *
 * Auto-Discovery: jeder Ordner `src/plugins/<name>/` mit `index.ts` wird aufgenommen; seine CSS liegt
 * als `src/plugins/<name>/<name>.css`. Folge-PRs legen nur ihre eigenen Dateien an.
 *
 * Aufruf: `node scripts/build.mjs [--watch]` (Watch: ohne d.ts; neue Plugin-Ordner brauchen Neustart).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, watch } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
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
  'reconnect',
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

// --- P37: Core und Plugins als einzelne Dateien --------------------------------------------------------

const SIGNALS = '@preact/signals-core';

function coreIifeEntry(usage) {
  const lines = ["export * from './src/iife-core.ts';"];
  const members = [];
  [...usage.keys()].sort().forEach((k, i) => {
    const from = k === SIGNALS ? SIGNALS : `./src/${k}`;
    const names = usage.get(k);
    if (names === '*') {
      lines.push(`import * as internal_${i} from '${from}';`);
      members.push(`  ${JSON.stringify(k)}: internal_${i},`);
    } else {
      const list = [...names].sort();
      lines.push(`import { ${list.map((n) => `${n} as i${i}_${n}`).join(', ')} } from '${from}';`);
      members.push(
        `  ${JSON.stringify(k)}: { ${list.map((n) => `${n}: i${i}_${n}`).join(', ')} },`,
      );
    }
  });
  lines.push('export const plugins = {};');
  lines.push(`export const __internal = {\n${members.join('\n')}\n};`);
  return lines.join('\n');
}

/**
 * Welche Namen aus Core-Modulen nutzen Plugin-Dateien? (Regex ueber die Importzeilen aller Nicht-Core-Dateien.)
 * So steht im Core nur, was Plugins brauchen; `import * as`/`export *` markieren das ganze Modul (`'*'`).
 */
function scanUsage(coreSet) {
  const usage = new Map();
  const add = (key, names) => {
    if (names === '*' || usage.get(key) === '*') return void usage.set(key, '*');
    const set = usage.get(key) ?? new Set();
    for (const n of names) set.add(n);
    usage.set(key, set);
  };
  const re =
    /(?:import|export)\s+(type\s+)?(\*\s+as\s+\w+|\*|\{[^}]*\}|\w+)?\s*(?:,\s*\{[^}]*\})?\s*from\s*['"]([^'"]+)['"]/g;
  const scan = (f) => {
    const rel = relative(src, f).split('\\').join('/');
    if (coreSet.has(rel) || rel === 'iife.ts') return;
    for (const m of readFileSync(f, 'utf8').matchAll(re)) {
      if (m[1] || !m[2]) continue;
      const spec = m[3];
      let key;
      if (spec === SIGNALS) key = SIGNALS;
      else if (spec.startsWith('.')) {
        const r = relative(src, resolve(dirname(f), spec))
          .split('\\')
          .join('/');
        if (coreSet.has(r)) key = r;
      }
      if (!key) continue;
      if (m[2].startsWith('{')) {
        add(
          key,
          m[2]
            .slice(1, -1)
            .split(',')
            .map((x) => x.trim())
            .filter((x) => x && !x.startsWith('type '))
            .map((x) => x.split(/\s+as\s+/)[0]),
        );
      } else add(key, '*');
    }
  };
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) scan(f);
    }
  };
  walk(src);
  return usage;
}

/** Dateien (relativ zu src/), die im Core-Bundle stecken; sie kommen in Plugins aus `Flowit.__internal`. */
async function coreModules() {
  const r = await esbuild.build({
    ...common,
    stdin: stdin("export * from './src/iife-core.ts';"),
    define: { ...common.define, __FLOWIT_INTEGRITY__: '{}' },
    write: false,
    metafile: true,
    logLevel: 'silent',
    format: 'esm',
    outdir: join(dist, 'size'),
  });
  const set = new Set(
    Object.keys(r.metafile.inputs)
      .filter((f) => f.startsWith('src/'))
      .map((f) => f.slice(4)),
  );
  return { set, text: r.outputFiles[0].text };
}

/**
 * Teilt die von Plugins genutzten Namen: `shared` steckt schon im Core (Deklaration im unminifizierten Bundle)
 * und kommt zur Laufzeit aus `Flowit.__internal`; `own` (nur von Plugins gebraucht) bleibt in der Plugin-Datei,
 * damit der Core nicht waechst. Signals sind immer geteilt (ein gemeinsamer Reaktivitaetskontext).
 */
function partitionUsage(usage, coreText) {
  const own = new Map();
  for (const [k, names] of usage) {
    if (names === '*' || k === SIGNALS) continue;
    const present = (n) =>
      new RegExp(`(?:function|class|var|let|const)\\s+${n}\\d*\\b`).test(coreText);
    const shared = new Set([...names].filter(present));
    own.set(
      k,
      [...names].filter((n) => !shared.has(n)),
    );
    usage.set(k, shared);
  }
  return own;
}

/** Namen der Exporte einer Datei (oder des Pakets signals-core). */
async function exportNames(key) {
  const spec = key === SIGNALS ? SIGNALS : `./src/${key}`;
  const r = await esbuild.build({
    ...common,
    stdin: stdin(`export * from '${spec}';`),
    write: false,
    metafile: true,
    logLevel: 'silent',
    format: 'esm',
    outdir: join(dist, 'size'),
  });
  const out = Object.values(r.metafile.outputs)[0];
  return out.exports.filter((n) => n !== 'default');
}

/** Baut `dist/plugins/<name>.iife.js`; liefert die verwendeten Core-Module (`Flowit.__internal`-Schluessel). */
async function buildPluginFile(name, coreSet, usage, own) {
  const key = camel(name);
  const entry = `import 'flowit-guard';
import * as p from './src/plugins/${name}/index.ts';
const F = globalThis.Flowit;
if (!F.plugins[${JSON.stringify(key)}]) F.plugins[${JSON.stringify(key)}] = p;`;
  const plugin = {
    name: 'flowit-core-external',
    setup(build) {
      build.onResolve({ filter: /^flowit-guard$/ }, () => ({
        path: 'guard',
        namespace: 'flowit-guard',
      }));
      build.onLoad({ filter: /.*/, namespace: 'flowit-guard' }, () => ({
        loader: 'js',
        contents: `const F = globalThis.Flowit;
if (!F || !F.__internal) throw new Error('[flowit] Plugin "${name}" braucht den Core: zuerst flowit.core.iife.js laden (oder flowit.iife.js, dann ist es schon enthalten).');
export const I = F.__internal;`,
      }));
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.kind === 'entry-point' || args.pluginData === 'inner') return undefined;
        // Aus einem virtuellen Modul: die echte Datei fuer Namen, die nur Plugins brauchen (landen in der Plugin-Datei).
        if (args.pluginData === 'real') return { path: args.path };
        // Importe innerhalb einer Core-Datei (nur ueber `own`-Namen erreichbar): echte Dateien buendeln.
        if (args.importer && coreSet.has(relative(src, args.importer).split('\\').join('/')))
          return undefined;
        if (args.path === SIGNALS) {
          return { path: SIGNALS, namespace: 'flowit-internal' };
        }
        const r = await build.resolve(args.path, {
          importer: args.importer,
          resolveDir: args.resolveDir,
          kind: args.kind,
          pluginData: 'inner',
        });
        if (r.errors.length > 0 || r.external) return undefined;
        const rel = relative(src, r.path).split('\\').join('/');
        // Importe innerhalb einer Core-Datei (nur ueber `own`-Namen erreichbar): echte Datei buendeln.
        const from = relative(src, args.importer).split('\\').join('/');
        if (coreSet.has(from)) return { path: r.path };
        if (!rel.startsWith('..') && coreSet.has(rel)) {
          return { path: rel, namespace: 'flowit-internal' };
        }
        return { path: r.path };
      });
      build.onLoad({ filter: /.*/, namespace: 'flowit-internal' }, async (args) => {
        const u = usage.get(args.path);
        const names = u instanceof Set ? [...u] : await exportNames(args.path);
        const body = names.map((n) => `export const ${n} = M[${JSON.stringify(n)}];`);
        const mine = own.get(args.path) ?? [];
        if (mine.length > 0)
          body.push(`export { ${mine.join(', ')} } from ${JSON.stringify(join(src, args.path))};`);
        return {
          pluginData: 'real',
          resolveDir: src,
          loader: 'js',
          contents: `import { I } from 'flowit-guard';
const M = I[${JSON.stringify(args.path)}];
${body.join('\n')}`,
        };
      });
    },
  };
  await esbuild.build({
    ...common,
    banner: { js: `${banner}\n(function(){` },
    footer: { js: '})();' },
    stdin: stdin(entry),
    format: 'iife',
    minify: true,
    plugins: [plugin],
    outfile: join(dist, 'plugins', `${name}.iife.js`),
  });
}

const sri = (buf) => `sha384-${createHash('sha384').update(buf).digest('base64')}`;

async function buildSplit() {
  const { set: coreSet, text } = await coreModules();
  const usage = scanUsage(coreSet);
  const own = partitionUsage(usage, text);
  await Promise.all(plugins.map((p) => buildPluginFile(p, coreSet, usage, own)));
  const integrity = {};
  for (const p of plugins)
    integrity[p] = sri(await readFile(join(dist, 'plugins', `${p}.iife.js`)));
  await esbuild.build({
    ...common,
    stdin: stdin(coreIifeEntry(usage)),
    define: { ...common.define, __FLOWIT_INTEGRITY__: JSON.stringify(integrity) },
    format: 'iife',
    globalName: 'Flowit',
    minify: true,
    outfile: join(dist, 'flowit.core.iife.js'),
  });
  return integrity;
}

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
    define: { ...common.define, __FLOWIT_INTEGRITY__: '{}' },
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

/** Themen `src/themes/<name>.css` -> `dist/themes/<name>.css`, je eine eigene Datei. */
const themes = readdirSync(join(src, 'themes'))
  .filter((f) => f.endsWith('.css'))
  .sort();

async function buildThemes() {
  await mkdir(join(dist, 'themes'), { recursive: true });
  for (const f of themes) {
    const out = await esbuild.transform(await readFile(join(src, 'themes', f), 'utf8'), {
      loader: 'css',
      minify: true,
      target: 'es2022',
    });
    await writeFile(join(dist, 'themes', f), `${banner}\n${out.code}`);
  }
}

/** d.ts per tsc plus Einstiegsdatei `types/flowit.d.ts`. */
async function buildTypes() {
  const tsc = join(root, 'node_modules', '.bin', 'tsc');
  const r = spawnSync(tsc, ['-p', 'tsconfig.build.json'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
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
  await buildThemes();
  let timer;
  watch(src, { recursive: true }, (_ev, file) => {
    if (!file?.endsWith('.css')) return;
    clearTimeout(timer);
    timer = setTimeout(
      () => Promise.all([buildCss(), buildThemes()]).catch((e) => console.error(e)),
      50,
    );
  });
  console.log(`flowit: Watch aktiv (Plugins: ${plugins.join(', ') || '-'})`);
} else {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  const [integrity] = await Promise.all([
    buildSplit(),
    esbuild.build(jsConfigs.esm),
    esbuild.build(jsConfigs.core),
    buildCss(),
    buildThemes(),
  ]);
  // Das Vollbundle bekommt dieselbe Tabelle (fuer `loadPlugins`, falls je ein Plugin fehlt).
  await esbuild.build({
    ...jsConfigs.iife,
    define: { ...common.define, __FLOWIT_INTEGRITY__: JSON.stringify(integrity) },
  });
  await buildTypes();
  const files = ['flowit.js', 'flowit.iife.js', 'flowit.core.iife.js', 'flowit.css'];
  for (const p of plugins) files.push(`plugins/${p}.iife.js`);
  for (const f of themes) files.push(`themes/${f}`);
  const all = {};
  for (const f of files.sort()) all[f] = sri(await readFile(join(dist, f)));
  await writeFile(join(dist, 'integrity.json'), `${JSON.stringify(all, null, 2)}\n`);
  console.log(`flowit ${pkg.version}: dist/ gebaut (Plugins: ${plugins.join(', ') || '-'})`);
}
