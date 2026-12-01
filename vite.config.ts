import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  worker: { format: 'es' },
  plugins: [react(), VitePWA({
    includeManifestIcons: false,
    registerType: 'prompt',
    manifest: {
      name: 'AirGap Shield', short_name: 'AirGap Shield',
      description: 'Local screen redaction studio', display: 'standalone',
      start_url: './', background_color: '#090b0e', theme_color: '#090b0e',
      icons: [192, 512].map(size => ({
        src: './shield-' + size + '.png', sizes: size + 'x' + size, type: 'image/png',
      })),
    },
    workbox: {
      // Keep the old cache and its lazy worker chunks available to open tabs.
      // A new release activates after the old clients close.
      skipWaiting: false,
      clientsClaim: true,
      globIgnores: ['assets/ort-*.wasm'],
      maximumFileSizeToCacheInBytes: 50 * 1024 * 1024,
      globPatterns: ['**/*.{html,js,mjs,css,woff2,png,svg,webmanifest,onnx,wasm,task,bin,tflite,txt}'],
    },
  })],
})
