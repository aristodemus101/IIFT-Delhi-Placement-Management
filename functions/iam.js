/**
 * IAM callables — the only way PC groups and committee membership are mutated.
 *
 * Why callables rather than client writes (docs/IAM.md §3): each of these
 * re-derives the caller's authority from FIRESTORE, never from the caller's
 * own custom claims or anything in request.data. firestore.rules denies client
 * writes to pcGroups outright, so routing membership changes through here is
 * what makes the lockout guards and the audit entries unskippable.
 *
 * This module does NOT call initializeApp() — index.js owns that and requires
 * this file afterwards.
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore')
const { getAuth } = require('firebase-admin/auth')

const REGION = 'asia-south1'

// Mirror of src/lib/iam.js. Kept in sync by src/__tests__/iam.test.js, which
// reads this file's exported tables.
// Offices a committee member can hold. These are TITLES, not roles: every
// officer is a Committee Member first (docs/IAM.md §2.2).
const PC_TITLES = ['convener', 'treasurer', 'assistant_convener']
// Legacy: the same three also exist as roles on older docs. Still accepted.
const PC_OFFICER_ROLES = [...PC_TITLES]
const PC_ROLES = [...PC_OFFICER_ROLES, 'committee']
const STANDING_ROLES = ['admin', 'tpo', 'faculty_coordinator']
const ALL_ROLES = [...PC_ROLES, ...STANDING_ROLES]

const GROUP_ID_RE = /^PC\d{4}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_LABEL = 120
const MAX_NAME = 200
const MAX_EMAIL = 320

const db = () => getFirestore()

// Auth is reached through this indirection so tests can substitute a stub.
// Vitest's vi.mock does not intercept a CommonJS require(), and these
// functions only use Auth to look a user up by email and to revoke refresh
// tokens — neither of which needs real credentials to be exercised.
let authImpl = null
const authService = () => authImpl || getAuth()
// Only exposed under the emulator / test runner, never in a deployed runtime.
if (process.env.FUNCTIONS_EMULATOR || process.env.NODE_ENV === 'test' || process.env.VITEST) {
  exports.__setAuthForTests = (impl) => { authImpl = impl }
}

const requiresGroup = (role) => PC_ROLES.includes(role)

function requireRole(role) {
  if (!ALL_ROLES.includes(role)) {
    // Closed enum: a typo must never mint a member with unreviewable power.
    throw new HttpsError('invalid-argument',
      `Unknown role "${role}". Expected one of: ${ALL_ROLES.join(', ')}.`)
  }
  return role
}

function normalizeEmail(email) {
  const e = String(email || '').trim().toLowerCase()
  if (!e || e.length > MAX_EMAIL || !EMAIL_RE.test(e)) {
    throw new HttpsError('invalid-argument', `Not a valid email address: ${email}`)
  }
  return e
}

function requireString(v, field, max) {
  const s = String(v == null ? '' : v).trim()
  if (!s) throw new HttpsError('invalid-argument', `${field} is required.`)
  if (s.length > max) throw new HttpsError('invalid-argument', `${field} is too long.`)
  return s
}

function requireGroupId(v) {
  const id = requireString(v, 'groupId', 16)
  if (!GROUP_ID_RE.test(id)) {
    throw new HttpsError('invalid-argument', `Invalid committee id: ${id}.`)
  }
  return id
}

/**
 * Authorize the caller as an ACTIVE master admin by reading roles/{uid}.
 *
 * Deliberately ignores request.auth.token: a revoked master admin whose
 * browser still holds an hour-old token is rejected because their Firestore
 * document is what decides. This mirrors isMasterAdmin() in firestore.rules.
 */
async function requireMasterAdmin(request) {
  const uid = request.auth && request.auth.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.')

  const snap = await db().doc(`roles/${uid}`).get()
  if (!snap.exists) throw new HttpsError('permission-denied', 'Not authorized.')

  const d = snap.data() || {}
  if (d.isMasterAdmin !== true || d.active === false) {
    throw new HttpsError('permission-denied', 'Not authorized.')
  }
  return { uid, email: d.email || (request.auth.token && request.auth.token.email) || '' }
}

/** Append-only audit entry, written for every mutation here. */
async function audit(actor, action, target, before, after) {
  await db().collection('auditLog').add({
    at: FieldValue.serverTimestamp(),
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    action,
    source: 'iam',
    ...target,
    before: before || null,
    after: after || null,
  })
}

/**
 * Is there another active master admin besides `excludeUid`?
 *
 * The lockout guard. Demoting or deactivating the last master admin would
 * leave nobody able to manage people, and recovery would mean hand-editing
 * Firestore.
 */
async function otherMasterAdminExists(excludeUid) {
  const snap = await db().collection('roles').where('isMasterAdmin', '==', true).get()
  return snap.docs.some((doc) => doc.id !== excludeUid && (doc.data() || {}).active !== false)
}

const opts = { region: REGION, invoker: 'public' }

// ── createPcGroup ────────────────────────────────────────────────────────────
exports.createPcGroup = onCall(opts, async (request) => {
  const actor = await requireMasterAdmin(request)
  const d = request.data || {}

  const startYear = Number(d.startYear)
  const endYear = Number(d.endYear)
  if (!Number.isInteger(startYear) || !Number.isInteger(endYear)) {
    throw new HttpsError('invalid-argument', 'startYear and endYear must be whole years.')
  }
  if (endYear <= startYear || endYear - startYear > 5) {
    throw new HttpsError('invalid-argument', 'endYear must be after startYear, by at most 5 years.')
  }
  if (startYear < 2000 || endYear > 2100) {
    throw new HttpsError('invalid-argument', 'Those years are out of range.')
  }

  const groupId = `PC${String(startYear).slice(-2)}${String(endYear).slice(-2)}`
  const label = d.label ? requireString(d.label, 'label', MAX_LABEL) : `PC ${startYear}-${endYear}`

  const ref = db().doc(`pcGroups/${groupId}`)
  if ((await ref.get()).exists) {
    throw new HttpsError('already-exists', `${groupId} already exists.`)
  }

  // Tenure ends at the close of June in the ending year (docs/IAM.md §2.1).
  // Stored but NOT enforced by rules — ending a cohort is manual (§5, R3).
  const tenureEnd = Timestamp.fromDate(new Date(Date.UTC(endYear, 5, 30, 23, 59, 59, 999)))

  await ref.set({
    groupId, label, startYear, endYear, tenureEnd, active: true,
    createdAt: FieldValue.serverTimestamp(), createdBy: actor.uid,
  })
  await audit(actor, 'createPcGroup', { targetGroupId: groupId }, null,
    { label, startYear, endYear })

  return { groupId, label, startYear, endYear }
})

// ── deactivatePcGroup ────────────────────────────────────────────────────────
// End of tenure: the committee and everyone in it go inactive at once.
exports.deactivatePcGroup = onCall(opts, async (request) => {
  const actor = await requireMasterAdmin(request)
  const groupId = requireGroupId((request.data || {}).groupId)

  const ref = db().doc(`pcGroups/${groupId}`)
  const snap = await ref.get()
  if (!snap.exists) throw new HttpsError('not-found', `${groupId} does not exist.`)
  if ((snap.data() || {}).active === false) {
    throw new HttpsError('failed-precondition', `${groupId} has already ended.`)
  }

  const members = await db().collection('roles').where('groupId', '==', groupId).get()
  const live = members.docs.filter((doc) => (doc.data() || {}).active !== false)

  // Never strand the system without a master admin.
  for (const m of live) {
    if ((m.data() || {}).isMasterAdmin === true && !(await otherMasterAdminExists(m.id))) {
      throw new HttpsError('failed-precondition',
        'That would remove the last master admin. Give someone else master access first.')
    }
  }

  const batch = db().batch()
  batch.update(ref, {
    active: false,
    deactivatedAt: FieldValue.serverTimestamp(),
    deactivatedBy: actor.uid,
  })
  for (const m of live) {
    batch.update(m.ref, {
      active: false,
      deactivatedAt: FieldValue.serverTimestamp(),
      deactivatedBy: actor.uid,
    })
  }
  await batch.commit()

  // Revoke AFTER the commit, so a failed write never signs someone out of a
  // role they still hold.
  for (const m of live) {
    try { await authService().revokeRefreshTokens(m.id) } catch (_) { /* deleted user */ }
  }

  await audit(actor, 'deactivatePcGroup', { targetGroupId: groupId },
    { active: true }, { active: false, deactivatedMembers: live.length })

  return { groupId, deactivatedMembers: live.length }
})

// ── upsertMember ─────────────────────────────────────────────────────────────
// Add someone to a committee, or change their role.
//
// roles/{uid} is keyed by uid, and a person who has never signed in has no
// uid yet. This repo already solves that with config/authorizedUsers
// ({ emails[], roleMap{} }), which AuthContext consults on first login — so
// rather than inventing a parallel invite collection, this writes there.
exports.upsertMember = onCall(opts, async (request) => {
  const actor = await requireMasterAdmin(request)
  const d = request.data || {}

  const email = normalizeEmail(d.email)
  const role = requireRole(d.role)
  const displayName = d.displayName ? requireString(d.displayName, 'displayName', MAX_NAME) : ''

  // A title is only meaningful on a committee member. Rejecting it elsewhere
  // stops a stray title being stored where the rules would ignore it anyway,
  // which would show an office in the UI that grants nothing.
  let title = null
  if (d.title !== undefined && d.title !== null && d.title !== '') {
    if (role !== 'committee') {
      throw new HttpsError('invalid-argument',
        'Only a Committee Member can hold an office.')
    }
    if (!PC_TITLES.includes(d.title)) {
      throw new HttpsError('invalid-argument',
        `Unknown office "${d.title}". Expected one of: ${PC_TITLES.join(', ')}.`)
    }
    title = d.title
  }

  let groupId = null
  if (requiresGroup(role)) {
    groupId = requireGroupId(d.groupId)
    const g = await db().doc(`pcGroups/${groupId}`).get()
    if (!g.exists) throw new HttpsError('not-found', `${groupId} does not exist.`)
    if ((g.data() || {}).active !== true) {
      throw new HttpsError('failed-precondition', `${groupId} has ended.`)
    }
  } else if (d.groupId) {
    throw new HttpsError('invalid-argument',
      `A ${role} does not belong to a committee, so groupId must be omitted.`)
  }

  // Always keep the allowlist in step: it is what lets them sign in at all,
  // and what assigns the role on first login.
  const authRef = db().doc('config/authorizedUsers')
  const authSnap = await authRef.get()
  const authData = authSnap.exists ? (authSnap.data() || {}) : {}
  const emails = Array.isArray(authData.emails) ? authData.emails : []
  const roleMap = authData.roleMap && typeof authData.roleMap === 'object' ? authData.roleMap : {}

  // AuthContext looks the role up by the email with dots replaced by
  // underscores — Firestore map keys cannot contain dots.
  roleMap[email.replace(/\./g, '_')] = role
  await authRef.set({
    emails: emails.includes(email) ? emails : [...emails, email],
    roleMap,
  }, { merge: true })

  // Has this person signed in before?
  let userRecord = null
  try {
    userRecord = await authService().getUserByEmail(email)
  } catch (e) {
    if (e.code !== 'auth/user-not-found') throw e
  }

  if (!userRecord) {
    await audit(actor, 'inviteMember', { targetEmail: email }, null, { role, groupId })
    return { status: 'invited', email, role, groupId }
  }

  const uid = userRecord.uid
  const ref = db().doc(`roles/${uid}`)
  const prev = await ref.get()
  const before = prev.exists ? (prev.data() || {}) : null

  // Lockout guard, including self-demotion.
  if (before && before.isMasterAdmin === true && d.isMasterAdmin === false
      && !(await otherMasterAdminExists(uid))) {
    throw new HttpsError('failed-precondition',
      'That would remove the last master admin. Give someone else master access first.')
  }

  const payload = {
    role,
    title,
    groupId,
    email,
    displayName: displayName || before?.displayName || userRecord.displayName || '',
    active: d.active === false ? false : true,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: actor.uid,
  }
  // isMasterAdmin is only touched when explicitly supplied, so an ordinary
  // role change can never silently grant or revoke it.
  if (typeof d.isMasterAdmin === 'boolean') payload.isMasterAdmin = d.isMasterAdmin
  if (!before) {
    payload.isMasterAdmin = d.isMasterAdmin === true
    payload.addedAt = FieldValue.serverTimestamp()
    payload.addedBy = actor.uid
  }
  // A committee member inherits their cohort's tenure end, so the roster can
  // show when their term lapses even though rules do not enforce it.
  if (groupId) {
    const g = await db().doc(`pcGroups/${groupId}`).get()
    payload.tenureEnd = g.exists ? (g.data() || {}).tenureEnd || null : null
  } else {
    payload.tenureEnd = null
  }

  await ref.set(payload, { merge: true })
  if (payload.active === false || (before && before.role !== role)) {
    try { await authService().revokeRefreshTokens(uid) } catch (_) { /* ignore */ }
  }

  await audit(actor, 'upsertMember', { targetUid: uid, targetEmail: email },
    before && { role: before.role, groupId: before.groupId || null, active: before.active !== false },
    { role, groupId, active: payload.active })

  return { status: before ? 'updated' : 'created', uid, email, role, groupId }
})

// ── deactivateMember ─────────────────────────────────────────────────────────
exports.deactivateMember = onCall(opts, async (request) => {
  const actor = await requireMasterAdmin(request)
  const uid = requireString((request.data || {}).uid, 'uid', 128)

  const ref = db().doc(`roles/${uid}`)
  const snap = await ref.get()
  if (!snap.exists) throw new HttpsError('not-found', 'No such member.')
  const before = snap.data() || {}

  if (before.isMasterAdmin === true && !(await otherMasterAdminExists(uid))) {
    throw new HttpsError('failed-precondition',
      'That would remove the last master admin. Give someone else master access first.')
  }

  await ref.update({
    active: false,
    deactivatedAt: FieldValue.serverTimestamp(),
    deactivatedBy: actor.uid,
  })

  // Also drop them from the sign-in allowlist, or they would simply be
  // re-bootstrapped on their next login.
  if (before.email) {
    const authRef = db().doc('config/authorizedUsers')
    const authSnap = await authRef.get()
    if (authSnap.exists) {
      const data = authSnap.data() || {}
      const emails = (Array.isArray(data.emails) ? data.emails : [])
        .filter((e) => String(e).toLowerCase() !== String(before.email).toLowerCase())
      // merge:true MERGES nested maps, so deleting a roleMap key locally would
      // leave it in place in Firestore — and a removed member would be
      // re-bootstrapped with their old role on next sign-in. Delete the field
      // path explicitly, and write emails with merge so other config keys on
      // this document survive.
      const key = String(before.email).toLowerCase().replace(/\./g, '_')
      await authRef.set({ emails }, { merge: true })
      await authRef.update({ [`roleMap.${key}`]: FieldValue.delete() })
    }
  }

  try { await authService().revokeRefreshTokens(uid) } catch (_) { /* deleted user */ }

  await audit(actor, 'deactivateMember', { targetUid: uid, targetEmail: before.email || '' },
    { role: before.role, active: before.active !== false }, { active: false })

  return { uid, active: false }
})

// Exported for the parity tests.
exports._internal = { ALL_ROLES, PC_ROLES, PC_OFFICER_ROLES, PC_TITLES, requiresGroup }

/**
 * First-login bootstrap.
 *
 * firestore.rules denies roles/{uid} creation from a client, because a
 * self-create rule let any signed-in Google account mint itself master admin.
 * Somebody still has to create the doc the first time an invited member signs
 * in — this does it, as the Admin SDK, after checking the allowlist here on
 * the server rather than trusting the caller.
 *
 * Deliberately NOT master-admin gated: the caller is the new member. What
 * protects it is that the role comes from config/authorizedUsers, never from
 * the request, and isMasterAdmin is always false. Being signed in with an
 * allow-listed email is exactly the condition for being provisioned.
 */
exports.bootstrapOwnRole = onCall(opts, async (request) => {
  const uid = request.auth && request.auth.uid
  const email = normalizeEmail(request.auth && request.auth.token && request.auth.token.email)
  if (!uid || !email) throw new HttpsError('unauthenticated', 'Sign in required.')

  const ref = db().doc(`roles/${uid}`)
  const existing = await ref.get()
  if (existing.exists) {
    const d = existing.data() || {}
    return { status: 'exists', role: d.role, groupId: d.groupId || null }
  }

  const authSnap = await db().doc('config/authorizedUsers').get()
  const authData = authSnap.exists ? (authSnap.data() || {}) : {}
  const roleMap = authData.roleMap && typeof authData.roleMap === 'object' ? authData.roleMap : {}

  // AuthContext and the migration both key this map by the email with dots
  // replaced by underscores, because a Firestore field name cannot hold '.'.
  const assigned = roleMap[email.replace(/\./g, '_')]
  if (!assigned || !ALL_ROLES.includes(assigned)) {
    throw new HttpsError('permission-denied', 'This account is not authorised.')
  }

  // A pending placeholder may already hold the name, group and office that
  // were set when the person was invited; carry those over.
  let pending = null
  const pendingId = `pending_${email.replace(/[^a-z0-9]/g, '_')}`
  const pendingSnap = await db().doc(`roles/${pendingId}`).get()
  if (pendingSnap.exists) pending = pendingSnap.data() || {}

  const payload = {
    email,
    displayName: (pending && pending.displayName)
      || (request.auth.token && request.auth.token.name) || email.split('@')[0],
    role: assigned,
    groupId: (pending && pending.groupId) || null,
    title: (pending && pending.title) || null,
    // Never self-granted. Only a master admin sets this, via upsertMember.
    isMasterAdmin: false,
    active: true,
    addedAt: FieldValue.serverTimestamp(),
    addedBy: 'bootstrap',
  }
  await ref.set(payload);

  // The placeholder has done its job.
  if (pendingSnap.exists) await db().doc(`roles/${pendingId}`).delete()

  await db().collection('auditLog').add({
    type: 'iam_bootstrap',
    description: `${email} signed in for the first time and was provisioned as ${assigned}`,
    by: { uid, email },
    at: FieldValue.serverTimestamp(),
  })

  return { status: 'created', role: assigned, groupId: payload.groupId }
})
