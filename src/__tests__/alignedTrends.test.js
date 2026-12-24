/**
 * Season-aligned timeline.
 *
 * On a calendar axis two cohorts never overlap — batch 27's summer ran
 * Jul 2025 -> Feb 2026 and batch 28's runs Jun 2026 -> Dec 2026 — so the
 * year-on-year chart showed four lines sitting side by side with nothing to
 * compare. Aligned mode re-bases each cohort to its own first placement so
 * "week 3 of the season" is the same x for everyone.
 */
import { describe, it, expect } from 'vitest'
import { buildTimeline, cumulativeSeries, bucketLabel } from '../lib/placementTrends'

// Two cohorts a year apart, each starting mid-season.
const EVENTS = [
  { cohort: 'A', date: '2025-07-09' },   // A week 0
  { cohort: 'A', date: '2025-07-15' },   // A week 1
  { cohort: 'A', date: '2025-07-30' },   // A week 3
  { cohort: 'B', date: '2026-06-25' },   // B week 0
  { cohort: 'B', date: '2026-07-02' },   // B week 1
  { cohort: 'B', date: '2026-07-16' },   // B week 3
]

describe('calendar mode (unchanged)', () => {
  it('still keys buckets by absolute ISO week', () => {
    const { buckets } = buildTimeline(EVENTS, { granularity: 'week' })
    expect(buckets.every(b => /^\d{4}-W\d{2}$/.test(b))).toBe(true)
  })

  it('leaves the two cohorts on non-overlapping buckets — the original problem', () => {
    const { buckets, series } = buildTimeline(EVENTS, { granularity: 'week' })
    const aIdx = series.A.map((v, i) => (v ? i : -1)).filter(i => i >= 0)
    const bIdx = series.B.map((v, i) => (v ? i : -1)).filter(i => i >= 0)
    // No bucket holds data for both cohorts: nothing to compare at any x.
    expect(aIdx.some(i => bIdx.includes(i))).toBe(false)
    // Calendar keys span two different years, so the axis is split in two.
    const years = new Set(buckets.map(b => b.slice(0, 4)))
    expect([...years].sort()).toEqual(['2025', '2026'])
  })
})

describe('aligned mode', () => {
  it('starts every cohort at bucket 0', () => {
    const { series } = buildTimeline(EVENTS, { granularity: 'week', aligned: true })
    expect(series.A[0]).toBe(1)
    expect(series.B[0]).toBe(1)
  })

  it('puts both cohorts on the SAME axis so they can be compared', () => {
    const { buckets, series } = buildTimeline(EVENTS, { granularity: 'week', aligned: true })
    expect(buckets).toEqual([0, 1, 2, 3])
    expect(series.A).toEqual([1, 1, 0, 1])
    expect(series.B).toEqual([1, 1, 0, 1])   // identical shape, a year apart
  })

  it('overlays the cohorts instead of splitting the axis across two years', () => {
    const al = buildTimeline(EVENTS, { granularity: 'week', aligned: true })
    // Every bucket that has data for A also has data for B — they are directly
    // comparable, which is the entire point of the mode.
    const aIdx = al.series.A.map((v, i) => (v ? i : -1)).filter(i => i >= 0)
    const bIdx = al.series.B.map((v, i) => (v ? i : -1)).filter(i => i >= 0)
    expect(aIdx).toEqual(bIdx)
  })

  it('keeps a week with no placements as a real zero, not a gap', () => {
    const { series } = buildTimeline(EVENTS, { granularity: 'week', aligned: true })
    expect(series.A[2]).toBe(0)
  })

  it('measures from the first placement WEEK, not the raw date', () => {
    // Thu 2026-06-25 and Sat 2026-06-27 are the SAME ISO week (Mon 22nd), so
    // both land in bucket 0. Offsetting from the raw date would have split
    // them and made a season that opens mid-week look slower.
    const sameWeek = buildTimeline(
      [{ cohort: 'X', date: '2026-06-25' }, { cohort: 'X', date: '2026-06-27' }],
      { granularity: 'week', aligned: true },
    )
    expect(sameWeek.series.X).toEqual([2])

    // Mon 2026-06-29 begins the next ISO week -> bucket 1.
    const nextWeek = buildTimeline(
      [{ cohort: 'X', date: '2026-06-25' }, { cohort: 'X', date: '2026-06-29' }],
      { granularity: 'week', aligned: true },
    )
    expect(nextWeek.series.X).toEqual([1, 1])
  })

  it('aligns by month when granularity is month', () => {
    const ev = [
      { cohort: 'A', date: '2025-07-09' }, { cohort: 'A', date: '2025-09-01' },
      { cohort: 'B', date: '2026-06-25' }, { cohort: 'B', date: '2026-08-10' },
    ]
    const { buckets, series } = buildTimeline(ev, { granularity: 'month', aligned: true })
    expect(buckets).toEqual([0, 1, 2])
    expect(series.A).toEqual([1, 0, 1])
    expect(series.B).toEqual([1, 0, 1])
  })

  it('handles a cohort with a single placement', () => {
    const { buckets, series } = buildTimeline([{ cohort: 'Z', date: '2026-06-25' }], { granularity: 'week', aligned: true })
    expect(buckets).toEqual([0])
    expect(series.Z).toEqual([1])
  })

  it('returns empty rather than throwing when there are no events', () => {
    expect(buildTimeline([], { granularity: 'week', aligned: true })).toEqual({ buckets: [], series: {} })
  })

  it('still respects the cohorts filter', () => {
    const { series } = buildTimeline(EVENTS, { granularity: 'week', aligned: true, cohorts: ['A'] })
    expect(Object.keys(series)).toEqual(['A'])
  })

  it('cumulative totals work on an aligned series', () => {
    const { series } = buildTimeline(EVENTS, { granularity: 'week', aligned: true })
    expect(cumulativeSeries(series).A).toEqual([1, 2, 2, 3])
  })
})

describe('bucketLabel in aligned mode', () => {
  it('labels offsets as human week/month numbers starting at 1', () => {
    expect(bucketLabel(0, 'week', true)).toBe('W1')
    expect(bucketLabel(5, 'week', true)).toBe('W6')
    expect(bucketLabel(0, 'month', true)).toBe('M1')
  })

  it('still renders calendar keys when not aligned', () => {
    expect(bucketLabel('2026-W07', 'week')).toBe("W07 '26")
  })
})
