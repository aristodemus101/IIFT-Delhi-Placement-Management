// useIntel: CACHED read of the /intel collection (see firestoreCache.js).
// Not a live subscription: intel changes in batches, not continuously, so the
// page fetches once and offers an explicit refresh.
// Provides search, filter, and IIFT benchmark join (last 2 years).
//
// Benchmark logic:
//   - "At IIFT"  : company matches one placed at IIFT (SIP or Finals)
//                  within the last 2 calendar years. SIP+Finals count once.
//   - "IIFT Gap" : appears in peer-college intel data but NOT at IIFT in that window.

import { useMemo } from 'react'
import { where } from 'firebase/firestore'
import { db } from './firebase'
import { useCachedCollection } from './firestoreCache'
import { normalizeId } from './intel'
import { buildBenchmarkIndex, matchesBenchmark } from './companyMatch'

const INTEL_CONSTRAINTS = [where('_deleted', '==', false)]

// ── Benchmark classifier ──────────────────────────────────────────────────────
// THE one place that decides whether an intel record counts as "At IIFT".
// Exported so the tests can exercise the real thing: both intel.test.js and
// pipeline.test.js used to re-implement this inline, which meant they stayed
// green no matter what production did — a false green. Call this instead.
//
// MATCHER: companyMatch.js `matchTier`, accepting 'exact' and 'high' and
// rejecting null — the same rule CompanyDrawer's IIFT History tab already
// used. This replaced `fuzzyMatch`, which matches on any shared >=4-character
// token and so counted companies as placed at IIFT that plainly are not:
// "State Bank of India" and "Standard Chartered Bank" both matched via ICICI
// Bank, "Power Finance Corporation" via SABIC, "Hero Fincorp" via Hero MotoCorp.
// Measured on live data, fuzzyMatch flagged 471 of 1,112 companies (42%) as At
// IIFT against matchTier's 192 (17%); roughly 279 were false. Those companies
// belong in the IIFT Gap list, which is the thing this page exists to show.
//
// 'weak' is rejected: the benchmark renders an unhedged badge, and a badge is
// the wrong place for a maybe. Same call the drawer makes.
//
// fuzzyMatch is NOT changed or removed — CompanyDrawer's "All Records" tab
// still uses it for a different question (which intel rows describe the same
// recruiter), where looseness is survivable because a human reads the list.
//
// @param record         an intel record (recruiterName / alias)
// @param iiftNames      raw company names placed at IIFT in the window
// @returns 'at_iift' | 'gap'
// Accepts EITHER a plain array of names or a prebuilt benchmark index. The
// array form is the original signature and is kept deliberately: intel.test.js
// and pipeline.test.js both call this with an array, and a caller classifying
// one record should not have to know an index type exists. Classifying MANY
// records should build the index once and pass it in — that is what useIntel
// does, and it is the whole performance win.
export function classifyIiftStatus(record, iiftNamesOrIndex) {
  if (!record || !iiftNamesOrIndex) return 'gap'

  const index = Array.isArray(iiftNamesOrIndex)
    ? (iiftNamesOrIndex.length === 0 ? null : buildBenchmarkIndex(iiftNamesOrIndex))
    : iiftNamesOrIndex
  if (!index || index.size === 0) return 'gap'

  const matched = matchesBenchmark(index, record.recruiterName)
                || matchesBenchmark(index, record.alias)
  return matched ? 'at_iift' : 'gap'
}

export function useIntel({ students = [] } = {}) {
  // CACHED, not live. 3,260 intel records change in batches — someone uploads
  // a sheet or edits one company — not continuously while you watch. Holding a
  // socket open all session for that, and refetching every one of those docs
  // on each tab switch, was the single biggest cost on this page. A refresh
  // control is both cheaper and more honest about what the data is.
  const { rows: records, loading, error, refresh, fetchedAt, stale } = useCachedCollection('intel', {
    constraints: INTEL_CONSTRAINTS,
    sort: (a, b) => (a.recruiterName || '').localeCompare(b.recruiterName || ''),
  })

  // ── IIFT placed company list (last 2 calendar years, deduplicated) ──────────
  // One entry per unique company name from IIFT student placements.
  // SIP and Finals both included — a company in both cycles still counts once
  // (Set deduplicates). Raw names preserved so the matcher can token-split.
  // Window: placementYear >= currentYear - 2 (2026 → 2024, 2025, 2026).
  //
  // DRIFT FIX: this read `- 3` while CLAUDE.md invariant #11, IntelPage.jsx and
  // CompanyDrawer.jsx all say "last 2 years". Measured against live data before
  // changing it: the 2-year and 3-year windows produce the IDENTICAL list of
  // 181 placed companies, so no count on the page moves. This is a
  // code-matches-documentation fix, not a behaviour change.
  const iiftPlacedNames = useMemo(() => {
    const cutoff = new Date().getFullYear() - 2
    const seen = new Set()
    students.forEach(s => {
      if (s._placed_final && s._placement_final?.company) {
        const yr = s._placement_final.placedAtIso
          ? new Date(s._placement_final.placedAtIso).getFullYear() : null
        if (yr !== null && yr >= cutoff) seen.add(s._placement_final.company)
      }
      if (s._placed_summer && s._placement_summer?.company) {
        const yr = s._placement_summer.placedAtIso
          ? new Date(s._placement_summer.placedAtIso).getFullYear() : null
        if (yr !== null && yr >= cutoff) seen.add(s._placement_summer.company)
      }
    })
    return [...seen]
  }, [students])

  // ── Attach IIFT status to each intel record ───────────────────────────────
  // Built ONCE per placed-name list, not once per record. Rebuilding it inside
  // the map would reintroduce the whole cost this index exists to remove.
  const iiftIndex = useMemo(
    () => buildBenchmarkIndex(iiftPlacedNames),
    [iiftPlacedNames],
  )

  const enriched = useMemo(
    () => records.map(r => ({ ...r, _iiftStatus: classifyIiftStatus(r, iiftIndex) })),
    [records, iiftIndex],
  )

  // ── Derived filter options ─────────────────────────────────────────────────
  const colleges = useMemo(() => {
    const s = new Set()
    records.forEach(r => { if (r.collegeName) s.add(r.collegeName) })
    return [...s].sort()
  }, [records])

  const years = useMemo(() => {
    const s = new Set()
    records.forEach(r => { if (r.placementYear) s.add(r.placementYear) })
    return [...s].sort((a, b) => b - a)
  }, [records])

  const sectors = useMemo(() => {
    const s = new Set()
    records.forEach(r => { if (r.sector) s.add(r.sector) })
    return [...s].sort()
  }, [records])

  const programs = useMemo(() => {
    const s = new Set()
    records.forEach(r => { if (r.program) s.add(r.program) })
    return [...s].sort()
  }, [records])

  const cycles = useMemo(() => {
    const s = new Set()
    records.forEach(r => { if (r.placementCycle) s.add(r.placementCycle) })
    return [...s].sort()
  }, [records])

  return {
    records: enriched,
    loading,
    error,
    colleges,
    years,
    sectors,
    programs,
    cycles,
    // Cached rather than live, so the page shows when it last loaded and
    // offers a way to pull again.
    refresh,
    fetchedAt,
    stale,
  }
}

// ── Client-side filter + search ───────────────────────────────────────────────
// Extracted so IntelPage can keep filter state without re-running the subscription.
export function filterIntelRecords(records, { search, college, year, cycle, sector, program, iiftFilter }) {
  const q = (search || '').toLowerCase().trim()
  // sector may be a string (legacy / URL param) or an array of strings
  const sectorSet = Array.isArray(sector)
    ? new Set(sector.filter(Boolean))
    : sector ? new Set([sector]) : null

  return records.filter(r => {
    if (college    && r.collegeName !== college) return false
    if (year       && r.placementYear !== Number(year)) return false
    if (cycle      && (r.placementCycle || '').toLowerCase() !== cycle.toLowerCase()) return false
    if (sectorSet  && sectorSet.size > 0 && !sectorSet.has(r.sector)) return false
    if (program && r.program !== program) return false
    if (iiftFilter === 'gap'     && r._iiftStatus !== 'gap') return false
    if (iiftFilter === 'at_iift' && r._iiftStatus !== 'at_iift') return false
    if (q) {
      const haystack = [
        r.recruiterName, r.alias, r.sector, r.function,
        r.rolesMentioned, r.collegeName, r.program, r.compensation,
      ].join(' ').toLowerCase()
      if (!haystack.includes(q)) return false
    }
    return true
  })
}

// ── Company aggregation for benchmark / card views ────────────────────────────
// Groups all records by normalised recruiterId, returns one entry per unique company.
export function aggregateByCompany(records) {
  const map = {}
  records.forEach(r => {
    const key = normalizeId(r.recruiterId || r.recruiterName)
    if (!map[key]) {
      map[key] = {
        _key:          key,
        recruiterName: r.recruiterName,
        alias:         r.alias,
        sector:        r.sector,
        _iiftStatus:   r._iiftStatus,
        appearances:   [],
      }
    }
    map[key].appearances.push(r)
    // Upgrade status: if any appearance is at_iift, company = at_iift
    if (r._iiftStatus === 'at_iift') map[key]._iiftStatus = 'at_iift'
    // Prefer non-empty sector
    if (!map[key].sector && r.sector) map[key].sector = r.sector
  })
  return Object.values(map).sort((a, b) =>
    a.recruiterName.localeCompare(b.recruiterName)
  )
}
