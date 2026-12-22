import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Native (App Store / Google Play) builds are served from the app bundle root and
// must not install the PWA service worker. Web builds are unchanged.
const isNative = process.env.CAPACITOR_BUILD === 'true'
const base = isNative ? '/' : process.env.GITHUB_ACTIONS === 'true' ? '/gmct-attendance-mobile/' : '/'

// https://vitejs.dev/config/
export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version || 'development')
  },
  plugins: [
    react(),
    !isNative && VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'mask-icon.svg', 'pwa-512x512.svg'],
      manifest: {
        name: 'GMCT Connect',
        short_name: 'Connect',
        description: 'GMCT Member Engagement & Contributions App',
        theme_color: '#4f46e5',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: base,
        start_url: base,
        icons: [
          {
            src: 'pwa-512x512.svg',
            sizes: 'any',
            type: 'image/svg+xml'
          }
        ]
      },
      workbox: {
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Let the privacy policy load as its own page (App Store link), not the app shell.
        navigateFallbackDenylist: [/\/privacy\.html$/],
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-cache',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 // 24 hours
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
  server: {
    port: 3001,
    open: true
  }
})
