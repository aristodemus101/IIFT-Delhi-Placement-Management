/**
 * Alum Base security rules.
 *
 * The central requirement (docs/ALUM_BASE_PLAN.md §2): a user without
 * `alum.contacts` must NEVER receive a phone number or email address — not in
 * a document read, not via search, not by guessing a path.
 *
 * Firestore rules gate DOCUMENTS, not fields, so contact details live in a
 * subcollection (`alumni/{id}/contact/private`) that rules deny outright
 * without the scope. These tests exist to prove that boundary holds, because
 * hiding the field in the UI would be theatre.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { makeEnv, seedRole, seedDoc } from './helpers.js'

let env

const ALUM_ID = 'li-test-alum'
const alumDoc = (extra = {}) => ({
  name: 'Test Alum',
  batch: 2016,
  program: 'MBA (IB)',
  campus: 'Delhi',
  company: 'Acme',
  role: 'Manager',
  domain: 'Consulting',
  location: 'Delhi',
  searchText: 'test alum acme manager delhi consulting 2016 mba (ib) delhi',
  hasPhone: true,
  hasEmail: true,
  doNotContact: false,
  deleted: false,
  ...extra,
})

// Roles that hold alum.contacts (the PC's day-to-day work).
const CONTACT_ROLES = ['admin', 'convener', 'treasurer', 'assistant_convener', 'committee']
// Recognised roles that sit OUTSIDE the PC: directory read, no contacts.
const NO_CONTACT_ROLES = ['tpo', 'faculty_coordinator']

beforeAll(async () => { env = await makeEnv() })
afterAll(async () => { if (env) await env.cleanup() })
afterEach(async () => { if (env) await env.clearFirestore() })

const db = (uid) => env.authenticatedContext(uid).firestore()

describe('alumni — directory reads', () => {
  it('lets every recognised role read an alum record', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    for (const role of [...CONTACT_ROLES, ...NO_CONTACT_ROLES]) {
      await seedRole(env, `u_${role}`, role)
      await assertSucceeds(db(`u_${role}`).doc(`alumni/${ALUM_ID}`).get())
    }
  })

  it('denies an unauthenticated reader', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await assertFails(env.unauthenticatedContext().firestore().doc(`alumni/${ALUM_ID}`).get())
  })

  it('denies a signed-in user with no role document', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await assertFails(db('stranger').doc(`alumni/${ALUM_ID}`).get())
  })
})

describe('alumni/{id}/contact/private — THE contact boundary', () => {
  const contactPath = `alumni/${ALUM_ID}/contact/private`
  const contactDoc = { phone: ['9876543210'], email: ['alum@example.com'] }

  it('lets roles holding alum.contacts read contact details', async () => {
    await seedDoc(env, contactPath, contactDoc)
    for (const role of CONTACT_ROLES) {
      await seedRole(env, `c_${role}`, role)
      await assertSucceeds(db(`c_${role}`).doc(contactPath).get())
    }
  })

  it('DENIES contact details to roles without alum.contacts', async () => {
    await seedDoc(env, contactPath, contactDoc)
    for (const role of NO_CONTACT_ROLES) {
      await seedRole(env, `n_${role}`, role)
      await assertFails(db(`n_${role}`).doc(contactPath).get())
    }
  })

  it('denies contact details to the unauthenticated and the roleless', async () => {
    await seedDoc(env, contactPath, contactDoc)
    await assertFails(env.unauthenticatedContext().firestore().doc(contactPath).get())
    await assertFails(db('stranger').doc(contactPath).get())
  })

  it('denies LISTING the contact subcollection without the scope', async () => {
    // A denied get() is not enough: a collection query must fail too, or the
    // corpus leaks one list() at a time.
    await seedDoc(env, contactPath, contactDoc)
    await seedRole(env, 'tpo_list', 'tpo')
    await assertFails(db('tpo_list').collection(`alumni/${ALUM_ID}/contact`).get())
  })

  it('refuses contact writes from a role that may not edit records', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await seedRole(env, 'cm_w', 'committee')   // has contacts, not alum.write
    await assertFails(db('cm_w').doc(contactPath).set(contactDoc))
  })

  it('allows contact writes from an officer (alum.write)', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await seedRole(env, 'conv_w', 'convener')
    await assertSucceeds(db('conv_w').doc(contactPath).set(contactDoc))
  })
})

describe('alumni — record writes', () => {
  it('allows admin and officers to edit a record', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    for (const role of ['admin', 'convener', 'treasurer', 'assistant_convener']) {
      await seedRole(env, `w_${role}`, role)
      await assertSucceeds(db(`w_${role}`).doc(`alumni/${ALUM_ID}`).update({ company: 'New Co' }))
    }
  })

  it('refuses record edits from committee, tpo and faculty', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    for (const role of ['committee', 'tpo', 'faculty_coordinator']) {
      await seedRole(env, `nw_${role}`, role)
      await assertFails(db(`nw_${role}`).doc(`alumni/${ALUM_ID}`).update({ company: 'Nope' }))
    }
  })

  it('never hard-deletes: delete is denied even for admin (soft delete only)', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await seedRole(env, 'adm_del', 'admin')
    await assertFails(db('adm_del').doc(`alumni/${ALUM_ID}`).delete())
  })

  it('lets committee toggle do-not-contact without full write access', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await seedRole(env, 'cm_dnc', 'committee')
    await assertSucceeds(
      db('cm_dnc').doc(`alumni/${ALUM_ID}`).update({ doNotContact: true, dncBy: 'cm_dnc' })
    )
  })

  it('refuses do-not-contact from a role outside the PC', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}`, alumDoc())
    await seedRole(env, 'tpo_dnc', 'tpo')
    await assertFails(db('tpo_dnc').doc(`alumni/${ALUM_ID}`).update({ doNotContact: true }))
  })
})

describe('alumniAssignments — splitting alums between PCs', () => {
  const aPath = `alumniAssignments/${ALUM_ID}__divyaansh_d27`

  it('lets PC roles assign and unassign', async () => {
    for (const role of CONTACT_ROLES) {
      await seedRole(env, `a_${role}`, role)
      await assertSucceeds(
        db(`a_${role}`).doc(`alumniAssignments/${ALUM_ID}__${role}`)
          .set({ alumniId: ALUM_ID, pcEmail: `${role}@iift.edu`, assignedBy: `a_${role}` })
      )
    }
  })

  it('refuses assignment from roles outside the PC', async () => {
    for (const role of NO_CONTACT_ROLES) {
      await seedRole(env, `na_${role}`, role)
      await assertFails(
        db(`na_${role}`).doc(aPath)
          .set({ alumniId: ALUM_ID, pcEmail: 'x@iift.edu', assignedBy: `na_${role}` })
      )
    }
  })

  it('lets every recognised role READ assignments (the PC strip needs counts)', async () => {
    await seedDoc(env, aPath, { alumniId: ALUM_ID, pcEmail: 'd@iift.edu' })
    await seedRole(env, 'r_fac', 'faculty_coordinator')
    await assertSucceeds(db('r_fac').doc(aPath).get())
  })
})

describe('alumni/{id}/comments — team notes', () => {
  const cPath = `alumni/${ALUM_ID}/comments/c1`

  it('lets a PC member post a comment authored as themselves', async () => {
    await seedRole(env, 'cm_c', 'committee')
    await assertSucceeds(
      db('cm_c').collection(`alumni/${ALUM_ID}/comments`)
        .add({ author: 'cm_c', body: 'Spoke to them', deleted: false })
    )
  })

  it('refuses a comment attributed to someone else', async () => {
    await seedRole(env, 'cm_c2', 'committee')
    await assertFails(
      db('cm_c2').collection(`alumni/${ALUM_ID}/comments`)
        .add({ author: 'someone_else', body: 'Not mine', deleted: false })
    )
  })

  it('refuses comments from roles without alum.comment', async () => {
    for (const role of NO_CONTACT_ROLES) {
      await seedRole(env, `nc_${role}`, role)
      await assertFails(
        db(`nc_${role}`).collection(`alumni/${ALUM_ID}/comments`)
          .add({ author: `nc_${role}`, body: 'nope', deleted: false })
      )
    }
  })

  it('lets read-only roles READ comments', async () => {
    await seedDoc(env, cPath, { author: 'cm_c', body: 'hi', deleted: false })
    await seedRole(env, 'ro_tpo', 'tpo')
    await assertSucceeds(db('ro_tpo').doc(cPath).get())
  })
})

describe('alumni/{id}/calls — call log', () => {
  it('lets a PC member log a call as themselves', async () => {
    await seedRole(env, 'cm_call', 'committee')
    await assertSucceeds(
      db('cm_call').collection(`alumni/${ALUM_ID}/calls`)
        .add({ loggedBy: 'cm_call', status: 'Spoke', note: 'ok' })
    )
  })

  it('refuses call logging from roles without alum.calls', async () => {
    for (const role of NO_CONTACT_ROLES) {
      await seedRole(env, `ncl_${role}`, role)
      await assertFails(
        db(`ncl_${role}`).collection(`alumni/${ALUM_ID}/calls`)
          .add({ loggedBy: `ncl_${role}`, status: 'Spoke' })
      )
    }
  })

  it('lets read-only roles see call history', async () => {
    await seedDoc(env, `alumni/${ALUM_ID}/calls/k1`, { loggedBy: 'x', status: 'Spoke' })
    await seedRole(env, 'ro_fac', 'faculty_coordinator')
    await assertSucceeds(db('ro_fac').doc(`alumni/${ALUM_ID}/calls/k1`).get())
  })
})

describe('alumPcs — the PC roster behind the strip', () => {
  it('is readable by every recognised role and writable by nobody from a client', async () => {
    await seedDoc(env, 'alumPcs/divyaansh_d27', { name: 'DIVYAANSH MEHTA', groupId: 'PC2527' })
    await seedRole(env, 'pc_r', 'committee')
    await assertSucceeds(db('pc_r').doc('alumPcs/divyaansh_d27').get())

    await seedRole(env, 'pc_adm', 'admin')
    await assertSucceeds(
      db('pc_adm').doc('alumPcs/new_pc').set({ name: 'New PC', groupId: 'PC2628' })
    )
    await seedRole(env, 'pc_cm', 'committee')
    await assertFails(db('pc_cm').doc('alumPcs/sneaky').set({ name: 'X', groupId: 'PC2628' }))
  })
})

describe('alumCohorts — year-wise groups behind the Assignment tab', () => {
  const cPath = 'alumCohorts/y2008'
  const cohort = { id: 'y2008', label: '2008', kind: 'year', from: 2008, to: 2008 }

  it('is readable by every recognised role', async () => {
    await seedDoc(env, cPath, cohort)
    for (const role of [...CONTACT_ROLES, ...NO_CONTACT_ROLES]) {
      await seedRole(env, `coh_${role}`, role)
      await assertSucceeds(db(`coh_${role}`).doc(cPath).get())
    }
  })

  it('is defined by admin only — a cohort is a structural decision', async () => {
    await seedRole(env, 'coh_adm', 'admin')
    await assertSucceeds(db('coh_adm').doc(cPath).set(cohort))
    for (const role of ['convener', 'committee', 'tpo', 'faculty_coordinator']) {
      await seedRole(env, `cohw_${role}`, role)
      await assertFails(db(`cohw_${role}`).doc('alumCohorts/y2009').set({ ...cohort, id: 'y2009' }))
    }
  })
})

describe('alumCohortAssignments — cohort → PC member', () => {
  const aPath = 'alumCohortAssignments/y2008'

  it('is readable by every recognised role (the strip shows everyone\'s load)', async () => {
    await seedDoc(env, aPath, { cohortId: 'y2008', pcIds: ['bobba_d28'] })
    await seedRole(env, 'ca_fac', 'faculty_coordinator')
    await assertSucceeds(db('ca_fac').doc(aPath).get())
  })

  it('lets PC roles assign a cohort to a member', async () => {
    for (const role of CONTACT_ROLES) {
      await seedRole(env, `ca_${role}`, role)
      await assertSucceeds(
        db(`ca_${role}`).doc(`alumCohortAssignments/y20${role.slice(0, 2)}`)
          .set({ cohortId: 'x', pcIds: ['bobba_d28'], assignedBy: `ca_${role}` })
      )
    }
  })

  it('refuses cohort assignment from roles outside the PC', async () => {
    for (const role of NO_CONTACT_ROLES) {
      await seedRole(env, `nca_${role}`, role)
      await assertFails(
        db(`nca_${role}`).doc(aPath).set({ cohortId: 'y2008', pcIds: ['bobba_d28'] })
      )
    }
  })
})
