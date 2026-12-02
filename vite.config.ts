import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  server: { headers },
  preview: { headers },
  worker: { format: 'es' },
  plugins: [react(), VitePWA({
    includeManifestIcons: false,
    registerType: 'prompt',
    manifest: {
      name: 'XCrypt Agent', short_name: 'XCrypt Agent',
      description: 'On-device screenshot and page-text redaction for browser agents', display: 'standalone',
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
      cleanupOutdatedCaches: true,
      globIgnores: ['assets/ort-*.wasm'],
      maximumFileSizeToCacheInBytes: 50 * 1024 * 1024,
      // The PWA plugin adds the web manifest separately.
      globPatterns: ['**/*.{html,js,mjs,css,woff2,png,svg,onnx,wasm,task,bin,tflite,txt}'],
    },
  })],
})
