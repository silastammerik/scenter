import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { readFileSync } from 'node:fs';

// Lê a versão direto do package.json e injeta como constante em build time.
// `__APP_VERSION__` fica disponível em qualquer .ts/.tsx (declarado em
// src/vite-env.d.ts pra TypeScript reconhecer).
const pkg = JSON.parse(
  readFileSync(path.resolve(__dirname, './package.json'), 'utf8'),
) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: true,
    port: 5174,
    // Hosts extras pro dev server (ex.: túnel com domínio próprio):
    // VITE_ALLOWED_HOSTS=meu-dominio.com,app.meu-dominio.com
    allowedHosts: [
      'localhost',
      ...(process.env.VITE_ALLOWED_HOSTS ?? '')
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean),
    ],
    proxy: {
      '/api': {
        target: 'http://localhost:3010',
        changeOrigin: true,
      },
      // Agent install script and worker download are served by the backend
      // under /agent. We proxy them so dev URLs like
      //   http://localhost:5174/agent/install.sh?token=...
      // resolve to the right place without ever hitting the public domain.
      '/agent': {
        target: 'http://localhost:3010',
        changeOrigin: true,
      },
    },
  },
});
