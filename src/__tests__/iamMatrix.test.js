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

// ── Titles: membership + office ──────────────────────────────────────────────
import { TITLES, ALL_TITLES, TITLE_LABELS, effectiveRole, displayRole } from '../lib/iam.js'

describe('a title is an office held by a committee member', () => {
  it('gives a titled committee member exactly the officer scope set', () => {
    for (const title of ALL_TITLES) {
      expect([...scopesFor({ role: CM, title })].sort())
        .toEqual([...scopesFor({ role: title })].sort())
    }
  })

  it('is a strict superset of a plain committee member', () => {
    const plain = scopesFor({ role: CM })
    const titled = scopesFor({ role: CM, title: TITLES.CONVENER })
    for (const s of plain) expect(titled).toContain(s)
    expect(titled.length).toBeGreaterThan(plain.length)
  })

  it('never grants student deletion or financial figures', () => {
    for (const title of ALL_TITLES) {
      expect(hasScope({ role: CM, title }, 'students.delete')).toBe(false)
      expect(hasScope({ role: CM, title }, 'financials.read')).toBe(false)
    }
  })

  it('ignores a title on a role that cannot hold one', () => {
    // A TPO is outside the committee: a stray title must not promote them.
    expect(scopesFor({ role: TP, title: TITLES.CONVENER }))
      .toEqual(scopesFor({ role: TP }))
    expect(effectiveRole({ role: TP, title: TITLES.CONVENER })).toBe(TP)
  })

  it('ignores an unknown title', () => {
    expect(scopesFor({ role: CM, title: 'president' })).toEqual(scopesFor({ role: CM }))
  })

  it('still returns nothing for a suspended titled member', () => {
    expect(scopesFor({ role: CM, title: TITLES.CONVENER, active: false })).toEqual([])
  })

  it('describes a person by their office when they hold one', () => {
    expect(displayRole({ role: CM, title: TITLES.TREASURER })).toBe('Treasurer')
    expect(displayRole({ role: CM })).toBe('Committee Member')
    expect(displayRole({ role: TP })).toBe('TPO')
  })

  it('labels every title', () => {
    for (const t of ALL_TITLES) expect(TITLE_LABELS[t]).toBeTruthy()
  })

  it('keeps the legacy officer roles working unchanged', () => {
    // 34 live role docs still store convener/treasurer/assistant as the role.
    for (const legacy of [CV, TR, AC]) {
      expect(scopesFor({ role: legacy }).length).toBe(21)
    }
  })
})

// ── The Team Access grid must not silently omit anything ─────────────────────
// Alum Base shipped with six grantable actions that were never added to
// CONFIGURABLE_ACTIONS, so they existed in the scope engine but could not be
// granted or revoked from the UI. Nothing caught it. These do.
import {
  CONFIGURABLE_ACTIONS, CONFIGURABLE_PAGES, ACTION_LABELS, PAGE_LABELS,
} from '../lib/permissions.js'

describe('every grantable thing is reachable from Team Access', () => {
  // Whole-corpus operations stay admin-only and are deliberately not grantable.
  const NOT_GRANTABLE = new Set([
    'importAlum', 'exportAlum',   // moving the entire alumni base
    'manageRoles', 'manageCohorts', 'approveChange', 'writeTpoOutreach',
    'viewFullRoster',
  ])

  it('exposes every action that is meant to be grantable', () => {
    const missing = Object.keys(ACTION_SCOPE)
      .filter((a) => !NOT_GRANTABLE.has(a))
      .filter((a) => !CONFIGURABLE_ACTIONS.includes(a))
    expect(missing, `not reachable from the grid: ${missing.join(', ')}`).toEqual([])
  })

  it('labels every action it offers, so no raw key reaches the screen', () => {
    for (const a of CONFIGURABLE_ACTIONS) {
      expect(ACTION_LABELS[a], `no label for action "${a}"`).toBeTruthy()
    }
  })

  it('labels every page it offers', () => {
    for (const p of CONFIGURABLE_PAGES) {
      expect(PAGE_LABELS[p], `no label for page "${p}"`).toBeTruthy()
    }
  })

  it('offers nothing the scope engine does not know about', () => {
    for (const a of CONFIGURABLE_ACTIONS) {
      expect(ACTION_SCOPE[a], `"${a}" is in the grid but has no scope`).toBeTruthy()
    }
  })

  it('keeps whole-corpus alum operations OUT of the grid', () => {
    expect(CONFIGURABLE_ACTIONS).not.toContain('importAlum')
    expect(CONFIGURABLE_ACTIONS).not.toContain('exportAlum')
  })
})
