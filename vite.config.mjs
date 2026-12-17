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
      output: {
        format: 'es',
        entryFileNames: 'react-app.js',
        chunkFileNames: 'react-[name].js',
        assetFileNames: 'react-app[extname]',
      },
    },
  },
});
