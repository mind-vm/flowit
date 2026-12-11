#!/usr/bin/env node
/**
 * Go-Pruefung (FL-86, P46): `go vet ./...` und `go test ./...` in jedem Go-Modul unter `go/` (jedes Verzeichnis mit
 * `go.mod`: `go/engine` und `go/engine/ws`; `go.work` im Wurzelverzeichnis verbindet sie). Bricht mit klarer Meldung ab, wenn `go` fehlt.
 * Zusaetzliche Argumente gehen an `go test` (z. B. `npm run check:go -- -race`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'go');

const version = spawnSync('go', ['version'], { encoding: 'utf8' });
if (version.error || version.status !== 0) {
  console.error(
    'check:go: `go` nicht gefunden. Go >= 1.24 installieren (https://go.dev/dl/) und in den PATH aufnehmen (FL-86).',
  );
  process.exit(1);
}

/** Verzeichnisse mit go.mod unter go/, sortiert. */
const modules = [];
const walk = (dir) => {
  if (existsSync(join(dir, 'go.mod'))) modules.push(dir);
  for (const e of readdirSync(dir, { withFileTypes: true }))
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'testdata')
      walk(join(dir, e.name));
};
if (existsSync(base)) walk(base);
modules.sort();
if (modules.length === 0) {
  console.log('check:go: keine Go-Module unter go/');
  process.exit(0);
}

console.log(`check:go: ${version.stdout.trim()}`);
const extra = process.argv.slice(2);
for (const dir of modules) {
  const name = relative(root, dir);
  for (const args of [
    ['vet', './...'],
    ['test', ...extra, './...'],
  ]) {
    console.log(`check:go: ${name}: go ${args.join(' ')}`);
    const r = spawnSync('go', args, { cwd: dir, stdio: 'inherit' });
    if (r.status !== 0) {
      console.error(`check:go: ${name}: go ${args[0]} fehlgeschlagen`);
      process.exit(r.status ?? 1);
    }
  }
}
