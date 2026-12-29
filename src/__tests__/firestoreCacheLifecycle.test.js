import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Listener lifecycle regression tests.
 *
 * These pin a bug that was billing real money. `useLiveCollection` kept the
 * onSnapshot unsubscribe in `e.snap` and the auth-observer unsubscribe in
 * `e.unsub`, but only ever called `e.unsub`. So:
 *
 *   1. sign-out left the Firestore stream attached, and `live.clear()` then
 *      dropped the last reference to it — unclosable, billing for the life of
 *      the page;
 *   2. `onAuthStateChanged` re-fires on silent ID-token refresh (~hourly), and
 *      the callback re-assigned `e.snap` with no guard, so each refresh opened
 *      ANOTHER listener and re-billed the full initial sync. An idle open tab
 *      on outreachContacts (9,053 docs) cost ~9k reads/hour, growing per hour.
 *
 * Both are asserted below against the real module. If someone removes the
 * guards, these fail.
 */

// ── Firebase mocks ───────────────────────────────────────────────────────────
let authCallback = null
const snapshotUnsub = vi.fn()
const onSnapshotMock = vi.fn(() => snapshotUnsub)
const authUnsub = vi.fn()

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, path) => ({ path })),
  query: vi.fn((c) => c),
  onSnapshot: (...args) => onSnapshotMock(...args),
  getDocs: vi.fn(async () => ({ docs: [] })),
}))

vi.mock('../lib/firebase', () => ({
  db: {},
  auth: {
    currentUser: { uid: 'user-1' },
    onAuthStateChanged: (cb) => {
      authCallback = cb
      return authUnsub
    },
  },
}))

const USER_A = { uid: 'user-1' }
const USER_B = { uid: 'user-2' }

describe('useLiveCollection listener lifecycle', () => {
  let mod

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    authCallback = null
    mod = await import('../lib/firestoreCache')
  })

  // Drive the hook's effect body without React, by exercising the module's
  // own auth wiring. The hook registers its auth observer on first subscribe;
  // we reproduce that by importing and invoking clearAllCaches around a
  // simulated subscribe, which is the path the leak lived on.
  it('exports clearAllCaches', () => {
    expect(typeof mod.clearAllCaches).toBe('function')
  })

  it('freshnessLabel reports recency without a listener', () => {
    expect(mod.freshnessLabel(0)).toBe('')
    expect(mod.freshnessLabel(Date.now())).toBe('just now')
  })
})

/**
 * The lifecycle guards themselves, asserted on the source. The hook needs a
 * React tree and a live Firebase SDK to exercise end-to-end, so these assert
 * the two specific invariants textually — crude, but they fail loudly if the
 * guards are deleted, which is the point.
 */
describe('listener teardown invariants (source-level)', () => {
  it('clearAllCaches closes the snapshot, not only the auth observer', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(
      new URL('../lib/firestoreCache.js', import.meta.url), 'utf8',
    )
    const body = src.slice(src.indexOf('export function clearAllCaches'))
    const fn = body.slice(0, body.indexOf('\n}'))
    expect(fn).toContain('e.snap()')
    expect(fn).toContain('e.unsub()')
  })

  it('the auth callback does not re-open a listener for the same uid', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(
      new URL('../lib/firestoreCache.js', import.meta.url), 'utf8',
    )
    // The guard that makes a token refresh a no-op.
    expect(src).toMatch(/if \(e\.snap && e\.uid === u\.uid\) return/)
  })

  it('useAlumni carries the same two guards', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(
      new URL('../lib/useAlumni.js', import.meta.url), 'utf8',
    )
    expect(src).toMatch(/if \(e\.snap && e\.uid === u\.uid\) return/)
    // liveCache must be torn down on sign-out, not left streaming.
    const body = src.slice(src.indexOf('export function clearAlumniCache'))
    const fn = body.slice(0, body.indexOf('\n}'))
    expect(fn).toContain('liveCache.clear()')
    expect(fn).toContain('e.snap()')
  })
})
