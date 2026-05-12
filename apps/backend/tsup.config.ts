import { defineConfig } from 'tsup';
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  outDir: 'dist',
  splitting: false,
  clean: true,
  noExternal: [/@repo\//],
  // Agent shell scripts live alongside the compiled JS so the agent-assets
  // route can read them by relative path in both dev (tsx) and prod (tsup).
  onSuccess: async () => {
    mkdirSync(join('dist', 'assets'), { recursive: true });
    cpSync(join('src', 'assets'), join('dist', 'assets'), { recursive: true });
  },
});
