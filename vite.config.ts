import { defineConfig } from 'vite';
import packageJson from './package.json' with { type: 'json' };

export default defineConfig({
  base: '/pricesketch/',
  build: { rollupOptions: { input: { main: 'index.html', diagnostics: 'diagnostics/index.html' } } },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
});
