import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The local server (scripts/site.ts) serves frontend/ as static files. React pages are built
// from frontend/src into frontend/build with fixed names that index.html loads.
export default defineConfig({
  plugins: [react()],
  root: 'frontend',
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
      // file://), and the DOM checks (frontend/verify*.cjs) run the same file in jsdom.
      output: {
        format: 'iife',
        entryFileNames: 'react-app.iife.js',
        assetFileNames: 'react-app[extname]',
      },
    },
  },
});
