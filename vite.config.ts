import { defineConfig } from 'vite';

const port = Number(process.env.FLOWIT_PORT ?? 5317);

// Root = Repo: Demos unter /examples/<name>/, Build-Ausgabe unter /dist/ (FL-26).
export default defineConfig({
  root: '.',
  server: { host: '0.0.0.0', port, strictPort: true },
  preview: { host: '0.0.0.0', port, strictPort: true },
});
