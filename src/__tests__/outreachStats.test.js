import { describe, it, expect } from 'vitest'
import {
  groupByCompany, companyInitial, companyInitials, filterByInitial,
  tallyByExtractor, contactsToExportRows, pageWindow,
  tallyPhoneRevealsToday, budgetSeverity,
} from '../lib/outreachStats'

describe('pageWindow', () => {
  it('returns all pages when total fits within maxButtons', () => {
    expect(pageWindow(1, 5, 10)).toEqual([1, 2, 3, 4, 5])
    expect(pageWindow(3, 10, 10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('windows around the current page with ellipses and always shows first/last', () => {
    const w = pageWindow(10, 20, 10)
    expect(w[0]).toBe(1)
    expect(w[w.length - 1]).toBe(20)
    expect(w).toContain(10)
    expect(w).toContain('…')
  })

  it('never exceeds maxButtons + 2 ellipses and includes the current page', () => {
    for (const cur of [1, 2, 7, 15, 19, 20]) {
      const w = pageWindow(cur, 20, 10)
      expect(w).toContain(cur)
      expect(w.filter(x => x !== '…').length).toBeLessThanOrEqual(10)
      expect(w[0]).toBe(1)
      expect(w[w.length - 1]).toBe(20)
    }
  })

  it('no ellipsis at the start when current is near page 1', () => {
    const w = pageWindow(2, 20, 10)
    expect(w.slice(0, 3)).toEqual([1, 2, 3]) // contiguous from 1
  })
})

const contacts = [
  { id: '1', name: 'A', company: 'Goldman Sachs', email: 'a@x.com', phone: '1', enrichedBy: { email: 'nishtha_d28@iift.edu' } },
  { id: '2', name: 'B', company: 'Goldman Sachs', email: 'b@x.com', enrichedBy: { email: 'nishtha_d28@iift.edu' } },
  { id: '3', name: 'C', company: 'McKinsey', email: 'c@x.com', enrichedBy: { email: 'vibhav_ba28@iift.edu' } },
  { id: '4', name: 'D', company: '', email: 'd@x.com', enrichedBy: { email: 'vibhav_ba28@iift.edu' } },
]

describe('groupByCompany', () => {
  it('groups contacts by company, sorted by count desc', () => {
    const g = groupByCompany(contacts)
    expect(g[0]).toMatchObject({ company: 'Goldman Sachs', count: 2 })
    expect(g.map(x => x.company)).toEqual(['Goldman Sachs', 'McKinsey', 'Unknown company'])
  })

  it('labels empty company as "Unknown company"', () => {
    const g = groupByCompany(contacts)
    const unknown = g.find(x => x.company === 'Unknown company')
    expect(unknown.count).toBe(1)
    expect(unknown.contacts[0].id).toBe('4')
  })

  it('keeps the contacts under each group', () => {
    const g = groupByCompany(contacts)
    const gs = g.find(x => x.company === 'Goldman Sachs')
    expect(gs.contacts.map(c => c.id).sort()).toEqual(['1', '2'])
  })

  it('handles empty input', () => {
    expect(groupByCompany([])).toEqual([])
  })
})

describe('tallyByExtractor', () => {
  it('counts contacts per extractor, sorted by count desc', () => {
    const t = tallyByExtractor(contacts)
    expect(t).toEqual([
      { email: 'nishtha_d28@iift.edu', label: 'nishtha_d28', count: 2 },
      { email: 'vibhav_ba28@iift.edu', label: 'vibhav_ba28', count: 2 },
    ])
  })

  it('buckets missing extractor as "unknown"', () => {
    const t = tallyByExtractor([{ id: 'x' }, { id: 'y', enrichedBy: {} }])
    expect(t).toEqual([{ email: 'unknown', label: 'unknown', count: 2 }])
  })
})

describe('contactsToExportRows', () => {
  it('flattens contacts into labelled export rows', () => {
    const rows = contactsToExportRows([contacts[0]])
    expect(rows[0]).toMatchObject({
      'Name': 'A', 'Company': 'Goldman Sachs', 'Email': 'a@x.com', 'Phone': '1',
      'Extracted By': 'nishtha_d28@iift.edu',
    })
    // every documented column key is present even when empty
    expect(Object.keys(rows[0])).toEqual([
      'Name', 'Title', 'Company', 'Email', 'Phone', 'Phone Status', 'Location',
      'LinkedIn', 'Match Confidence', 'Extracted By', 'Extracted At',
    ])
  })

  it('formats a Firestore-style timestamp for Extracted At', () => {
    const rows = contactsToExportRows([{ enrichedAt: { seconds: 1760000000 } }])
    expect(rows[0]['Extracted At']).toMatch(/\d{2}\/\d{2}\/\d{4}/)
  })

  it('leaves Extracted At empty when absent', () => {
    const rows = contactsToExportRows([{ name: 'X' }])
    expect(rows[0]['Extracted At']).toBe('')
  })
})

describe('tallyPhoneRevealsToday', () => {
  const roles = [
    { uid: 'u1', displayName: 'Ranishka', email: 'ranishka_d27@iift.edu' },
    { uid: 'u2', email: 'jatin_d27@iift.edu' },
    { uid: 'u3', displayName: 'Arnav', email: 'arnav_d27@iift.edu' },
  ]

  it('returns an empty result for no reveals today', () => {
    const zeroed = { rows: [], totalReveals: 0, peopleCount: 0, atCapCount: 0, nearCapCount: 0 }
    expect(tallyPhoneRevealsToday(undefined, roles)).toEqual(zeroed)
    expect(tallyPhoneRevealsToday(null, roles)).toEqual(zeroed)
    expect(tallyPhoneRevealsToday({}, roles)).toEqual(zeroed)
  })

  it('maps a single uid to its display name and count', () => {
    const t = tallyPhoneRevealsToday({ u1: 7 }, roles)
    // displayName wins over email when both are on the role doc
    expect(t.rows).toEqual([{ uid: 'u1', name: 'Ranishka', count: 7, atCap: false, nearCap: false }])
    expect(t.totalReveals).toBe(7)
    expect(t.peopleCount).toBe(1)
    // and the email is the fallback when there is no displayName
    expect(tallyPhoneRevealsToday({ u2: 3 }, roles).rows[0].name).toBe('jatin_d27@iift.edu')
  })

  it('flags a user at the per-person cap', () => {
    const at = tallyPhoneRevealsToday({ u1: 25 }, roles, { perUserCap: 25 }).rows[0]
    expect(at).toMatchObject({ count: 25, atCap: true, nearCap: false })
    const over = tallyPhoneRevealsToday({ u1: 26 }, roles, { perUserCap: 25 }).rows[0]
    expect(over).toMatchObject({ count: 26, atCap: true, nearCap: false })
    expect(tallyPhoneRevealsToday({ u1: 25, u2: 26 }, roles, { perUserCap: 25 }).atCapCount).toBe(2)
  })

  it('flags a user near the cap but not at it', () => {
    const near = tallyPhoneRevealsToday({ u1: 20 }, roles, { perUserCap: 25, nearCapAt: 20 }).rows[0]
    expect(near).toMatchObject({ count: 20, atCap: false, nearCap: true })
    const below = tallyPhoneRevealsToday({ u1: 19 }, roles, { perUserCap: 25, nearCapAt: 20 }).rows[0]
    expect(below).toMatchObject({ count: 19, atCap: false, nearCap: false })
    expect(tallyPhoneRevealsToday({ u1: 20 }, roles, { perUserCap: 25, nearCapAt: 20 }).nearCapCount).toBe(1)
  })

  it('sorts by count descending, then by name', () => {
    const t = tallyPhoneRevealsToday({ u1: 4, u2: 9, u3: 4 }, roles)
    expect(t.rows.map(r => r.name)).toEqual(['jatin_d27@iift.edu', 'Arnav', 'Ranishka'])
  })

  it('falls back to the uid when no role doc matches', () => {
    expect(tallyPhoneRevealsToday({ ghostUid: 2 }, roles).rows[0].name).toBe('ghostUid')
    expect(tallyPhoneRevealsToday({ u1: 2 }, []).rows[0].name).toBe('u1')
    expect(tallyPhoneRevealsToday({ u1: 2 }, undefined).rows[0].name).toBe('u1')
  })

  it('ignores uids whose count is zero or negative', () => {
    // The server adds granted slots up front and decrements the unused ones,
    // so a uid can land on 0 (production carries literal {"<uid>": 0}).
    // Someone with nothing outstanding is not "pending".
    const t = tallyPhoneRevealsToday({ u1: 0, u2: -3, u3: 5 }, roles)
    expect(t.rows.map(r => r.uid)).toEqual(['u3'])
    expect(t.peopleCount).toBe(1)
    expect(t.totalReveals).toBe(5)
  })

  it('counts people and totals consistently with the rows it returns', () => {
    const t = tallyPhoneRevealsToday({ u1: 25, u2: 21, u3: 0, ghost: 4 }, roles, { perUserCap: 25, nearCapAt: 20 })
    expect(t.peopleCount).toBe(t.rows.length)
    expect(t.totalReveals).toBe(t.rows.reduce((s, r) => s + r.count, 0))
    expect(t.atCapCount).toBe(t.rows.filter(r => r.atCap).length)
    expect(t.nearCapCount).toBe(t.rows.filter(r => r.nearCap).length)
    expect(t.peopleCount).toBe(3)
    expect(t.totalReveals).toBe(50)
  })
})

describe('budgetSeverity', () => {
  it('treats exactly 20% remaining as ok, just under as warn', () => {
    expect(budgetSeverity(100, 500)).toBe('ok')
    expect(budgetSeverity(99, 500)).toBe('warn')
  })

  it('treats exactly 5% remaining as warn, just under as critical', () => {
    expect(budgetSeverity(25, 500)).toBe('warn')
    expect(budgetSeverity(24, 500)).toBe('critical')
  })

  it('is critical when nothing is left', () => {
    expect(budgetSeverity(0, 500)).toBe('critical')
  })

  it('is ok when the whole budget is left', () => {
    expect(budgetSeverity(500, 500)).toBe('ok')
  })

  it('does not divide by zero when there is no budget', () => {
    expect(budgetSeverity(0, 0)).toBe('ok')
    expect(budgetSeverity(10, 0)).toBe('ok')
  })
})

// ── By-company sort + A-Z strip ──────────────────────────────────────────────
// 3,422 companies sorted by contact count can be searched but not browsed:
// there was no way to answer "do we know anyone at Tata" without scrolling the
// whole list. These back the sort toggle and the letter strip.
describe('groupByCompany — sort', () => {
  const contacts = [
    { company: 'Zomato' }, { company: 'Zomato' }, { company: 'Zomato' },
    { company: 'Accenture' }, { company: 'Accenture' },
    { company: 'tata motors' },
  ]

  it('defaults to count order, which is the original behaviour', () => {
    const g = groupByCompany(contacts)
    expect(g.map(x => x.company)).toEqual(['Zomato', 'Accenture', 'tata motors'])
  })

  it('sorts A-Z case-insensitively when asked', () => {
    const g = groupByCompany(contacts, { sort: 'name' })
    expect(g.map(x => x.company)).toEqual(['Accenture', 'tata motors', 'Zomato'])
  })

  it('keeps the same groups and counts whichever sort is used', () => {
    const a = groupByCompany(contacts)
    const b = groupByCompany(contacts, { sort: 'name' })
    expect(b.length).toBe(a.length)
    const byName = (g) => Object.fromEntries(g.map(x => [x.company, x.count]))
    expect(byName(b)).toEqual(byName(a))
  })
})

describe('companyInitial', () => {
  it('uses the first letter, uppercased', () => {
    expect(companyInitial('Accenture')).toBe('A')
    expect(companyInitial('zomato')).toBe('Z')
  })

  it('skips leading punctuation so "(Tata)" files under T', () => {
    expect(companyInitial('(Tata)')).toBe('T')
    expect(companyInitial('  "Infosys"')).toBe('I')
    expect(companyInitial('.NET Solutions')).toBe('N')
  })

  it('buckets digits and non-Latin names under # so they stay reachable', () => {
    expect(companyInitial('3M')).toBe('#')
    expect(companyInitial('24/7 Ai')).toBe('#')
    expect(companyInitial('日立')).toBe('#')
    expect(companyInitial('Unknown company')).toBe('U')
  })

  it('never throws on empty or nullish input', () => {
    expect(companyInitial('')).toBe('#')
    expect(companyInitial(null)).toBe('#')
    expect(companyInitial(undefined)).toBe('#')
  })
})

describe('companyInitials', () => {
  const groups = [
    { company: 'Accenture' }, { company: 'Amazon' }, { company: 'Zomato' }, { company: '3M' },
  ]

  it('offers only letters that have companies', () => {
    expect(companyInitials(groups).map(i => i.initial)).toEqual(['A', 'Z', '#'])
  })

  it('counts companies per letter', () => {
    expect(companyInitials(groups).find(i => i.initial === 'A').count).toBe(2)
  })

  it('always sorts # last, after the letters', () => {
    const out = companyInitials(groups)
    expect(out[out.length - 1].initial).toBe('#')
  })

  it('returns nothing for an empty or missing list', () => {
    expect(companyInitials([])).toEqual([])
    expect(companyInitials(undefined)).toEqual([])
  })
})

describe('filterByInitial', () => {
  const groups = [{ company: 'Accenture' }, { company: 'Amazon' }, { company: 'Zomato' }]

  it('narrows to one letter', () => {
    expect(filterByInitial(groups, 'A').map(g => g.company)).toEqual(['Accenture', 'Amazon'])
  })

  it('treats a null initial as "all", so clearing the filter restores the list', () => {
    expect(filterByInitial(groups, null)).toHaveLength(3)
    expect(filterByInitial(groups, '')).toHaveLength(3)
  })

  it('returns an empty list for a letter with no companies, never everything', () => {
    expect(filterByInitial(groups, 'Q')).toEqual([])
  })
})
