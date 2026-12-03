import { defineConfig } from 'vite';

export default defineConfig({
  // Per-checkout cache so parallel git worktrees sharing node_modules don't collide.
  cacheDir: '.vite-cache',
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
