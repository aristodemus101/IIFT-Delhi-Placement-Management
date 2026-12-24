import { describe, it, expect } from 'vitest'
import {
  overallCallStatus, CALL_STATUSES, CALL_STATUS_COLOR,
  clean, isBlank, orNull,
  normalisePhone, parsePhones, normaliseEmail, parseEmails,
  linkedinHandle, normaliseLinkedin,
  parseLabel, parseBatchYear,
  alumniId, nameSlug, shortHash,
  buildSearchText, matchesQuery,
  rowToAlumni,
} from '../lib/alumni'

describe('overallCallStatus — strongest status wins', () => {
  it('returns empty for no call information', () => {
    expect(overallCallStatus([])).toBe('')
    expect(overallCallStatus(null)).toBe('')
    expect(overallCallStatus(undefined)).toBe('')
  })

  it('follows the documented priority order, not recency', () => {
    expect(overallCallStatus(['Did not pick up', 'Positive'])).toBe('Positive')
    expect(overallCallStatus(['Positive', 'Not interested'])).toBe('Not interested')
    expect(overallCallStatus(['Spoke', 'Do not contact', 'Positive'])).toBe('Do not contact')
    expect(overallCallStatus(['Messaged', 'Call back'])).toBe('Call back')
  })

  it('accepts entry objects as well as bare strings', () => {
    expect(overallCallStatus([{ status: 'Spoke' }, { status: 'Positive' }])).toBe('Positive')
  })

  it('ignores unknown statuses instead of ranking them', () => {
    expect(overallCallStatus(['nonsense', 'Spoke'])).toBe('Spoke')
    expect(overallCallStatus(['nonsense'])).toBe('')
  })

  it('gives every documented status a badge colour', () => {
    for (const s of CALL_STATUSES) expect(CALL_STATUS_COLOR[s]).toBeTruthy()
  })
})

describe('cleaning and placeholders', () => {
  it('collapses whitespace and strips stray quotes', () => {
    expect(clean('  Rohit   Mehta  ')).toBe('Rohit Mehta')
    expect(clean('"Acme Corp"')).toBe('Acme Corp')
  })

  it('treats sheet placeholders as blank so they never render as data', () => {
    for (const v of ['NA', 'n/a', '-', '--', 'NIL', 'none', 'null', '0', '']) {
      expect(isBlank(v)).toBe(true)
    }
    expect(isBlank('Delhi')).toBe(false)
    expect(orNull('NA')).toBeNull()
    expect(orNull(' Delhi ')).toBe('Delhi')
  })
})

describe('phone normalisation', () => {
  it('reduces Indian mobiles to 10 digits however they are written', () => {
    for (const v of ['9876543210', '+91 9876543210', '09876543210', '91-98765-43210', '+919876543210']) {
      expect(normalisePhone(v)).toBe('9876543210')
    }
  })

  it('rejects values that cannot be a mobile number', () => {
    expect(normalisePhone('123')).toBe('')
    expect(normalisePhone('')).toBe('')
    expect(normalisePhone('not a phone')).toBe('')
  })

  it('splits multi-value cells and de-duplicates', () => {
    expect(parsePhones('9876543210, +91 9876543210')).toEqual(['9876543210'])
    expect(parsePhones('9876543210, 9000000001')).toEqual(['9876543210', '9000000001'])
    expect(parsePhones('NA')).toEqual([])
  })
})

describe('email normalisation', () => {
  it('lower-cases and validates', () => {
    expect(normaliseEmail(' Alum@Example.COM ')).toBe('alum@example.com')
    expect(normaliseEmail('not-an-email')).toBe('')
  })

  it('splits multi-value cells and de-duplicates', () => {
    expect(parseEmails('a@x.com, A@X.com')).toEqual(['a@x.com'])
    expect(parseEmails('a@x.com b@y.com')).toEqual(['a@x.com', 'b@y.com'])
  })
})

describe('linkedin', () => {
  it('extracts the handle from any URL shape', () => {
    expect(linkedinHandle('https://www.linkedin.com/in/rohit-mehta/')).toBe('rohit-mehta')
    expect(linkedinHandle('linkedin.com/in/rohit-mehta?trk=x')).toBe('rohit-mehta')
    expect(linkedinHandle('https://example.com/rohit')).toBe('')
  })

  it('canonicalises to a full https URL', () => {
    expect(normaliseLinkedin('linkedin.com/in/abc')).toBe('https://www.linkedin.com/in/abc')
    expect(normaliseLinkedin('')).toBeNull()
  })
})

describe('parseLabel — program and batch out of one cell', () => {
  it('reads the real shapes in the workbook', () => {
    expect(parseLabel('MBA (IB) 2016')).toEqual({ program: 'MBA (IB)', batch: 2016 })
    expect(parseLabel('EPGDIB 1989;  MP(IB) 1989')).toEqual({ program: 'EPGDIB', batch: 1989 })
    expect(parseLabel('EPGD - International Marketing 2012'))
      .toEqual({ program: 'EPGD', batch: 2012 })
  })

  it('returns nulls rather than guessing when the cell is unusable', () => {
    expect(parseLabel('')).toEqual({ program: null, batch: null })
    expect(parseLabel('Some Course')).toEqual({ program: null, batch: null })
  })

  it('rejects implausible years', () => {
    expect(parseBatchYear('1850')).toBeNull()
    expect(parseBatchYear('2016')).toBe(2016)
    expect(parseBatchYear('')).toBeNull()
  })
})

describe('alumniId — permanent and deterministic', () => {
  it('prefers the LinkedIn handle', () => {
    expect(alumniId({ linkedin: 'https://linkedin.com/in/rohit-mehta', name: 'Rohit', batch: 2016 }))
      .toBe('li-rohit-mehta')
  })

  it('falls back to name + batch', () => {
    expect(alumniId({ name: 'Rohit Mehta', batch: 2016 })).toBe('n-rohit-mehta-2016')
    expect(alumniId({ name: 'Rohit Mehta' })).toBe('n-rohit-mehta-na')
  })

  it('is stable across runs for the same input', () => {
    const a = { name: 'Priya Sharma', batch: 2019 }
    expect(alumniId(a)).toBe(alumniId(a))
  })

  it('slugs safely', () => {
    expect(nameSlug('  Rohit   K. Mehta!! ')).toBe('rohit-k-mehta')
  })

  // Regression: the source workbook has 521 shared name+batch pairs, and 421
  // of those are DIFFERENT PEOPLE (many records carry only a first name).
  // Keying on name+batch alone silently collapsed ~421 real alumni.
  it('separates different people who share a name and batch, via email', () => {
    const a = alumniId({ name: 'Abhijeet', batch: 1997, email: ['abhijeetvarma@hotmail.com'] })
    const b = alumniId({ name: 'Abhijeet', batch: 1997, email: ['abhijeetm@hotmail.com'] })
    expect(a).not.toBe(b)
    expect(a.startsWith('n-abhijeet-1997-')).toBe(true)
  })

  it('gives the same person the same id across runs', () => {
    const args = { name: 'Abhijeet', batch: 1997, email: ['abhijeetvarma@hotmail.com'] }
    expect(alumniId(args)).toBe(alumniId(args))
  })

  it('never puts a raw email address in the document path', () => {
    const id = alumniId({ name: 'Rohit', batch: 2016, email: ['rohit@example.com'] })
    expect(id).not.toContain('rohit@example.com')
    expect(id).not.toContain('@')
  })

  it('still prefers LinkedIn over the email tiebreaker', () => {
    expect(alumniId({
      linkedin: 'linkedin.com/in/rohit-mehta', name: 'Rohit', batch: 2016,
      email: ['rohit@example.com'],
    })).toBe('li-rohit-mehta')
  })

  it('hashes deterministically and compactly', () => {
    expect(shortHash('a@b.com')).toBe(shortHash('a@b.com'))
    expect(shortHash('a@b.com')).not.toBe(shortHash('c@d.com'))
    expect(shortHash('a@b.com').length).toBeLessThanOrEqual(7)
  })
})

describe('search', () => {
  // The security-critical one.
  it('NEVER includes phone or email in the search haystack', () => {
    const text = buildSearchText({
      name: 'Rohit Mehta', company: 'Acme', role: 'Manager', location: 'Delhi',
      domain: 'Consulting', batch: 2016, program: 'MBA (IB)', campus: 'Delhi',
      phone: ['9876543210'], email: ['rohit@example.com'],
    })
    expect(text).not.toContain('9876543210')
    expect(text).not.toContain('rohit@example.com')
    expect(text).toContain('rohit mehta')
    expect(text).toContain('acme')
  })

  it('requires every word to match, in any order', () => {
    const hay = 'rohit mehta deloitte manager delhi consulting 2016'
    expect(matchesQuery(hay, 'rohit deloitte')).toBe(true)
    expect(matchesQuery(hay, 'deloitte rohit')).toBe(true)
    expect(matchesQuery(hay, 'rohit infosys')).toBe(false)
  })

  it('matches partial words', () => {
    expect(matchesQuery('priya sharma', 'shar')).toBe(true)
  })

  it('treats an empty query as matching everything', () => {
    expect(matchesQuery('anything', '')).toBe(true)
    expect(matchesQuery('anything', '   ')).toBe(true)
  })
})

describe('rowToAlumni', () => {
  const row = {
    'Name': ' Rohit Mehta ',
    'Label': 'MBA (IB) 2016',
    'email_id': 'Rohit@Example.com',
    'Secondary Email': 'rohit.alt@example.com',
    'Mobile Phone No.': '+91 9876543210',
    'Company': 'Acme',
    'Position': 'Manager',
    'Current Location': 'Delhi, India',
    'LinkedIn Link': 'linkedin.com/in/rohit-mehta',
    'chapter': 'Delhi',
    'Industries Worked In': 'Consulting',
    'Course End Year': '2016',
    'Roll No': '12A',
  }

  it('returns contacts SEPARATELY from the record, never merged', () => {
    const out = rowToAlumni(row)
    expect(out.phone).toEqual(['9876543210'])
    expect(out.email).toEqual(['rohit@example.com', 'rohit.alt@example.com'])
    // The record itself must carry presence booleans, not the values.
    expect(out.record.phone).toBeUndefined()
    expect(out.record.email).toBeUndefined()
    expect(out.record.hasPhone).toBe(true)
    expect(out.record.hasEmail).toBe(true)
  })

  it('maps the fields the UI shows', () => {
    const { record, id } = rowToAlumni(row)
    expect(id).toBe('li-rohit-mehta')
    expect(record.name).toBe('Rohit Mehta')
    expect(record.batch).toBe(2016)
    expect(record.program).toBe('MBA (IB)')
    expect(record.company).toBe('Acme')
    expect(record.deleted).toBe(false)
    expect(record.doNotContact).toBe(false)
  })

  it('skips a row with no name', () => {
    expect(rowToAlumni({ ...row, Name: '' })).toBeNull()
    expect(rowToAlumni({ ...row, Name: '   ' })).toBeNull()
  })

  it('flags a record with no batch as old/low confidence', () => {
    const { record } = rowToAlumni({ ...row, Label: '', 'Course End Year': '' })
    expect(record.batch).toBeNull()
    expect(record.oldRecord).toBe(true)
  })

  it('falls back to Course End Year when Label has no year', () => {
    const { record } = rowToAlumni({ ...row, Label: '' })
    expect(record.batch).toBe(2016)
  })
})

// ── Cohorts ──────────────────────────────────────────────────────────────────
import {
  makeCohort, cohortIdFor, cohortLabelFor, alumInCohort, cohortForAlum,
  cohortsOverlap, findCohortOverlap, suggestCohorts, resolveAssignment,
  COHORT_UNKNOWN_ID,
} from '../lib/alumni'

describe('cohort definitions', () => {
  it('canonicalises a single year', () => {
    expect(makeCohort({ kind: 'year', from: 2008 }))
      .toEqual({ id: 'y2008', label: '2008', kind: 'year', from: 2008, to: 2008 })
  })

  it('canonicalises a range and labels a whole decade as 1990s', () => {
    expect(makeCohort({ kind: 'range', from: 1990, to: 1999 }))
      .toEqual({ id: 'r1990-1999', label: '1990s', kind: 'range', from: 1990, to: 1999 })
    expect(cohortLabelFor({ kind: 'range', from: 1995, to: 1999 })).toBe('1995–1999')
  })

  it('collapses a one-year range to a year cohort', () => {
    const c = makeCohort({ kind: 'range', from: 2008, to: 2008 })
    expect(c.kind).toBe('year')
    expect(c.id).toBe('y2008')
  })

  it('orders a reversed range instead of producing an empty one', () => {
    expect(makeCohort({ kind: 'range', from: 1999, to: 1990 }))
      .toMatchObject({ from: 1990, to: 1999 })
  })

  it('represents the unknown-year group as a first-class cohort', () => {
    const c = makeCohort({ kind: 'unknown' })
    expect(c.id).toBe(COHORT_UNKNOWN_ID)
    expect(c.label).toBe('Unknown year')
    expect(cohortIdFor({ kind: 'unknown' })).toBe('unknown')
  })
})

describe('cohort membership is derived from batch', () => {
  const y2008 = makeCohort({ kind: 'year', from: 2008 })
  const nineties = makeCohort({ kind: 'range', from: 1990, to: 1999 })
  const unknown = makeCohort({ kind: 'unknown' })

  it('matches a single year exactly', () => {
    expect(alumInCohort({ batch: 2008 }, y2008)).toBe(true)
    expect(alumInCohort({ batch: 2009 }, y2008)).toBe(false)
  })

  it('matches a range inclusively at both ends', () => {
    expect(alumInCohort({ batch: 1990 }, nineties)).toBe(true)
    expect(alumInCohort({ batch: 1999 }, nineties)).toBe(true)
    expect(alumInCohort({ batch: 2000 }, nineties)).toBe(false)
  })

  it('puts only year-less alumni in Unknown — and never in a year cohort', () => {
    expect(alumInCohort({ batch: null }, unknown)).toBe(true)
    expect(alumInCohort({}, unknown)).toBe(true)
    expect(alumInCohort({ batch: 2008 }, unknown)).toBe(false)
    expect(alumInCohort({ batch: null }, y2008)).toBe(false)
    expect(alumInCohort({ batch: null }, nineties)).toBe(false)
  })

  it('finds the cohort an alum belongs to', () => {
    const list = [nineties, y2008, unknown]
    expect(cohortForAlum({ batch: 2008 }, list).id).toBe('y2008')
    expect(cohortForAlum({ batch: 1995 }, list).id).toBe('r1990-1999')
    expect(cohortForAlum({ batch: null }, list).id).toBe('unknown')
    expect(cohortForAlum({ batch: 2015 }, list)).toBeNull()
  })
})

describe('cohort overlap — ownership must never be ambiguous', () => {
  it('detects overlapping year spans', () => {
    const a = makeCohort({ kind: 'range', from: 1990, to: 1999 })
    const b = makeCohort({ kind: 'range', from: 1995, to: 2005 })
    const c = makeCohort({ kind: 'range', from: 2000, to: 2009 })
    expect(cohortsOverlap(a, b)).toBe(true)
    expect(cohortsOverlap(a, c)).toBe(false)
  })

  it('treats a year inside a range as an overlap', () => {
    expect(cohortsOverlap(
      makeCohort({ kind: 'year', from: 1995 }),
      makeCohort({ kind: 'range', from: 1990, to: 1999 }),
    )).toBe(true)
  })

  it('never reports Unknown as overlapping a year cohort', () => {
    expect(cohortsOverlap(
      makeCohort({ kind: 'unknown' }),
      makeCohort({ kind: 'range', from: 1990, to: 1999 }),
    )).toBe(false)
  })

  it('reports the first clashing pair, or null when disjoint', () => {
    const disjoint = [
      makeCohort({ kind: 'range', from: 1990, to: 1999 }),
      makeCohort({ kind: 'year', from: 2008 }),
      makeCohort({ kind: 'unknown' }),
    ]
    expect(findCohortOverlap(disjoint)).toBeNull()
    const clash = [...disjoint, makeCohort({ kind: 'range', from: 2005, to: 2010 })]
    expect(findCohortOverlap(clash)).not.toBeNull()
  })
})

describe('suggestCohorts', () => {
  it('groups sparse early decades and keeps recent years individual', () => {
    const out = suggestCohorts({ minYear: 1963, maxYear: 2025, recentFrom: 2000 })
    const ids = out.map((c) => c.id)
    expect(ids).toContain('y2008')
    expect(ids).toContain('y2025')
    expect(ids).toContain('unknown')
    expect(ids.some((i) => i.startsWith('r197'))).toBe(true)
    expect(findCohortOverlap(out)).toBeNull()   // must be disjoint by construction
  })

  it('covers every year in the span exactly once', () => {
    const out = suggestCohorts({ minYear: 1990, maxYear: 2005, recentFrom: 2000 })
    for (let y = 1990; y <= 2005; y++) {
      const hits = out.filter((c) => alumInCohort({ batch: y }, c))
      expect(hits).toHaveLength(1)
    }
  })

  it('returns nothing for a nonsensical span', () => {
    expect(suggestCohorts({ minYear: 2020, maxYear: 2010 })).toEqual([])
    expect(suggestCohorts({})).toEqual([])
  })
})

describe('resolveAssignment — manual beats cohort', () => {
  const cohorts = [makeCohort({ kind: 'year', from: 2008 }), makeCohort({ kind: 'unknown' })]
  const cohortAssignments = { y2008: ['bobba_d28'], unknown: ['vibhav_ba28'] }

  it('assigns via the cohort rule when there is no manual override', () => {
    expect(resolveAssignment({ batch: 2008 }, { cohorts, cohortAssignments }))
      .toEqual({ pcIds: ['bobba_d28'], via: 'cohort', cohortId: 'y2008' })
  })

  it('lets a manual assignment override the cohort rule', () => {
    expect(resolveAssignment({ batch: 2008 }, {
      manualPcIds: ['devjit_d28'], cohorts, cohortAssignments,
    })).toEqual({ pcIds: ['devjit_d28'], via: 'manual', cohortId: null })
  })

  it('assigns year-less alumni through the Unknown cohort', () => {
    expect(resolveAssignment({ batch: null }, { cohorts, cohortAssignments }))
      .toMatchObject({ pcIds: ['vibhav_ba28'], via: 'cohort', cohortId: 'unknown' })
  })

  it('reports nobody when the cohort exists but is unassigned', () => {
    expect(resolveAssignment({ batch: 2008 }, { cohorts, cohortAssignments: {} }))
      .toEqual({ pcIds: [], via: 'none', cohortId: 'y2008' })
  })

  it('reports nobody when no cohort covers the alum', () => {
    expect(resolveAssignment({ batch: 2015 }, { cohorts, cohortAssignments }))
      .toEqual({ pcIds: [], via: 'none', cohortId: null })
  })

  it('supports several PCs on one cohort', () => {
    expect(resolveAssignment({ batch: 2008 }, {
      cohorts, cohortAssignments: { y2008: ['bobba_d28', 'devjit_d28'] },
    }).pcIds).toEqual(['bobba_d28', 'devjit_d28'])
  })
})

// ── List engine ──────────────────────────────────────────────────────────────
import {
  filterAlumni, sortAlumni, facetCounts, pageList, initialsOf,
  activeFilterCount, EMPTY_FILTERS, SORTS,
} from '../lib/alumni'

const mk = (over = {}) => ({
  id: over.id || Math.random().toString(36).slice(2),
  name: 'A Person', batch: 2016, program: 'MBA (IB)', campus: 'Delhi',
  company: 'Acme', role: 'Manager', domain: 'Consulting', location: 'Delhi',
  linkedin: null, hasPhone: false, hasEmail: false, commentCount: 0,
  doNotContact: false, oldRecord: false, callStatus: '', deleted: false,
  searchText: 'a person acme manager delhi consulting 2016 mba (ib) delhi',
  ...over,
})

describe('filterAlumni', () => {
  const data = [
    mk({ id: '1', name: 'Rohit Mehta', batch: 2016, company: 'Deloitte', domain: 'Consulting', hasPhone: true, searchText: 'rohit mehta deloitte manager delhi consulting 2016' }),
    mk({ id: '2', name: 'Priya Sharma', batch: 2008, company: 'Infosys', domain: 'Tech', hasEmail: true, searchText: 'priya sharma infosys engineer bangalore tech 2008' }),
    mk({ id: '3', name: 'Old Record', batch: null, oldRecord: true, company: null, searchText: 'old record' }),
    mk({ id: '4', name: 'Do Not Call', batch: 2019, doNotContact: true, searchText: 'do not call acme 2019' }),
  ]

  it('returns everything when no filter is set', () => {
    expect(filterAlumni(data, EMPTY_FILTERS)).toHaveLength(4)
  })

  it('ANDs every search word, in any order', () => {
    expect(filterAlumni(data, { query: 'rohit deloitte' }).map((a) => a.id)).toEqual(['1'])
    expect(filterAlumni(data, { query: 'deloitte rohit' }).map((a) => a.id)).toEqual(['1'])
    expect(filterAlumni(data, { query: 'rohit infosys' })).toHaveLength(0)
  })

  it('matches partial words', () => {
    expect(filterAlumni(data, { query: 'shar' }).map((a) => a.id)).toEqual(['2'])
  })

  it('filters by exact facet values', () => {
    expect(filterAlumni(data, { domain: 'Tech' }).map((a) => a.id)).toEqual(['2'])
    expect(filterAlumni(data, { company: 'Deloitte' }).map((a) => a.id)).toEqual(['1'])
  })

  it('applies an inclusive batch range', () => {
    expect(filterAlumni(data, { batchFrom: 2016 }).map((a) => a.id).sort()).toEqual(['1', '4'])
    expect(filterAlumni(data, { batchFrom: 2008, batchTo: 2016 }).map((a) => a.id).sort()).toEqual(['1', '2'])
  })

  it('excludes year-less alumni from any batch range', () => {
    expect(filterAlumni(data, { batchFrom: 1900 }).map((a) => a.id)).not.toContain('3')
  })

  it('handles the do-not-contact pair as opposites', () => {
    expect(filterAlumni(data, { onlyDnc: true }).map((a) => a.id)).toEqual(['4'])
    expect(filterAlumni(data, { hideDnc: true }).map((a) => a.id)).not.toContain('4')
  })

  it('hides old records on request', () => {
    expect(filterAlumni(data, { hideOld: true }).map((a) => a.id)).not.toContain('3')
  })

  it('supports presence chips', () => {
    expect(filterAlumni(data, { hasPhone: true }).map((a) => a.id)).toEqual(['1'])
    expect(filterAlumni(data, { hasEmail: true }).map((a) => a.id)).toEqual(['2'])
  })

  it('ANDs filters with the search', () => {
    expect(filterAlumni(data, { query: 'rohit', domain: 'Tech' })).toHaveLength(0)
    expect(filterAlumni(data, { query: 'rohit', domain: 'Consulting' })).toHaveLength(1)
  })

  it('filters by call-status presence as well as value', () => {
    const withStatus = [mk({ id: 'a', callStatus: 'Spoke' }), mk({ id: 'b', callStatus: '' })]
    expect(filterAlumni(withStatus, { callStatus: '__any' }).map((a) => a.id)).toEqual(['a'])
    expect(filterAlumni(withStatus, { callStatus: '__none' }).map((a) => a.id)).toEqual(['b'])
    expect(filterAlumni(withStatus, { callStatus: 'Spoke' }).map((a) => a.id)).toEqual(['a'])
  })

  it('filters by owning PC, including assigned/unassigned', () => {
    const owner = (a) => (a.id === '1' ? ['bobba_d28'] : [])
    expect(filterAlumni(data, { pcId: 'bobba_d28' }, { pcOwner: owner }).map((a) => a.id)).toEqual(['1'])
    expect(filterAlumni(data, { pcId: '__any' }, { pcOwner: owner }).map((a) => a.id)).toEqual(['1'])
    expect(filterAlumni(data, { pcId: '__none' }, { pcOwner: owner }).map((a) => a.id)).not.toContain('1')
  })
})

describe('sortAlumni — blanks never sort first', () => {
  const data = [
    mk({ id: 'a', name: 'Zara', batch: 2008, company: 'Zebra' }),
    mk({ id: 'b', name: 'Alice', batch: 2020, company: null }),
    mk({ id: 'c', name: 'Mid', batch: null, company: 'Acme' }),
  ]

  it('defaults to newest batch, blanks last', () => {
    expect(sortAlumni(data, SORTS.BATCH_DESC).map((a) => a.id)).toEqual(['b', 'a', 'c'])
  })

  it('sorts oldest batch with blanks still last', () => {
    expect(sortAlumni(data, SORTS.BATCH_ASC).map((a) => a.id)).toEqual(['a', 'b', 'c'])
  })

  it('sorts by name and by company, blanks last', () => {
    expect(sortAlumni(data, SORTS.NAME_ASC).map((a) => a.id)).toEqual(['b', 'c', 'a'])
    expect(sortAlumni(data, SORTS.COMPANY_ASC).map((a) => a.id)).toEqual(['c', 'a', 'b'])
  })

  it('does not mutate its input', () => {
    const before = data.map((a) => a.id)
    sortAlumni(data, SORTS.NAME_ASC)
    expect(data.map((a) => a.id)).toEqual(before)
  })
})

describe('facetCounts', () => {
  it('counts values and orders by frequency', () => {
    const data = [mk({ domain: 'Tech' }), mk({ domain: 'Tech' }), mk({ domain: 'Consulting' }), mk({ domain: null })]
    expect(facetCounts(data, 'domain')).toEqual([
      { value: 'Tech', count: 2 },
      { value: 'Consulting', count: 1 },
    ])
  })
})

describe('pageList', () => {
  it('shows every page when there are few', () => {
    expect(pageList(1, 5)).toEqual([1, 2, 3, 4, 5])
  })

  it('always includes first, last, current and neighbours, with gaps', () => {
    const out = pageList(10, 20)
    expect(out[0]).toBe(1)
    expect(out[out.length - 1]).toBe(20)
    expect(out).toContain(10)
    expect(out).toContain('…')
  })

  it('handles the edges without a leading gap', () => {
    expect(pageList(1, 20)[0]).toBe(1)
    expect(pageList(1, 20)[1]).toBe(2)
    expect(pageList(20, 20).slice(-2)).toEqual([19, 20])
  })

  it('copes with a single page', () => {
    expect(pageList(1, 1)).toEqual([1])
    expect(pageList(1, 0)).toEqual([1])
  })
})

describe('activeFilterCount', () => {
  it('ignores the search box and counts only real filters', () => {
    expect(activeFilterCount({ ...EMPTY_FILTERS, query: 'rohit' })).toBe(0)
    expect(activeFilterCount({ ...EMPTY_FILTERS, domain: 'Tech' })).toBe(1)
    expect(activeFilterCount({ ...EMPTY_FILTERS, domain: 'Tech', hasPhone: true })).toBe(2)
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0)
  })
})

describe('initialsOf', () => {
  it('takes first and last initial', () => {
    expect(initialsOf('Rohit Mehta')).toBe('RM')
    expect(initialsOf('Bobba Devishwar Reddy')).toBe('BR')
  })

  it('handles single names and empties', () => {
    expect(initialsOf('Jatin')).toBe('JA')
    expect(initialsOf('')).toBe('?')
    expect(initialsOf(null)).toBe('?')
  })
})

describe('sort keys — the 28x keystroke optimisation', () => {
  it('emits precomputed lower-case sort keys', () => {
    const { record } = rowToAlumni({
      'Name': 'Rohit Mehta', 'Company': 'Deloitte', 'Label': 'MBA (IB) 2016',
    })
    expect(record.nameKey).toBe('rohit mehta')
    expect(record.companyKey).toBe('deloitte')
  })

  it('sorts case-insensitively via the keys', () => {
    const rows = [
      { name: 'zara', nameKey: 'zara', batch: 2016 },
      { name: 'Alice', nameKey: 'alice', batch: 2016 },
      { name: 'Bob', nameKey: 'bob', batch: 2016 },
    ]
    expect(sortAlumni(rows, SORTS.NAME_ASC).map((r) => r.name)).toEqual(['Alice', 'Bob', 'zara'])
  })

  it('still sorts rows that predate the keys', () => {
    const rows = [{ name: 'Zara', batch: 2016 }, { name: 'Alice', batch: 2016 }]
    expect(sortAlumni(rows, SORTS.NAME_ASC).map((r) => r.name)).toEqual(['Alice', 'Zara'])
  })

  it('keeps blank companies last when sorting by company', () => {
    const rows = [
      { name: 'A', nameKey: 'a', company: null, companyKey: '' },
      { name: 'B', nameKey: 'b', company: 'Acme', companyKey: 'acme' },
    ]
    expect(sortAlumni(rows, SORTS.COMPANY_ASC).map((r) => r.name)).toEqual(['B', 'A'])
  })
})

// ── Shareable URLs ───────────────────────────────────────────────────────────
import { filtersToParams, paramsToFilters } from '../lib/alumni'

describe('URL state — a search is a link', () => {
  it('writes nothing for a default view, so a plain URL stays clean', () => {
    expect(filtersToParams(EMPTY_FILTERS, { sort: SORTS.BATCH_DESC, page: 1, pageSize: 50 }))
      .toBe('')
  })

  it('round-trips a realistic filtered search', () => {
    const filters = {
      ...EMPTY_FILTERS,
      query: 'rohit deloitte', domain: 'Consulting', company: 'Deloitte India',
      batchFrom: '2010', batchTo: '2020', hasPhone: true, hideOld: true,
    }
    const qs = filtersToParams(filters, { sort: SORTS.NAME_ASC, page: 3, pageSize: 100 })
    const back = paramsToFilters(qs)
    expect(back.filters.query).toBe('rohit deloitte')
    expect(back.filters.domain).toBe('Consulting')
    expect(back.filters.company).toBe('Deloitte India')
    expect(back.filters.batchFrom).toBe('2010')
    expect(back.filters.hasPhone).toBe(true)
    expect(back.filters.hideOld).toBe(true)
    expect(back.filters.hasEmail).toBe(false)
    expect(back.sort).toBe(SORTS.NAME_ASC)
    expect(back.page).toBe(3)
    expect(back.pageSize).toBe(100)
  })

  it('encodes values that would otherwise break the query string', () => {
    const qs = filtersToParams({ ...EMPTY_FILTERS, company: 'A&B / C=D' })
    expect(paramsToFilters(qs).filters.company).toBe('A&B / C=D')
  })

  it('falls back to defaults for an empty or junk URL', () => {
    for (const s of ['', '?', 'nonsense=1']) {
      const out = paramsToFilters(s)
      expect(out.sort).toBe(SORTS.BATCH_DESC)
      expect(out.page).toBe(1)
      expect(out.pageSize).toBe(50)
      expect(out.filters.query).toBe('')
    }
  })

  it('rejects a hand-edited page size that is not offered', () => {
    expect(paramsToFilters('n=9999').pageSize).toBe(50)
    expect(paramsToFilters('n=200').pageSize).toBe(200)
  })

  it('rejects an unknown sort instead of breaking the list', () => {
    expect(paramsToFilters('s=chaos').sort).toBe(SORTS.BATCH_DESC)
  })

  it('never lets a URL request both hide and only do-not-contact', () => {
    const out = paramsToFilters('hd=1&od=1')
    expect(out.filters.onlyDnc).toBe(true)
    expect(out.filters.hideDnc).toBe(false)
  })

  it('clamps a negative or zero page', () => {
    expect(paramsToFilters('p=-5').page).toBe(1)
    expect(paramsToFilters('p=0').page).toBe(1)
  })

  it('produces a URL that actually filters the same way', () => {
    const data = [
      mk({ id: '1', domain: 'Tech', hasPhone: true, searchText: 'alpha tech' }),
      mk({ id: '2', domain: 'Consulting', searchText: 'beta consulting' }),
    ]
    const filters = { ...EMPTY_FILTERS, domain: 'Tech', hasPhone: true }
    const shared = paramsToFilters(filtersToParams(filters)).filters
    expect(filterAlumni(data, shared).map((a) => a.id))
      .toEqual(filterAlumni(data, filters).map((a) => a.id))
  })
})

// ── Usage bucketing ─────────────────────────────────────────────────────────
import {
  istDayKey, istWeekKey, istMonthKey, formatBucket, bucketUsage, bucketRows,
} from '../lib/alumni'

const at = (iso) => ({ toMillis: () => Date.parse(iso) })
const parse = (d) => {
  const n = (re) => Number(String(d || '').match(re)?.[1] || 0)
  return { enriched: n(/enriched=(\d+)/), phoneRequested: n(/phoneRequested=(\d+)/) }
}

describe('IST bucketing', () => {
  it('buckets by the IST day, not UTC', () => {
    // 19:00 UTC on the 20th is 00:30 IST on the 21st.
    expect(istDayKey(Date.parse('2026-12-20T19:00:00Z'))).toBe('2026-12-21')
    expect(istDayKey(Date.parse('2026-12-20T18:00:00Z'))).toBe('2026-12-20')
  })

  it('starts weeks on Monday', () => {
    // 2026-12-24 is a Thursday; its week starts Monday the 21st.
    expect(istWeekKey(Date.parse('2026-12-24T06:00:00Z'))).toBe('2026-12-21')
    expect(istWeekKey(Date.parse('2026-12-21T06:00:00Z'))).toBe('2026-12-21')
    // Sunday belongs to the week that began the previous Monday.
    expect(istWeekKey(Date.parse('2026-12-27T06:00:00Z'))).toBe('2026-12-21')
    expect(istWeekKey(Date.parse('2026-12-28T06:00:00Z'))).toBe('2026-12-28')
  })

  it('buckets by month', () => {
    expect(istMonthKey(Date.parse('2026-12-24T06:00:00Z'))).toBe('2026-12')
    // Late-UTC on the last day of a month rolls into the next month in IST.
    expect(istMonthKey(Date.parse('2026-11-30T19:00:00Z'))).toBe('2026-12')
  })

  it('formats each grain readably', () => {
    expect(formatBucket('2026-12-24', 'day')).toMatch(/24 Dec/)
    expect(formatBucket('2026-12-21', 'week')).toMatch(/^w\/c /)
    expect(formatBucket('2026-12', 'month')).toMatch(/Dec 2026/)
    expect(formatBucket('', 'day')).toBe('')
  })
})

describe('bucketUsage', () => {
  const entries = [
    { at: at('2026-12-24T06:00:00Z'), by: { email: 'a@x.com' }, detail: 'enriched=3 phoneRequested=2' },
    { at: at('2026-12-24T07:00:00Z'), by: { email: 'a@x.com' }, detail: 'enriched=1 phoneRequested=0' },
    { at: at('2026-12-24T08:00:00Z'), by: { email: 'b@x.com' }, detail: 'enriched=5 phoneRequested=1' },
    { at: at('2026-12-22T08:00:00Z'), by: { email: 'a@x.com' }, detail: 'enriched=2 phoneRequested=4' },
  ]

  it('sums per user within a day and counts calls', () => {
    const rows = bucketRows(bucketUsage(entries, 'day', parse))
    const dec24 = rows.find((r) => r.key === '2026-12-24')
    const a = dec24.users.find((u) => u.email === 'a@x.com')
    expect(a).toEqual({ email: 'a@x.com', emails: 4, phones: 2, calls: 2 })
  })

  it('totals the bucket across users', () => {
    const rows = bucketRows(bucketUsage(entries, 'day', parse))
    const dec24 = rows.find((r) => r.key === '2026-12-24')
    expect(dec24.total).toEqual({ emails: 9, phones: 3, calls: 3 })
  })

  it('rolls the same entries into one week', () => {
    const rows = bucketRows(bucketUsage(entries, 'week', parse))
    expect(rows).toHaveLength(1)
    expect(rows[0].key).toBe('2026-12-21')
    expect(rows[0].total).toEqual({ emails: 11, phones: 7, calls: 4 })
  })

  it('rolls them into one month', () => {
    const rows = bucketRows(bucketUsage(entries, 'month', parse))
    expect(rows).toHaveLength(1)
    expect(rows[0].key).toBe('2026-12')
    expect(rows[0].total.emails).toBe(11)
  })

  it('orders buckets newest first', () => {
    const rows = bucketRows(bucketUsage(entries, 'day', parse))
    expect(rows.map((r) => r.key)).toEqual(['2026-12-24', '2026-12-22'])
  })

  it('ignores entries with no timestamp or no counts', () => {
    const rows = bucketRows(bucketUsage([
      { by: { email: 'a@x.com' }, detail: 'enriched=9' },
      { at: at('2026-12-24T06:00:00Z'), by: { email: 'a@x.com' }, detail: 'enriched=0 phoneRequested=0' },
    ], 'day', parse))
    expect(rows).toHaveLength(0)
  })

  it('falls back to uid, then "(unknown)", when there is no email', () => {
    const rows = bucketRows(bucketUsage([
      { at: at('2026-12-24T06:00:00Z'), by: { uid: 'u1' }, detail: 'enriched=1' },
      { at: at('2026-12-24T06:00:00Z'), by: {}, detail: 'enriched=1' },
    ], 'day', parse))
    const emails = rows[0].users.map((u) => u.email)
    expect(emails).toContain('u1')
    expect(emails).toContain('(unknown)')
  })

  it('sorts heaviest user first, breaking ties on phone reveals', () => {
    // On the 24th both total 6 (a: 4 email + 2 phone, b: 5 email + 1 phone).
    // Phones cost ~8x an email, so the tie breaks toward the heavier spender.
    const rows = bucketRows(bucketUsage(entries, 'day', parse))
    const users = rows.find((r) => r.key === '2026-12-24').users
    expect(users[0].email).toBe('a@x.com')
    expect(users[0].phones).toBeGreaterThan(users[1].phones)
  })
})
