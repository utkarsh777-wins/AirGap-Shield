import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import manifest from './manifest.json'

const root = fileURLToPath(new URL('./', import.meta.url))

export default defineConfig({
  root,
  base: './',
  publicDir: false,
  plugins: [{
    name: 'extension-manifest',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest, null, 2) })
    },
  }],
  build: {
    target: 'chrome106',
    rollupOptions: {
      input: {
        background: root + 'background.ts',
        content: root + 'content.ts',
        popup: root + 'popup.html',
      },
      output: { entryFileNames: '[name].js' },
    },
  },
})
