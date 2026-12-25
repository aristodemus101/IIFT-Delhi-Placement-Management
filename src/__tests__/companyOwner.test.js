/**
 * Company ownership keying. The key is what makes one company one assignment;
 * get it wrong and "Accenture" and "Accenture S&C" each grow their own owner.
 */
import { describe, it, expect } from 'vitest'
import { companyKey, ownerFor } from '../lib/useCompanyOwner'

describe('companyKey', () => {
  it('collapses spellings of the same company to one key', () => {
    // Measured on live data: 41 outreach companies split across spellings.
    expect(companyKey('Sobha Realty')).toBe(companyKey('Sobha realty'))
    expect(companyKey('ITC Limited')).toBe(companyKey('ITC'))
    expect(companyKey('Droege Group India')).toBe(companyKey('Droege Group'))
  })

  it('keeps genuinely different companies apart', () => {
    expect(companyKey('Tata Technologies')).not.toBe(companyKey('Tata Group'))
    expect(companyKey('HDFC Bank')).not.toBe(companyKey('ICICI Bank'))
  })

  it('never produces a key containing a slash', () => {
    // Firestore document ids cannot contain '/'.
    expect(companyKey('Rossell Techsys / Rossell India')).not.toContain('/')
    expect(companyKey('A/B Consulting')).not.toContain('/')
  })

  it('returns empty for a nameless company rather than a bogus id', () => {
    expect(companyKey('')).toBe('')
    expect(companyKey(null)).toBe('')
    expect(companyKey('   ')).toBe('')
    expect(companyKey('!!!')).toBe('')
  })
})

describe('ownerFor', () => {
  const owners = new Map([
    [companyKey('Deloitte'), { ownerUid: 'u1', ownerEmail: 'khushi@iift.edu' }],
    [companyKey('Accenture'), { ownerUid: null, ownerEmail: null }],
  ])

  it('finds the owner through any spelling of the name', () => {
    expect(ownerFor(owners, 'Deloitte')?.ownerUid).toBe('u1')
    expect(ownerFor(owners, 'Deloitte Ltd')?.ownerUid).toBe('u1')
  })

  it('treats an unassigned record as no owner, not as an owner of null', () => {
    // The doc is never deleted — unassigning nulls the owner so the handover
    // trail keeps its subject. It must not read as "assigned".
    expect(ownerFor(owners, 'Accenture')).toBeNull()
  })

  it('returns null for an unknown company or a missing map', () => {
    expect(ownerFor(owners, 'Nobody Inc')).toBeNull()
    expect(ownerFor(null, 'Deloitte')).toBeNull()
  })
})
