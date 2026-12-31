/**
 * Derived alum counters: commentCount, callStatus, callCount.
 *
 * These live on the alum doc so the directory can badge and filter without
 * reading two subcollections per row. They are written by Cloud Function
 * triggers, never the client — firestore.rules does not let a `committee`
 * member update those fields on the alum doc, so the previous client-side
 * writes silently failed for most of the people who log calls and post notes.
 *
 * This file pins the pure logic and the structural invariants that keep the
 * triggers honest.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

import {
  overallCallStatus as clientOverallCallStatus,
  CALL_STATUSES as CLIENT_CALL_STATUSES,
  LIVE_FIELDS,
  SHARD_FIELDS,
  mergeShards,
} from '../lib/alumni.js'

const require_ = createRequire(import.meta.url)
const fns = require_('../../functions/alumShards.js')

const FN_SRC = fs.readFileSync(
  path.resolve('functions/index.js'), 'utf8',
)
const HOOK_SRC = fs.readFileSync(
  path.resolve('src/lib/useAlumni.js'), 'utf8',
)
const RULES = fs.readFileSync(path.resolve('firestore.rules'), 'utf8')

// ── The two copies of the status ladder must not drift ───────────────────────
describe('call-status logic is identical client and server', () => {
  it('ships the same ordered status list on both sides', () => {
    expect(fns.CALL_STATUSES).toEqual(CLIENT_CALL_STATUSES)
  })

  it('agrees on the strongest status for every pair of statuses', () => {
    // Exhaustive: if either ranking changes, some pair disagrees.
    for (const a of CLIENT_CALL_STATUSES) {
      for (const b of CLIENT_CALL_STATUSES) {
        expect(fns.overallCallStatus([a, b]))
          .toBe(clientOverallCallStatus([a, b]))
      }
    }
  })

  it('returns empty string for no information, not "Not called yet"', () => {
    expect(fns.overallCallStatus([])).toBe('')
    expect(fns.overallCallStatus(null)).toBe('')
    expect(fns.overallCallStatus(undefined)).toBe('')
  })

  it('lets the strongest status win regardless of order', () => {
    expect(fns.overallCallStatus(['Did not pick up', 'Positive'])).toBe('Positive')
    expect(fns.overallCallStatus(['Positive', 'Did not pick up'])).toBe('Positive')
    // Logging a weak call after a strong one must not downgrade the alum.
    expect(fns.overallCallStatus(['Positive', 'Not interested'])).toBe('Not interested')
    expect(fns.overallCallStatus(['Spoke', 'Do not contact', 'Positive']))
      .toBe('Do not contact')
  })

  it('ignores unknown statuses rather than ranking them', () => {
    expect(fns.overallCallStatus(['nonsense', 'Spoke'])).toBe('Spoke')
    expect(fns.overallCallStatus(['nonsense'])).toBe('')
  })

  it('accepts entry objects as well as bare strings', () => {
    expect(fns.overallCallStatus([{ status: 'Spoke' }, { status: 'Positive' }]))
      .toBe('Positive')
  })
})

// ── commentCount counts what the reader actually sees ────────────────────────
describe('visibleCommentCount matches what useAlumComments renders', () => {
  it('counts only non-deleted comments', () => {
    const docs = [
      { body: 'a' },
      { body: 'b', deleted: false },
      { body: 'c', deleted: true },
    ]
    // useAlumComments filters `deleted !== true`, so the badge must say 2.
    expect(fns.visibleCommentCount(docs)).toBe(2)
  })

  it('is 0 for an empty or absent thread', () => {
    expect(fns.visibleCommentCount([])).toBe(0)
    expect(fns.visibleCommentCount(null)).toBe(0)
    expect(fns.visibleCommentCount(undefined)).toBe(0)
  })

  it('drops back to 0 when every note is soft-deleted', () => {
    expect(fns.visibleCommentCount([{ deleted: true }, { deleted: true }])).toBe(0)
  })

  it('uses the same predicate the hook uses', () => {
    // Pin the predicate itself: `deleted !== true`, so a missing field counts.
    const hookFilters = /\.filter\(\(c\) => c\.deleted !== true\)/.test(HOOK_SRC)
    expect(hookFilters).toBe(true)
    expect(fns.visibleCommentCount([{ deleted: undefined }])).toBe(1)
  })
})

// ── The client must NOT write these fields ───────────────────────────────────
describe('the client no longer writes derived counters to the alum doc', () => {
  // Grab every updateDoc(doc(db, ALUMNI, alumniId), {...}) payload.
  const alumDocUpdates = HOOK_SRC
    .split('updateDoc(doc(db, ALUMNI, alumniId),')
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf('})')))

  it('finds the alum-doc update sites', () => {
    expect(alumDocUpdates.length).toBeGreaterThan(0)
  })

  it.each(['callStatus', 'callCount', 'commentCount'])(
    'never writes %s from the client (rules deny it for committee members)',
    (field) => {
      for (const payload of alumDocUpdates) {
        expect(payload).not.toContain(`${field}:`)
      }
    },
  )

  it('logAlumCall writes only the call entry, no parent-doc update', () => {
    const body = HOOK_SRC.slice(
      HOOK_SRC.indexOf('export async function logAlumCall'),
    )
    const fnBody = body.slice(0, body.indexOf('\nexport '))
    expect(fnBody).toContain("addDoc(collection(db, ALUMNI, alumniId, 'calls')")
    expect(fnBody).not.toContain('updateDoc(')
  })
})

// ── Why the client cannot write them: the rules say so ───────────────────────
describe('firestore.rules is the reason these moved server-side', () => {
  const dncAllowList = RULES
    .slice(RULES.indexOf('function onlyDncFieldsChanged'))
    .match(/hasOnly\(\[([^\]]*)\]\)/)?.[1] || ''

  it.each(['callStatus', 'callCount', 'commentCount'])(
    '%s is NOT in the PC-writable allow-list',
    (field) => {
      expect(dncAllowList).not.toContain(field)
    },
  )

  it('still permits the do-not-contact toggle it was written for', () => {
    expect(dncAllowList).toContain('doNotContact')
  })
})

// ── The triggers ─────────────────────────────────────────────────────────────
describe('counter triggers are wired to the right paths', () => {
  it('watches the comments subcollection', () => {
    expect(FN_SRC).toContain("document: 'alumni/{alumniId}/comments/{commentId}'")
    expect(FN_SRC).toContain('exports.onAlumCommentWritten')
  })

  it('watches the calls subcollection', () => {
    expect(FN_SRC).toContain("document: 'alumni/{alumniId}/calls/{callId}'")
    expect(FN_SRC).toContain('exports.onAlumCallWritten')
  })

  it('stamps updatedAt, not a private field, so the shard overlay sees it', () => {
    const sync = FN_SRC.slice(
      FN_SRC.indexOf('async function syncAlumCounter'),
    )
    const body = sync.slice(0, sync.indexOf('\nexports.'))
    // The overlay query is `where('updatedAt', '>', since)`. A counter written
    // without moving updatedAt is invisible to it for up to 30 minutes.
    expect(body).toContain('updatedAt: FieldValue.serverTimestamp()')
    expect(body).not.toContain('countersUpdatedAt')
  })

  it('skips the write entirely when nothing moved', () => {
    const sync = FN_SRC.slice(FN_SRC.indexOf('async function syncAlumCounter'))
    const body = sync.slice(0, sync.indexOf('\nexports.'))
    expect(body).toContain('if (unchanged) return')
  })

  it('does not resurrect a deleted alum doc', () => {
    const sync = FN_SRC.slice(FN_SRC.indexOf('async function syncAlumCounter'))
    const body = sync.slice(0, sync.indexOf('\nexports.'))
    expect(body).toContain('if (!alumSnap.exists) return')
  })

  it('recounts from the subcollection instead of incrementing', () => {
    // Eventarc delivers at-least-once, so an increment can double-count. A
    // recount converges on the truth no matter how events are delivered.
    const sync = FN_SRC.slice(FN_SRC.indexOf('async function syncAlumCounter'))
    const body = sync.slice(0, sync.indexOf('\nexports.'))
    expect(body).not.toContain('FieldValue.increment')
  })
})

// ── The overlay has to be able to correct the counters ───────────────────────
describe('commentCount is correctable by the live overlay', () => {
  it('is listed as a live field on both sides', () => {
    expect(LIVE_FIELDS).toContain('commentCount')
    expect(fns.LIVE_FIELDS).toContain('commentCount')
    expect(fns.LIVE_FIELDS).toEqual(LIVE_FIELDS)
  })

  it('is still sharded, so the overlay stays bounded by edit rate', () => {
    // If it were live-only, the overlay would have to fetch everyone ever
    // commented on, which grows without limit.
    expect(SHARD_FIELDS).toContain('commentCount')
  })

  it('lets a fresh comment override a stale shard value', () => {
    const shards = [{ index: 0, rows: [{ id: 'a', name: 'A', commentCount: 0 }] }]
    const live = new Map([['a', { commentCount: 3 }]])
    expect(mergeShards(shards, live)[0].commentCount).toBe(3)
  })

  it('falls back to the shard value when the alum has no overlay entry', () => {
    const shards = [{ index: 0, rows: [{ id: 'a', name: 'A', commentCount: 2 }] }]
    expect(mergeShards(shards, new Map())[0].commentCount).toBe(2)
  })

  it('reports 0 rather than undefined when neither source has it', () => {
    const shards = [{ index: 0, rows: [{ id: 'a', name: 'A' }] }]
    expect(mergeShards(shards, new Map())[0].commentCount).toBe(0)
  })

  it('the overlay query actually carries commentCount through', () => {
    // loadDirectory builds liveById; if it omits commentCount the LIVE_FIELDS
    // entry above is decorative.
    expect(HOOK_SRC).toContain('commentCount: v.commentCount ?? 0')
  })
})

// ── The cost invariant: routine work must not force a 22k rebuild ────────────
describe('REBUILD_FIELDS excludes the live fields', () => {
  const REBUILD_FIELDS = fns.SHARD_FIELDS.filter(
    (f) => !fns.LIVE_FIELDS.includes(f),
  )

  it.each(['callStatus', 'callCount', 'commentCount', 'doNotContact'])(
    'a change to %s does NOT mark the directory dirty',
    (field) => {
      // These are overlay-corrected on read, so a stale shard copy costs
      // nothing. Including them would mean ONE logged call forces a full
      // 22,427-document rebuild — the exact cost sharding removed, on the
      // single most common committee action.
      expect(REBUILD_FIELDS).not.toContain(field)
    },
  )

  it.each(['name', 'company', 'batch', 'searchText', 'manualPcIds'])(
    'a change to %s DOES still mark the directory dirty',
    (field) => {
      // Real directory data is only in the shards; without a rebuild it would
      // never reach the client at all.
      expect(REBUILD_FIELDS).toContain(field)
    },
  )

  it('the trigger derives its field list rather than using SHARD_FIELDS', () => {
    // Guards against someone "simplifying" the filter back to SHARD_FIELDS.
    expect(FN_SRC).toContain('const REBUILD_FIELDS = shards.SHARD_FIELDS.filter(')

    // Evaluate the predicate AS WRITTEN rather than trusting it is present: a
    // widened predicate (`|| f === 'commentCount'`) still contains the
    // LIVE_FIELDS check but puts a live field back into the rebuild set.
    const pred = FN_SRC
      .slice(FN_SRC.indexOf('const REBUILD_FIELDS = shards.SHARD_FIELDS.filter('))
    const inner = pred.slice(pred.indexOf('(f) =>'), pred.indexOf('\n)'))
    // eslint-disable-next-line no-new-func
    const fnPred = new Function('shards', `return ${inner.replace(/,\s*$/, '')}`)(fns)
    const derived = fns.SHARD_FIELDS.filter(fnPred)
    for (const live of fns.LIVE_FIELDS) {
      expect(derived).not.toContain(live)
    }
    expect(derived).toEqual(REBUILD_FIELDS)

    const fn = FN_SRC.slice(FN_SRC.indexOf('function staticFieldsChanged'))
    const body = fn.slice(0, fn.indexOf('\nexports.'))
    expect(body).toContain('of REBUILD_FIELDS')
    expect(body).not.toContain('of shards.SHARD_FIELDS')
  })

  it('still rebuilds on create and delete', () => {
    const fn = FN_SRC.slice(FN_SRC.indexOf('function staticFieldsChanged'))
    const body = fn.slice(0, fn.indexOf('\nexports.'))
    expect(body).toContain('if (!before || !after) return true')
  })
})

describe('the recount is atomic and bounded', () => {
  const sync = FN_SRC.slice(FN_SRC.indexOf('async function syncAlumCounter'))
  const body = sync.slice(0, sync.indexOf('\nexports.'))

  it('runs inside a transaction so concurrent logs cannot lose an update', () => {
    // Two calls logged at once would otherwise both read the pre-write count
    // and both persist the lower figure, with no pending event to fix it.
    // Match the CALL, not the word: an earlier version of this assertion
    // passed against `await (async (tx) => {` because "db.runTransaction"
    // still appeared in the surrounding comment.
    expect(body).toMatch(/await\s+db\.runTransaction\(\s*async\s*\(tx\)\s*=>/)
    expect(body).toContain('tx.get(alumRef)')
    expect(body).toContain('tx.set(alumRef')
  })

  it('reads before it writes, as transactions require', () => {
    expect(body.indexOf('tx.get(alumRef)')).toBeLessThan(body.indexOf('tx.set(alumRef'))
    expect(body.indexOf('tx.get(subRef)')).toBeLessThan(body.indexOf('tx.set(alumRef'))
  })

  it('bounds how much of a thread one recount reads', () => {
    // Cost per write would otherwise grow with that alum's history: N entries
    // on one alum cost O(N^2) reads across the campaign.
    expect(FN_SRC).toContain('COUNTER_SCAN_LIMIT')
    expect(body).toContain('.limit(COUNTER_SCAN_LIMIT)')
  })
})
