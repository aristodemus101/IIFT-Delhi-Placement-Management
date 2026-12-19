/**
 * IAM callable tests (docs/IAM.md §3).
 *
 * Drives each callable's handler directly with a synthetic request, against the
 * Firestore emulator. firebase-admin's Auth emulator is not started, so
 * getUserByEmail / revokeRefreshTokens are stubbed — what these assert is the
 * authorization logic, the lockout guards, the allowlist bookkeeping and the
 * audit trail, none of which depend on real Auth.
 */
import { describe, it, expect, afterAll, beforeEach } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'
process.env.GCLOUD_PROJECT = 'placement-iam-fn-test'

// Load firebase-admin from functions/node_modules — the same copy
// functions/iam.js resolves, so the app registry is shared.
const req = createRequire(path.resolve('functions/') + '/')
const { initializeApp, getApps, deleteApp } = req('firebase-admin/app')
const { getFirestore, Timestamp } = req('firebase-admin/firestore')

if (!getApps().length) initializeApp({ projectId: 'placement-iam-fn-test' })
const db = getFirestore()

// ── Auth stub ────────────────────────────────────────────────────────────────
// functions/iam.js reaches Auth through an injectable accessor
// (__setAuthForTests) because vi.mock does not intercept a CommonJS require().
// Auth is only used to look a user up by email and revoke refresh tokens, so a
// stub exercises the real code paths without needing credentials.
const authState = { usersByEmail: {}, revoked: [] }

const iam = req('./iam.js')

iam.__setAuthForTests({
  getUserByEmail: async (email) => {
    const u = authState.usersByEmail[String(email).toLowerCase()]
    if (!u) { const e = new Error('no user'); e.code = 'auth/user-not-found'; throw e }
    return u
  },
  revokeRefreshTokens: async (uid) => { authState.revoked.push(uid) },
  setCustomUserClaims: async () => {},
})

const call = (fn, data, auth) => fn.run({ data, auth })
const asUid = (uid, email) => ({ uid, token: { email } })
const MASTER = asUid('master-1', 'master@iift.edu')

const haveUser = (uid, email) => { authState.usersByEmail[email] = { uid, email, displayName: '' } }
const auditEntries = async () =>
  (await db.collection('auditLog').where('source', '==', 'iam').get()).docs.map(d => d.data())
const expectRejects = (p, code) => expect(p).rejects.toMatchObject({ code })

async function wipe() {
  for (const c of ['roles', 'pcGroups', 'auditLog', 'config']) {
    const snap = await db.collection(c).get()
    await Promise.all(snap.docs.map(d => d.ref.delete()))
  }
  authState.usersByEmail = {}
  authState.revoked = []
}

const seedRoleDoc = (uid, data) => db.doc(`roles/${uid}`).set({
  email: `${uid}@iift.edu`, displayName: uid, isMasterAdmin: false, ...data,
})

const seedGroup = (groupId = 'PC2628', active = true) => db.doc(`pcGroups/${groupId}`).set({
  groupId, label: 'PC 2026-2028', startYear: 2026, endYear: 2028, active,
  // As createPcGroup writes it: end of June in the ending year.
  tenureEnd: Timestamp.fromDate(new Date(Date.UTC(2028, 5, 30, 23, 59, 59, 999))),
})

beforeEach(wipe)
afterAll(async () => { await wipe(); await Promise.all(getApps().map(a => deleteApp(a))) })

// ── Authority ────────────────────────────────────────────────────────────────
describe('requireMasterAdmin — authority comes from Firestore, not the token', () => {
  it('rejects an unauthenticated caller', async () => {
    await expectRejects(call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, null),
      'unauthenticated')
  })

  it('rejects a caller with no roles document', async () => {
    await expectRejects(
      call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, asUid('ghost', 'g@iift.edu')),
      'permission-denied')
  })

  it('rejects a plain admin who is not a master admin', async () => {
    await seedRoleDoc('a1', { role: 'admin', isMasterAdmin: false })
    await expectRejects(
      call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, asUid('a1', 'a1@iift.edu')),
      'permission-denied')
  })

  it.each(['committee', 'convener', 'treasurer', 'assistant_convener', 'tpo', 'faculty_coordinator'])(
    'rejects %s for every IAM mutation', async (role) => {
      await seedRoleDoc('u1', { role })
      await seedGroup()
      const who = asUid('u1', 'u1@iift.edu')
      await expectRejects(call(iam.createPcGroup, { startYear: 2027, endYear: 2029 }, who), 'permission-denied')
      await expectRejects(call(iam.upsertMember, { email: 'x@iift.edu', role: 'committee', groupId: 'PC2628' }, who), 'permission-denied')
      await expectRejects(call(iam.deactivateMember, { uid: 'u1' }, who), 'permission-denied')
      await expectRejects(call(iam.deactivatePcGroup, { groupId: 'PC2628' }, who), 'permission-denied')
    })

  // A revoked master admin whose browser still holds a valid token.
  it('rejects a DEACTIVATED master admin', async () => {
    await seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true, active: false })
    await expectRejects(call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER),
      'permission-denied')
  })

  it('accepts an active master admin', async () => {
    await seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true })
    await expect(call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER))
      .resolves.toMatchObject({ groupId: 'PC2628' })
  })

  // isMasterAdmin is a flag, not a role: a convener can hold it.
  it('accepts a non-admin role that carries the master flag', async () => {
    await seedRoleDoc('master-1', { role: 'convener', isMasterAdmin: true, groupId: 'PC2527' })
    await expect(call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER))
      .resolves.toMatchObject({ groupId: 'PC2628' })
  })
})

// ── createPcGroup ────────────────────────────────────────────────────────────
describe('createPcGroup', () => {
  beforeEach(() => seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true }))

  it('derives id, label and June tenure end from the years', async () => {
    const r = await call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER)
    expect(r).toMatchObject({ groupId: 'PC2628', label: 'PC 2026-2028' })
    const g = (await db.doc('pcGroups/PC2628').get()).data()
    expect(g.active).toBe(true)
    expect(g.createdBy).toBe('master-1')
    expect(g.tenureEnd.toDate().toISOString()).toBe('2028-06-30T23:59:59.999Z')
  })

  it('matches the ids from the brief', async () => {
    expect((await call(iam.createPcGroup, { startYear: 2025, endYear: 2027 }, MASTER)).groupId)
      .toBe('PC2527')
  })

  it('refuses a duplicate', async () => {
    await call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER)
    await expectRejects(call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER),
      'already-exists')
  })

  it.each([
    [{ startYear: 2028, endYear: 2026 }, 'backwards'],
    [{ startYear: 2026, endYear: 2026 }, 'zero length'],
    [{ startYear: 2026, endYear: 2040 }, 'absurd span'],
    [{ startYear: 1900, endYear: 1902 }, 'out of range'],
    [{ startYear: 'x', endYear: 2028 }, 'not a number'],
    [{}, 'missing'],
  ])('rejects %j (%s)', async (data) => {
    await expectRejects(call(iam.createPcGroup, data, MASTER), 'invalid-argument')
  })

  it('writes exactly one audit entry', async () => {
    await call(iam.createPcGroup, { startYear: 2026, endYear: 2028 }, MASTER)
    const entries = await auditEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      action: 'createPcGroup', actorUid: 'master-1', targetGroupId: 'PC2628',
    })
  })
})

// ── upsertMember ─────────────────────────────────────────────────────────────
describe('upsertMember', () => {
  beforeEach(async () => {
    await seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true })
    await seedGroup()
  })

  it('creates a member and records the cohort + tenure', async () => {
    haveUser('new-uid', 'aditi_d28@iift.edu')
    const r = await call(iam.upsertMember,
      { email: 'Aditi_D28@IIFT.edu', role: 'committee', groupId: 'PC2628' }, MASTER)
    expect(r).toMatchObject({ status: 'created', uid: 'new-uid', role: 'committee' })

    const d = (await db.doc('roles/new-uid').get()).data()
    expect(d).toMatchObject({ role: 'committee', groupId: 'PC2628', active: true })
    expect(d.email).toBe('aditi_d28@iift.edu')      // normalized
    expect(d.isMasterAdmin).toBe(false)
    expect(d.tenureEnd).toBeTruthy()
  })

  it('stores null tenure when the committee has none recorded', async () => {
    await db.doc('pcGroups/PC2729').set({
      groupId: 'PC2729', label: 'PC 2027-2029', startYear: 2027, endYear: 2029, active: true,
    })
    haveUser('u9', 'u9@iift.edu')
    await call(iam.upsertMember, { email: 'u9@iift.edu', role: 'committee', groupId: 'PC2729' }, MASTER)
    expect((await db.doc('roles/u9').get()).data().tenureEnd).toBeNull()
  })

  it.each(['convener', 'treasurer', 'assistant_convener'])('assigns the %s office', async (role) => {
    haveUser(`u-${role}`, `${role}@iift.edu`)
    await expect(call(iam.upsertMember,
      { email: `${role}@iift.edu`, role, groupId: 'PC2628' }, MASTER))
      .resolves.toMatchObject({ role, groupId: 'PC2628' })
  })

  it('adds the person to the sign-in allowlist and roleMap', async () => {
    haveUser('u1', 'rohan_ba28@iift.edu')
    await call(iam.upsertMember,
      { email: 'rohan_ba28@iift.edu', role: 'convener', groupId: 'PC2628' }, MASTER)
    const cfg = (await db.doc('config/authorizedUsers').get()).data()
    expect(cfg.emails).toContain('rohan_ba28@iift.edu')
    // Dots become underscores: Firestore map keys cannot contain dots.
    expect(cfg.roleMap['rohan_ba28@iift_edu']).toBe('convener')
  })

  it('invites someone who has never signed in — allowlist only, no role doc', async () => {
    const r = await call(iam.upsertMember,
      { email: 'future@iift.edu', role: 'committee', groupId: 'PC2628' }, MASTER)
    expect(r).toMatchObject({ status: 'invited', email: 'future@iift.edu' })
    const cfg = (await db.doc('config/authorizedUsers').get()).data()
    expect(cfg.emails).toContain('future@iift.edu')
    expect(cfg.roleMap['future@iift_edu']).toBe('committee')
    // Only the master admin's own role doc exists.
    expect((await db.collection('roles').get()).size).toBe(1)
  })

  it('preserves an existing allowlist rather than overwriting it', async () => {
    await db.doc('config/authorizedUsers').set({
      emails: ['existing@iift.edu'], roleMap: { 'existing@iift_edu': 'tpo' },
    })
    await call(iam.upsertMember, { email: 'new@iift.edu', role: 'committee', groupId: 'PC2628' }, MASTER)
    const cfg = (await db.doc('config/authorizedUsers').get()).data()
    expect(cfg.emails).toEqual(expect.arrayContaining(['existing@iift.edu', 'new@iift.edu']))
    expect(cfg.roleMap['existing@iift_edu']).toBe('tpo')
  })

  it('does not duplicate an email already on the allowlist', async () => {
    haveUser('u1', 'dup@iift.edu')
    await call(iam.upsertMember, { email: 'dup@iift.edu', role: 'committee', groupId: 'PC2628' }, MASTER)
    await call(iam.upsertMember, { email: 'dup@iift.edu', role: 'convener', groupId: 'PC2628' }, MASTER)
    const cfg = (await db.doc('config/authorizedUsers').get()).data()
    expect(cfg.emails.filter(e => e === 'dup@iift.edu')).toHaveLength(1)
    expect(cfg.roleMap['dup@iift_edu']).toBe('convener')
  })

  it('revokes tokens when a role changes, so the new role takes effect at once', async () => {
    haveUser('u1', 'u1@iift.edu')
    await call(iam.upsertMember, { email: 'u1@iift.edu', role: 'committee', groupId: 'PC2628' }, MASTER)
    authState.revoked = []
    await call(iam.upsertMember, { email: 'u1@iift.edu', role: 'convener', groupId: 'PC2628' }, MASTER)
    expect(authState.revoked).toContain('u1')
  })

  it.each(['superadmin', 'Committee', 'convenor', '', null, 'constructor'])(
    'rejects the unknown role %j', async (role) => {
      haveUser('u1', 'u1@iift.edu')
      await expectRejects(call(iam.upsertMember,
        { email: 'u1@iift.edu', role, groupId: 'PC2628' }, MASTER), 'invalid-argument')
    })

  it.each(['notanemail', '@iift.edu', 'a b@x.com', ''])(
    'rejects the malformed email %j', async (email) => {
      await expectRejects(call(iam.upsertMember,
        { email, role: 'committee', groupId: 'PC2628' }, MASTER), 'invalid-argument')
    })

  it('requires a committee for PC roles', async () => {
    haveUser('u1', 'u1@iift.edu')
    await expectRejects(call(iam.upsertMember,
      { email: 'u1@iift.edu', role: 'committee' }, MASTER), 'invalid-argument')
  })

  it.each(['admin', 'tpo', 'faculty_coordinator'])(
    'forbids a committee on the standing role %s', async (role) => {
      haveUser('u1', 'u1@iift.edu')
      await expectRejects(call(iam.upsertMember,
        { email: 'u1@iift.edu', role, groupId: 'PC2628' }, MASTER), 'invalid-argument')
    })

  it('accepts a standing role with no committee', async () => {
    haveUser('u1', 'tpo@iift.edu')
    const r = await call(iam.upsertMember, { email: 'tpo@iift.edu', role: 'tpo' }, MASTER)
    expect(r).toMatchObject({ role: 'tpo', groupId: null })
    expect((await db.doc('roles/u1').get()).data().groupId).toBeNull()
  })

  it('refuses an unknown or ended committee', async () => {
    haveUser('u1', 'u1@iift.edu')
    await expectRejects(call(iam.upsertMember,
      { email: 'u1@iift.edu', role: 'committee', groupId: 'PC9999' }, MASTER), 'not-found')
    await seedGroup('PC2325', false)
    await expectRejects(call(iam.upsertMember,
      { email: 'u1@iift.edu', role: 'committee', groupId: 'PC2325' }, MASTER), 'failed-precondition')
  })

  // An ordinary role change must never silently grant or drop master access.
  it('leaves isMasterAdmin untouched unless explicitly supplied', async () => {
    await seedRoleDoc('u1', { role: 'admin', isMasterAdmin: true })
    await seedRoleDoc('master-2', { role: 'admin', isMasterAdmin: true })
    haveUser('u1', 'u1@iift.edu')
    await call(iam.upsertMember, { email: 'u1@iift.edu', role: 'convener', groupId: 'PC2628' }, MASTER)
    expect((await db.doc('roles/u1').get()).data().isMasterAdmin).toBe(true)
  })

  it('refuses to remove the last master admin', async () => {
    await seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true, email: 'master@iift.edu' })
    haveUser('master-1', 'master@iift.edu')
    await expectRejects(call(iam.upsertMember,
      { email: 'master@iift.edu', role: 'committee', groupId: 'PC2628', isMasterAdmin: false }, MASTER),
    'failed-precondition')
    expect((await db.doc('roles/master-1').get()).data().isMasterAdmin).toBe(true)
  })

  it('allows removing master access when another master remains', async () => {
    await seedRoleDoc('master-2', { role: 'admin', isMasterAdmin: true, email: 'm2@iift.edu' })
    haveUser('master-2', 'm2@iift.edu')
    await expect(call(iam.upsertMember,
      { email: 'm2@iift.edu', role: 'convener', groupId: 'PC2628', isMasterAdmin: false }, MASTER))
      .resolves.toMatchObject({ role: 'convener' })
    expect((await db.doc('roles/master-2').get()).data().isMasterAdmin).toBe(false)
  })

  it('audits every change', async () => {
    haveUser('u1', 'u1@iift.edu')
    await call(iam.upsertMember, { email: 'u1@iift.edu', role: 'committee', groupId: 'PC2628' }, MASTER)
    const entries = await auditEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ action: 'upsertMember', targetEmail: 'u1@iift.edu' })
  })
})

// ── deactivateMember ─────────────────────────────────────────────────────────
describe('deactivateMember', () => {
  beforeEach(() => seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true }))

  it('deactivates, de-allowlists and revokes tokens', async () => {
    await seedRoleDoc('c1', { role: 'convener', groupId: 'PC2628', email: 'c1@iift.edu' })
    await db.doc('config/authorizedUsers').set({
      emails: ['c1@iift.edu', 'other@iift.edu'],
      roleMap: { 'c1@iift_edu': 'convener', 'other@iift_edu': 'tpo' },
    })

    await call(iam.deactivateMember, { uid: 'c1' }, MASTER)

    expect((await db.doc('roles/c1').get()).data().active).toBe(false)
    const cfg = (await db.doc('config/authorizedUsers').get()).data()
    // Removed from the allowlist, or they would be re-bootstrapped on next login.
    expect(cfg.emails).not.toContain('c1@iift.edu')
    expect(cfg.emails).toContain('other@iift.edu')
    expect(cfg.roleMap['c1@iift_edu']).toBeUndefined()
    expect(cfg.roleMap['other@iift_edu']).toBe('tpo')
    expect(authState.revoked).toContain('c1')
  })

  it('refuses to deactivate the last master admin', async () => {
    await expectRejects(call(iam.deactivateMember, { uid: 'master-1' }, MASTER),
      'failed-precondition')
    expect((await db.doc('roles/master-1').get()).data().active).not.toBe(false)
  })

  it('allows it when another master admin remains', async () => {
    await seedRoleDoc('master-2', { role: 'admin', isMasterAdmin: true })
    await expect(call(iam.deactivateMember, { uid: 'master-2' }, MASTER)).resolves.toBeTruthy()
  })

  it('404s on an unknown member', async () => {
    await expectRejects(call(iam.deactivateMember, { uid: 'nobody' }, MASTER), 'not-found')
  })

  it('audits the removal', async () => {
    await seedRoleDoc('c1', { role: 'committee', groupId: 'PC2628', email: 'c1@iift.edu' })
    await call(iam.deactivateMember, { uid: 'c1' }, MASTER)
    expect((await auditEntries())[0]).toMatchObject({
      action: 'deactivateMember', targetUid: 'c1',
    })
  })
})

// ── deactivatePcGroup ────────────────────────────────────────────────────────
describe('deactivatePcGroup — end of tenure', () => {
  beforeEach(async () => {
    await seedRoleDoc('master-1', { role: 'admin', isMasterAdmin: true })
    await seedGroup()
  })

  it('ends the committee and everyone in it, leaving other cohorts alone', async () => {
    await seedRoleDoc('m1', { role: 'committee', groupId: 'PC2628' })
    await seedRoleDoc('m2', { role: 'convener', groupId: 'PC2628' })
    await seedRoleDoc('other', { role: 'committee', groupId: 'PC2527' })

    const r = await call(iam.deactivatePcGroup, { groupId: 'PC2628' }, MASTER)
    expect(r.deactivatedMembers).toBe(2)

    expect((await db.doc('pcGroups/PC2628').get()).data().active).toBe(false)
    expect((await db.doc('roles/m1').get()).data().active).toBe(false)
    expect((await db.doc('roles/m2').get()).data().active).toBe(false)
    expect((await db.doc('roles/other').get()).data().active).not.toBe(false)

    expect(authState.revoked).toEqual(expect.arrayContaining(['m1', 'm2']))
    expect(authState.revoked).not.toContain('other')
  })

  it('does not re-deactivate someone already inactive', async () => {
    await seedRoleDoc('m1', { role: 'committee', groupId: 'PC2628', active: false })
    const r = await call(iam.deactivatePcGroup, { groupId: 'PC2628' }, MASTER)
    expect(r.deactivatedMembers).toBe(0)
  })

  it('refuses if it would remove the last master admin', async () => {
    await db.doc('roles/master-1').set(
      { role: 'admin', isMasterAdmin: true, groupId: 'PC2628', email: 'master@iift.edu' })
    await expectRejects(call(iam.deactivatePcGroup, { groupId: 'PC2628' }, MASTER),
      'failed-precondition')
    // Nothing partially applied.
    expect((await db.doc('pcGroups/PC2628').get()).data().active).toBe(true)
  })

  it('404s on an unknown committee and refuses one already ended', async () => {
    await expectRejects(call(iam.deactivatePcGroup, { groupId: 'PC9999' }, MASTER), 'not-found')
    await seedGroup('PC2325', false)
    await expectRejects(call(iam.deactivatePcGroup, { groupId: 'PC2325' }, MASTER),
      'failed-precondition')
  })

  it.each(['nope', 'pc2628', 'PC26280', ''])('rejects the malformed id %j', async (groupId) => {
    await expectRejects(call(iam.deactivatePcGroup, { groupId }, MASTER), 'invalid-argument')
  })

  it('audits the cascade with the member count', async () => {
    await seedRoleDoc('m1', { role: 'committee', groupId: 'PC2628' })
    await call(iam.deactivatePcGroup, { groupId: 'PC2628' }, MASTER)
    const e = (await auditEntries())[0]
    expect(e).toMatchObject({ action: 'deactivatePcGroup', targetGroupId: 'PC2628' })
    expect(e.after.deactivatedMembers).toBe(1)
  })
})

// ── Model parity ─────────────────────────────────────────────────────────────
describe('the functions copy of the role model matches src/lib/iam.js', () => {
  it('knows the same roles', async () => {
    const client = await import('../../src/lib/iam.js')
    expect([...iam._internal.ALL_ROLES].sort()).toEqual([...client.ALL_ROLES].sort())
  })

  it('agrees on which roles need a committee', async () => {
    const client = await import('../../src/lib/iam.js')
    for (const role of iam._internal.ALL_ROLES) {
      expect(iam._internal.requiresGroup(role)).toBe(client.requiresGroup(role))
    }
  })

  it('agrees on the three offices', async () => {
    const client = await import('../../src/lib/iam.js')
    expect([...iam._internal.PC_OFFICER_ROLES].sort())
      .toEqual([...client.PC_OFFICER_ROLES].sort())
  })
})
