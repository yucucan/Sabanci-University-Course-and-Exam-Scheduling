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
    sourcemap: true,
    rollupOptions: {
      input: 'frontend/src/main.jsx',
      output: [
        {
          format: 'es',
          entryFileNames: 'react-app.js',
          chunkFileNames: 'react-[name].js',
          assetFileNames: 'react-app[extname]',
        },
        // The same bundle as a classic script, for the DOM checks (frontend/verify-proposal.cjs),
        // which run the page's scripts in jsdom without ES modules.
        {
          format: 'iife',
          entryFileNames: 'react-app.iife.js',
          assetFileNames: 'react-app[extname]',
        },
      ],
    },
  },
});
