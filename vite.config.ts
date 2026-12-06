import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import { storyIndex } from './scripts/vite-story-index';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), storyIndex()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    // The read-aloud voices (src/voice) run in module workers and load wasm beside their code.
    worker: { format: 'es' as const },
    optimizeDeps: { exclude: ['phonon-tts'] },
    build: {
      rollupOptions: {
        output: {
          // Vendor code changes rarely, so it gets its own long-cached files.
          manualChunks: {
            firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/analytics'],
            react: ['react', 'react-dom', 'react-dom/client', 'react-router'],
            // Category seeds change with content work, not with app code.
            content: ['./src/content/categories/index.ts']
          }
        }
      }
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
