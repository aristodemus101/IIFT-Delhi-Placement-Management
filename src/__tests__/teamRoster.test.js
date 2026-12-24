import { describe, it, expect } from 'vitest'
import { mergeInvitedMembers, isInvitedRow, shallowEqual } from '../lib/teamRoster'

const ROLES = [
  { uid: 'u1', email: 'divyaansh_d27@iift.edu', role: 'admin' },
  { uid: 'u2', email: 'arnav_d27@iift.edu', role: 'committee' },
]

describe('mergeInvitedMembers', () => {
  it('surfaces an allowlisted email that has no role doc', () => {
    const out = mergeInvitedMembers(ROLES, ['newjoiner@iift.edu'], {})
    expect(out).toHaveLength(3)
    const invited = out.find(m => m.email === 'newjoiner@iift.edu')
    expect(invited.pendingFirstLogin).toBe(true)
    expect(invited.role).toBe('committee')   // default
  })

  it('does NOT duplicate someone who already has a role doc', () => {
    const out = mergeInvitedMembers(ROLES, ['arnav_d27@iift.edu'], {})
    expect(out).toHaveLength(2)
    expect(out.filter(m => m.email === 'arnav_d27@iift.edu')).toHaveLength(1)
  })

  it('matches case-insensitively, so casing never creates a ghost row', () => {
    const out = mergeInvitedMembers(ROLES, ['ARNAV_D27@IIFT.EDU'], {})
    expect(out).toHaveLength(2)
  })

  it('takes the invited role from roleMap when one is set', () => {
    const out = mergeInvitedMembers([], ['t@iift.edu'], { 't@iift.edu': 'tpo' })
    expect(out[0].role).toBe('tpo')
  })

  it('namespaces the uid so it cannot be mistaken for a real one', () => {
    const out = mergeInvitedMembers([], ['t@iift.edu'], {})
    expect(out[0].uid).toBe('invited:t@iift.edu')
    expect(out[0].uid.startsWith('invited:')).toBe(true)
  })

  it('collapses duplicate allowlist entries', () => {
    const out = mergeInvitedMembers([], ['dup@iift.edu', 'dup@iift.edu', 'DUP@iift.edu'], {})
    expect(out).toHaveLength(1)
  })

  it('ignores blank and whitespace-only entries', () => {
    const out = mergeInvitedMembers([], ['', '   ', null, undefined], {})
    expect(out).toHaveLength(0)
  })

  it('preserves the existing role docs untouched and first', () => {
    const out = mergeInvitedMembers(ROLES, ['z@iift.edu'], {})
    expect(out.slice(0, 2)).toEqual(ROLES)
  })

  it('handles empty inputs without throwing', () => {
    expect(mergeInvitedMembers()).toEqual([])
    expect(mergeInvitedMembers([], [], {})).toEqual([])
  })

  it('tolerates a role doc with no email field', () => {
    const out = mergeInvitedMembers([{ uid: 'x', role: 'admin' }], ['a@iift.edu'], {})
    expect(out).toHaveLength(2)
  })
})

describe('isInvitedRow', () => {
  it('distinguishes invited rows from real members', () => {
    const [, , invited] = mergeInvitedMembers(ROLES, ['new@iift.edu'], {})
    expect(isInvitedRow(invited)).toBe(true)
    expect(isInvitedRow(ROLES[0])).toBe(false)
    expect(isInvitedRow(undefined)).toBe(false)
  })
})

describe('shallowEqual', () => {
  it('is true for equal maps and false once a value differs', () => {
    expect(shallowEqual({ a: 'x' }, { a: 'x' })).toBe(true)
    expect(shallowEqual({ a: 'x' }, { a: 'y' })).toBe(false)
    expect(shallowEqual({ a: 'x' }, { a: 'x', b: 'z' })).toBe(false)
    expect(shallowEqual({}, {})).toBe(true)
  })
})
