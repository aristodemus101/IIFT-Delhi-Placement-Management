/**
 * Company ownership rules.
 *
 * Two requirements:
 *  - Everyone who can see a company can see WHO OWNS IT. A TPO looking at a
 *    recruiter should know who to ask, even though they cannot reassign it.
 *  - The handover trail is append-only. An audit log that can be edited or
 *    deleted answers nothing, so update and delete are denied to everyone,
 *    and an entry must be attributed to the caller who wrote it.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { makeEnv, seedRole, seedDoc } from './helpers.js'

let env
const KEY = 'DELOITTE'
const ownerPath = `companyOwners/${KEY}`

const PC_ROLES = ['admin', 'committee', 'convener', 'treasurer', 'assistant_convener']
const READ_ONLY_ROLES = ['tpo', 'faculty_coordinator']

beforeAll(async () => { env = await makeEnv() })
afterAll(async () => { await env?.cleanup() })
afterEach(async () => { await env?.clearFirestore() })

const db = uid => env.authenticatedContext(uid).firestore()

describe('companyOwners — who owns a company', () => {
  it('lets every recognised role READ the owner', async () => {
    await seedDoc(env, ownerPath, { companyKey: KEY, ownerUid: 'u1' })
    for (const role of [...PC_ROLES, ...READ_ONLY_ROLES]) {
      await seedRole(env, `r_${role}`, role)
      await assertSucceeds(db(`r_${role}`).doc(ownerPath).get())
    }
  })

  it('lets PC roles assign a company', async () => {
    for (const role of PC_ROLES) {
      await seedRole(env, `w_${role}`, role)
      await assertSucceeds(
        db(`w_${role}`).doc(`companyOwners/CO_${role}`)
          .set({ companyKey: `CO_${role}`, ownerUid: 'someone' }),
      )
    }
  })

  it('refuses assignment from roles outside the committee', async () => {
    for (const role of READ_ONLY_ROLES) {
      await seedRole(env, `n_${role}`, role)
      await assertFails(
        db(`n_${role}`).doc(ownerPath).set({ companyKey: KEY, ownerUid: 'someone' }),
      )
    }
  })

  it('never allows the owner record to be deleted', async () => {
    // Unassigning nulls the owner; the doc stays so the trail keeps its
    // subject. Deletion would orphan the history.
    await seedDoc(env, ownerPath, { companyKey: KEY, ownerUid: 'u1' })
    await seedRole(env, 'del_admin', 'admin')
    await assertFails(db('del_admin').doc(ownerPath).delete())
  })
})

describe('companyOwners/history — the handover trail', () => {
  const histPath = `${ownerPath}/history/h1`

  it('lets a PC member append an entry attributed to themselves', async () => {
    await seedRole(env, 'h_cm', 'committee')
    await assertSucceeds(
      db('h_cm').collection(`${ownerPath}/history`)
        .add({ fromUid: null, toUid: 'u2', changedBy: 'h_cm', changedAt: new Date() }),
    )
  })

  it('refuses an entry attributed to someone else', async () => {
    // Otherwise the trail could be forged to blame another person.
    await seedRole(env, 'h_liar', 'committee')
    await assertFails(
      db('h_liar').collection(`${ownerPath}/history`)
        .add({ fromUid: null, toUid: 'u2', changedBy: 'someone-else', changedAt: new Date() }),
    )
  })

  it('refuses an entry from a role outside the committee', async () => {
    for (const role of READ_ONLY_ROLES) {
      await seedRole(env, `hn_${role}`, role)
      await assertFails(
        db(`hn_${role}`).collection(`${ownerPath}/history`)
          .add({ toUid: 'u2', changedBy: `hn_${role}`, changedAt: new Date() }),
      )
    }
  })

  it('lets every recognised role READ the trail', async () => {
    await seedDoc(env, histPath, { toUid: 'u2', changedBy: 'x' })
    for (const role of [...PC_ROLES, ...READ_ONLY_ROLES]) {
      await seedRole(env, `hr_${role}`, role)
      await assertSucceeds(db(`hr_${role}`).doc(histPath).get())
    }
  })

  it('is append-only — no edits, no deletions, by anyone', async () => {
    await seedDoc(env, histPath, { toUid: 'u2', changedBy: 'x' })
    await seedRole(env, 'ap_admin', 'admin')
    await assertFails(db('ap_admin').doc(histPath).update({ toUid: 'rewritten' }))
    await assertFails(db('ap_admin').doc(histPath).delete())
  })
})
