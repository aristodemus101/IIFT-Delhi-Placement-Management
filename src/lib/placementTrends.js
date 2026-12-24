// Pure data-shaping helpers for the Placement Trends analytics view.
// No Firestore/React here — takes plain student docs, returns plain data.

import { getVal } from './columns'

// ── Date bucketing ────────────────────────────────────────────────────────────

// ISO week key, e.g. '2026-W07'. Monday-start week per ISO 8601.
export function isoWeekKey(dateStr) {
  if (!dateStr) return null
  const d = new Date(`${dateStr}T00:00:00`)
  if (isNaN(d.getTime())) return null
  const target = new Date(d.valueOf())
  const dayNr = (d.getDay() + 6) % 7 // Mon=0..Sun=6
  target.setDate(target.getDate() - dayNr + 3) // Thursday of this week
  const firstThursday = new Date(target.getFullYear(), 0, 4)
  const diffWeeks = Math.round((target - firstThursday) / (7 * 86400000))
  const week = diffWeeks + 1
  return `${target.getFullYear()}-W${String(week).padStart(2, '0')}`
}

// Start-of-week (Monday) date string for a given date string — used for chart x-axis labels.
export function weekStartDate(dateStr) {
  if (!dateStr) return null
  const d = new Date(`${dateStr}T00:00:00`)
  if (isNaN(d.getTime())) return null
  const dayNr = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - dayNr)
  // Build the date string from local getters — toISOString() converts to UTC
  // and can roll the date back a day depending on the runtime's timezone offset.
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function monthKey(dateStr) {
  if (!dateStr) return null
  return dateStr.slice(0, 7) // 'YYYY-MM'
}

export function bucketKey(dateStr, granularity) {
  return granularity === 'month' ? monthKey(dateStr) : isoWeekKey(dateStr)
}

// Human label for a bucket key.
//
// In ALIGNED mode a bucket is an offset from each cohort's own season start
// ('+0', '+1', …), not a calendar key — see buildTimeline below.
export function bucketLabel(key, granularity, aligned = false) {
  if (key === null || key === undefined || key === '') return ''
  if (aligned) {
    const n = Number(key)
    if (!Number.isFinite(n)) return ''
    return granularity === 'month' ? `M${n + 1}` : `W${n + 1}`
  }
  if (granularity === 'month') {
    const [y, m] = key.split('-')
    const d = new Date(Number(y), Number(m) - 1, 1)
    return d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
  }
  // week: 'YYYY-Www' → show as 'Www (yy)'
  const [y, w] = key.split('-W')
  return `W${w} '${y.slice(-2)}`
}

// Days between two 'YYYY-MM-DD' strings, computed in UTC so a DST boundary or
// the machine's timezone can never shift the result by a day.
function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000)
}

// Whole months between two 'YYYY-MM-DD' strings (calendar months, not 30 days).
function monthsBetween(a, b) {
  const [ay, am] = a.split('-').map(Number)
  const [by, bm] = b.split('-').map(Number)
  return (by - ay) * 12 + (bm - am)
}

// ── Extract placement events from students ────────────────────────────────────

// One event per placement: { roll, name, cohort, company, sector, date, cycle }
export function extractPlacementEvents(students, { cycle = 'all' } = {}) {
  const events = []
  for (const s of students) {
    const cohort = s.cohort || 'unknown'
    const roll = getVal(s, 'roll')
    const name = getVal(s, 'name')

    if ((cycle === 'all' || cycle === 'summer') && s._placed_summer && s._placement_summer?.date) {
      events.push({
        roll, name, cohort,
        company: s._placement_summer.company || 'Unknown',
        sector:  s._placement_summer.sector || 'Unspecified',
        date:    s._placement_summer.date,
        cycle:   'summer',
      })
    }
    if ((cycle === 'all' || cycle === 'final') && s._placed_final && s._placement_final?.date) {
      events.push({
        roll, name, cohort,
        company: s._placement_final.company || 'Unknown',
        sector:  s._placement_final.sector || 'Unspecified',
        date:    s._placement_final.date,
        cycle:   'final',
      })
    }
  }
  return events
}

// ── Timeline series: one point per bucket per cohort ──────────────────────────

// Returns: { buckets: string[] (sorted keys), series: { [cohort]: number[] } (aligned to buckets) }
export function buildTimeline(events, { granularity = 'week', cohorts = null, aligned = false } = {}) {
  const cohortSet = cohorts && cohorts.length ? new Set(cohorts) : null
  const filtered = cohortSet ? events.filter(e => cohortSet.has(e.cohort)) : events

  if (aligned) return buildAlignedTimeline(filtered, granularity)

  const bucketSet = new Set()
  const byCohortBucket = {} // cohort -> bucket -> count

  for (const e of filtered) {
    const key = bucketKey(e.date, granularity)
    if (!key) continue
    bucketSet.add(key)
    if (!byCohortBucket[e.cohort]) byCohortBucket[e.cohort] = {}
    byCohortBucket[e.cohort][key] = (byCohortBucket[e.cohort][key] || 0) + 1
  }

  const buckets = [...bucketSet].sort()
  const series = {}
  for (const cohort of Object.keys(byCohortBucket)) {
    series[cohort] = buckets.map(b => byCohortBucket[cohort][b] || 0)
  }

  return { buckets, series }
}

/**
 * Season-relative timeline: every cohort starts at bucket 0.
 *
 * Calendar buckets cannot answer "are we ahead of last year?", because two
 * cohorts never occupy the same weeks — batch 27's summer ran Jul 2025 → Feb
 * 2026 and batch 28's runs Jun 2026 → Dec 2026, so on an absolute axis the
 * lines sit side by side with nothing to compare.
 *
 * Here each cohort is re-based to the week (or month) of ITS OWN first
 * placement, so bucket 3 means "three weeks into the season" for every cohort
 * and the curves overlay.
 *
 * Weeks are measured from each cohort's first placement WEEK (its Monday), not
 * the raw date, so a season that opens on a Thursday does not make every later
 * placement land a few days early relative to one that opened on a Monday.
 *
 * Buckets are NUMBERS here, not 'YYYY-Www' strings. bucketLabel(key, g, true)
 * renders them as 'W1', 'W2', …
 */
function buildAlignedTimeline(events, granularity) {
  const byCohort = {}
  for (const e of events) {
    if (!e.date) continue
    if (!byCohort[e.cohort]) byCohort[e.cohort] = []
    byCohort[e.cohort].push(e)
  }

  const byCohortBucket = {}
  let maxOffset = -1

  for (const [cohort, list] of Object.entries(byCohort)) {
    // The cohort's own season start: the first placement, snapped to the start
    // of its week/month so offsets are whole buckets.
    const earliest = list.reduce((min, e) => (e.date < min ? e.date : min), list[0].date)
    const origin = granularity === 'month'
      ? `${earliest.slice(0, 7)}-01`
      : weekStartDate(earliest)
    if (!origin) continue

    byCohortBucket[cohort] = {}
    for (const e of list) {
      const offset = granularity === 'month'
        ? monthsBetween(origin, e.date)
        : Math.floor(daysBetween(origin, weekStartDate(e.date)) / 7)
      if (!Number.isFinite(offset) || offset < 0) continue
      byCohortBucket[cohort][offset] = (byCohortBucket[cohort][offset] || 0) + 1
      if (offset > maxOffset) maxOffset = offset
    }
  }

  // A dense 0..max axis: a week with no placements is a real zero, not a gap.
  const buckets = maxOffset < 0 ? [] : Array.from({ length: maxOffset + 1 }, (_, i) => i)
  const series = {}
  for (const cohort of Object.keys(byCohortBucket)) {
    series[cohort] = buckets.map(b => byCohortBucket[cohort][b] || 0)
  }

  return { buckets, series }
}

// Cumulative version of a series (running total per bucket)
export function cumulativeSeries(series) {
  const out = {}
  for (const [cohort, values] of Object.entries(series)) {
    let running = 0
    out[cohort] = values.map(v => (running += v))
  }
  return out
}

// ── Heatmap matrix: cohort (row) × bucket (col) → count ───────────────────────

// Takes an already-built { buckets, series } (e.g. from buildTimeline) rather
// than recomputing it — callers that already have a timeline for the same
// events/granularity/cohorts should reuse it instead of paying for a second
// identical pass over events.
export function heatmapMatrixFromTimeline({ buckets, series }, { cohorts = null } = {}) {
  // If specific cohorts were requested, show a row for every one of them (even
  // an all-zero row for a cohort with no events in this window). Otherwise,
  // show a row for every cohort that actually has data.
  const rows = cohorts && cohorts.length ? cohorts : Object.keys(series)
  const matrix = rows.map(cohort => ({
    cohort,
    values: buckets.map((_, i) => (series[cohort] || [])[i] || 0),
  }))
  const max = Math.max(1, ...matrix.flatMap(r => r.values))
  return { buckets, matrix, max }
}

// Convenience wrapper for callers that don't already have a timeline —
// computes it internally. Prefer heatmapMatrixFromTimeline when a timeline
// for the same inputs already exists.
export function buildHeatmapMatrix(events, { granularity = 'week', cohorts = null } = {}) {
  const timeline = buildTimeline(events, { granularity, cohorts })
  return heatmapMatrixFromTimeline(timeline, { cohorts })
}

// ── Tally: cohort × cycle summary counts, plus top companies/sectors ──────────

export function buildTally(events, { cohorts = null } = {}) {
  const cohortSet = cohorts && cohorts.length ? new Set(cohorts) : null
  const filtered = cohortSet ? events.filter(e => cohortSet.has(e.cohort)) : events

  const byCohort = {}
  const companyCounts = {}
  const sectorCounts = {}

  for (const e of filtered) {
    if (!byCohort[e.cohort]) byCohort[e.cohort] = { summer: 0, final: 0, total: 0 }
    byCohort[e.cohort][e.cycle] = (byCohort[e.cohort][e.cycle] || 0) + 1
    byCohort[e.cohort].total += 1

    companyCounts[e.company] = (companyCounts[e.company] || 0) + 1
    sectorCounts[e.sector] = (sectorCounts[e.sector] || 0) + 1
  }

  const topCompanies = Object.entries(companyCounts).sort((a, b) => b[1] - a[1]).slice(0, 10)
  const topSectors = Object.entries(sectorCounts).sort((a, b) => b[1] - a[1]).slice(0, 10)

  return { byCohort, topCompanies, topSectors, totalEvents: filtered.length }
}

// ── Distinct placed students per cohort ───────────────────────────────────────
// A cohort runs two placement cycles (SIP then Finals); a student may be placed
// in both, so summing per-cycle counts double-counts them. For "% of batch
// placed" and completion projections we need UNIQUE students placed in EITHER
// cycle — this can never exceed the cohort size. Returns { [cohort]: count }.
export function distinctPlacedByCohort(students, { cohorts = null } = {}) {
  const cohortSet = cohorts && cohorts.length ? new Set(cohorts) : null
  const byCohort = {}
  for (const s of students) {
    if (!s.cohort) continue
    if (cohortSet && !cohortSet.has(s.cohort)) continue
    if (s._placed_summer || s._placed_final) {
      byCohort[s.cohort] = (byCohort[s.cohort] || 0) + 1
    }
  }
  return byCohort
}

// ── Stats & simple linear projection ──────────────────────────────────────────

// Given a cumulative series (sorted ascending buckets) and the cohort's total
// student count, project the bucket index at which 100% would be reached using
// simple linear regression over the last N points (recent velocity).
//
// `currentLevel` (optional): the true current placed level to measure completion
// against. The cumulative series counts placement *events* across both cycles,
// which over-counts students placed in both SIP and Finals; pass the distinct
// placed-student count here so `remaining`, `projectedPct`, and
// `bucketsToComplete` reflect unique students and never exceed 100%. Velocity
// (pace) is still read from the series. Defaults to the series' last value.
export function projectCompletion(cumulativeValues, totalStudents, { lookback = 6, currentLevel = null } = {}) {
  if (!totalStudents || cumulativeValues.length < 2) return null
  const n = cumulativeValues.length
  const recent = cumulativeValues.slice(Math.max(0, n - lookback))
  const m = recent.length
  if (m < 2) return null

  // Linear regression: x = 0..m-1, y = recent values
  const xs = recent.map((_, i) => i)
  const meanX = xs.reduce((a, b) => a + b, 0) / m
  const meanY = recent.reduce((a, b) => a + b, 0) / m
  let num = 0, den = 0
  for (let i = 0; i < m; i++) {
    num += (xs[i] - meanX) * (recent[i] - meanY)
    den += (xs[i] - meanX) ** 2
  }
  const slope = den === 0 ? 0 : num / den // placements per bucket (recent velocity)
  // Level to measure completion against: distinct placed when provided, else the
  // series' last cumulative value. Clamp to the cohort size.
  const level = Math.min(
    totalStudents,
    currentLevel != null ? currentLevel : recent[m - 1]
  )

  if (slope <= 0) {
    return { velocity: slope, bucketsToComplete: null, projectedPct: (level / totalStudents) * 100 }
  }

  const remaining = totalStudents - level
  const bucketsToComplete = remaining > 0 ? Math.ceil(remaining / slope) : 0

  return {
    velocity: slope,
    bucketsToComplete,
    projectedPct: Math.min(100, (level / totalStudents) * 100),
  }
}
