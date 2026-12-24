import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// Only applied to production builds: the dev server needs inline scripts for hot reload.
// `connect-src 'self'` also guarantees that opened documents cannot be sent elsewhere.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ')

function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy },
        injectTo: 'head-prepend',
      },
    ],
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin()],
  build: { chunkSizeWarningLimit: 1400 },
  worker: { format: 'es' },
  // These are imported lazily; without pre-bundling, the dev server reloads mid-session.
  // The JPEG codec is excluded so that it can find its WebAssembly files next to itself.
  optimizeDeps: {
    include: ['pdf-lib', '@pdf-lib/fontkit', 'fflate', 'pdfjs-dist/legacy/build/pdf.mjs'],
    exclude: ['@jsquash/jpeg'],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
})
