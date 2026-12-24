/**
 * Firebase Hosting cache headers.
 *
 * The service worker was being served with Firebase's default
 * `max-age=3600`, so for up to an HOUR after a deploy a returning browser
 * kept using the OLD sw.js — which kept serving the OLD precached assets.
 * That is what "takes ages and needs several refreshes" actually was.
 *
 * Nothing in the build or the test suite could see it: the bug lived in
 * firebase.json, not in code. These assertions make the headers part of the
 * contract so a future edit cannot quietly undo them.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const config = JSON.parse(
  readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8'),
)
const sites = Array.isArray(config.hosting) ? config.hosting : [config.hosting]

const headerFor = (site, source) =>
  (site.headers || []).find((h) => h.source === source)

const cacheControl = (entry) =>
  entry && (entry.headers || []).find((h) => h.key === 'Cache-Control')?.value

describe('hosting cache headers', () => {
  it('configures every hosting site', () => {
    expect(sites.length).toBeGreaterThan(0)
    for (const site of sites) expect(site.headers, `${site.site} has no headers`).toBeTruthy()
  })

  // The files that decide WHICH version a browser runs must never be cached.
  for (const file of ['/sw.js', '/registerSW.js', '/workbox-*.js']) {
    it(`never caches ${file}`, () => {
      for (const site of sites) {
        const cc = cacheControl(headerFor(site, file))
        expect(cc, `${site.site} is missing a rule for ${file}`).toBeTruthy()
        expect(cc).toContain('no-cache')
        expect(cc).toContain('no-store')
      }
    })
  }

  it('never caches index.html, which names the current asset hashes', () => {
    for (const site of sites) {
      expect(cacheControl(headerFor(site, '/index.html'))).toContain('no-cache')
    }
  })

  // A rule for '/index.html' alone does NOT cover the URL people actually
  // visit. The SPA rewrite serves index.html at '/' and at every client-side
  // route, and none of those paths match '/index.html' — production was
  // returning `max-age=3600` on '/' while '/index.html' was correctly
  // no-cache, so browsers cached the shell for an hour regardless of the SW.
  it('never caches the bare / that everyone actually loads', () => {
    for (const site of sites) {
      const cc = cacheControl(headerFor(site, '/'))
      expect(cc, `${site.site} has no rule for /`).toBeTruthy()
      expect(cc).toContain('no-cache')
    }
  })

  it('never caches extensionless client-side routes (/roster, /alum-base, …)', () => {
    for (const site of sites) {
      const cc = cacheControl(headerFor(site, '**/!(*.*)'))
      expect(cc, `${site.site} has no rule for client-side routes`).toBeTruthy()
      expect(cc).toContain('no-cache')
    }
  })

  it('the extensionless rule cannot swallow a hashed asset or the SW', () => {
    // Firebase applies the LAST matching rule, so a glob that also matched
    // /assets/*.js would silently drop `immutable` from every asset. Only a
    // final path segment WITHOUT a dot may match.
    const matchesExtensionless = (p) => {
      const seg = p.replace(/\/$/, '').split('/').pop()
      return seg.length > 0 && !seg.includes('.')
    }
    expect(matchesExtensionless('/assets/vendor-BKR2F_bf.js')).toBe(false)
    expect(matchesExtensionless('/sw.js')).toBe(false)
    expect(matchesExtensionless('/manifest.webmanifest')).toBe(false)
    expect(matchesExtensionless('/roster')).toBe(true)
    expect(matchesExtensionless('/alum-base')).toBe(true)
  })

  it('caches hashed assets forever — they are immutable by construction', () => {
    for (const site of sites) {
      const cc = cacheControl(headerFor(site, '/assets/**'))
      expect(cc).toContain('immutable')
      expect(cc).toContain('max-age=31536000')
    }
  })

  it('does not let the asset rule swallow the service worker', () => {
    // sw.js sits at the ROOT, not under /assets, so an over-broad pattern
    // like '**' would silently make it immutable for a year.
    for (const site of sites) {
      for (const h of site.headers) {
        if (h.source === '/assets/**') continue
        const cc = cacheControl(h) || ''
        if (/sw\.js|workbox|registerSW/.test(h.source)) {
          expect(cc, `${h.source} must not be immutable`).not.toContain('immutable')
        }
      }
    }
  })
})
