import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Go-Server (go/server/cmd/flowit-server); Vite leitet die Connect-Pfade dorthin weiter (kein CORS noetig).
const server = process.env.FLOWIT_SERVER ?? 'http://127.0.0.1:8788';

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    dedupe: ['react', 'react-dom'],
  },
  server: {
    host: '0.0.0.0',
    port: Number(process.env.FLOWIT_APP_PORT ?? 5318),
    proxy: { '/flowit.v1.': { target: server, changeOrigin: true } },
  },
  preview: {
    host: '0.0.0.0',
    port: Number(process.env.FLOWIT_APP_PORT ?? 5318),
    proxy: { '/flowit.v1.': { target: server, changeOrigin: true } },
  },
  build: { chunkSizeWarningLimit: 800 },
});
