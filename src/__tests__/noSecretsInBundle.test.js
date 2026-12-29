import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A secret must never reach the client bundle again.
 *
 * On 2026-12-15 the Gemini key was drained — 14,915 requests, 74.9M input
 * tokens — because it was declared as `VITE_GEMINI_KEY`. Vite INLINES every
 * `VITE_`-prefixed variable into the built JavaScript as a literal string, so
 * the key was readable by anyone who opened DevTools on the live site. Being
 * a GitHub secret protected the repository, not the bundle.
 *
 * Docs were updated, but documentation does not stop a build. These tests do.
 */

const root = join(import.meta.dirname, '..', '..')
const read = (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : '')

/** VITE_ names that are safe: build metadata and environment flags, no secrets. */
const ALLOWED_VITE_VARS = [
  'VITE_APP_VERSION', 'VITE_APP_BUILD_DATE',
  'VITE_NODE_ENV', 'VITE_IS_STAGING', 'VITE_IS_PRODUCTION',
]

const SECRETISH = /VITE_[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|APIKEY)[A-Z0-9_]*/g

describe('no secret may be a VITE_ variable', () => {
  it('source code reads no secret-shaped VITE_ variable', () => {
    const offenders = []
    const walk = (dir) => {
      for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`
        if (e.isDirectory()) { if (e.name !== '__tests__') walk(rel); continue }
        if (!/\.(js|jsx|ts|tsx)$/.test(e.name)) continue
        for (const m of read(rel).match(SECRETISH) || []) {
          if (!ALLOWED_VITE_VARS.includes(m)) offenders.push(`${rel}: ${m}`)
        }
      }
    }
    walk('src')
    expect(offenders).toEqual([])
  })

  it.each([
    '.github/workflows/deploy-production.yml',
    '.github/workflows/deploy-staging.yml',
    '.github/workflows/preview.yml',
  ])('%s injects no secret-shaped VITE_ variable at build time', (wf) => {
    const found = (read(wf).match(SECRETISH) || [])
      .filter((m) => !ALLOWED_VITE_VARS.includes(m))
    expect(found).toEqual([])
  })

  it('tracked .env files hold flags only, never a key', () => {
    for (const f of ['.env.production', '.env.staging']) {
      const found = (read(f).match(SECRETISH) || [])
        .filter((m) => !ALLOWED_VITE_VARS.includes(m))
      expect(found).toEqual([])
    }
  })

  it('gemini.js calls the Cloud Function, never the Google endpoint directly', () => {
    const src = read('src/lib/gemini.js')
    expect(src).not.toContain('generativelanguage.googleapis.com')
    expect(src).toContain('callGeminiFn')
  })

  it('the docs no longer tell anyone to put the key in the build', () => {
    for (const d of ['README.md', 'CLAUDE.md']) {
      expect(read(d)).not.toContain('VITE_GEMINI_KEY')
    }
  })
})

describe('the built bundle, when one exists', () => {
  const distDir = join(root, 'dist', 'assets')
  const bundles = existsSync(distDir)
    ? readdirSync(distDir).filter((f) => f.endsWith('.js'))
    : []

  it.runIf(bundles.length > 0)('contains no Gemini API key', () => {
    for (const f of bundles) {
      const js = readFileSync(join(distDir, f), 'utf8')
      // The leaked key began "AQ." and was passed as ?key=
      expect(js).not.toMatch(/[?&]key=AQ\./)
      expect(js).not.toContain('generativelanguage.googleapis.com')
    }
  })

  it.runIf(bundles.length > 0)('contains no Apollo credential', () => {
    for (const f of bundles) {
      const js = readFileSync(join(distDir, f), 'utf8')
      expect(js).not.toContain('APOLLO_API_KEY')
      expect(js).not.toContain('APOLLO_WEBHOOK_TOKEN')
    }
  })
})
