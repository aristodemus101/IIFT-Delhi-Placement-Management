/**
 * PlacementOS — Cross-source company matcher test suite
 *
 * Every company name in this file is REAL production data (10,786 distinct
 * alumni employers, 3,414 outreach contacts, 1,112 intel records). The negative
 * cases in T8–T10 are MEASURED false positives of the older matchers
 * (`fuzzyMatch` in src/lib/intel.js, `strictMatch` in CompanyDrawer.jsx) — not
 * hypotheticals. They are the reason this module exists.
 */

import { describe, it, expect } from 'vitest'
import {
  canonCompany,
  squashCompany,
  matchTier,
  tierRank,
  tierLabel,
  COMPANY_ALIASES,
  buildCompanyIndex,
  lookupCompany,
} from '../lib/companyMatch'

// ══════════════════════════════════════════════════════════════════════════════
// canonCompany
// ══════════════════════════════════════════════════════════════════════════════

describe('canonCompany', () => {
  it('canonCompany uppercases, expands &, and strips punctuation', () => {
    expect(canonCompany('Procter & Gamble')).toBe('PROCTER AND GAMBLE')
    expect(canonCompany('J.P. Morgan')).toBe('JP MORGAN')
  })

  it('canonCompany strips one trailing legal suffix, never a chain of descriptive ones', () => {
    expect(canonCompany('ITC Limited')).toBe('ITC')
    // NOT 'BOSTON' — a descriptive-suffix loop here collapsed this name and made
    // canon('Tata Technologies') === canon('Tata Group'), a false EXACT.
    expect(canonCompany('Boston Consulting Group')).toBe('BOSTON CONSULTING')
    expect(canonCompany('Accenture Solutions Pvt Ltd')).toBe('ACCENTURE SOLUTIONS')
  })

  // NOT a general property — canonCompany is NOT idempotent. It re-strips a
  // descriptive suffix that the first pass left behind:
  //   canon('L&T Technology Services') = 'L AND T TECHNOLOGY' -> 'L AND T'
  // This case is pinned in benchmarkIndex.test.js. The names below are the ones
  // where idempotence DOES hold, which is the common case and worth keeping
  // green; do not read this test as a guarantee for arbitrary input.
  it('canonCompany is idempotent for these names (not in general)', () => {
    const names = [
      'Procter & Gamble', 'J.P. Morgan', 'ITC Limited', 'Boston Consulting Group',
      'Accenture Solutions Pvt Ltd', 'Bain & Company', 'Tata Consultancy Services',
      'HDFC Bank Limited', 'Larsen & Toubro', 'Mahindra & Mahindra Ltd',
      'Reliance Industries Limited', 'Asian Paints', 'Global Logic', 'India Infoline',
      'International Paper', 'EY-Parthenon', 'Hindustan Unilever Limited',
    ]
    for (const n of names) {
      const once = canonCompany(n)
      expect(canonCompany(once)).toBe(once)
      expect(canonCompany(canonCompany(once))).toBe(once)
    }
  })

  it('canonCompany never strips a suffix medially', () => {
    expect(canonCompany('Global Logic')).toBe('GLOBAL LOGIC')
    expect(canonCompany('India Infoline')).toBe('INDIA INFOLINE')
    expect(canonCompany('International Paper')).toBe('INTERNATIONAL PAPER')
  })

  it('canonCompany never reduces a name to nothing', () => {
    expect(canonCompany('Limited')).toBe('LIMITED')
    expect(canonCompany('Group')).toBe('GROUP')
    expect(canonCompany('')).toBe('')
    expect(canonCompany(null)).toBe('')
    expect(canonCompany(undefined)).toBe('')
    expect(canonCompany('---')).toBe('')
    expect(canonCompany('   ')).toBe('')
  })

  it('canonCompany drops an orphan trailing AND', () => {
    expect(canonCompany('Bain & Company')).toBe('BAIN')
  })

  it('canonCompany does not collapse distinct Tata entities', () => {
    expect(canonCompany('Tata Technologies')).not.toBe(canonCompany('Tata Group'))
  })

  it('squashCompany removes spaces from the canon', () => {
    expect(squashCompany('J.P. Morgan')).toBe('JPMORGAN')
    expect(squashCompany('Procter & Gamble')).toBe('PROCTERANDGAMBLE')
    expect(squashCompany(null)).toBe('')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// matchTier — negatives (measured false positives of the old matcher)
// ══════════════════════════════════════════════════════════════════════════════

describe('matchTier negatives', () => {
  it('matchTier refuses short-acronym substring hits', () => {
    expect(matchTier('EY', 'Bulls Eye Nashik Center')).toBe(null)
    expect(matchTier('EY', 'Giverney Rusneftegaz')).toBe(null)
    expect(matchTier('ITC', 'Kitchen Xpress')).toBe(null)
    expect(matchTier('ITC', 'Money Pitcher')).toBe(null)
  })

  it('matchTier refuses shared-token hits between distinct firms', () => {
    expect(matchTier('JP Morgan Chase', 'Morgan Stanley')).toBe(null)
    expect(matchTier('Bandhan Bank', 'ICICI Bank')).toBe(null)
    expect(matchTier('Goldman Sachs', 'Morgan Stanley')).toBe(null)
  })

  it('matchTier refuses a bare generic token as a query', () => {
    expect(matchTier('Capital', 'Edelweiss Capital')).toBe(null)
    expect(matchTier('Finance', 'Bajaj Finance')).toBe(null)
    // This one is why rule 3 must precede rule 5 (squash prefix).
    expect(matchTier('Bank', 'HDFC Bank')).toBe(null)
    expect(matchTier('Motors', 'Tata Motors')).toBe(null)
    expect(matchTier('Paints', 'Asian Paints')).toBe(null)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// matchTier — positives
// ══════════════════════════════════════════════════════════════════════════════

describe('matchTier positives', () => {
  it('matchTier returns exact for name agreement', () => {
    expect(matchTier('ITC', 'ITC Limited')).toBe('exact')
    expect(matchTier('JP Morgan Chase', 'JPMorganChase')).toBe('exact')
    expect(matchTier('HDFC Bank', 'HDFC Bank Limited')).toBe('exact')
    expect(matchTier('Axis Bank', 'Axis Bank Ltd')).toBe('exact')
  })

  it('matchTier returns high for sub-brands', () => {
    expect(matchTier('Deloitte', 'Monitor Deloitte')).toBe('high')
    expect(matchTier('EY', 'EY-Parthenon')).toBe('high')
    expect(matchTier('EY', 'EY GDS')).toBe('high')
    expect(matchTier('Accenture', 'Accenture Strategy')).toBe('high')
  })

  it('COMPANY_ALIASES entries are canon-stable and resolve to high', () => {
    expect(COMPANY_ALIASES.length).toBeGreaterThanOrEqual(30)
    for (const pair of COMPANY_ALIASES) {
      expect(pair).toHaveLength(2)
      const [a, b] = pair
      // Pre-canonicalised: each side must already be its own canon, or the
      // module-load alias Map is keyed on strings matchTier can never produce.
      expect(canonCompany(a)).toBe(a)
      expect(canonCompany(b)).toBe(b)
      // Both directions resolve, and an alias is NEVER name agreement.
      expect(matchTier(a, b)).toBe('high')
      expect(matchTier(b, a)).toBe('high')
      expect(matchTier(a, b)).not.toBe('exact')
      expect(matchTier(b, a)).not.toBe('exact')
    }
  })

  it('matchTier is symmetric', () => {
    const fixture = [
      'EY', 'Ernst and Young', 'ITC', 'ITC Limited', 'Kitchen Xpress',
      'JP Morgan Chase', 'JPMorganChase', 'Morgan Stanley', 'Goldman Sachs',
      'HDFC Bank', 'Bandhan Bank', 'ICICI Bank', 'Bank', 'Capital',
      'Deloitte', 'Monitor Deloitte', 'Accenture', 'Accenture Strategy',
      'Boston Consulting Group', 'BCG', 'Tata Group', 'Tata Technologies',
      'Asian Paints', 'Paints', 'Apollo', 'Apollo Tyres', 'Apollo Hospitals',
    ]
    for (const a of fixture) {
      for (const b of fixture) {
        expect(matchTier(a, b)).toBe(matchTier(b, a))
      }
    }
  })

  it('matchTier handles null, empty and unicode', () => {
    expect(matchTier(null, 'ITC')).toBe(null)
    expect(matchTier('ITC', null)).toBe(null)
    expect(matchTier(undefined, undefined)).toBe(null)
    expect(matchTier('', '')).toBe(null)
    expect(matchTier('   ', 'ITC')).toBe(null)
    expect(matchTier('---', 'ITC')).toBe(null)
    // Non-ASCII strips to nothing rather than throwing or matching everything.
    expect(matchTier('株式会社', 'ITC')).toBe(null)
    // Accented letters are stripped, not folded: 'Nestlé' -> 'NESTL' (the accented
    // char becomes a separator). So an accented spelling does NOT match its ASCII
    // twin. That is the safe direction — it under-matches rather than inventing a
    // match — but it is a known limitation, not a desired behaviour. Accent
    // folding would be a deliberate follow-up, not a silent tweak, so it is
    // pinned here.
    expect(canonCompany('Nestlé')).toBe('NESTL')
    expect(matchTier('Nestlé', 'Nestle')).toBe(null)
    expect(matchTier('Müller', 'Muller')).toBe(null)
    // Identical accented spellings still agree with each other.
    expect(matchTier('Nestlé', 'Nestlé')).toBe('exact')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// tierRank / tierLabel
// ══════════════════════════════════════════════════════════════════════════════

describe('tier helpers', () => {
  it('tierRank orders exact < high < weak < null', () => {
    expect(tierRank('exact')).toBe(0)
    expect(tierRank('high')).toBe(1)
    expect(tierRank('weak')).toBe(2)
    expect(tierRank(null)).toBe(3)
    expect(tierRank(undefined)).toBe(3)
  })

  it('tierLabel maps each tier to copy', () => {
    expect(tierLabel('exact')).toBe('Exact name match')
    expect(tierLabel('high')).toBe('Likely the same company')
    expect(tierLabel('weak')).toBe('Possible match')
    expect(tierLabel(null)).toBe('')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// buildCompanyIndex / lookupCompany
// ══════════════════════════════════════════════════════════════════════════════

describe('buildCompanyIndex / lookupCompany', () => {
  it('buildCompanyIndex keeps distinct raw names under one canon', () => {
    const index = buildCompanyIndex({
      alumni: [
        { name: 'Infosys Technologies Ltd', ref: { id: 'a1' } },
        { name: 'Infosys Technologies Pvt Ltd', ref: { id: 'a2' } },
      ],
    })
    // Both canon to INFOSYS TECHNOLOGIES — one lookup key…
    expect(index.canons).toEqual(['INFOSYS TECHNOLOGIES'])
    const group = index.byCanon.get('INFOSYS TECHNOLOGIES')
    // …but TWO display rows, or the UI cannot show which name matched.
    expect(group.names.size).toBe(2)
    expect([...group.names.keys()].sort())
      .toEqual(['Infosys Technologies Ltd', 'Infosys Technologies Pvt Ltd'])
    expect(group.names.get('Infosys Technologies Ltd').alumni).toEqual([{ id: 'a1' }])
    expect(group.names.get('Infosys Technologies Pvt Ltd').alumni).toEqual([{ id: 'a2' }])

    // Note: 'Infosys Technologies' and 'Infosys Consulting' do NOT share a canon,
    // because rule 2 strips a descriptive suffix only when >2 tokens remain — the
    // same gate that stops 'Boston Consulting Group' collapsing to 'BOSTON'. They
    // are still joined at lookup time via the shared 'INFOSYS' token (rule 8),
    // which is the tier-demotion path, not the canon path.
    expect(canonCompany('Infosys Technologies')).toBe('INFOSYS TECHNOLOGIES')
    expect(canonCompany('Infosys Consulting')).toBe('INFOSYS CONSULTING')
  })

  it('lookupCompany orders exact before high before weak', () => {
    // Tiers in one result for the query 'Boston Consulting':
    //  - 'Boston Consulting Group' -> canon equal (GROUP stripped at 3 tokens) -> exact
    //  - 'Boston Consulting Ltd'   -> canon equal (LTD stripped)               -> exact
    //  - 'BCG'                     -> curated alias                           -> high
    const index = buildCompanyIndex({
      intel: [
        { name: 'Apollo Tyres', ref: { id: 'i1' } },
        { name: 'Boston Consulting Group', ref: { id: 'i2' } },
        { name: 'Boston Consulting Ltd', ref: { id: 'i3' } },
        { name: 'BCG', ref: { id: 'i4' } },
      ],
    })
    const { groups } = lookupCompany(index, 'Boston Consulting')
    expect(groups.length).toBeGreaterThanOrEqual(3)
    // Both exacts first, alphabetical within the tier, then the alias as high.
    expect(groups.map(g => [g.name, g.tier])).toEqual([
      ['Boston Consulting Group', 'exact'],
      ['Boston Consulting Ltd', 'exact'],
      ['BCG', 'high'],
    ])
    // Unrelated company is not in the result at all.
    expect(groups.map(g => g.name)).not.toContain('Apollo Tyres')
    // Ranks are non-decreasing across the whole list.
    const ranks = groups.map(g => tierRank(g.tier))
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks)

    // A single-token basis sorts after both, as 'weak'.
    const mixed = lookupCompany(
      buildCompanyIndex({
        intel: [
          { name: 'Deloitte Limited', ref: { id: 'd1' } },
          { name: 'Monitor Deloitte', ref: { id: 'd2' } },
        ],
      }),
      'Deloitte',
    )
    expect(mixed.groups.map(g => [g.name, g.tier])).toEqual([
      ['Deloitte Limited', 'exact'],
      ['Monitor Deloitte', 'weak'],
    ])
  })

  it('lookupCompany demotes single-token ambiguous matches to weak', () => {
    const index = buildCompanyIndex({
      alumni: [
        { name: 'Apollo Tyres', ref: { id: 'a1' } },
        { name: 'Apollo Hospitals', ref: { id: 'a2' } },
      ],
    })
    const { groups } = lookupCompany(index, 'Apollo')
    expect(groups).toHaveLength(2)
    // 'Apollo' is real evidence but thin — two unrelated firms share it, so the
    // UI must hedge rather than claim a match.
    for (const g of groups) expect(g.tier).toBe('weak')
    expect(groups.map(g => g.name)).toEqual(['Apollo Hospitals', 'Apollo Tyres'])
  })

  it('lookupCompany attributes each hit to its source', () => {
    const index = buildCompanyIndex({
      intel: [{ name: 'ITC Limited', ref: { id: 'i1' } }],
      contacts: [{ name: 'ITC Limited', ref: { id: 'c1' } }],
      alumni: [{ name: 'ITC Limited', ref: { id: 'al1' } }],
    })
    const res = lookupCompany(index, 'ITC')
    expect(res.groups).toHaveLength(1)
    const g = res.groups[0]
    expect(g.tier).toBe('exact')
    expect(g.intel).toEqual([{ id: 'i1' }])
    expect(g.contacts).toEqual([{ id: 'c1' }])
    expect(g.alumni).toEqual([{ id: 'al1' }])
    expect(res.counts).toEqual({ intel: 1, contacts: 1, alumni: 1, exact: 1, high: 0, weak: 0 })
    expect(res.truncated).toBe(false)
  })

  it('lookupCompany is stable for an empty or whitespace query', () => {
    const index = buildCompanyIndex({
      intel: [{ name: 'ITC Limited', ref: { id: 'i1' } }],
      alumni: [{ name: 'Asian Paints', ref: { id: 'a1' } }],
    })
    for (const q of ['', '   ', null, undefined, '---']) {
      const res = lookupCompany(index, q)
      // Never "everything" — an empty query is not a wildcard.
      expect(res.groups).toEqual([])
      expect(res.canon).toBe('')
      expect(res.truncated).toBe(false)
      expect(res.counts).toEqual({ intel: 0, contacts: 0, alumni: 0, exact: 0, high: 0, weak: 0 })
    }
  })

  it('buildCompanyIndex tolerates empty, missing and unnamed input', () => {
    const empty = buildCompanyIndex({})
    expect(empty.canons).toEqual([])
    expect(buildCompanyIndex().canons).toEqual([])
    const skipped = buildCompanyIndex({
      intel: [{ name: '', ref: { id: 'x' } }, null, { name: '---', ref: { id: 'y' } }],
    })
    expect(skipped.canons).toEqual([])
  })

  it('lookupCompany truncates at the limit and flags it', () => {
    // Ten distinct RAW names that all canon to INFOSYS TECHNOLOGIES, so every one
    // is its own group under a single lookup key.
    const intel = Array.from({ length: 10 }, (_, i) => ({
      name: `Infosys Technologies ${'Pvt '.repeat(i)}Ltd`.replace(/\s+/g, ' '),
      ref: { id: `i${i}` },
    }))
    const index = buildCompanyIndex({ intel })
    const res = lookupCompany(index, 'Infosys Technologies', { limit: 1 })
    expect(res.groups).toHaveLength(1)
    expect(res.truncated).toBe(true)
  })
})

/**
 * Audited against the real corpus (10,786 distinct alumni employers + 3,414
 * outreach + 1,112 intel), not against intuition. An alias is the one kind of
 * match the tier system cannot sanity-check for itself: it is a curated
 * assertion of identity, so a wrong entry becomes a confident 'high' with no
 * signal to the reader that it is a guess.
 */
describe('COMPANY_ALIASES safety audit', () => {
  it('excludes the alias keys measured to be ambiguous in the real corpus', () => {
    // Length alone is NOT the test — EY, GS, GE, ZS and HP are two letters and
    // measured clean (0-1 wrong hits each out of 1-13). What disqualifies an
    // alias is ambiguity against real employer names:
    //   'MS' -> 6 wrong of 7  (MS Lighting Technologies, M.S. Ramaiah
    //                          University, MS Steel International, MS Overseas)
    //   'DB' -> 4 wrong of 6  (DB Schenker, DB Power Electronics,
    //                          DB-Financial Advisors)
    // Before adding an alias, run it over the corpus and count wrong hits.
    const keys = COMPANY_ALIASES.map(([a]) => a)
    expect(keys).not.toContain('MS')
    expect(keys).not.toContain('DB')
  })

  it('does not resolve the removed ambiguous aliases', () => {
    expect(matchTier('MS', 'Morgan Stanley')).toBeNull()
    expect(matchTier('DB', 'Deutsche Bank')).toBeNull()
  })

  it('still matches those companies by their real names', () => {
    // Removing the alias costs nothing: rule 8 covers every genuine variant.
    expect(matchTier('Morgan Stanley', 'Morgan Stanley India')).toBe('exact')
    expect(matchTier('Deutsche Bank', 'Deutsche Bank Group')).toBe('exact')
  })
})

