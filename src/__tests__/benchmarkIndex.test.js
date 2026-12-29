/**
 * PARITY: the benchmark index must agree with an exhaustive matchTier scan.
 *
 * useIntel no longer compares every intel record against every IIFT-placed
 * company name. It builds an index, proposes a small candidate set per record,
 * and runs the real matchTier only on those. That is only safe if it gives the
 * SAME answer as the scan it replaced, for every input.
 *
 * So this file does not assert that the index is "correct" in the abstract. It
 * reimplements the old exhaustive scan — the code that shipped and was
 * validated against live data — and asserts the two never disagree. If someone
 * adds a matchTier rule that can fire without a shared token, an alias link or
 * a shared prefix, the index will stop proposing the needed candidate and these
 * tests fail rather than silently reclassifying companies.
 *
 * The regression cases at the bottom are the measured false positives from the
 * fuzzyMatch era. They must stay 'gap'.
 */
import { describe, it, expect } from 'vitest'
import { matchTier, canonCompany, buildBenchmarkIndex, matchesBenchmark, COMPANY_ALIASES } from '../lib/companyMatch'
import { classifyIiftStatus } from '../lib/useIntel'

// The ORIGINAL implementation, kept here as the oracle.
function exhaustiveMatches(names, name) {
  return names.some(n => {
    const tier = matchTier(name, n)
    return tier === 'exact' || tier === 'high'
  })
}

function assertParity(names, queries) {
  const index = buildBenchmarkIndex(names)
  const disagreements = []
  for (const q of queries) {
    const fast = matchesBenchmark(index, q)
    const slow = exhaustiveMatches(names, q)
    if (fast !== slow) disagreements.push({ query: q, fast, slow })
  }
  return disagreements
}

const PLACED = [
  'KPMG', 'Deloitte', 'Asian Paints India', 'Accenture Strategy and Consulting',
  'Ernst and Young', 'Tata Consultancy Services', 'Amazon', 'Facebook',
  'Tata Motors', 'JP Morgan Chase', 'ICICI Bank', 'Hero MotoCorp',
  'Aditya Birla Capital', 'SABIC', 'Hindustan Unilever Ltd', 'Infosys',
  'Larsen and Toubro', 'Procter and Gamble', 'Goldman Sachs', 'Bain and Company',
]

describe('benchmark index — parity with the exhaustive scan', () => {
  it('agrees on the companies that should match', () => {
    const queries = [
      'KPMG India', 'Deloitte USI', 'Asian Paints', 'Accenture',
      'EY', 'TCS', 'AWS', 'Meta', 'Telco', 'JPMorganChase',
      'HUL', 'L and T', 'P and G', 'GS', 'Bain & Company',
    ]
    expect(assertParity(PLACED, queries)).toEqual([])
  })

  it('agrees on companies that should NOT match', () => {
    const queries = [
      'State Bank of India', 'Standard Chartered Bank', 'Avendus Capital',
      'Gaja Capital', 'Power Finance Corporation', 'Hero Fincorp',
      'Info Edge (India)', 'Bandhan Bank', 'Apollo Tyres', 'Bulls Eye Nashik',
      'Reliance Jio', 'Zomato', 'Unknown Co', 'MS Lighting Technologies',
    ]
    expect(assertParity(PLACED, queries)).toEqual([])
  })

  it('agrees on degenerate input', () => {
    const queries = ['', '   ', 'Bank', 'Capital', 'Ltd', 'Limited', '&', '...', '2024']
    expect(assertParity(PLACED, queries)).toEqual([])
  })

  it('agrees on every alias in the curated table, both directions', () => {
    // Each alias side is placed in turn and the other side queried: this is the
    // case that has NO shared token, so it fails loudly if the alias candidate
    // source is ever dropped.
    const disagreements = []
    for (const [a, b] of COMPANY_ALIASES) {
      for (const [placed, query] of [[a, b], [b, a]]) {
        const d = assertParity([placed], [query])
        if (d.length) disagreements.push(...d)
      }
    }
    expect(disagreements).toEqual([])
  })

  it('agrees across a randomised cross-product', () => {
    // Every placed name crossed with every other, plus mutations: a broad net
    // for rules no hand-written case above happens to exercise.
    const mutations = (n) => [
      n, n.toUpperCase(), n.toLowerCase(), `${n} Pvt Ltd`, `${n} India`,
      `${n} Group`, n.split(' ')[0], `The ${n}`, n.replace(/ /g, ''),
    ]
    const queries = PLACED.flatMap(mutations)
    expect(assertParity(PLACED, queries)).toEqual([])
  })

  it('agrees when the placed list is empty or junk', () => {
    expect(assertParity([], ['KPMG', 'Deloitte'])).toEqual([])
    expect(assertParity(['', '  ', null, undefined], ['KPMG'])).toEqual([])
  })
})

describe('regression — double canonicalisation (found on production data)', () => {
  // canonCompany is NOT idempotent, despite its header comment claiming it is:
  //   canon('L&T Technology Services') === 'L AND T TECHNOLOGY'
  //   canon('L AND T TECHNOLOGY')      === 'L AND T'        <-- different
  // The first pass strips the legal suffix 'Services', leaving 3 tokens, which
  // is too few for the descriptive-suffix rule; the SECOND pass then strips
  // 'TECHNOLOGY' as well. So feeding a canon back into matchTier (which
  // canonicalises its own arguments) changes the answer.
  //
  // An early version of the index did exactly that and silently reclassified
  // "L&T Technology Services" from gap to at_iift on 4 live records. The unit
  // tests passed; only a run against the 3,260 real intel records caught it.
  // matchesBenchmark must therefore hand matchTier the RAW names.

  it('canonCompany is not idempotent — the premise of this bug', () => {
    const once = canonCompany('L&T Technology Services')
    expect(once).toBe('L AND T TECHNOLOGY')
    expect(canonCompany(once)).toBe('L AND T')
    expect(canonCompany(once)).not.toBe(once)
  })

  it('does not match L&T Technology Services against Larsen & Toubro', () => {
    // matchTier on the raw names is the authority, and it says no.
    expect(matchTier('L&T Technology Services', 'Larsen & Toubro')).toBeNull()
    const index = buildBenchmarkIndex(['Larsen & Toubro', 'Larsen & Toubro (L&T)'])
    expect(matchesBenchmark(index, 'L&T Technology Services')).toBe(false)
  })

  it('agrees with the exhaustive scan for names with two strippable suffixes', () => {
    const names = ['Larsen & Toubro', 'Larsen & Toubro (L&T)', 'Tata Consultancy Services',
                   'Infosys Technologies', 'Wipro Technologies Limited']
    const queries = ['L&T Technology Services', 'Tata Technology Services', 'Infosys Technology Services',
                     'Wipro Technology Solutions', 'Larsen and Toubro Infotech']
    expect(assertParity(names, queries)).toEqual([])
  })
})

describe('classifyIiftStatus — signature and behaviour', () => {
  it('still accepts a plain array, as both existing test suites call it', () => {
    expect(classifyIiftStatus({ recruiterName: 'KPMG India' }, PLACED)).toBe('at_iift')
    expect(classifyIiftStatus({ recruiterName: 'Zomato' }, PLACED)).toBe('gap')
  })

  it('accepts a prebuilt index and gives the identical answer', () => {
    const index = buildBenchmarkIndex(PLACED)
    for (const name of ['KPMG India', 'Zomato', 'EY', 'Hero Fincorp', 'Accenture']) {
      expect(classifyIiftStatus({ recruiterName: name }, index))
        .toBe(classifyIiftStatus({ recruiterName: name }, PLACED))
    }
  })

  it('matches on the alias field as well as the name', () => {
    const index = buildBenchmarkIndex(PLACED)
    expect(classifyIiftStatus({ recruiterName: 'Nothing Co', alias: 'KPMG' }, index)).toBe('at_iift')
  })

  it('is gap for an empty list, a null record and an empty index', () => {
    expect(classifyIiftStatus(null, PLACED)).toBe('gap')
    expect(classifyIiftStatus({ recruiterName: 'KPMG' }, [])).toBe('gap')
    expect(classifyIiftStatus({ recruiterName: 'KPMG' }, buildBenchmarkIndex([]))).toBe('gap')
  })
})

describe('regression — the measured fuzzyMatch false positives stay gap', () => {
  const index = buildBenchmarkIndex(PLACED)
  const mustBeGap = [
    ['State Bank of India', 'ICICI Bank'],
    ['Standard Chartered Bank', 'ICICI Bank'],
    ['Avendus Capital', 'Aditya Birla Capital'],
    ['Gaja Capital', 'Aditya Birla Capital'],
    ['Power Finance Corporation', 'SABIC'],
    ['Hero Fincorp', 'Hero MotoCorp'],
    ['Info Edge (India)', 'Deloitte India'],
  ]
  for (const [name, via] of mustBeGap) {
    it(`${name} is not matched via ${via}`, () => {
      expect(classifyIiftStatus({ recruiterName: name }, index)).toBe('gap')
    })
  }

  const mustMatch = ['KPMG India', 'Asian Paints', 'Accenture', 'Deloitte USI']
  for (const name of mustMatch) {
    it(`${name} is still at_iift`, () => {
      expect(classifyIiftStatus({ recruiterName: name }, index)).toBe('at_iift')
    })
  }
})
