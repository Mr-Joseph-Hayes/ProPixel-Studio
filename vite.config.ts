import { defineConfig } from 'vite';
export default defineConfig({
  base: './', build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
  optimizeDeps: { exclude: ['libraw-wasm'] }, worker: { format: 'es' }, server: { port: 5199, strictPort: true },
});
