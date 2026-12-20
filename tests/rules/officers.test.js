/**
 * Rules tests for the new PC officer roles and pcGroups (docs/IAM.md §2.2).
 *
 * The companion file, current.test.js, pins what the four pre-existing roles
 * could already do and must keep passing unchanged. This file covers only what
 * the rebuild ADDS.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing'
import { makeEnv, seedRole, seedDoc, seedBatch, studentDoc } from './helpers.js'

let env

beforeAll(async () => { env = await makeEnv() })
afterAll(async () => { await env.cleanup() })
afterEach(async () => { await env.clearFirestore() })

const as = (uid) => env.authenticatedContext(uid).firestore()

const OFFICERS = ['convener', 'treasurer', 'assistant_convener']
const ALL_PC = [...OFFICERS, 'committee']
const OUTSIDERS = ['tpo', 'faculty_coordinator']

describe('officers inherit everything a committee member has', () => {
  it.each(OFFICERS)('%s reads students', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'students/s1', studentDoc())
    await assertSucceeds(as('u1').doc('students/s1').get())
  })

  it.each(OFFICERS)('%s reads the pending-changes queue', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'pendingChanges/p1', { proposedBy: 'x', status: 'pending' })
    await assertSucceeds(as('u1').doc('pendingChanges/p1').get())
  })

  it.each(OFFICERS)('%s proposes a change for themselves', async (role) => {
    await seedRole(env, 'u1', role)
    await assertSucceeds(as('u1').doc('pendingChanges/p1')
      .set({ proposedBy: 'u1', status: 'pending', type: 'place' }))
  })

  it.each(OFFICERS)('%s cannot propose on someone else’s behalf', async (role) => {
    await seedRole(env, 'u1', role)
    await assertFails(as('u1').doc('pendingChanges/p1')
      .set({ proposedBy: 'other', status: 'pending' }))
  })

  it.each(OFFICERS)('%s reads and writes intel', async (role) => {
    await seedRole(env, 'u1', role)
    await assertSucceeds(as('u1').doc('intel/i1')
      .set({ company: 'X', createdBy: 'u1' }))
  })

  it.each(OFFICERS)('%s reads outreach contacts', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'outreachContacts/c1', { name: 'X' })
    await assertSucceeds(as('u1').doc('outreachContacts/c1').get())
  })

  it.each(OFFICERS)('%s reads batches', async (role) => {
    await seedRole(env, 'u1', role)
    await seedBatch(env)
    await assertSucceeds(as('u1').doc('batches/2026-2028').get())
  })
})

describe('officers hold the elevated permissions committee does not', () => {
  // The headline change: approving no longer requires being a full admin.
  it.each(OFFICERS)('%s approves another person’s proposal', async (role) => {
    await seedRole(env, 'off1', role)
    await seedDoc(env, 'pendingChanges/p1', { proposedBy: 'someone', status: 'pending' })
    await assertSucceeds(as('off1').doc('pendingChanges/p1').update({ status: 'approved' }))
  })

  it.each(OFFICERS)('%s rejects another person’s proposal', async (role) => {
    await seedRole(env, 'off1', role)
    await seedDoc(env, 'pendingChanges/p1', { proposedBy: 'someone', status: 'pending' })
    await assertSucceeds(as('off1').doc('pendingChanges/p1').update({ status: 'rejected' }))
  })

  // The four-eyes rule must survive the new role.
  it.each(OFFICERS)('%s still cannot approve their OWN proposal', async (role) => {
    await seedRole(env, 'off1', role)
    await seedDoc(env, 'pendingChanges/p1', { proposedBy: 'off1', status: 'pending' })
    await assertFails(as('off1').doc('pendingChanges/p1').update({ status: 'approved' }))
  })

  it('a plain committee member still cannot approve', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'pendingChanges/p1', { proposedBy: 'other', status: 'pending' })
    await assertFails(as('c1').doc('pendingChanges/p1').update({ status: 'approved' }))
  })

  it.each(OFFICERS)('%s writes student records', async (role) => {
    await seedRole(env, 'u1', role)
    await seedBatch(env)
    await assertSucceeds(as('u1').doc('students/new').set(studentDoc()))
  })

  it('a plain committee member still cannot write student records', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedBatch(env)
    await assertFails(as('c1').doc('students/new').set(studentDoc()))
  })

  it.each(OFFICERS)('%s writes are still cohort-validated', async (role) => {
    await seedRole(env, 'u1', role)
    await seedBatch(env)
    await assertFails(as('u1').doc('students/new').set(studentDoc('9999-0000')))
  })

  it.each(OFFICERS)('%s deletes an intel record', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'intel/i1', { company: 'X', createdBy: 'other' })
    await assertSucceeds(as('u1').doc('intel/i1').delete())
  })

  it('a plain committee member still cannot delete intel', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'intel/i1', { company: 'X', createdBy: 'c1' })
    await assertFails(as('c1').doc('intel/i1').delete())
  })

  it.each(OFFICERS)('%s manages the opportunity pipeline', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'opportunities/o1', { company: 'X' })
    await assertSucceeds(as('u1').doc('opportunities/o1').update({ company: 'Z' }))
    await assertSucceeds(as('u1').doc('opportunities/o1/applicants/s1').set({ studentId: 's1' }))
  })

  it('a plain committee member still cannot edit opportunities', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'opportunities/o1', { company: 'X' })
    await assertFails(as('c1').doc('opportunities/o1').update({ company: 'Z' }))
  })

  it.each(OFFICERS)('%s appends to the audit log', async (role) => {
    await seedRole(env, 'u1', role)
    await assertSucceeds(as('u1').doc('auditLog/e1').set({ action: 'approve' }))
  })

  it.each(OFFICERS)('%s cannot rewrite audit history', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'auditLog/e1', { action: 'x' })
    await assertFails(as('u1').doc('auditLog/e1').update({ action: 'tampered' }))
    await assertFails(as('u1').doc('auditLog/e1').delete())
  })
})

describe('officers do NOT get admin-only powers', () => {
  it.each(OFFICERS)('%s cannot delete a student', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'students/s1', studentDoc())
    await assertFails(as('u1').doc('students/s1').delete())
  })

  it.each(OFFICERS)('%s cannot delete an outreach contact', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'outreachContacts/c1', { name: 'X' })
    await assertFails(as('u1').doc('outreachContacts/c1').delete())
  })

  it.each(OFFICERS)('%s cannot change anyone’s role', async (role) => {
    await seedRole(env, 'u1', role)
    await seedRole(env, 'victim', 'committee')
    await assertFails(as('u1').doc('roles/victim').update({ role: 'admin' }))
    await assertFails(as('u1').doc('roles/u1').update({ isMasterAdmin: true }))
  })

  it.each(OFFICERS)('%s cannot write the allowlist or the Apollo budget', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'config/authorizedUsers', { emails: [] })
    await seedDoc(env, 'config/apolloUsage', { credits: 1 })
    await assertFails(as('u1').doc('config/authorizedUsers').update({ emails: ['x@y.z'] }))
    await assertFails(as('u1').doc('config/apolloUsage').update({ credits: 999 }))
  })

  it.each(OFFICERS)('%s cannot delete a batch', async (role) => {
    await seedRole(env, 'u1', role)
    await seedBatch(env)
    await assertFails(as('u1').doc('batches/2026-2028').delete())
  })

  it.each(OFFICERS)('%s cannot read another TPO’s profile', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'tpoProfiles/tpo1', { email: 'tpo1@iift.edu' })
    await assertFails(as('u1').doc('tpoProfiles/tpo1').get())
  })
})

describe('pcGroups', () => {
  const GROUP = {
    groupId: 'PC2628', label: 'PC 2026-2028',
    startYear: 2026, endYear: 2028, active: true,
  }

  it.each([...ALL_PC, ...OUTSIDERS, 'admin'])('%s can read a PC group', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'pcGroups/PC2628', GROUP)
    await assertSucceeds(as('u1').doc('pcGroups/PC2628').get())
  })

  // All mutation goes through the IAM callables, which re-derive authority
  // from Firestore and write audit entries. No client may write directly.
  it.each([...ALL_PC, ...OUTSIDERS, 'admin'])('%s cannot write a PC group', async (role) => {
    await seedRole(env, 'u1', role)
    await assertFails(as('u1').doc('pcGroups/PC2729').set(GROUP))
  })

  it('not even a master admin may write a PC group from the client', async () => {
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await seedDoc(env, 'pcGroups/PC2628', GROUP)
    await assertFails(as('m1').doc('pcGroups/PC2628').update({ active: false }))
    await assertFails(as('m1').doc('pcGroups/PC2628').delete())
  })

  it('an unauthenticated caller cannot read or write', async () => {
    await seedDoc(env, 'pcGroups/PC2628', GROUP)
    const anon = env.unauthenticatedContext().firestore()
    await assertFails(anon.doc('pcGroups/PC2628').get())
    await assertFails(anon.doc('pcGroups/PC2628').set(GROUP))
  })

  it('a signed-in user with no role cannot read', async () => {
    await seedDoc(env, 'pcGroups/PC2628', GROUP)
    await assertFails(as('norole').doc('pcGroups/PC2628').get())
  })
})

describe('an unknown role string grants nothing', () => {
  // Defence against a typo'd or hand-edited roles/ doc: 'Convener', 'conv',
  // 'superadmin' must all fall through to no access rather than matching.
  it.each(['Convener', 'conv', 'superadmin', 'officer', ''])(
    'role %s is denied student access', async (role) => {
      await seedRole(env, 'u1', role)
      await seedDoc(env, 'students/s1', studentDoc())
      await assertFails(as('u1').doc('students/s1').get())
    })
})

// ── Titles: membership + office ──────────────────────────────────────────────
// An officer is a COMMITTEE MEMBER holding a title, not a separate role.
// These pin that the rules read the title, and that a title cannot be forged
// into powers the office does not carry.
describe('officer titles on a committee member', () => {
  const TITLES = ['convener', 'treasurer', 'assistant_convener']

  it('lets a titled committee member approve a proposal', async () => {
    for (const title of TITLES) {
      const uid = `t_${title}`
      await seedRole(env, uid, 'committee', { title })
      await seedDoc(env, `pendingChanges/p_${title}`, {
        proposedBy: 'someone_else', status: 'pending', type: 'place',
      })
      await assertSucceeds(
        env.authenticatedContext(uid).firestore()
          .doc(`pendingChanges/p_${title}`)
          .update({ status: 'approved', approvedBy: uid }),
      )
    }
  })

  it('still refuses a plain committee member', async () => {
    await seedRole(env, 'plain_cm', 'committee')
    await seedDoc(env, 'pendingChanges/p_plain', {
      proposedBy: 'someone_else', status: 'pending', type: 'place',
    })
    await assertFails(
      env.authenticatedContext('plain_cm').firestore()
        .doc('pendingChanges/p_plain')
        .update({ status: 'approved', approvedBy: 'plain_cm' }),
    )
  })

  it('upholds four-eyes: a titled member cannot approve their own proposal', async () => {
    await seedRole(env, 'self_cv', 'committee', { title: 'convener' })
    await seedDoc(env, 'pendingChanges/p_self', {
      proposedBy: 'self_cv', status: 'pending', type: 'place',
    })
    await assertFails(
      env.authenticatedContext('self_cv').firestore()
        .doc('pendingChanges/p_self')
        .update({ status: 'approved', approvedBy: 'self_cv' }),
    )
  })

  it('lets a titled member write student records', async () => {
    await seedBatch(env, '2026-2028')
    await seedRole(env, 'w_cv', 'committee', { title: 'convener' })
    await assertSucceeds(
      env.authenticatedContext('w_cv').firestore()
        .doc('students/s_new').set(studentDoc('2026-2028')),
    )
  })

  it('never lets a title delete a student — that stays admin-only', async () => {
    await seedDoc(env, 'students/s_del', studentDoc('2026-2028'))
    for (const title of TITLES) {
      const uid = `d_${title}`
      await seedRole(env, uid, 'committee', { title })
      await assertFails(
        env.authenticatedContext(uid).firestore().doc('students/s_del').delete(),
      )
    }
  })

  it('ignores a title on a role that cannot hold one', async () => {
    // A TPO with a stray title must not gain approval rights.
    await seedRole(env, 'tpo_fake', 'tpo', { title: 'convener' })
    await seedDoc(env, 'pendingChanges/p_tpo', {
      proposedBy: 'other', status: 'pending', type: 'place',
    })
    await assertFails(
      env.authenticatedContext('tpo_fake').firestore()
        .doc('pendingChanges/p_tpo')
        .update({ status: 'approved', approvedBy: 'tpo_fake' }),
    )
  })

  it('ignores an unrecognised title', async () => {
    await seedRole(env, 'cm_bogus', 'committee', { title: 'president' })
    await seedDoc(env, 'pendingChanges/p_bogus', {
      proposedBy: 'other', status: 'pending', type: 'place',
    })
    await assertFails(
      env.authenticatedContext('cm_bogus').firestore()
        .doc('pendingChanges/p_bogus')
        .update({ status: 'approved', approvedBy: 'cm_bogus' }),
    )
  })
})
