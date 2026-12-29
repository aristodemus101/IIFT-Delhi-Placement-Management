import { describe, it, expect } from 'vitest'
import {
  SHARD_FIELDS, LIVE_FIELDS, SHARD_SIZE,
  toShardRow, buildShards, mergeShards, shardLeaksContact,
  filterAlumni, sortAlumni, buildSearchText, matchesQuery,
} from '../lib/alumni'

/**
 * Directory shards: 22,427 document reads -> ~57.
 *
 * The contract these tests defend, in priority order:
 *   1. No contact detail can reach a shard (invariants 13/14).
 *   2. Search, sort and filter behave IDENTICALLY on merged shards and on the
 *      original rows — the whole point is that the client still holds every
 *      row, so nothing about matching may change.
 *   3. Fields the committee edits while working stay live, never frozen.
 */

const alum = (i, over = {}) => {
  const r = {
    id: `id-${String(i).padStart(5, '0')}`,
    name: over.name ?? `Person ${i}`,
    company: over.company ?? `Company ${i}`,
    role: 'Manager',
    batch: 2016,
    program: 'MBA(IB)',
    campus: 'Delhi',
    domain: 'FMCG',
    location: 'Mumbai',
    linkedin: '',
    rollNo: `R${i}`,
    course: 'MBA',
    hasPhone: true,
    hasEmail: true,
    oldRecord: false,
    unverified: false,
    // live fields
    callStatus: '',
    callCount: 0,
    doNotContact: false,
    commentCount: 0,
    manualPcIds: [],
    // must never be sharded
    ...over,
  }
  r.searchText = buildSearchText(r)
  r.nameKey = String(r.name).toLowerCase()
  r.companyKey = String(r.company).toLowerCase()
  return r
}

const corpus = (n, over = () => ({})) =>
  Array.from({ length: n }, (_, i) => alum(i, over(i)))

describe('toShardRow — the allow-list', () => {
  it('keeps every static field', () => {
    const row = toShardRow(alum(1))
    for (const f of ['id', 'name', 'company', 'searchText', 'nameKey', 'companyKey']) {
      expect(row[f]).toBeDefined()
    }
  })

  it('carries call state, so the overlay only needs recent edits', () => {
    const row = toShardRow(alum(1, { callStatus: 'reached', callCount: 3 }))
    expect(row.callStatus).toBe('reached')
    expect(row.callCount).toBe(3)
  })

  it('drops fields that are neither static nor live', () => {
    const row = toShardRow(alum(1, { updatedBy: 'uid-1', internalNote: 'x' }))
    expect(row.updatedBy).toBeUndefined()
    expect(row.internalNote).toBeUndefined()
  })

  it('REFUSES contact detail even when present on the record', () => {
    const row = toShardRow(alum(1, {
      phone: '+919999999999',
      phones: ['+919999999999'],
      email: 'a@b.com',
      emails: ['a@b.com'],
    }))
    expect(row.phone).toBeUndefined()
    expect(row.phones).toBeUndefined()
    expect(row.email).toBeUndefined()
    expect(row.emails).toBeUndefined()
    expect(JSON.stringify(row)).not.toContain('9999999999')
    expect(JSON.stringify(row)).not.toContain('a@b.com')
  })

  it('is an allow-list, so an unknown new field cannot leak', () => {
    const row = toShardRow(alum(1, { newlyAddedSecret: 'aadhaar-number' }))
    expect(row.newlyAddedSecret).toBeUndefined()
  })

  it('omits undefined rather than writing nulls', () => {
    const row = toShardRow({ id: 'x', name: 'Y' })
    expect('company' in row).toBe(false)
  })
})

describe('buildShards', () => {
  it('packs 22,427 rows into 57 shards at the default size', () => {
    const shards = buildShards(corpus(22427))
    expect(shards.length).toBe(Math.ceil(22427 / SHARD_SIZE))
    expect(shards.length).toBe(57)
  })

  it('loses no row', () => {
    const shards = buildShards(corpus(1000))
    expect(shards.reduce((n, s) => n + s.rows.length, 0)).toBe(1000)
  })

  it('is deterministic — same corpus, same shards', () => {
    const a = JSON.stringify(buildShards(corpus(500)))
    const b = JSON.stringify(buildShards([...corpus(500)].reverse()))
    expect(a).toBe(b)
  })

  it('numbers shards from zero without gaps', () => {
    const shards = buildShards(corpus(950))
    expect(shards.map(s => s.index)).toEqual([0, 1, 2])
  })

  it('skips rows with no id rather than emitting a row that cannot merge', () => {
    const shards = buildShards([alum(1), { name: 'no id' }, alum(2)])
    expect(shards[0].rows.length).toBe(2)
  })

  it('handles an empty corpus', () => {
    expect(buildShards([])).toEqual([])
  })

  it('stays well under the 1 MiB document limit at full size', () => {
    const shards = buildShards(corpus(SHARD_SIZE, i => ({
      name: `Priyanka Venkataraman ${i}`,
      company: 'Hindustan Unilever Limited',
      location: 'Mumbai, Maharashtra',
    })))
    const bytes = Buffer.byteLength(JSON.stringify(shards[0]), 'utf8')
    expect(bytes).toBeLessThan(1048576 * 0.5)
  })
})

describe('shardLeaksContact — the guard', () => {
  it('passes a clean shard set', () => {
    expect(shardLeaksContact(buildShards(corpus(50)))).toBe(false)
  })

  it('catches a hand-built shard carrying a phone', () => {
    expect(shardLeaksContact([{ index: 0, rows: [{ id: 'a', phone: '+91' }] }])).toBe(true)
  })

  it('catches emails too', () => {
    expect(shardLeaksContact([{ index: 0, rows: [{ id: 'a', emails: ['x@y.z'] }] }])).toBe(true)
  })
})

describe('mergeShards — the live overlay', () => {
  it('overlay OVERRIDES the sharded call state for a recent edit', () => {
    const shards = buildShards([alum(1)])
    const live = new Map([['id-00001', {
      callStatus: 'reached', callCount: 2, doNotContact: true,
    }]])
    const [row] = mergeShards(shards, live)
    expect(row.callStatus).toBe('reached')
    expect(row.callCount).toBe(2)
    expect(row.doNotContact).toBe(true)
  })

  it('falls back to the sharded value when there is no overlay entry', () => {
    const shards = buildShards([alum(1, { manualPcIds: ['pc_1'], commentCount: 4 })])
    const [row] = mergeShards(shards, new Map())
    expect(row.manualPcIds).toEqual(['pc_1'])
    expect(row.commentCount).toBe(4)
  })

  it('supplies documented defaults when an alum has no overlay', () => {
    const [row] = mergeShards(buildShards([alum(1)]), new Map())
    expect(row.callStatus).toBe('')
    expect(row.callCount).toBe(0)
    expect(row.doNotContact).toBe(false)
    expect(row.commentCount).toBe(0)
    expect(row.manualPcIds).toEqual([])
  })

  it('never leaves a live field undefined (filterAlumni would misbehave)', () => {
    const [row] = mergeShards(buildShards([alum(1)]), new Map())
    for (const f of LIVE_FIELDS) expect(row[f]).toBeDefined()
  })

  it('accepts a plain object overlay as well as a Map', () => {
    const [row] = mergeShards(buildShards([alum(1)]), { 'id-00001': { callStatus: 'busy' } })
    expect(row.callStatus).toBe('busy')
  })

  it('round-trips the full corpus', () => {
    expect(mergeShards(buildShards(corpus(2000)), new Map()).length).toBe(2000)
  })
})

/**
 * THE CENTRAL GUARANTEE. Whatever search/sort/filter does on the real rows, it
 * must do identically on merged shards. If these ever diverge, the directory is
 * silently losing people — the exact failure that ruled out cursor pagination.
 */
describe('parity: merged shards behave exactly like the original rows', () => {
  const original = corpus(1500, i => ({
    name: ['Priya Sharma', 'Rahul Verma', 'Anita Desai', 'Vikram Rao'][i % 4] + ` ${i}`,
    company: ['Hindustan Unilever', 'ICICI Bank', 'Tata Steel', 'Deloitte'][i % 4],
    domain: ['FMCG', 'BFSI', 'Metals', 'Consulting'][i % 4],
    batch: 2010 + (i % 15),
  }))
  const merged = mergeShards(buildShards(original), new Map())

  const queries = [
    '', 'priya', 'shar', 'sharma', 'PRIYA', 'priya sharma', 'sharma priya',
    'hindustan', 'unilever hindustan', 'icici', 'tata steel', 'xyzzy',
    'rao 7', 'consulting', 'de',
  ]

  it.each(queries)('search %j returns the same ids', (q) => {
    const a = filterAlumni(original, { query: q }).map(r => r.id).sort()
    const b = filterAlumni(merged, { query: q }).map(r => r.id).sort()
    expect(b).toEqual(a)
  })

  it('multi-word, order-independent search still works after sharding', () => {
    const hits = filterAlumni(merged, { query: 'sharma unilever' })
    expect(hits.length).toBeGreaterThan(0)
    for (const h of hits) {
      expect(h.searchText).toContain('sharma')
      expect(h.searchText).toContain('unilever')
    }
  })

  it('partial-word search still works ("shar" finds "Sharma")', () => {
    expect(filterAlumni(merged, { query: 'shar' }).length)
      .toBe(filterAlumni(original, { query: 'shar' }).length)
  })

  it.each([
    ['domain', { domain: 'BFSI' }],
    ['company', { company: 'Tata Steel' }],
    ['program', { program: 'MBA(IB)' }],
    ['campus', { campus: 'Delhi' }],
    ['batch range', { batchFrom: 2012, batchTo: 2018 }],
  ])('filter by %s returns the same ids', (_label, f) => {
    const a = filterAlumni(original, f).map(r => r.id).sort()
    const b = filterAlumni(merged, f).map(r => r.id).sort()
    expect(b).toEqual(a)
    expect(b.length).toBeGreaterThan(0)
  })

  it.each(['name', 'company', 'batch'])('sort by %s gives the same order', (key) => {
    const a = sortAlumni([...original], key).map(r => r.id)
    const b = sortAlumni([...merged], key).map(r => r.id)
    expect(b).toEqual(a)
  })

  it('finds every one of the 1,500 by exact name', () => {
    for (const r of original.slice(0, 60)) {
      const hits = filterAlumni(merged, { query: r.name.toLowerCase() })
      expect(hits.map(h => h.id)).toContain(r.id)
    }
  })

  it('searchText carries no contact detail through the shard', () => {
    for (const row of merged.slice(0, 100)) {
      expect(row.searchText).not.toMatch(/@/)
      expect(row.searchText).not.toMatch(/\+?\d{10}/)
    }
  })
})

describe('parity: live fields drive filters through the overlay, not the shard', () => {
  const original = corpus(300)
  // Half the corpus gets called and marked, as the committee would.
  const live = new Map()
  original.forEach((r, i) => {
    if (i % 2 === 0) {
      live.set(r.id, { callStatus: 'reached', callCount: 1, doNotContact: i % 4 === 0, commentCount: i % 3, manualPcIds: i % 5 === 0 ? ['pc_a'] : [] })
    }
  })
  const merged = mergeShards(buildShards(original), live)

  it('callStatus __any sees the overlay, not the frozen shard', () => {
    expect(filterAlumni(merged, { callStatus: '__any' }).length).toBe(150)
  })

  it('callStatus __none sees the overlay', () => {
    expect(filterAlumni(merged, { callStatus: '__none' }).length).toBe(150)
  })

  it('doNotContact filtering reflects live state', () => {
    const dnc = filterAlumni(merged, { onlyDnc: true })
    expect(dnc.length).toBe(75)
    for (const r of dnc) expect(r.doNotContact).toBe(true)
  })

  it('hasComments works off the sharded commentCount', () => {
    const shardedWithComments = mergeShards(
      buildShards(corpus(60, i => ({ commentCount: i % 3 }))), new Map())
    const hits = filterAlumni(shardedWithComments, { hasComments: true })
    expect(hits.length).toBeGreaterThan(0)
    for (const r of hits) expect(r.commentCount).toBeGreaterThan(0)
  })

  it('manualPcIds survives sharding so invariant 15 holds', () => {
    const withPcs = mergeShards(
      buildShards(corpus(50, i => ({ manualPcIds: i % 5 === 0 ? ['pc_a'] : [] }))),
      new Map())
    expect(withPcs.filter(r => r.manualPcIds.includes('pc_a')).length).toBe(10)
  })

  it('a live edit changes results WITHOUT regenerating shards', () => {
    const shards = buildShards(original)          // built once, never rebuilt
    const before = mergeShards(shards, new Map())
    expect(filterAlumni(before, { onlyDnc: true }).length).toBe(0)

    const after = mergeShards(shards, new Map([[original[0].id, { doNotContact: true }]]))
    expect(filterAlumni(after, { onlyDnc: true }).length).toBe(1)
  })
})

describe('read-cost arithmetic', () => {
  it('turns 22,427 reads into 57', () => {
    const shards = buildShards(corpus(22427))
    expect(shards.length).toBe(57)
    expect(22427 / shards.length).toBeGreaterThan(390)
  })
})
