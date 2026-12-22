import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const backend = process.env.LM_BACKEND || 'http://127.0.0.1:8188'

export default defineConfig(({ command }) => ({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Development serves the SPA from the root; production assets are emitted
  // with relative URLs and loaded by the aiohttp shell via static/webui/manifest.json.
  base: command === 'build' ? './' : '/',
  build: {
    outDir: '../static/webui',
    emptyOutDir: true,
    assetsDir: 'assets',
    manifest: 'manifest.json',
    sourcemap: false,
    target: 'es2022',
    cssCodeSplit: true,
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/locales': { target: backend, changeOrigin: false },
      '/loras_static': { target: backend, changeOrigin: false },
      '/example_images_static': { target: backend, changeOrigin: false },
      '/ws': { target: backend, ws: true, changeOrigin: false },
    },
  },
}))
