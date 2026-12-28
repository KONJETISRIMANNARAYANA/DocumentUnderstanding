import { copyFileSync, mkdirSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Serve OCR entirely from this installation in development and production.
mkdirSync('public/ocr', { recursive: true })
for (const asset of [
  'tesseract.js/dist/worker.min.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
]) {
  copyFileSync('node_modules/' + asset, 'public/ocr/' + asset.split('/').pop())
}

export default defineConfig({
  optimizeDeps: { include: ['tesseract.js'] },
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    watch: {
      ignored: [
        '**/.venv/**',
        '**/eval/**',
        '**/tests/**',
        '**/docs/**',
        '**/.pytest_cache/**',
        '**/.ruff_cache/**',
      ],
    },
  },
})

