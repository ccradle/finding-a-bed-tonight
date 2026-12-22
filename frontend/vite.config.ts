import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'Finding A Bed Tonight',
        short_name: 'FABT',
        description: 'Emergency shelter bed availability platform',
        theme_color: '#1a56db',
        background_color: '#ffffff',
        display: 'standalone',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
      },
    })
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      // OAuth2 browser endpoints live at the site root (Spring convention); the container
      // nginx proxies them to the backend in prod (#233) — mirror that in dev/CI so the SPA
      // fallback never swallows /oauth2/authorization/* or /oauth2/callback/*.
      '/oauth2': 'http://localhost:8080'
    }
  },
  // Phase 4 diagnostic — enable sourcemaps so the minified stack trace
  // from React error #310 (or any runtime error) resolves back to the
  // original .tsx filenames. Temporary: revert before PR merge.
  build: {
    sourcemap: true,
  },
  test: {
    // The first message a chat test sends runs every template's pattern for the first time, which costs
    // close to a second on an idle laptop and several on a busy runner with every file starting at once.
    // The 5 s default was being hit by that warm-up, not by behaviour. Sweeps that need more say so themselves.
    testTimeout: 20_000,
  },
})
