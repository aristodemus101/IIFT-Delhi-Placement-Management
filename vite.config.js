import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      VitePWA({
        // 'prompt' (not 'autoUpdate') so a new deploy surfaces an in-app
        // "Reload" prompt instead of silently swapping in the background only
        // after every tab closes — users on an always-open tab were getting
        // stuck on stale code. The app registers the SW itself (see
        // src/PwaUpdatePrompt.jsx) to receive the onNeedRefresh callback.
        registerType: 'prompt',
        injectRegister: null,
        workbox: {
          // Precache all JS/CSS assets. Hash-named chunks are immutable so
          // this is safe — new deploy = new hashes = fresh precache entries.
          // Previously only shell chunks were listed, which caused the SW's
          // navigateFallback to intercept lazy chunk fetches and return
          // index.html (text/html) instead of the JS file.
          globPatterns: ['**/*.{html,css,js,ico,svg,woff2}'],
          // THE STALE-PAGE FIX.
          //
          // navigateFallback precaches index.html and serves it cache-first for
          // every navigation, so the `no-cache` header Hosting sets on
          // /index.html never applies: the SW answers before the network is
          // consulted. A user returning after weeks was therefore served the
          // shell from their last visit, which references asset hashes from
          // that deploy — hence "very stale versions" and repeated refreshes.
          //
          // Handling navigations NetworkFirst instead means a returning user
          // gets the current index.html whenever they are online, and falls
          // back to the precached copy only when the network fails (so offline
          // still works). 3s keeps a slow network from feeling broken.
          runtimeCaching: [
            {
              urlPattern: ({ request }) => request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'html-shell',
                networkTimeoutSeconds: 3,
                cacheableResponse: { statuses: [0, 200] },
                // Deep links are client-side routes: offline, /roster has no
                // cache entry of its own, so fall back to the precached shell
                // and let the router resolve the path. Without this, a hard
                // refresh on any route but / fails when offline.
                precacheFallback: { fallbackURL: 'index.html' },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                cacheableResponse: { statuses: [0, 200] },
                expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
          ],
          // Explicitly disabled — omitting it is not enough, because
          // vite-plugin-pwa injects `navigateFallback: 'index.html'` by
          // default. `null` is what actually suppresses the NavigationRoute.
          navigateFallback: null,
          // Why it is disabled:
          //
          // It registers a NavigationRoute that serves the PRECACHED
          // index.html cache-first, and Workbox matches routes in
          // registration order — so it would always beat the NetworkFirst
          // navigation route below and the stale-shell bug would persist.
          // The NetworkFirst route handles navigations instead, and its
          // cache entry is the offline fallback that navigateFallback used
          // to provide.
          // Take control of already-open, uncontrolled tabs on activate.
          //
          // We do NOT set skipWaiting: every page in this app is lazy-loaded
          // (see App.jsx), so activating a new SW under an already-rendered
          // page lets it request a chunk hash that no longer exists — a white
          // screen mid-session. The new SW therefore still WAITS until the
          // user accepts the prompt; clientsClaim only decides who serves a
          // tab that has no controller yet, which is the returning-visitor
          // case and is safe because that tab is about to load fresh anyway.
          clientsClaim: true,
          // Drop precaches from older deploys instead of accumulating them.
          cleanupOutdatedCaches: true,
        },
        manifest: {
          name: 'PlacementOS — IIFT Delhi',
          short_name: 'PlacementOS',
          description: 'Placement management platform for IIFT Delhi',
          theme_color: '#3B5BDB',
          background_color: '#0f172a',
          display: 'standalone',
          orientation: 'any',
          scope: '/',
          start_url: '/',
          icons: [
            {
              src: '/icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: '/icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id) => {
            // React + router — tiny, loaded first, always cached
            if (id.includes('node_modules/react/') ||
                id.includes('node_modules/react-dom/') ||
                id.includes('node_modules/react-router-dom/') ||
                id.includes('node_modules/scheduler/')) {
              return 'vendor'
            }
            // Firebase — large but tree-shaken; separate chunk so it can be
            // cached independently across deployments when only app code changes
            if (id.includes('node_modules/firebase/') ||
                id.includes('node_modules/@firebase/')) {
              return 'firebase'
            }
            // xlsx — dynamically imported, but Rollup still needs a named chunk
            // so it doesn't get inlined into the requesting module
            if (id.includes('node_modules/xlsx/')) {
              return 'xlsx'
            }
            // papaparse — small, bundle with app code
          },
        },
      },
    },
    test: {
      environment: 'node',
      // Firestore rules tests need a running emulator and have their own
      // runner (`npm run test:rules` / vitest.rules.config.js). Excluded here
      // so the app suite does not try to run them without one.
      exclude: ['**/node_modules/**', '**/dist/**', 'tests/rules/**'],
      // Node 22's experimental global `localStorage` shadows jsdom's and is
      // undefined without --localstorage-file; this restores it.
      setupFiles: ['./src/__tests__/setupLocalStorage.js'],
    },
  }
})
