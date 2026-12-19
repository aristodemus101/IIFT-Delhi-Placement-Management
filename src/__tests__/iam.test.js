/**
 * IAM model tests — docs/IAM.md §2.
 *
 * Three jobs:
 *  1. pin the role → scope matrix against a LITERAL table, so refactoring how
 *     the matrix is composed cannot silently change who can do what;
 *  2. assert structural invariants (officers ⊇ committee, delete ⇒ write, …);
 *  3. assert PARITY with the existing permissions.js, so the rebuild provably
 *     preserves today's behaviour for every existing role before anything is
 *     removed (docs/IAM.md §5, R1).
 */
import { describe, it, expect } from 'vitest'
import {
  ROLES, ALL_ROLES, PC_ROLES, PC_OFFICER_ROLES, ROLE_LABELS,
  SCOPES, ALL_SCOPES, ROLE_SCOPES, scopesForRole, scopesFor, hasScope,
  requiresGroup, isOfficer,
  groupIdFor, groupLabelFor, isValidGroupId, tenureEndFor, isExpired,
  needsDeactivation,
} from '../lib/iam.js'
import {
  PAGE_ACCESS, ACTION_ACCESS, FIELD_DEFAULTS,
  ROLES as LEGACY_ROLES, ROLE_LABELS as LEGACY_LABELS, OUTREACH_DATA_READERS,
} from '../lib/permissions.js'

// The normative matrix, written out independently of how iam.js composes it.
const EXPECTED = {
  committee: [
    'students.read', 'placements.propose', 'analytics.read', 'export.read',
    'intel.read', 'intel.write', 'outreach.read', 'outreach.write', 'outreach.enrich',
    'alum.read', 'alum.assign', 'alum.contacts', 'alum.calls', 'alum.comment', 'alum.dnc',
  ],
  convener: [
    'students.read', 'placements.propose', 'analytics.read', 'export.read',
    'intel.read', 'intel.write', 'outreach.read', 'outreach.write', 'outreach.enrich',
    'alum.read', 'alum.assign', 'alum.contacts', 'alum.calls', 'alum.comment', 'alum.dnc',
    'students.write', 'placements.approve', 'intel.upload', 'intel.delete',
    'alum.write', 'iam.read',
  ],
  // Outside the PC: read the directory, never the contact details.
  tpo: ['intel.read', 'outreach.read', 'tpo.write', 'alum.read'],
  faculty_coordinator: [
    'analytics.read', 'intel.read', 'outreach.read', 'tpo.viewAll', 'alum.read', 'iam.read',
  ],
}
EXPECTED.treasurer = EXPECTED.convener
EXPECTED.assistant_convener = EXPECTED.convener
// Admin: everything except iam.write (managing people is the master flag).
EXPECTED.admin = ALL_SCOPES.filter((s) => s !== 'iam.write')

describe('roles', () => {
  it('has exactly the seven documented roles', () => {
    expect([...ALL_ROLES].sort()).toEqual([
      'admin', 'assistant_convener', 'committee', 'convener',
      'faculty_coordinator', 'tpo', 'treasurer',
    ])
  })

  it('keeps every legacy role — none were renamed or dropped', () => {
    for (const r of LEGACY_ROLES) expect(ALL_ROLES).toContain(r)
  })

  it('adds exactly the three new officer roles', () => {
    const added = ALL_ROLES.filter((r) => !LEGACY_ROLES.includes(r))
    expect([...added].sort()).toEqual(['assistant_convener', 'convener', 'treasurer'])
  })

  it('labels every role, reusing the legacy wording where it existed', () => {
    for (const r of ALL_ROLES) expect(ROLE_LABELS[r]).toBeTruthy()
    for (const r of LEGACY_ROLES) expect(ROLE_LABELS[r]).toBe(LEGACY_LABELS[r])
  })

  it('treats only PC roles as needing a committee group', () => {
    expect(PC_ROLES.every(requiresGroup)).toBe(true)
    for (const r of [ROLES.ADMIN, ROLES.TPO, ROLES.FACULTY_COORDINATOR]) {
      expect(requiresGroup(r)).toBe(false)
    }
  })

  it('identifies the three offices, excluding plain committee', () => {
    expect([...PC_OFFICER_ROLES].sort())
      .toEqual(['assistant_convener', 'convener', 'treasurer'])
    expect(isOfficer(ROLES.COMMITTEE)).toBe(false)
    expect(isOfficer(ROLES.ADMIN)).toBe(false)
  })
})

describe('role → scope matrix matches docs/IAM.md §2.3', () => {
  it.each(ALL_ROLES)('%s holds exactly the documented scopes', (role) => {
    expect([...scopesForRole(role)].sort()).toEqual([...EXPECTED[role]].sort())
  })

  it('grants nothing outside the scope vocabulary', () => {
    for (const role of ALL_ROLES) {
      for (const s of scopesForRole(role)) expect(ALL_SCOPES).toContain(s)
    }
  })

  it('returns a copy so a caller cannot mutate the matrix', () => {
    scopesForRole(ROLES.COMMITTEE).push('students.delete')
    expect(scopesForRole(ROLES.COMMITTEE)).not.toContain('students.delete')
  })

  it('returns nothing for an unknown or prototype-shaped role', () => {
    for (const r of ['superadmin', 'Admin', '', null, undefined, 'constructor', 'toString']) {
      expect(scopesForRole(r)).toEqual([])
    }
  })

  it('covers every role and nothing more', () => {
    expect(Object.keys(ROLE_SCOPES).sort()).toEqual([...ALL_ROLES].sort())
  })
})

describe('structural invariants', () => {
  it.each(PC_OFFICER_ROLES)('%s is a strict superset of committee', (role) => {
    const officer = scopesForRole(role)
    for (const s of scopesForRole(ROLES.COMMITTEE)) expect(officer).toContain(s)
    expect(officer.length).toBeGreaterThan(scopesForRole(ROLES.COMMITTEE).length)
  })

  it('gives the three offices identical scopes', () => {
    const conv = [...scopesForRole(ROLES.CONVENER)].sort()
    expect([...scopesForRole(ROLES.TREASURER)].sort()).toEqual(conv)
    expect([...scopesForRole(ROLES.ASSISTANT_CONVENER)].sort()).toEqual(conv)
  })

  it('never grants delete without write', () => {
    const pairs = [
      ['students.delete', 'students.write'],
      ['intel.delete', 'intel.write'],
    ]
    for (const role of ALL_ROLES) {
      const s = scopesForRole(role)
      for (const [del, write] of pairs) {
        if (s.includes(del)) expect(s).toContain(write)
      }
    }
  })

  it('never grants write without read', () => {
    const pairs = [
      ['students.write', 'students.read'],
      ['intel.write', 'intel.read'],
      ['outreach.write', 'outreach.read'],
    ]
    for (const role of ALL_ROLES) {
      const s = scopesForRole(role)
      for (const [write, read] of pairs) {
        if (s.includes(write)) expect(s).toContain(read)
      }
    }
  })

  it('never grants approve without propose', () => {
    for (const role of ALL_ROLES) {
      const s = scopesForRole(role)
      if (s.includes(SCOPES.PLACEMENTS_APPROVE)) expect(s).toContain(SCOPES.PLACEMENTS_PROPOSE)
    }
  })

  // Financial data (CTC / stipend) stays admin-only, matching FIELD_DEFAULTS.
  it('keeps financials admin-only — officers do not inherit it', () => {
    const holders = ALL_ROLES.filter((r) => scopesForRole(r).includes(SCOPES.FINANCIALS_READ))
    expect(holders).toEqual([ROLES.ADMIN])
  })

  it('keeps student deletion admin-only', () => {
    const holders = ALL_ROLES.filter((r) => scopesForRole(r).includes(SCOPES.STUDENTS_DELETE))
    expect(holders).toEqual([ROLES.ADMIN])
  })

  it('gives no role iam.write — that is the master admin flag', () => {
    for (const role of ALL_ROLES) {
      expect(scopesForRole(role)).not.toContain(SCOPES.IAM_WRITE)
    }
  })

  it('gives TPO no access to student data', () => {
    const s = scopesForRole(ROLES.TPO)
    expect(s).not.toContain(SCOPES.STUDENTS_READ)
    expect(s).not.toContain(SCOPES.PLACEMENTS_PROPOSE)
    expect(s).not.toContain(SCOPES.FINANCIALS_READ)
  })

  it('makes faculty read-only', () => {
    const s = scopesForRole(ROLES.FACULTY_COORDINATOR)
    for (const w of [SCOPES.STUDENTS_WRITE, SCOPES.INTEL_WRITE, SCOPES.OUTREACH_WRITE,
      SCOPES.TPO_WRITE, SCOPES.PLACEMENTS_APPROVE]) {
      expect(s).not.toContain(w)
    }
  })
})

describe('scopesFor — the isMasterAdmin flag', () => {
  it('adds iam.read + iam.write on top of any role', () => {
    for (const role of ALL_ROLES) {
      const s = scopesFor({ role, isMasterAdmin: true })
      expect(s).toContain(SCOPES.IAM_WRITE)
      expect(s).toContain(SCOPES.IAM_READ)
      // and keeps everything the role already had
      for (const base of scopesForRole(role)) expect(s).toContain(base)
    }
  })

  it('grants nothing extra without the flag', () => {
    expect(scopesFor({ role: ROLES.COMMITTEE })).not.toContain(SCOPES.IAM_WRITE)
    expect(scopesFor({ role: ROLES.ADMIN })).not.toContain(SCOPES.IAM_WRITE)
  })

  it('returns no scopes at all for a deactivated principal', () => {
    expect(scopesFor({ role: ROLES.ADMIN, isMasterAdmin: true, active: false })).toEqual([])
  })

  it('does not treat a missing active field as deactivated', () => {
    expect(scopesFor({ role: ROLES.COMMITTEE }).length).toBeGreaterThan(0)
  })

  it('deduplicates when a role already implies iam.read', () => {
    const s = scopesFor({ role: ROLES.CONVENER, isMasterAdmin: true })
    expect(s.filter((x) => x === SCOPES.IAM_READ)).toHaveLength(1)
  })

  it('handles junk input without throwing', () => {
    expect(scopesFor()).toEqual([])
    expect(scopesFor({})).toEqual([])
    expect(hasScope(null, SCOPES.STUDENTS_READ)).toBe(false)
  })
})

/**
 * PARITY — the rebuild must preserve today's behaviour.
 *
 * These derive what the CURRENT system allows from PAGE_ACCESS / ACTION_ACCESS
 * / FIELD_DEFAULTS and assert the new scope model agrees for every role that
 * already exists. A mismatch here means the rebuild changed someone's access
 * without that being a reviewed decision.
 */
describe('parity with the existing permissions.js', () => {
  // Action → the scope that now governs it.
  const ACTION_SCOPE = {
    proposePlace: SCOPES.PLACEMENTS_PROPOSE,
    proposeUnplace: SCOPES.PLACEMENTS_PROPOSE,
    proposeDelete: SCOPES.PLACEMENTS_PROPOSE,
    approveChange: SCOPES.PLACEMENTS_APPROVE,
    exportData: SCOPES.EXPORT_READ,
    writeTpoOutreach: SCOPES.TPO_WRITE,
    viewAllTpoData: SCOPES.TPO_VIEW_ALL,
    writeIntel: SCOPES.INTEL_WRITE,
    uploadIntel: SCOPES.INTEL_UPLOAD,
    deleteIntel: SCOPES.INTEL_DELETE,
    enrichContacts: SCOPES.OUTREACH_ENRICH,
  }

  // Only the roles that existed before this rebuild can be compared.
  const LEGACY_ONLY = LEGACY_ROLES

  it.each(Object.entries(ACTION_SCOPE))(
    'action %s matches ACTION_ACCESS for every legacy role', (action, scope) => {
      for (const role of LEGACY_ONLY) {
        const legacy = role === 'admin' || (ACTION_ACCESS[action] || []).includes(role)
        expect({ action, role, allowed: hasScope({ role }, scope) })
          .toEqual({ action, role, allowed: legacy })
      }
    })

  it('matches FIELD_DEFAULTS for the sensitive financial fields', () => {
    for (const role of LEGACY_ONLY) {
      const legacyCtc = role === 'admin' || (FIELD_DEFAULTS.ctc || []).includes(role)
      expect(hasScope({ role }, SCOPES.FINANCIALS_READ)).toBe(legacyCtc)
    }
  })

  // Page access is derived from scopes in phase 1; this pins the mapping now.
  //
  // `outreach` is deliberately absent. The existing system is inconsistent
  // there, and the inconsistency is intentional on its side: firestore.rules
  // lets hasAnyRole() (TPO and faculty included) READ outreachContacts, so the
  // Team Access grid can grant the page without the reads erroring — while
  // PAGE_ACCESS.outreach is ['admin','committee'], i.e. off by default but
  // listed in CONFIGURABLE_PAGES. Data access and page access are therefore
  // two different questions for that one page: outreach.read models the DATA
  // (matching the rules), and whether the TAB is shown stays a page-access
  // decision the master admin controls. Asserted explicitly below.
  const PAGE_SCOPE = {
    roster: SCOPES.STUDENTS_READ,
    placed: SCOPES.STUDENTS_READ,
    analytics: SCOPES.ANALYTICS_READ,
    intel: SCOPES.INTEL_READ,
  }

  it.each(Object.entries(PAGE_SCOPE))(
    'page %s matches PAGE_ACCESS for every legacy role', (page, scope) => {
      for (const role of LEGACY_ONLY) {
        const legacy = role === 'admin' || (PAGE_ACCESS[page] || []).includes(role)
        expect({ page, role, allowed: hasScope({ role }, scope) })
          .toEqual({ page, role, allowed: legacy })
      }
    })

  it('models outreach DATA access as the rules do, not as PAGE_ACCESS does', () => {
    // firestore.rules: outreachContacts read == hasAnyRole(). permissions.js
    // now states that as data (OUTREACH_DATA_READERS) instead of only in a
    // comment, and the scope model must agree with it.
    expect([...OUTREACH_DATA_READERS].sort()).toEqual([...LEGACY_ONLY].sort())
    for (const role of OUTREACH_DATA_READERS) {
      expect(hasScope({ role }, SCOPES.OUTREACH_READ)).toBe(true)
    }
    // ...while writing stays admin + committee (hasRole()), so TPO/faculty
    // can see the contact list but never edit it.
    expect(hasScope({ role: ROLES.TPO }, SCOPES.OUTREACH_WRITE)).toBe(false)
    expect(hasScope({ role: ROLES.FACULTY_COORDINATOR }, SCOPES.OUTREACH_WRITE)).toBe(false)
    expect(hasScope({ role: ROLES.COMMITTEE }, SCOPES.OUTREACH_WRITE)).toBe(true)
    // Spending credits is separate again and never granted to TPO/faculty.
    expect(hasScope({ role: ROLES.TPO }, SCOPES.OUTREACH_ENRICH)).toBe(false)
  })

  // The two deliberate changes, asserted so they are visible as decisions
  // rather than discovered as regressions (docs/IAM.md §2.3).
  it('DELIBERATE CHANGE: officers can approve placements; committee cannot', () => {
    expect(hasScope({ role: ROLES.CONVENER }, SCOPES.PLACEMENTS_APPROVE)).toBe(true)
    expect(hasScope({ role: ROLES.COMMITTEE }, SCOPES.PLACEMENTS_APPROVE)).toBe(false)
    // Previously approveChange was admin-only.
    expect(ACTION_ACCESS.approveChange).toEqual(['admin'])
  })

  it('DELIBERATE CHANGE: officers manage intel; committee only writes it', () => {
    expect(hasScope({ role: ROLES.CONVENER }, SCOPES.INTEL_DELETE)).toBe(true)
    expect(hasScope({ role: ROLES.COMMITTEE }, SCOPES.INTEL_DELETE)).toBe(false)
  })
})

describe('PC groups', () => {
  it('builds ids and labels from the brief', () => {
    expect(groupIdFor(2025, 2027)).toBe('PC2527')
    expect(groupIdFor(2026, 2028)).toBe('PC2628')
    expect(groupLabelFor(2026, 2028)).toBe('PC 2026-2028')
  })

  it('validates id shape', () => {
    expect(isValidGroupId('PC2628')).toBe(true)
    for (const bad of ['pc2628', 'PC262', 'PC26281', '', null, 'PCxxxx']) {
      expect(isValidGroupId(bad)).toBe(false)
    }
  })

  it('ends tenure at the close of June in the ending year, in UTC', () => {
    expect(tenureEndFor(2028).toISOString()).toBe('2028-06-30T23:59:59.999Z')
  })

  it('is not expired until June of the end year has passed', () => {
    const g = { tenureEnd: tenureEndFor(2028), active: true }
    expect(isExpired(g, new Date('2028-06-30T12:00:00Z'))).toBe(false)
    expect(isExpired(g, new Date('2028-07-01T00:00:00Z'))).toBe(true)
  })

  it('accepts a Firestore Timestamp-like value', () => {
    const g = { tenureEnd: { toDate: () => new Date('2028-06-30T23:59:59Z') } }
    expect(isExpired(g, new Date('2028-08-01Z'))).toBe(true)
  })

  it('handles a missing group or tenureEnd without throwing', () => {
    expect(isExpired(null)).toBe(false)
    expect(isExpired({})).toBe(false)
    expect(needsDeactivation(null)).toBe(false)
  })

  // Tenure is NOT enforced server-side (docs/IAM.md §5, R3) — this flag is the
  // only thing that surfaces a forgotten handover.
  it('flags a lapsed cohort that is still active', () => {
    const after = new Date('2028-07-02Z')
    expect(needsDeactivation({ tenureEnd: tenureEndFor(2028), active: true }, after)).toBe(true)
    expect(needsDeactivation({ tenureEnd: tenureEndFor(2028), active: false }, after)).toBe(false)
    expect(needsDeactivation({ tenureEnd: tenureEndFor(2029), active: true }, after)).toBe(false)
  })
})
