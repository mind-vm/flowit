#!/usr/bin/env node
/** `npm run dev`: Build-Watch + Vite (0.0.0.0, Port aus FLOWIT_PORT, Default 5317). */
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.FLOWIT_PORT ?? '5317';

const children = [
  spawn(process.execPath, [join(root, 'scripts', 'build.mjs'), '--watch'], {
    cwd: root,
    stdio: 'inherit',
  }),
  spawn(
    join(root, 'node_modules', '.bin', 'vite'),
    ['--host', '0.0.0.0', '--port', port, '--strictPort'],
    { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
  ),
];

const stop = () => {
  for (const c of children) c.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) {
  c.on('exit', (code) => {
    stop();
    process.exit(code ?? 0);
  });
}
console.log(`flowit dev: http://dolphin:${port}/examples/basic/`);
