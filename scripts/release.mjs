#!/usr/bin/env node
/**
 * Release-Artefakte (P19). Aufruf: `npm run release:pack`.
 *
 * Baut dist/ und legt unter release/<version>/ ab:
 *   flowit-<version>.tgz   npm pack (Archiv, wird nicht veroeffentlicht)
 *   flowit.js, flowit.iife.js, flowit.css
 *   types.tgz              dist/types als tar.gz
 *   integrity.txt          SHA-384 (base64, SRI-Format `sha384-...`) von flowit.iife.js und flowit.css
 * Danach koennen die Dateien als GitHub-Release-Assets hochgeladen werden.
 * `--no-build` ueberspringt den Build (dist/ muss dann aktuell sein).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} fehlgeschlagen`);
};

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const out = join(root, 'release', pkg.version);

if (!process.argv.includes('--no-build')) run('node', ['scripts/build.mjs']);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

for (const f of ['flowit.js', 'flowit.iife.js', 'flowit.css'])
  await copyFile(join(root, 'dist', f), join(out, f));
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
for (const f of ['flowit.iife.js', 'flowit.css']) lines.push(`${f}  ${await sri(f)}`);
await writeFile(join(out, 'integrity.txt'), `${lines.join('\n')}\n`);

console.log(`\nflowit ${pkg.version}: Release-Dateien in release/${pkg.version}/`);
console.log(lines.join('\n'));
