// Team Access roster composition.
//
// Pure helpers, no Firebase imports, so they unit-test without mocking the SDK.

/** Same keys, same values — enough to tell "untouched draft" from "edited". */
export function shallowEqual(a, b) {
  const ak = Object.keys(a || {})
  const bk = Object.keys(b || {})
  if (ak.length !== bk.length) return false
  return ak.every((k) => a[k] === b[k])
}

/**
 * The Team Access roster: everyone with a `roles/{uid}` doc, plus everyone on
 * the allowlist who has never signed in.
 *
 * `roles/{uid}` is keyed by uid, and someone who has never signed in has no uid
 * — `upsertMember` detects this, returns `status: 'invited'` and writes only
 * `config/authorizedUsers`. So the roles collection alone cannot answer "who is
 * on this committee"; an invited member is in the allowlist and nowhere else.
 *
 * Before this merge existed the page passed `roles` straight through, and the
 * "Invited" card keyed off a `pendingFirstLogin` flag that nothing in
 * production ever set. The card was therefore permanently empty and a newly
 * added member appeared to vanish until they signed in for the first time.
 *
 * Matching is by lowercased email, because that is the only identifier the two
 * sources share.
 *
 * @param {Array<object>} roles       docs from `roles/{uid}`
 * @param {Array<string>} allowEmails `config/authorizedUsers.emails`
 * @param {Record<string,string>} rolesByEmail email → role, from `roleMap`
 * @returns {Array<object>} roles, then the invited rows
 */
export function mergeInvitedMembers(roles = [], allowEmails = [], rolesByEmail = {}) {
  const haveRoleDoc = new Set(
    roles.map((r) => String(r?.email || '').toLowerCase()).filter(Boolean),
  )

  const seen = new Set()
  const invited = []
  for (const raw of allowEmails) {
    const email = String(raw || '').toLowerCase().trim()
    // Skip blanks, anyone who already has a role doc, and duplicate allowlist
    // entries — the allowlist is a plain array with no uniqueness guarantee.
    if (!email || haveRoleDoc.has(email) || seen.has(email)) continue
    seen.add(email)
    invited.push({
      // No uid exists yet. Namespace the key so it is a stable React identity
      // and so a handler cannot mistake it for a real uid and write to
      // `roles/invited:someone@example.com`.
      uid: `invited:${email}`,
      email,
      displayName: '',
      role: rolesByEmail[email] || 'committee',
      groupId: null,
      active: true,
      pendingFirstLogin: true,
    })
  }

  return [...roles, ...invited]
}

/** True when a row came from the allowlist and has no role doc yet. */
export function isInvitedRow(m) {
  return !!m?.pendingFirstLogin
}
