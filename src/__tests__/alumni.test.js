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
