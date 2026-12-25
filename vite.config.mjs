import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// The local server (scripts/site.ts) serves frontend/ as static files. React pages are built
// from frontend/src into frontend/build with fixed names that index.html loads.
export default defineConfig({
  plugins: [react()],
  // The settings of the university the site is built for (frontend/src/core/university.ts).
  resolve: { alias: { '@university': path.resolve(process.env.UNIVERSITY_CONFIG || 'config/university.json') } },
  root: 'frontend',
  // Relative asset paths: the page also opens from disk, where /build/... would point at the drive root.
  base: './',
  publicDir: false,
  build: {
    outDir: 'build',
    emptyOutDir: true,
    // One stylesheet, build/react-app.css, which index.html links.
    cssCodeSplit: false,
    sourcemap: true,
    rollupOptions: {
      input: 'frontend/src/main.tsx',
      // One script, not an ES module: the page also opens from disk (browsers refuse ES modules from
      // file://).
      output: {
        format: 'iife',
        entryFileNames: 'react-app.iife.js',
        // The stylesheet keeps the fixed name index.html links; the font files go under build/fonts.
        assetFileNames: (asset) => (asset.names?.[0] ?? asset.name ?? '').endsWith('.css') ? 'react-app[extname]' : 'fonts/[name][extname]',
      },
    },
  },
  // Component and page tests (npm run test:unit): frontend/src/**/*.test.ts(x), each file in its own
  // jsdom page. src/test/boot.ts starts the whole app there; components can also be drawn alone.
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    environmentOptions: { jsdom: { url: 'http://localhost/', pretendToBeVisual: true } },
  },
});
