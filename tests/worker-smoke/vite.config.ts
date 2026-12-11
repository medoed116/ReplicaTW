import { defineConfig } from 'vite';
export default defineConfig({ base: '/pricesketch/', build: { outDir: 'work/worker-smoke', rollupOptions: { input: 'tests/worker-smoke/index.html' } } });
