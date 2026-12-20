/**
 * CHARACTERIZATION tests for firestore.rules as it exists today.
 *
 * Written BEFORE the IAM rules change so the current behaviour is pinned: if
 * a later phase alters who can do what, these fail and the change has to be a
 * reviewed decision rather than an accident. Before this file, firestore.rules
 * in this repo had no tests at all (docs/IAM.md §5, R4).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing'
import { makeEnv, seedRole, seedDoc, seedBatch, studentDoc } from './helpers.js'

let env

beforeAll(async () => { env = await makeEnv() })
afterAll(async () => { await env.cleanup() })
afterEach(async () => { await env.clearFirestore() })

const as = (uid) => env.authenticatedContext(uid).firestore()
const anon = () => env.unauthenticatedContext().firestore()

// The four roles that exist today.
const LEGACY_ROLES = ['admin', 'committee', 'tpo', 'faculty_coordinator']

describe('students — committee reads, admin writes', () => {
  it.each(LEGACY_ROLES)('%s read matches hasRole()', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'students/s1', studentDoc())
    const op = as('u1').doc('students/s1').get()
    await (['admin', 'committee'].includes(role) ? assertSucceeds(op) : assertFails(op))
  })

  it.each(LEGACY_ROLES)('%s create matches isAdmin() + valid cohort', async (role) => {
    await seedRole(env, 'u1', role)
    await seedBatch(env)
    const op = as('u1').doc('students/new').set(studentDoc())
    await (role === 'admin' ? assertSucceeds(op) : assertFails(op))
  })

  // hasValidCohort(): the cohort must name an existing batches/ doc.
  it('admin cannot create a student in a cohort that has no batch doc', async () => {
    await seedRole(env, 'admin1', 'admin')
    await assertFails(as('admin1').doc('students/new').set(studentDoc('9999-0000')))
  })

  it('admin cannot create a student with a missing or empty cohort', async () => {
    await seedRole(env, 'admin1', 'admin')
    await seedBatch(env)
    await assertFails(as('admin1').doc('students/a').set({ name: 'X' }))
    await assertFails(as('admin1').doc('students/b').set({ name: 'X', cohort: '' }))
  })

  it('only admin deletes a student', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedRole(env, 'a1', 'admin')
    await seedDoc(env, 'students/s1', studentDoc())
    await assertFails(as('c1').doc('students/s1').delete())
    await assertSucceeds(as('a1').doc('students/s1').delete())
  })

  it('denies an unauthenticated caller', async () => {
    await seedDoc(env, 'students/s1', studentDoc())
    await assertFails(anon().doc('students/s1').get())
    await assertFails(anon().doc('students/s2').set(studentDoc()))
  })

  // A signed-in user with NO roles/ doc at all: roleData() reads a missing doc.
  it('denies a signed-in user who has no role document', async () => {
    await seedDoc(env, 'students/s1', studentDoc())
    await assertFails(as('norole').doc('students/s1').get())
  })
})

describe('pendingChanges — propose vs review', () => {
  const proposal = (uid, extra = {}) => ({
    proposedBy: uid, status: 'pending', type: 'place', studentId: 's1', ...extra,
  })

  it.each(LEGACY_ROLES)('%s can read the queue only with hasRole()', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'pendingChanges/p1', proposal('other'))
    const op = as('u1').doc('pendingChanges/p1').get()
    await (['admin', 'committee'].includes(role) ? assertSucceeds(op) : assertFails(op))
  })

  it('admin and committee may propose for themselves', async () => {
    for (const role of ['admin', 'committee']) {
      await seedRole(env, `u-${role}`, role)
      await assertSucceeds(as(`u-${role}`).doc(`pendingChanges/p-${role}`).set(proposal(`u-${role}`)))
    }
  })

  it('cannot propose on someone else’s behalf', async () => {
    await seedRole(env, 'c1', 'committee')
    await assertFails(as('c1').doc('pendingChanges/p1').set(proposal('someone-else')))
  })

  it('cannot create a proposal that is already approved', async () => {
    await seedRole(env, 'c1', 'committee')
    await assertFails(as('c1').doc('pendingChanges/p1').set(proposal('c1', { status: 'approved' })))
  })

  // The four-eyes rule: a different admin must review.
  it('an admin cannot approve their OWN proposal', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedDoc(env, 'pendingChanges/p1', proposal('a1'))
    await assertFails(as('a1').doc('pendingChanges/p1').update({ status: 'approved' }))
  })

  it('a different admin can approve or reject', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedRole(env, 'a2', 'admin')
    await seedDoc(env, 'pendingChanges/p1', proposal('a1'))
    await assertSucceeds(as('a2').doc('pendingChanges/p1').update({ status: 'approved' }))
    await seedDoc(env, 'pendingChanges/p2', proposal('a1'))
    await assertSucceeds(as('a2').doc('pendingChanges/p2').update({ status: 'rejected' }))
  })

  it('a committee member cannot approve anything', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedRole(env, 'c2', 'committee')
    await seedDoc(env, 'pendingChanges/p1', proposal('c2'))
    await assertFails(as('c1').doc('pendingChanges/p1').update({ status: 'approved' }))
  })

  it('a proposer may withdraw their own pending proposal', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'pendingChanges/p1', proposal('c1'))
    await assertSucceeds(as('c1').doc('pendingChanges/p1')
      .update({ status: 'withdrawn', withdrawnBy: 'c1' }))
  })

  it('cannot withdraw someone else’s proposal', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedRole(env, 'c2', 'committee')
    await seedDoc(env, 'pendingChanges/p1', proposal('c2'))
    await assertFails(as('c1').doc('pendingChanges/p1')
      .update({ status: 'withdrawn', withdrawnBy: 'c1' }))
  })

  it('cannot rewrite proposedBy while updating', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedRole(env, 'a2', 'admin')
    await seedDoc(env, 'pendingChanges/p1', proposal('a1'))
    await assertFails(as('a2').doc('pendingChanges/p1')
      .update({ status: 'approved', proposedBy: 'a2' }))
  })

  it('an already-decided proposal cannot be re-decided', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedRole(env, 'a2', 'admin')
    await seedDoc(env, 'pendingChanges/p1', proposal('a1', { status: 'approved' }))
    await assertFails(as('a2').doc('pendingChanges/p1').update({ status: 'rejected' }))
  })
})

describe('roles — who may change a role', () => {
  it('any signed-in user can read roles (needed to resolve their own)', async () => {
    await seedRole(env, 'u1', 'tpo')
    await assertSucceeds(as('u1').doc('roles/u1').get())
    await assertSucceeds(as('u1').doc('roles/other').get())
  })

  it('only a master admin may update or delete a role', async () => {
    await seedRole(env, 'a1', 'admin')                        // admin, NOT master
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await seedRole(env, 'victim', 'committee')
    await assertFails(as('a1').doc('roles/victim').update({ role: 'admin' }))
    await assertSucceeds(as('m1').doc('roles/victim').update({ role: 'admin' }))
    await assertSucceeds(as('m1').doc('roles/victim').delete())
  })

  it('a committee member cannot promote themselves', async () => {
    await seedRole(env, 'c1', 'committee')
    await assertFails(as('c1').doc('roles/c1').update({ role: 'admin' }))
    await assertFails(as('c1').doc('roles/c1').update({ isMasterAdmin: true }))
  })

  // NOTE: self-create is intentionally open in this repo (the allowlist is
  // enforced client-side in AuthContext). Pinned here so the behaviour is
  // visible and a future change to it is deliberate.
  // CHANGED DELIBERATELY. This used to assert that ANY signed-in user could
  // self-create a role doc. That was the escalation hole: the allowlist was
  // only checked in AuthContext, which is client code. The bootstrap now has
  // to prove the caller is on the allowlist and is claiming exactly the role
  // the roleMap assigns.
  it('a signed-in user canNOT self-create a role doc off the allowlist', async () => {
    await assertFails(as('fresh').doc('roles/fresh').set({ role: 'committee' }))
  })

  it('but cannot create a role doc for someone else', async () => {
    await assertFails(as('fresh').doc('roles/another').set({ role: 'admin' }))
  })
})

describe('auditLog — append-only', () => {
  it('admin may append; nobody may modify or delete', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await assertSucceeds(as('a1').doc('auditLog/e1').set({ action: 'x' }))
    await seedDoc(env, 'auditLog/e2', { action: 'y' })
    await assertFails(as('a1').doc('auditLog/e2').update({ action: 'tampered' }))
    await assertFails(as('a1').doc('auditLog/e2').delete())
    // Not even a master admin can rewrite history.
    await assertFails(as('m1').doc('auditLog/e2').update({ action: 'tampered' }))
    await assertFails(as('m1').doc('auditLog/e2').delete())
  })

  it('committee may read but not append', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'auditLog/e1', { action: 'x' })
    await assertSucceeds(as('c1').doc('auditLog/e1').get())
    await assertFails(as('c1').doc('auditLog/e2').set({ action: 'forged' }))
  })

  it('tpo and faculty cannot read the audit log', async () => {
    await seedDoc(env, 'auditLog/e1', { action: 'x' })
    for (const role of ['tpo', 'faculty_coordinator']) {
      await seedRole(env, `u-${role}`, role)
      await assertFails(as(`u-${role}`).doc('auditLog/e1').get())
    }
  })
})

describe('config — the apolloUsage budget is untouchable from a client', () => {
  it('nobody may write apolloUsage, not even a master admin', async () => {
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await seedDoc(env, 'config/apolloUsage', { credits: 100 })
    await assertFails(as('m1').doc('config/apolloUsage').update({ credits: 999999 }))
  })

  it('only a master admin may write the allowlist', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await seedDoc(env, 'config/authorizedUsers', { emails: [] })
    await assertFails(as('a1').doc('config/authorizedUsers').update({ emails: ['x@y.z'] }))
    await assertSucceeds(as('m1').doc('config/authorizedUsers').update({ emails: ['x@y.z'] }))
  })

  it('an admin may write other config docs', async () => {
    await seedRole(env, 'a1', 'admin')
    await assertSucceeds(as('a1').doc('config/pageAccess').set({ roster: ['admin'] }))
  })

  it('a committee member may read config but not write it', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'config/pageAccess', { roster: ['admin'] })
    await assertSucceeds(as('c1').doc('config/pageAccess').get())
    await assertFails(as('c1').doc('config/pageAccess').set({ roster: ['committee'] }))
  })
})

describe('outreachContacts — the data/page split (docs/IAM.md §2.3)', () => {
  // The documented inconsistency: rules let EVERY recognised role read the
  // contact data, while PAGE_ACCESS.outreach lists only admin + committee.
  it.each(LEGACY_ROLES)('%s can READ outreach contacts (hasAnyRole)', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'outreachContacts/c1', { name: 'X', company: 'Y' })
    await assertSucceeds(as('u1').doc('outreachContacts/c1').get())
  })

  // Ties the rules to the constant the client reads, so widening or narrowing
  // one without the other fails here instead of at runtime.
  it('read access matches OUTREACH_DATA_READERS in permissions.js exactly', async () => {
    const { OUTREACH_DATA_READERS } = await import('../../src/lib/permissions.js')
    await seedDoc(env, 'outreachContacts/c1', { name: 'X' })
    for (const role of LEGACY_ROLES) {
      await seedRole(env, `r-${role}`, role)
      const op = as(`r-${role}`).doc('outreachContacts/c1').get()
      await (OUTREACH_DATA_READERS.includes(role) ? assertSucceeds(op) : assertFails(op))
    }
  })

  it.each(LEGACY_ROLES)('%s write matches hasRole()', async (role) => {
    await seedRole(env, 'u1', role)
    const op = as('u1').doc('outreachContacts/new').set({ name: 'X' })
    await (['admin', 'committee'].includes(role) ? assertSucceeds(op) : assertFails(op))
  })

  it('only admin deletes a contact', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedRole(env, 'a1', 'admin')
    await seedDoc(env, 'outreachContacts/c1', { name: 'X' })
    await assertFails(as('c1').doc('outreachContacts/c1').delete())
    await assertSucceeds(as('a1').doc('outreachContacts/c1').delete())
  })

  it('nobody may write the apollo call ledger', async () => {
    await seedRole(env, 'a1', 'admin')
    await assertFails(as('a1').doc('apolloCallLog/x').set({ at: 1 }))
  })
})

describe('intel', () => {
  it.each(LEGACY_ROLES)('%s can read intel (hasAnyRole)', async (role) => {
    await seedRole(env, 'u1', role)
    await seedDoc(env, 'intel/i1', { company: 'X', createdBy: 'someone' })
    await assertSucceeds(as('u1').doc('intel/i1').get())
  })

  it('admin and committee create, stamping their own uid', async () => {
    for (const role of ['admin', 'committee']) {
      await seedRole(env, `u-${role}`, role)
      await assertSucceeds(as(`u-${role}`).doc(`intel/i-${role}`)
        .set({ company: 'X', createdBy: `u-${role}` }))
    }
  })

  it('cannot create intel attributed to someone else', async () => {
    await seedRole(env, 'c1', 'committee')
    await assertFails(as('c1').doc('intel/i1').set({ company: 'X', createdBy: 'other' }))
  })

  it('cannot update intel attributed to someone else', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedDoc(env, 'intel/i1', { company: 'X', createdBy: 'c1' })
    await assertFails(as('c1').doc('intel/i1').update({ company: 'Z', updatedBy: 'other' }))
    await assertSucceeds(as('c1').doc('intel/i1').update({ company: 'Z', updatedBy: 'c1' }))
  })

  it('tpo and faculty cannot write intel', async () => {
    for (const role of ['tpo', 'faculty_coordinator']) {
      await seedRole(env, `u-${role}`, role)
      await assertFails(as(`u-${role}`).doc(`intel/x-${role}`)
        .set({ company: 'X', createdBy: `u-${role}` }))
    }
  })

  it('only admin hard-deletes intel', async () => {
    await seedRole(env, 'c1', 'committee')
    await seedRole(env, 'a1', 'admin')
    await seedDoc(env, 'intel/i1', { company: 'X', createdBy: 'c1' })
    await assertFails(as('c1').doc('intel/i1').delete())
    await assertSucceeds(as('a1').doc('intel/i1').delete())
  })
})

describe('tpoProfiles — a TPO owns their own outreach', () => {
  it('a TPO reads and writes only their own profile', async () => {
    await seedRole(env, 'tpo1', 'tpo')
    await seedRole(env, 'tpo2', 'tpo')
    await seedDoc(env, 'tpoProfiles/tpo2', { email: 'tpo2@iift.edu' })
    await assertSucceeds(as('tpo1').doc('tpoProfiles/tpo1').set({ email: 'tpo1@iift.edu' }))
    await assertFails(as('tpo1').doc('tpoProfiles/tpo2').get())
    await assertFails(as('tpo1').doc('tpoProfiles/tpo2').update({ email: 'hacked' }))
  })

  it('admin and faculty can read any TPO profile; committee cannot', async () => {
    await seedDoc(env, 'tpoProfiles/tpo1', { email: 'tpo1@iift.edu' })
    for (const role of ['admin', 'faculty_coordinator']) {
      await seedRole(env, `u-${role}`, role)
      await assertSucceeds(as(`u-${role}`).doc('tpoProfiles/tpo1').get())
    }
    await seedRole(env, 'c1', 'committee')
    await assertFails(as('c1').doc('tpoProfiles/tpo1').get())
  })

  it('a TPO writes outreach entries stamped with their own uid', async () => {
    await seedRole(env, 'tpo1', 'tpo')
    await seedDoc(env, 'tpoProfiles/tpo1', { email: 'tpo1@iift.edu' })
    await assertSucceeds(as('tpo1').doc('tpoProfiles/tpo1/outreach/o1')
      .set({ company: 'X', createdBy: 'tpo1' }))
    await assertFails(as('tpo1').doc('tpoProfiles/tpo1/outreach/o2')
      .set({ company: 'X', createdBy: 'someone-else' }))
  })

  it('a TPO cannot write into another TPO’s outreach', async () => {
    await seedRole(env, 'tpo1', 'tpo')
    await seedDoc(env, 'tpoProfiles/tpo2', { email: 'tpo2@iift.edu' })
    await assertFails(as('tpo1').doc('tpoProfiles/tpo2/outreach/o1')
      .set({ company: 'X', createdBy: 'tpo1' }))
  })

  it('faculty can read TPO outreach but not write it', async () => {
    await seedRole(env, 'f1', 'faculty_coordinator')
    await seedDoc(env, 'tpoProfiles/tpo1/outreach/o1', { company: 'X', createdBy: 'tpo1' })
    await assertSucceeds(as('f1').doc('tpoProfiles/tpo1/outreach/o1').get())
    await assertFails(as('f1').doc('tpoProfiles/tpo1/outreach/o2')
      .set({ company: 'Y', createdBy: 'f1' }))
  })
})

describe('batches and opportunities', () => {
  it('every recognised role reads batches', async () => {
    await seedBatch(env)
    for (const role of LEGACY_ROLES) {
      await seedRole(env, `u-${role}`, role)
      await assertSucceeds(as(`u-${role}`).doc('batches/2026-2028').get())
    }
  })

  it('admin creates a batch; only a master admin deletes one', async () => {
    await seedRole(env, 'a1', 'admin')
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await assertSucceeds(as('a1').doc('batches/2027-2029').set({ cohort: '2027-2029' }))
    await seedBatch(env)
    await assertFails(as('a1').doc('batches/2026-2028').delete())
    await assertSucceeds(as('m1').doc('batches/2026-2028').delete())
  })

  it('any signed-in user reads opportunities; only admin writes', async () => {
    await seedDoc(env, 'opportunities/o1', { company: 'X' })
    await seedRole(env, 'c1', 'committee')
    await assertSucceeds(as('c1').doc('opportunities/o1').get())
    await assertFails(as('c1').doc('opportunities/o1').update({ company: 'Z' }))
    await seedRole(env, 'a1', 'admin')
    await assertSucceeds(as('a1').doc('opportunities/o1').update({ company: 'Z' }))
  })

  it('opportunity subcollections follow the same rule', async () => {
    await seedDoc(env, 'opportunities/o1/applicants/s1', { studentId: 's1' })
    await seedRole(env, 'c1', 'committee')
    await seedRole(env, 'a1', 'admin')
    await assertSucceeds(as('c1').doc('opportunities/o1/applicants/s1').get())
    await assertFails(as('c1').doc('opportunities/o1/applicants/s1').update({ stage: 'x' }))
    await assertSucceeds(as('a1').doc('opportunities/o1/applicants/s1').update({ stage: 'x' }))
  })
})

describe('userPrefs and the catch-all deny', () => {
  it('a user reads and writes only their own prefs', async () => {
    await seedRole(env, 'u1', 'committee')
    await assertSucceeds(as('u1').doc('userPrefs/u1').set({ cols: [] }))
    await assertFails(as('u1').doc('userPrefs/u2').set({ cols: [] }))
  })

  it('denies an unknown collection to everyone', async () => {
    await seedRole(env, 'm1', 'admin', { isMasterAdmin: true })
    await assertFails(as('m1').doc('somethingElse/x').set({ a: 1 }))
    await assertFails(as('m1').doc('somethingElse/x').get())
  })
})

// ── Privilege escalation (P1) ────────────────────────────────────────────────
// `allow create: if isAuthed() && request.auth.uid == uid` let ANY signed-in
// Google account write its own roles/{uid} as admin + master admin. The
// allowlist lived only in AuthContext, which is client code and cannot gate a
// direct SDK write. These pin the hole shut.
describe('roles/{uid} self-creation cannot be used to escalate', () => {
  it('refuses a stranger minting themselves master admin', async () => {
    await assertFails(
      env.authenticatedContext('attacker').firestore().doc('roles/attacker').set({
        role: 'admin', isMasterAdmin: true, email: 'attacker@evil.com',
      }),
    )
  })

  it('refuses a stranger minting themselves admin', async () => {
    await assertFails(
      env.authenticatedContext('attacker2').firestore().doc('roles/attacker2').set({
        role: 'admin', isMasterAdmin: false, email: 'attacker2@evil.com',
      }),
    )
  })

  it('refuses any role at all for an email not on the allowlist', async () => {
    for (const role of ['admin', 'committee', 'tpo', 'faculty_coordinator']) {
      await assertFails(
        env.authenticatedContext(`a_${role}`).firestore().doc(`roles/a_${role}`).set({
          role, email: `${role}@evil.com`,
        }),
      )
    }
  })

  it('refuses a self-granted office', async () => {
    await seedDoc(env, 'config/authorizedUsers', {
      emails: ['member@iift.edu'], roleMap: { 'member@iift_edu': 'committee' },
    })
    await assertFails(
      env.authenticatedContext('member', { email: 'member@iift.edu' })
        .firestore().doc('roles/member').set({
          role: 'committee', title: 'convener', email: 'member@iift.edu',
        }),
    )
  })

  it('refuses even an allow-listed user creating their own role doc', async () => {
    // Client creation is denied OUTRIGHT — there is no safe self-create,
    // because any version of it trusts something the client supplies.
    // Provisioning happens in the bootstrapOwnRole callable, which runs as
    // the Admin SDK and reads the role from config/authorizedUsers.
    await seedDoc(env, 'config/authorizedUsers', {
      emails: ['real@iift.edu'], roleMap: { 'real@iift_edu': 'committee' },
    })
    await assertFails(
      env.authenticatedContext('realuid', { email: 'real@iift.edu' })
        .firestore().doc('roles/realuid').set({
          role: 'committee', isMasterAdmin: false, email: 'real@iift.edu',
        }),
    )
  })

  it('refuses an allow-listed user claiming a HIGHER role than assigned', async () => {
    await seedDoc(env, 'config/authorizedUsers', {
      emails: ['greedy@iift.edu'], roleMap: { 'greedy@iift_edu': 'committee' },
    })
    await assertFails(
      env.authenticatedContext('greedyuid', { email: 'greedy@iift.edu' })
        .firestore().doc('roles/greedyuid').set({
          role: 'admin', isMasterAdmin: true, email: 'greedy@iift.edu',
        }),
    )
  })

  it('refuses writing a role doc for somebody else', async () => {
    await assertFails(
      env.authenticatedContext('u1').firestore().doc('roles/u2').set({ role: 'admin' }),
    )
  })
})

// ── Confidentiality (audit P1 #2, #3) ───────────────────────────────────────
// Salary figures are admin-only in permissions.js, but the rules returned the
// WHOLE student document to every hasRole() caller, so a direct SDK read
// bypassed fieldVisible entirely. Firestore cannot hide a field, so the
// figures move to a subcollection the rules gate on their own.
describe('student salary figures are not readable by the committee', () => {
  const PAY = { package: '32 LPA', ctcNotes: 'incl. joining bonus' }

  it('lets admin read the pay subdocument', async () => {
    await seedDoc(env, 'students/s1/pay/final', PAY)
    await seedRole(env, 'adm', 'admin')
    await assertSucceeds(as('adm').doc('students/s1/pay/final').get())
  })

  it('DENIES it to committee members and officers', async () => {
    await seedDoc(env, 'students/s1/pay/final', PAY)
    for (const [uid, role, extra] of [
      ['cm', 'committee', {}],
      ['cv', 'committee', { title: 'convener' }],
      ['tr', 'committee', { title: 'treasurer' }],
    ]) {
      await seedRole(env, uid, role, extra)
      await assertFails(as(uid).doc('students/s1/pay/final').get())
    }
  })

  it('DENIES it to tpo and faculty', async () => {
    await seedDoc(env, 'students/s1/pay/final', PAY)
    for (const role of ['tpo', 'faculty_coordinator']) {
      await seedRole(env, `p_${role}`, role)
      await assertFails(as(`p_${role}`).doc('students/s1/pay/final').get())
    }
  })

  it('denies LISTING the pay subcollection, not just one document', async () => {
    await seedDoc(env, 'students/s1/pay/final', PAY)
    await seedRole(env, 'cm2', 'committee')
    await assertFails(as('cm2').collection('students/s1/pay').get())
  })

  it('still lets the committee read the student record itself', async () => {
    await seedDoc(env, 'students/s1', studentDoc('2026-2028'))
    await seedRole(env, 'cm3', 'committee')
    await assertSucceeds(as('cm3').doc('students/s1').get())
  })

  it('refuses a committee member writing pay', async () => {
    await seedRole(env, 'cm4', 'committee')
    await assertFails(as('cm4').doc('students/s1/pay/final').set(PAY))
  })
})

describe('applicant data is not readable by every signed-in account', () => {
  const APPLICANT = { name: 'A Student', rollNo: 'X1', email: 'a@iift.edu' }

  it('lets committee roles read applicants', async () => {
    await seedDoc(env, 'opportunities/o1/applicants/a1', APPLICANT)
    for (const role of ['admin', 'committee']) {
      await seedRole(env, `ar_${role}`, role)
      await assertSucceeds(as(`ar_${role}`).doc('opportunities/o1/applicants/a1').get())
    }
  })

  it('DENIES applicants to a signed-in account with no role', async () => {
    await seedDoc(env, 'opportunities/o1/applicants/a1', APPLICANT)
    await assertFails(as('nobody').doc('opportunities/o1/applicants/a1').get())
  })

  it('DENIES the opportunity and its stages to a roleless account', async () => {
    await seedDoc(env, 'opportunities/o1', { title: 'Drive' })
    await seedDoc(env, 'opportunities/o1/stages/s1', { name: 'Round 1' })
    await assertFails(as('nobody2').doc('opportunities/o1').get())
    await assertFails(as('nobody2').doc('opportunities/o1/stages/s1').get())
  })

  it('DENIES the collection-group applicant query to a roleless account', async () => {
    await seedDoc(env, 'opportunities/o1/applicants/a1', APPLICANT)
    await assertFails(as('nobody3').collectionGroup('applicants').get())
  })
})

// ── Suspension must actually revoke (audit P1 #4) ───────────────────────────
// deactivateMember set active:false and revoked refresh tokens, but the rules
// never tested `active`, so an existing ID token kept working until it
// expired — up to an hour of full access after being suspended.
describe('a suspended account has no access at all', () => {
  const SUSPENDED = { active: false }

  it('cannot read students', async () => {
    await seedDoc(env, 'students/s9', studentDoc('2026-2028'))
    await seedRole(env, 'sus_cm', 'committee', SUSPENDED)
    await assertFails(as('sus_cm').doc('students/s9').get())
  })

  it('cannot read intel or opportunities', async () => {
    await seedDoc(env, 'intel/i1', { recruiterName: 'X', _deleted: false })
    await seedDoc(env, 'opportunities/o9', { title: 'Drive' })
    await seedRole(env, 'sus_cm2', 'committee', SUSPENDED)
    await assertFails(as('sus_cm2').doc('intel/i1').get())
    await assertFails(as('sus_cm2').doc('opportunities/o9').get())
  })

  it('cannot write anything, even as a suspended admin', async () => {
    await seedBatch(env, '2026-2028')
    await seedRole(env, 'sus_adm', 'admin', SUSPENDED)
    await assertFails(as('sus_adm').doc('students/s_new9').set(studentDoc('2026-2028')))
  })

  it('cannot approve, even as a suspended officer', async () => {
    await seedDoc(env, 'pendingChanges/p9', { proposedBy: 'other', status: 'pending', type: 'place' })
    await seedRole(env, 'sus_cv', 'committee', { title: 'convener', active: false })
    await assertFails(
      as('sus_cv').doc('pendingChanges/p9').update({ status: 'approved', approvedBy: 'sus_cv' }),
    )
  })

  it('cannot manage people, even as a suspended master admin', async () => {
    await seedDoc(env, 'roles/victim', { role: 'committee', email: 'v@iift.edu' })
    await seedRole(env, 'sus_master', 'admin', { isMasterAdmin: true, active: false })
    await assertFails(as('sus_master').doc('roles/victim').update({ role: 'admin' }))
  })

  it('still works for an account with active left unset (the normal case)', async () => {
    await seedDoc(env, 'students/s10', studentDoc('2026-2028'))
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('roles/plain').set({ role: 'committee', email: 'p@iift.edu' })
    })
    await assertSucceeds(as('plain').doc('students/s10').get())
  })
})

// ── Proposal type is enforced server-side (audit P1 #5) ─────────────────────
// Creation checked the submitter and the status but NOT the change type, so a
// committee member could hand-craft a clearAll or import proposal that the UI
// only offers to admins — and an unwitting admin might then approve it.
describe('a committee member cannot craft a proposal they may not make', () => {
  const propose = (uid, type) => as(uid).collection('pendingChanges').add({
    proposedBy: uid, status: 'pending', type,
  })

  it('allows the everyday proposals', async () => {
    await seedRole(env, 'cmp', 'committee')
    for (const type of ['place', 'unplace', 'delete']) {
      await assertSucceeds(propose('cmp', type))
    }
  })

  it('REFUSES clearAll and import from a committee member', async () => {
    await seedRole(env, 'cmp2', 'committee')
    for (const type of ['clearAll', 'import']) {
      await assertFails(propose('cmp2', type))
    }
  })

  it('still lets an admin propose those', async () => {
    await seedRole(env, 'admp', 'admin')
    for (const type of ['clearAll', 'import']) {
      await assertSucceeds(propose('admp', type))
    }
  })

  it('refuses an unrecognised type from anyone', async () => {
    await seedRole(env, 'admp2', 'admin')
    await assertFails(propose('admp2', 'wipeEverything'))
  })
})

// ── Primary SPOC ────────────────────────────────────────────────────────────
describe('marking a primary SPOC cannot rewrite contact details', () => {
  const CONTACT = {
    name: 'A Person', company: 'Acme', email: 'a@acme.com',
    phone: '9876543210', isPrimarySpoc: false,
  }

  it('lets a committee member mark a SPOC', async () => {
    await seedDoc(env, 'outreachContacts/c1', CONTACT)
    await seedRole(env, 'spoc_cm', 'committee')
    await assertSucceeds(as('spoc_cm').doc('outreachContacts/c1').update({
      isPrimarySpoc: true, spocMarkedBy: 'spoc_cm', spocMarkedAt: new Date(),
    }))
  })

  it('lets them clear it again', async () => {
    await seedDoc(env, 'outreachContacts/c1', { ...CONTACT, isPrimarySpoc: true })
    await seedRole(env, 'spoc_cm2', 'committee')
    await assertSucceeds(as('spoc_cm2').doc('outreachContacts/c1').update({
      isPrimarySpoc: false, spocMarkedBy: 'spoc_cm2', spocMarkedAt: new Date(),
    }))
  })

  it('REFUSES a phone number change smuggled in with the SPOC flag', async () => {
    await seedDoc(env, 'outreachContacts/c1', CONTACT)
    await seedRole(env, 'spoc_cm3', 'committee')
    await assertFails(as('spoc_cm3').doc('outreachContacts/c1').update({
      isPrimarySpoc: true, spocMarkedBy: 'spoc_cm3', phone: '0000000000',
    }))
  })

  it('REFUSES an email change smuggled in with the SPOC flag', async () => {
    await seedDoc(env, 'outreachContacts/c1', CONTACT)
    await seedRole(env, 'spoc_cm4', 'committee')
    await assertFails(as('spoc_cm4').doc('outreachContacts/c1').update({
      isPrimarySpoc: true, email: 'attacker@evil.com',
    }))
  })

  it('refuses a SPOC mark from a role outside the committee', async () => {
    await seedDoc(env, 'outreachContacts/c1', CONTACT)
    for (const role of ['tpo', 'faculty_coordinator']) {
      await seedRole(env, `spoc_${role}`, role)
      await assertFails(as(`spoc_${role}`).doc('outreachContacts/c1').update({
        isPrimarySpoc: true, spocMarkedBy: `spoc_${role}`,
      }))
    }
  })

  it('still lets the committee do a normal full-contact write', async () => {
    // Enrichment rewrites the whole document; that path must keep working.
    await seedRole(env, 'spoc_cm5', 'committee')
    await assertSucceeds(as('spoc_cm5').doc('outreachContacts/c2').set(CONTACT))
  })
})

// ── Important flag ──────────────────────────────────────────────────────────
// Independent of primary SPOC: a company has exactly one SPOC, but any number
// of people can be important, and someone can be important WITHOUT being
// their company's SPOC.
describe('marking a contact important cannot rewrite contact details', () => {
  const CONTACT = {
    name: 'A Person', company: 'Acme', email: 'a@acme.com',
    phone: '9876543210', isPrimarySpoc: false, isImportant: false,
  }

  it('lets a committee member mark and unmark important', async () => {
    await seedDoc(env, 'outreachContacts/i1', CONTACT)
    await seedRole(env, 'imp_cm', 'committee')
    await assertSucceeds(as('imp_cm').doc('outreachContacts/i1').update({
      isImportant: true, importantMarkedBy: 'imp_cm', importantMarkedAt: new Date(),
    }))
    await assertSucceeds(as('imp_cm').doc('outreachContacts/i1').update({
      isImportant: false, importantMarkedBy: 'imp_cm', importantMarkedAt: new Date(),
    }))
  })

  it('REFUSES a phone change smuggled in with the important flag', async () => {
    await seedDoc(env, 'outreachContacts/i1', CONTACT)
    await seedRole(env, 'imp_cm2', 'committee')
    await assertFails(as('imp_cm2').doc('outreachContacts/i1').update({
      isImportant: true, phone: '0000000000',
    }))
  })

  it('refuses it from a role outside the committee', async () => {
    await seedDoc(env, 'outreachContacts/i1', CONTACT)
    await seedRole(env, 'imp_tpo', 'tpo')
    await assertFails(as('imp_tpo').doc('outreachContacts/i1').update({
      isImportant: true, importantMarkedBy: 'imp_tpo',
    }))
  })

  it('allows both flags to move together, and nothing else', async () => {
    // Promoting someone to SPOC while also marking them important is one
    // reasonable action; it still must not touch contact details.
    await seedDoc(env, 'outreachContacts/i1', CONTACT)
    await seedRole(env, 'imp_cm3', 'committee')
    await assertSucceeds(as('imp_cm3').doc('outreachContacts/i1').update({
      isPrimarySpoc: true, isImportant: true, spocMarkedBy: 'imp_cm3',
    }))
  })

  it('the two flags are independent — important without being SPOC', async () => {
    await seedDoc(env, 'outreachContacts/i1', { ...CONTACT, isPrimarySpoc: false })
    await seedRole(env, 'imp_cm4', 'committee')
    await assertSucceeds(as('imp_cm4').doc('outreachContacts/i1').update({ isImportant: true }))
  })
})
