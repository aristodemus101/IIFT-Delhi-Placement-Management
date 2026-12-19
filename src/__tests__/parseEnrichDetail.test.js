import { describe, it, expect, vi } from 'vitest'

// useOutreach.js imports ./firebase (side-effecting init). Stub it so the pure
// helper under test can be imported in isolation without a real Firebase app.
vi.mock('../lib/firebase', () => ({
  db: {}, auth: { onAuthStateChanged: () => () => {} },
  callEnrichContacts: vi.fn(), callSearchPeople: vi.fn(),
}))

const { parseEnrichDetail } = await import('../lib/useOutreach')

describe('parseEnrichDetail', () => {
  it('pulls enriched and phoneRequested out of a standard detail string', () => {
    expect(parseEnrichDetail('enriched=3 phoneRequested=2 notFound=0 errors=0 skipped=1'))
      .toEqual({ enriched: 3, phoneRequested: 2 })
  })

  it('handles email-only enrichment (no phones)', () => {
    expect(parseEnrichDetail('enriched=5 phoneRequested=0 notFound=1 errors=0 skipped=0'))
      .toEqual({ enriched: 5, phoneRequested: 0 })
  })

  it('defaults missing fields to 0', () => {
    expect(parseEnrichDetail('enriched=7')).toEqual({ enriched: 7, phoneRequested: 0 })
    expect(parseEnrichDetail('phoneRequested=4')).toEqual({ enriched: 0, phoneRequested: 4 })
  })

  it('is robust to null/undefined/empty and junk', () => {
    expect(parseEnrichDetail(null)).toEqual({ enriched: 0, phoneRequested: 0 })
    expect(parseEnrichDetail(undefined)).toEqual({ enriched: 0, phoneRequested: 0 })
    expect(parseEnrichDetail('')).toEqual({ enriched: 0, phoneRequested: 0 })
    expect(parseEnrichDetail('some other audit line')).toEqual({ enriched: 0, phoneRequested: 0 })
  })

  it('does not mismatch substrings (phoneRequested vs a hypothetical requested=)', () => {
    expect(parseEnrichDetail('enriched=2 phoneRequested=9'))
      .toEqual({ enriched: 2, phoneRequested: 9 })
  })
})
