/**
 * Phase-1 parity gate (docs/IAM.md §4, §5 R1).
 *
 * The rebuild swaps the engine under usePermissions. On a live system with
 * real placement data, "the new engine agrees with the old one" has to be a
 * test, not a claim. This file computes the FULL cross-product — every legacy
 * role × every action, page and field — and fails on any divergence.
 *
 * A deliberate change (e.g. giving officers approval rights) must be made on
 * a NEW role, or asserted explicitly in iam.test.js. It must never move what
 * an existing role can do without showing up here.
 */
import { describe, it, expect } from 'vitest'
import { hasScope } from '../lib/iam.js'
import { ACTION_SCOPE, PAGE_SCOPE, FIELD_SCOPE } from '../lib/iamMap.js'
import {
  PAGE_ACCESS, ACTION_ACCESS, FIELD_DEFAULTS, ROLES as LEGACY_ROLES,
} from '../lib/permissions.js'

// How the CURRENT usePermissions decides, reproduced exactly:
//   admin short-circuits to true; otherwise the hardcoded table is consulted.
//   (Firestore config overrides are applied on top and are tested separately —
//   they are preserved unchanged by phase 1.)
const legacyCanDo = (role, action) =>
  role === 'admin' || (ACTION_ACCESS[action] || []).includes(role)

const legacyCanAccessPage = (role, page) =>
  role === 'admin' || (PAGE_ACCESS[page] || []).includes(role)

// fieldVisible: an unlisted field defaults to VISIBLE, which is easy to miss.
const legacyFieldVisible = (role, field) => {
  if (role === 'admin') return true
  const d = FIELD_DEFAULTS[field]
  return d === undefined ? true : d.includes(role)
}

describe('actions resolve identically for every pre-existing role', () => {
  const cases = Object.keys(ACTION_SCOPE).flatMap(
    (action) => LEGACY_ROLES.map((role) => [action, role]),
  )

  it.each(cases)('%s / %s', (action, role) => {
    expect({ action, role, allowed: hasScope({ role }, ACTION_SCOPE[action]) })
      .toEqual({ action, role, allowed: legacyCanDo(role, action) })
  })

  it('maps every action the legacy table knows about', () => {
    for (const action of Object.keys(ACTION_ACCESS)) {
      expect(ACTION_SCOPE[action]).toBeDefined()
    }
  })
})

describe('pages resolve identically for every pre-existing role', () => {
  const gated = Object.entries(PAGE_SCOPE).filter(([, s]) => s !== null).map(([p]) => p)
  const cases = gated.flatMap((page) => LEGACY_ROLES.map((role) => [page, role]))

  it.each(cases)('%s / %s', (page, role) => {
    expect({ page, role, allowed: hasScope({ role }, PAGE_SCOPE[page]) })
      .toEqual({ page, role, allowed: legacyCanAccessPage(role, page) })
  })

  it('maps every page the legacy table knows about', () => {
    for (const page of Object.keys(PAGE_ACCESS)) {
      expect(PAGE_SCOPE).toHaveProperty(page)
    }
  })

  // Pages left ungated must be ones the legacy table opens to every role, or
  // ones whose access is a Team Access grid decision (outreach).
  it('only leaves a page ungated when that is the documented intent', () => {
    const ungated = Object.entries(PAGE_SCOPE).filter(([, s]) => s === null).map(([p]) => p)
    expect([...ungated].sort()).toEqual(['about', 'outreach', 'tpo'])
  })
})

describe('fields resolve identically for every pre-existing role', () => {
  const cases = Object.keys(FIELD_SCOPE).flatMap(
    (field) => LEGACY_ROLES.map((role) => [field, role]),
  )

  it.each(cases)('%s / %s', (field, role) => {
    expect({ field, role, visible: hasScope({ role }, FIELD_SCOPE[field]) })
      .toEqual({ field, role, visible: legacyFieldVisible(role, field) })
  })

  it('maps every field the legacy defaults cover', () => {
    for (const field of Object.keys(FIELD_DEFAULTS)) {
      expect(FIELD_SCOPE[field]).toBeDefined()
    }
  })
})

/**
 * Regressions this gate actually caught while being written, kept as explicit
 * tests so they cannot come back:
 *   - manageRoles mapped to iam.write would have demoted plain admins;
 *   - remapper mapped to students.write would have removed it from committee;
 *   - the admin page mapped to iam.read would have handed it to faculty.
 */
describe('regressions this gate caught', () => {
  it('a plain admin can still manage roles', () => {
    expect(hasScope({ role: 'admin' }, ACTION_SCOPE.manageRoles)).toBe(true)
  })

  it('a committee member still gets the Remapper page', () => {
    expect(hasScope({ role: 'committee' }, PAGE_SCOPE.remapper)).toBe(true)
  })

  it('faculty still cannot reach the Admin page', () => {
    expect(hasScope({ role: 'faculty_coordinator' }, PAGE_SCOPE.admin)).toBe(false)
    // ...even though they legitimately hold iam.read for the roster view.
    expect(hasScope({ role: 'faculty_coordinator' }, 'iam.read')).toBe(true)
  })
})
