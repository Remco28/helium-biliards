import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Static GitHub Pages build: works under /helium-biliards/ in production and / in dev.
export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/helium-biliards/' : '/',
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
}));
