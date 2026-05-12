import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: true,
    port: 5174,
    allowedHosts: [
      'scenter.cloud',
      'app.scenter.cloud',
      'scenter.example.com',
      'localhost',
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
