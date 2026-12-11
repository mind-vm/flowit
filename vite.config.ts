import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const port = Number(process.env.FLOWIT_PORT ?? 5317);
const dist = resolve('dist');

/**
 * `/dist/**.js` unveraendert ausliefern (P37): Vite haengt sonst eine Inline-Sourcemap an, und die SRI-Hashes
 * aus `dist/integrity.json` (in den Core eingebettet) passen nicht mehr. Ein echter Server liefert die Datei 1:1.
 * `/dist/**.css` ebenso: Vite lieferte sonst nach einem Watch-Build noch die alte `flowit.css` aus.
 */
const rawDist = (): Plugin => ({
  name: 'flowit-raw-dist',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
      const type = path.endsWith('.js')
        ? 'text/javascript'
        : path.endsWith('.css')
          ? 'text/css'
          : '';
      if (!path.startsWith('/dist/') || !type) return next();
      const file = join(dist, path.slice('/dist/'.length));
      if (!file.startsWith(`${dist}${sep}`) || !existsSync(file) || !statSync(file).isFile())
        return next();
      res.setHeader('content-type', type);
      res.setHeader('cache-control', 'no-cache');
      createReadStream(file).pipe(res);
    });
  },
});

// Root = Repo: Demos unter /examples/<name>/, Build-Ausgabe unter /dist/ (FL-26).
export default defineConfig({
  root: '.',
  plugins: [rawDist()],
  server: { host: '0.0.0.0', port, strictPort: true },
  preview: { host: '0.0.0.0', port, strictPort: true },
});
