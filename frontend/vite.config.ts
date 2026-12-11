import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import vueDevTools from 'vite-plugin-vue-devtools'

// In dev, the basemap files (not in git) are fetched from the Pi unless they exist locally.
const BASEMAP_TARGET = process.env.BASEMAP_TARGET ?? 'https://unrwalkingmap.com'
const basemap = { target: BASEMAP_TARGET, changeOrigin: true }

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueJsx(),
    vueDevTools(),
  ],
  server: {
    // In dev, forward /api/* to the backend with the /api prefix removed, the
    // same way nginx does on the Pi. Point it elsewhere with API_TARGET, e.g.
    // API_TARGET=https://unrwalkingmap.com npm run dev
    proxy: {
      '/api': {
        target: process.env.API_TARGET ?? 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
      '/unr.pmtiles': basemap,
      '/fonts': basemap,
      '/maplibre-gl-worker.mjs': basemap,
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
