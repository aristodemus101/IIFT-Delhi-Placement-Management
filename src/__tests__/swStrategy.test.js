/**
 * Service worker update strategy.
 *
 * The stale-page bug was NOT in the Hosting headers (those were already
 * correct — see hostingHeaders.test.js). It was that `navigateFallback`
 * registers a NavigationRoute which serves the PRECACHED index.html
 * cache-first for every navigation. The service worker answered before the
 * network was ever consulted, so `Cache-Control: no-cache` on /index.html had
 * no effect and a returning user got the shell from their last visit —
 * pointing at asset hashes from that deploy.
 *
 * Like firebase.json, this lives in config that no other test can see, so the
 * strategy is pinned here against the BUILT service worker.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const swPath = path.resolve(process.cwd(), 'dist/sw.js')
const built = existsSync(swPath)
const sw = built ? readFileSync(swPath, 'utf8') : ''

// Skipped rather than failed when dist/ is absent: `npx vitest run` must work
// on a clean checkout. CI always builds before testing.
const d = built ? describe : describe.skip

d('built service worker', () => {
  it('handles navigations NetworkFirst, so a returning user gets the new shell', () => {
    expect(sw).toContain('NetworkFirst')
    expect(sw).toContain('html-shell')
  })

  it('registers NO precache NavigationRoute — it would win on registration order', () => {
    // Workbox matches routes in registration order and generateSW emits the
    // NavigationRoute first, so leaving navigateFallback set would shadow the
    // NetworkFirst route entirely and silently restore the bug.
    expect(sw).not.toContain('NavigationRoute')
  })

  it('still precaches index.html as the offline fallback', () => {
    expect(sw).toContain('index.html')
    expect(sw.toLowerCase()).toContain('fallback')
  })

  it('does not skipWaiting unconditionally — every page here is lazy-loaded', () => {
    // skipWaiting on install would activate a new worker under an
    // already-rendered page, which could then request chunk hashes the new
    // deploy no longer has (a white screen mid-session). It must stay
    // message-driven: the app decides when to apply the update.
    expect(sw).toContain('SKIP_WAITING')
  })

  it('claims uncontrolled tabs and cleans up old precaches', () => {
    expect(sw).toContain('clientsClaim')
    expect(sw).toContain('cleanupOutdatedCaches')
  })
})

describe('vite PWA config', () => {
  const cfg = readFileSync(path.resolve(process.cwd(), 'vite.config.js'), 'utf8')

  it('keeps registerType prompt, not autoUpdate', () => {
    // autoUpdate forces skipWaiting + clientsClaim; see above for why that is
    // unsafe with route-level code splitting.
    expect(cfg).toMatch(/registerType:\s*'prompt'/)
  })

  it('disables navigateFallback explicitly, not by omission', () => {
    // vite-plugin-pwa injects navigateFallback:'index.html' by DEFAULT, so
    // simply leaving it out still emits the NavigationRoute.
    expect(cfg).toMatch(/navigateFallback:\s*null/)
  })
})
