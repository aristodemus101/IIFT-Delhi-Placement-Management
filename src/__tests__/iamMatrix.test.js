/**
 * The complete access matrix, asserted explicitly.
 *
 * iam.test.js pins the role -> scope lists and iamParity.test.js proves the
 * engine agrees with the legacy tables. Neither answers the question a person
 * actually asks: "what can a TPO see?" This file does, for every role against
 * every page, every action and every field, as one readable table — so a
 * change that widens somebody's access has to be written down here to pass.
 */
import { describe, it, expect } from 'vitest'
import { hasScope, ROLES, ALL_ROLES, scopesFor, ROLE_LABELS } from '../lib/iam.js'
import { ACTION_SCOPE, PAGE_SCOPE, FIELD_SCOPE } from '../lib/iamMap.js'
import { CONFIGURABLE_PAGES } from '../lib/permissions.js'

const A = ROLES.ADMIN
const CV = ROLES.CONVENER
const TR = ROLES.TREASURER
const AC = ROLES.ASSISTANT_CONVENER
const CM = ROLES.COMMITTEE
const TP = ROLES.TPO
const FC = ROLES.FACULTY_COORDINATOR

const can = (role, scope) => hasScope({ role }, scope)

/**
 * PAGES. '+' = may open, '-' = may not.
 * Columns: admin, convener, treasurer, assistant, committee, tpo, faculty
 */
const PAGES = {
  //            A    CV   TR   AC   CM   TP   FC
  dashboard:  ['+', '+', '+', '+', '+', '-', '-'],
  roster:     ['+', '+', '+', '+', '+', '-', '-'],
  placed:     ['+', '+', '+', '+', '+', '-', '-'],
  activity:   ['+', '+', '+', '+', '+', '-', '-'],
  analytics:  ['+', '+', '+', '+', '+', '-', '+'],
  remapper:   ['+', '+', '+', '+', '+', '-', '-'],
  approvals:  ['+', '+', '+', '+', '-', '-', '-'],
  admin:      ['+', '-', '-', '-', '-', '-', '-'],
  intel:      ['+', '+', '+', '+', '+', '+', '+'],
  alumbase:   ['+', '+', '+', '+', '+', '+', '+'],
  // tpo and outreach carry no scope gate of their own (PAGE_SCOPE null):
  // access is decided by PAGE_ACCESS + the Team Access grid, so every role
  // passes the scope check here. Pinned so a future gate is a deliberate edit.
  tpo:        ['+', '+', '+', '+', '+', '+', '+'],
  outreach:   ['+', '+', '+', '+', '+', '+', '+'],
}

/** ACTIONS. */
const ACTIONS = {
  //                   A    CV   TR   AC   CM   TP   FC
  proposePlace:      ['+', '+', '+', '+', '+', '-', '-'],
  proposeUnplace:    ['+', '+', '+', '+', '+', '-', '-'],
  proposeDelete:     ['+', '+', '+', '+', '+', '-', '-'],
  proposeImport:     ['+', '+', '+', '+', '-', '-', '-'],
  proposeClearAll:   ['+', '-', '-', '-', '-', '-', '-'],
  viewFullRoster:    ['+', '+', '+', '+', '+', '-', '-'],
  approveChange:     ['+', '+', '+', '+', '-', '-', '-'],
  manageRoles:       ['+', '-', '-', '-', '-', '-', '-'],
  manageCohorts:     ['+', '+', '+', '+', '-', '-', '-'],
  exportData:        ['+', '+', '+', '+', '+', '-', '-'],
  writeTpoOutreach:  ['+', '-', '-', '-', '-', '+', '-'],
  viewAllTpoData:    ['+', '-', '-', '-', '-', '-', '+'],
  writeIntel:        ['+', '+', '+', '+', '+', '-', '-'],
  uploadIntel:       ['+', '+', '+', '+', '-', '-', '-'],
  deleteIntel:       ['+', '+', '+', '+', '-', '-', '-'],
  enrichContacts:    ['+', '+', '+', '+', '+', '-', '-'],
  // Alum Base
  alumAssign:        ['+', '+', '+', '+', '+', '-', '-'],
  alumContacts:      ['+', '+', '+', '+', '+', '-', '-'],
  alumCalls:         ['+', '+', '+', '+', '+', '-', '-'],
  alumComment:       ['+', '+', '+', '+', '+', '-', '-'],
  alumDnc:           ['+', '+', '+', '+', '+', '-', '-'],
  writeAlum:         ['+', '+', '+', '+', '-', '-', '-'],
  importAlum:        ['+', '-', '-', '-', '-', '-', '-'],
  exportAlum:        ['+', '-', '-', '-', '-', '-', '-'],
}

/** FIELDS (financial figures). */
const FIELDS = {
  //       A    CV   TR   AC   CM   TP   FC
  ctc:   ['+', '-', '-', '-', '-', '-', '-'],
  stipend: ['+', '-', '-', '-', '-', '-', '-'],
}

const ORDER = [A, CV, TR, AC, CM, TP, FC]

const runTable = (label, table, scopeMap) => {
  describe(label, () => {
    for (const [key, row] of Object.entries(table)) {
      const scope = scopeMap[key]
      it.each(ORDER.map((r, i) => [key, r, row[i]]))(
        '%s / %s',
        (k, role, expected) => {
          // A null scope means the thing has no gate of its own.
          const allowed = scope == null ? true : can(role, scope)
          expect(allowed ? '+' : '-').toBe(expected)
        },
      )
    }
  })
}

runTable('PAGES — who may open what', PAGES, PAGE_SCOPE)
runTable('ACTIONS — who may do what', ACTIONS, ACTION_SCOPE)
runTable('FIELDS — who sees financial figures', FIELDS, FIELD_SCOPE)

describe('the matrix is complete', () => {
  it('covers every gated page', () => {
    for (const [page, scope] of Object.entries(PAGE_SCOPE)) {
      if (scope == null) continue
      expect(PAGES[page], `PAGE_SCOPE has "${page}" but the matrix does not`).toBeDefined()
    }
  })

  it('covers every action', () => {
    for (const action of Object.keys(ACTION_SCOPE)) {
      expect(ACTIONS[action], `ACTION_SCOPE has "${action}" but the matrix does not`).toBeDefined()
    }
  })

  it('covers every role in every row', () => {
    for (const [k, row] of Object.entries({ ...PAGES, ...ACTIONS, ...FIELDS })) {
      expect(row, `"${k}" must have one entry per role`).toHaveLength(ORDER.length)
      for (const v of row) expect(['+', '-']).toContain(v)
    }
  })
})

describe('invariants that must never silently change', () => {
  it('the three offices hold identical access', () => {
    const cv = [...scopesFor({ role: CV })].sort()
    expect([...scopesFor({ role: TR })].sort()).toEqual(cv)
    expect([...scopesFor({ role: AC })].sort()).toEqual(cv)
  })

  it('officers are a strict superset of committee', () => {
    const committee = scopesFor({ role: CM })
    const officer = scopesFor({ role: CV })
    for (const s of committee) expect(officer).toContain(s)
    expect(officer.length).toBeGreaterThan(committee.length)
  })

  it('only admin deletes students or sees financial figures', () => {
    for (const role of ALL_ROLES) {
      if (role === A) continue
      expect(can(role, 'students.delete')).toBe(false)
      expect(can(role, 'financials.read')).toBe(false)
    }
  })

  it('only admin imports or exports the whole alumni corpus', () => {
    for (const role of ALL_ROLES) {
      if (role === A) continue
      expect(can(role, 'alum.import')).toBe(false)
      expect(can(role, 'alum.export')).toBe(false)
    }
  })

  it('nobody outside the committee can see alumni contact details', () => {
    expect(can(TP, 'alum.contacts')).toBe(false)
    expect(can(FC, 'alum.contacts')).toBe(false)
    // ...while still being able to read the directory itself.
    expect(can(TP, 'alum.read')).toBe(true)
    expect(can(FC, 'alum.read')).toBe(true)
  })

  it('iam.write comes only from the master-admin flag, never a role', () => {
    for (const role of ALL_ROLES) expect(can(role, 'iam.write')).toBe(false)
    expect(hasScope({ role: CM, isMasterAdmin: true }, 'iam.write')).toBe(true)
  })

  it('a suspended account holds no scopes at all, whatever its role', () => {
    for (const role of ALL_ROLES) {
      expect(scopesFor({ role, active: false })).toEqual([])
    }
    // Even a suspended master admin.
    expect(scopesFor({ role: A, isMasterAdmin: true, active: false })).toEqual([])
  })

  it('every role has a human label', () => {
    for (const role of ALL_ROLES) {
      expect(ROLE_LABELS[role], `no label for ${role}`).toBeTruthy()
      expect(ROLE_LABELS[role]).not.toBe(role)
    }
  })

  it('faculty_coordinator is never renamed', () => {
    expect(ROLES.FACULTY_COORDINATOR).toBe('faculty_coordinator')
    expect(ALL_ROLES).toContain('faculty_coordinator')
  })

  it('every page an admin can toggle is one the matrix knows', () => {
    for (const page of CONFIGURABLE_PAGES) {
      expect(PAGES[page], `"${page}" is configurable but absent from the matrix`).toBeDefined()
    }
  })
})
