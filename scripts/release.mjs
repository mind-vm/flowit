#!/usr/bin/env node
/**
 * Release-Artefakte (P19). Aufruf: `npm run release:pack`.
 *
 * Baut dist/ und legt unter release/<version>/ ab:
 *   flowit-<version>.tgz   npm pack (Archiv, wird nicht veroeffentlicht)
 *   flowit.js, flowit.iife.js, flowit.css
 *   themes/<name>.css      Themen (FL-116), zusaetzlich zu flowit.css
 *   flowit.core.iife.js, plugins/<name>.iife.js, plugins.tgz (P37: Core und Plugins als einzelne Dateien)
 *   integrity.json         SHA-384 je Datei (aus dist/integrity.json)
 *   types.tgz              dist/types als tar.gz
 *   integrity.txt          SHA-384 (base64, SRI-Format `sha384-...`) aller JS- und CSS-Dateien
 * Danach koennen die Dateien als GitHub-Release-Assets hochgeladen werden.
 * `--no-build` ueberspringt den Build (dist/ muss dann aktuell sein).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} fehlgeschlagen`);
};

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const out = join(root, 'release', pkg.version);

if (!process.argv.includes('--no-build')) run('node', ['scripts/build.mjs']);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const plugins = readdirSync(join(root, 'dist', 'plugins')).sort();
await mkdir(join(out, 'plugins'), { recursive: true });
for (const f of ['flowit.js', 'flowit.iife.js', 'flowit.core.iife.js', 'flowit.css'])
  await copyFile(join(root, 'dist', f), join(out, f));
for (const f of plugins) await copyFile(join(root, 'dist', 'plugins', f), join(out, 'plugins', f));
const themes = readdirSync(join(root, 'dist', 'themes')).sort();
await mkdir(join(out, 'themes'), { recursive: true });
for (const f of themes) await copyFile(join(root, 'dist', 'themes', f), join(out, 'themes', f));
run('tar', ['-czf', join(out, 'plugins.tgz'), '-C', join(root, 'dist'), 'plugins']);
run('tar', ['-czf', join(out, 'types.tgz'), '-C', join(root, 'dist'), 'types']);
run('npm', ['pack', '--pack-destination', out, '--silent']);
await rename(
  join(out, `mind-vm-flowit-${pkg.version}.tgz`),
  join(out, `flowit-${pkg.version}.tgz`),
);

const sri = async (f) =>
  `sha384-${createHash('sha384')
    .update(await readFile(join(out, f)))
    .digest('base64')}`;
const lines = [];
const files = [
  'flowit.js',
  'flowit.iife.js',
  'flowit.core.iife.js',
  'flowit.css',
  ...plugins.map((f) => `plugins/${f}`),
  ...themes.map((f) => `themes/${f}`),
];
const hashes = {};
for (const f of files) {
  hashes[f] = await sri(f);
  lines.push(`${f}  ${hashes[f]}`);
}
await writeFile(join(out, 'integrity.txt'), `${lines.join('\n')}\n`);
await writeFile(join(out, 'integrity.json'), `${JSON.stringify(hashes, null, 2)}\n`);

console.log(`\nflowit ${pkg.version}: Release-Dateien in release/${pkg.version}/`);
console.log(lines.join('\n'));
