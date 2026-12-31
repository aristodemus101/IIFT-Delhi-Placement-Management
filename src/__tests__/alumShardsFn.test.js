import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import {
  SHARD_FIELDS as CLIENT_SHARD_FIELDS,
  LIVE_FIELDS as CLIENT_LIVE_FIELDS,
  SHARD_SIZE as CLIENT_SHARD_SIZE,
  buildShards as clientBuildShards,
} from '../lib/alumni'

const require_ = createRequire(import.meta.url)
const fn = require_('../../functions/alumShards.js')

/**
 * functions/ is CommonJS and cannot import the app's ESM helpers, so the
 * sharding logic exists twice (the same arrangement as apolloLimits.js).
 *
 * That duplication is only safe while the two agree. If the writer's
 * allow-list drifts from the reader's, the client merges fields that were
 * never written — rows silently missing data. These tests are the contract.
 */

describe('writer/reader parity — the two copies must not drift', () => {
  it('SHARD_FIELDS are identical and in the same order', () => {
    expect(fn.SHARD_FIELDS).toEqual(CLIENT_SHARD_FIELDS)
  })

  it('LIVE_FIELDS are identical', () => {
    expect(fn.LIVE_FIELDS).toEqual(CLIENT_LIVE_FIELDS)
  })

  it('SHARD_SIZE matches', () => {
    expect(fn.SHARD_SIZE).toBe(CLIENT_SHARD_SIZE)
  })

  it('every live field is ALSO sharded, so the overlay stays bounded', () => {
    // If a live field were not sharded, the client would have to query every
    // alum that ever had it set — growing with the campaign until the saving
    // disappeared. Sharding them means the overlay only covers recent edits.
    for (const f of fn.LIVE_FIELDS) expect(fn.SHARD_FIELDS).toContain(f)
  })

  it('fields that change DURING a calling session are live', () => {
    // These move while a PC member works a list; a stale value would show
    // someone as uncalled right after they were called.
    //
    // `commentCount` belongs here too: AlumProfilePanel posts a note and logs
    // a call from the SAME panel, so a note is written in the same sitting as
    // the call. This test previously asserted the opposite, on the premise
    // that comments were "edited outside a calling session" — that premise was
    // wrong. The overlay already fetches this alum's doc for callStatus, so
    // carrying commentCount costs no extra reads.
    for (const f of ['callStatus', 'callCount', 'doNotContact', 'commentCount']) {
      expect(fn.LIVE_FIELDS).toContain(f)
    }
  })

  it('assignment changes need no overlay', () => {
    // manualPcIds is set on the Assignment tab, not while calling, and the
    // Assignment tab reads its own data. A rebuild-latency stale value there
    // is acceptable; keeping it out of the overlay keeps the overlay narrow.
    expect(fn.SHARD_FIELDS).toContain('manualPcIds')
    expect(fn.LIVE_FIELDS).not.toContain('manualPcIds')
  })

  it('produces byte-identical shards to the client helper', () => {
    const corpus = Array.from({ length: 900 }, (_, i) => ({
      id: `id-${String(i).padStart(5, '0')}`,
      name: `Person ${i}`,
      company: `Company ${i % 7}`,
      batch: 2010 + (i % 15),
      searchText: `person ${i} company ${i % 7}`,
      nameKey: `person ${i}`,
      companyKey: `company ${i % 7}`,
      callStatus: 'reached',       // live — must be stripped by both
      manualPcIds: ['pc_x'],
    }))
    expect(JSON.stringify(fn.buildShards(corpus)))
      .toBe(JSON.stringify(clientBuildShards(corpus)))
  })
})

describe('shardDigest — skipping writes that change nothing', () => {
  const corpus = Array.from({ length: 10 }, (_, i) => ({
    id: `id-${i}`, name: `N${i}`, searchText: `n${i}`,
  }))

  it('is stable across rebuilds of an unchanged corpus', () => {
    const a = fn.buildShards(corpus).map(fn.shardDigest)
    const b = fn.buildShards(corpus.slice().reverse()).map(fn.shardDigest)
    expect(b).toEqual(a)
  })

  it('changes when a static field changes', () => {
    const before = fn.shardDigest(fn.buildShards(corpus)[0])
    const edited = corpus.map((r, i) => i === 0 ? { ...r, name: 'Renamed' } : r)
    expect(fn.shardDigest(fn.buildShards(edited)[0])).not.toBe(before)
  })

  it('DOES change when call state changes, because that is sharded too', () => {
    // Call state is sharded so the overlay stays small. The 30-minute
    // rebuild floor, not the digest, is what stops a calling session
    // triggering constant rebuilds.
    const before = fn.shardDigest(fn.buildShards(corpus)[0])
    const called = corpus.map(r => ({ ...r, callStatus: 'reached', callCount: 9 }))
    expect(fn.shardDigest(fn.buildShards(called)[0])).not.toBe(before)
  })

  it('does NOT change when an unsharded field changes', () => {
    const before = fn.shardDigest(fn.buildShards(corpus)[0])
    const touched = corpus.map(r => ({ ...r, updatedBy: 'someone', internalNote: 'x' }))
    expect(fn.shardDigest(fn.buildShards(touched)[0])).toBe(before)
  })
})

describe('the PII guard on the writer side', () => {
  it('passes clean shards', () => {
    expect(fn.shardLeaksContact(fn.buildShards([{ id: 'a', name: 'A' }]))).toBe(false)
  })

  it('strips contact fields even if an alum doc carries them', () => {
    const [shard] = fn.buildShards([{
      id: 'a', name: 'A', phone: '+919999999999', emails: ['x@y.z'],
    }])
    expect(fn.shardLeaksContact([shard])).toBe(false)   // stripped, so clean
    expect(JSON.stringify(shard)).not.toContain('9999999999')
    expect(JSON.stringify(shard)).not.toContain('x@y.z')
  })

  it('catches a hand-built shard that bypassed toShardRow', () => {
    expect(fn.shardLeaksContact([{ index: 0, rows: [{ id: 'a', phone: '+91' }] }])).toBe(true)
  })
})

describe('scale', () => {
  it('22,427 alumni produce 57 shards', () => {
    const corpus = Array.from({ length: 22427 }, (_, i) => ({
      id: `id-${String(i).padStart(6, '0')}`, name: `P${i}`, searchText: `p${i}`,
    }))
    expect(fn.buildShards(corpus).length).toBe(57)
  })
})

describe('shouldPublish — the wipe guard', () => {
  it('allows the very first build', () => {
    expect(fn.shouldPublish(22427, 0).ok).toBe(true)
  })

  it('REFUSES an empty corpus when one was published before', () => {
    const v = fn.shouldPublish(0, 22427)
    expect(v.ok).toBe(false)
    expect(v.reason).toBe('empty-corpus')
  })

  it('REFUSES a corpus that shrank by more than 10%', () => {
    const v = fn.shouldPublish(20000, 22427)   // -10.8%
    expect(v.ok).toBe(false)
    expect(v.reason).toBe('corpus-shrank')
  })

  it('allows an ordinary soft-delete of a few records', () => {
    expect(fn.shouldPublish(22420, 22427).ok).toBe(true)
  })

  it('allows growth', () => {
    expect(fn.shouldPublish(23000, 22427).ok).toBe(true)
  })

  it('allows exactly the 10% boundary', () => {
    expect(fn.shouldPublish(Math.ceil(22427 * 0.9), 22427).ok).toBe(true)
  })
})

describe('mayRebuild — the rebuild-storm floor', () => {
  it('allows a build when none has happened', () => {
    expect(fn.mayRebuild(0)).toBe(true)
  })

  it('blocks a rebuild straight after one', () => {
    const now = Date.now()
    expect(fn.mayRebuild(now, now + 60_000)).toBe(false)
  })

  it('allows one after the gap', () => {
    const now = Date.now()
    expect(fn.mayRebuild(now, now + fn.MIN_REBUILD_GAP_MS + 1)).toBe(true)
  })

  it('caps a bulk import to 48 rebuilds a day, not 144', () => {
    // Each rebuild reads all 22,427 docs, so the floor is what stops an
    // import costing more than sharding saves.
    expect(24 * 60 * 60 * 1000 / fn.MIN_REBUILD_GAP_MS).toBe(48)
  })
})

describe('the overlay contract', () => {
  it('every alum-doc write stamps updatedAt', async () => {
    // The overlay finds recent edits with where('updatedAt','>',lastBuild).
    // A write that forgets the stamp is invisible to it, so that alum shows
    // stale call state until the next rebuild. This is the load-bearing
    // invariant of the whole design.
    const fs = await import('node:fs')
    const src = fs.readFileSync(
      new URL('../lib/useAlumni.js', import.meta.url), 'utf8')
    const updates = src.split('updateDoc(doc(db, ALUMNI, alumniId),').slice(1)
    expect(updates.length).toBeGreaterThan(0)
    for (const u of updates) {
      expect(u.slice(0, u.indexOf('})'))).toContain('updatedAt')
    }
  })

  it('the client reads shards before falling back to the full collection', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(
      new URL('../lib/useAlumni.js', import.meta.url), 'utf8')
    const body = src.slice(src.indexOf('async function loadDirectory'))
    // Fallback must exist: the first deploy runs before any rebuild.
    expect(body).toContain('shardSnap.empty')
    expect(body).toContain('mergeShards')
  })
})
