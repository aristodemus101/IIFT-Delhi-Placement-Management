// IAM — roles, scopes, PC groups and the mapping between them.
//
// This is the single client-side source of truth for the authorization model
// documented in docs/IAM.md. It is PURE DATA + pure functions: no Firebase
// imports, so it unit-tests without mocking the SDK, and firestore.rules /
// functions/iam.js mirror the same matrix (iam.test.js asserts all three agree).
//
// Client-side scope checks gate the UI only. Every one is re-checked in
// firestore.rules and in the IAM callables. A scope check here is a courtesy
// so nobody is shown a control that would fail — never a security boundary.

// ── Roles ────────────────────────────────────────────────────────────────────
// The four existing roles are unchanged. The three PC offices are new,
// first-class roles beside `committee` (docs/IAM.md §2.2).
export const ROLES = {
  ADMIN: 'admin',
  CONVENER: 'convener',
  TREASURER: 'treasurer',
  ASSISTANT_CONVENER: 'assistant_convener',
  COMMITTEE: 'committee',
  TPO: 'tpo',
  FACULTY_COORDINATOR: 'faculty_coordinator',
}

// Order matters: seniority, most senior first. Used for sorting rosters and
// for resolving display precedence.
export const ALL_ROLES = [
  ROLES.ADMIN,
  ROLES.CONVENER,
  ROLES.TREASURER,
  ROLES.ASSISTANT_CONVENER,
  ROLES.COMMITTEE,
  ROLES.TPO,
  ROLES.FACULTY_COORDINATOR,
]

// The three elevated offices inside a PC. Identical scopes; separate roles for
// accountability, display and audit attribution (docs/IAM.md §2.2).
export const PC_OFFICER_ROLES = [
  ROLES.CONVENER,
  ROLES.TREASURER,
  ROLES.ASSISTANT_CONVENER,
]

// Roles that sit inside a Placement Committee cohort and therefore carry a
// groupId. admin / tpo / faculty_coordinator are standing roles outside any PC.
export const PC_ROLES = [...PC_OFFICER_ROLES, ROLES.COMMITTEE]

export const requiresGroup = (role) => PC_ROLES.includes(role)

export const isOfficer = (role) => PC_OFFICER_ROLES.includes(role)

// Human labels. The UI never shows a raw enum like 'assistant_convener'.
// Extends the existing ROLE_LABELS in permissions.js with the new offices.
export const ROLE_LABELS = {
  [ROLES.ADMIN]: 'Admin',
  [ROLES.CONVENER]: 'Convener',
  [ROLES.TREASURER]: 'Treasurer',
  [ROLES.ASSISTANT_CONVENER]: 'Assistant to the Convener',
  [ROLES.COMMITTEE]: 'Committee Member',
  [ROLES.TPO]: 'TPO',
  [ROLES.FACULTY_COORDINATOR]: 'Faculty Incharge',
}

// ── Titles ───────────────────────────────────────────────────────────────────
// A TITLE is an office held by a committee member. It is deliberately NOT a
// role: every officer is a Committee Member first, and the title adds the
// elevated permissions on top (docs/IAM.md §2.2).
//
// This models what the committee actually is — "everyone in the PC is a
// member; three of them also hold an office" — instead of three separate
// roles that happen to carry identical scope sets.
//
// The three officer ROLES remain for backwards compatibility: 34 live role
// docs still use them, firestore.rules still reads them, and migrating that
// is a separate, riskier change. `effectiveRole` below maps a title onto the
// role the engine already understands, so both spellings work.
export const TITLES = {
  CONVENER: 'convener',
  TREASURER: 'treasurer',
  ASSISTANT_CONVENER: 'assistant_convener',
}

export const ALL_TITLES = Object.values(TITLES)

export const TITLE_LABELS = {
  [TITLES.CONVENER]: 'Convener',
  [TITLES.TREASURER]: 'Treasurer',
  [TITLES.ASSISTANT_CONVENER]: 'Assistant to the Convener',
}

/**
 * The role the scope engine should use for a principal.
 *
 * A committee member holding a title gets the officer scope set; everyone
 * else keeps their stored role. This is what lets `{ role: 'committee',
 * title: 'convener' }` and the legacy `{ role: 'convener' }` behave
 * identically, so the two can coexist during the transition.
 */
export function effectiveRole({ role, title } = {}) {
  if (role === ROLES.COMMITTEE && ALL_TITLES.includes(title)) return title
  return role
}

/** How a person is described in the UI: their office if they hold one. */
export function displayRole({ role, title } = {}) {
  if (role === ROLES.COMMITTEE && ALL_TITLES.includes(title)) return TITLE_LABELS[title]
  return ROLE_LABELS[role] || role
}

// ── Scopes ───────────────────────────────────────────────────────────────────
export const SCOPES = {
  STUDENTS_READ: 'students.read',
  STUDENTS_WRITE: 'students.write',
  STUDENTS_DELETE: 'students.delete',
  PLACEMENTS_PROPOSE: 'placements.propose',
  PLACEMENTS_APPROVE: 'placements.approve',
  ANALYTICS_READ: 'analytics.read',
  EXPORT_READ: 'export.read',
  INTEL_READ: 'intel.read',
  INTEL_WRITE: 'intel.write',
  INTEL_UPLOAD: 'intel.upload',
  INTEL_DELETE: 'intel.delete',
  OUTREACH_READ: 'outreach.read',
  OUTREACH_WRITE: 'outreach.write',
  OUTREACH_ENRICH: 'outreach.enrich',
  TPO_WRITE: 'tpo.write',
  TPO_VIEW_ALL: 'tpo.viewAll',
  FINANCIALS_READ: 'financials.read',
  // Alum Base (docs/ALUM_BASE_PLAN.md §3). alum.contacts is deliberately a
  // scope of its own: phone/email live in a subcollection that rules deny
  // without it, because Firestore rules gate documents, not fields.
  ALUM_READ: 'alum.read',
  ALUM_ASSIGN: 'alum.assign',
  ALUM_CONTACTS: 'alum.contacts',
  ALUM_CALLS: 'alum.calls',
  ALUM_COMMENT: 'alum.comment',
  ALUM_DNC: 'alum.dnc',
  ALUM_WRITE: 'alum.write',
  ALUM_IMPORT: 'alum.import',
  ALUM_EXPORT: 'alum.export',
  IAM_READ: 'iam.read',
  IAM_WRITE: 'iam.write',
}

export const ALL_SCOPES = Object.values(SCOPES)

// ── Role → scope matrix ──────────────────────────────────────────────────────
// Normative source: docs/IAM.md §2.3. iam.test.js pins this against a literal
// table so a refactor of the composition below cannot silently change grants.

// Committee: the floor every PC role builds on.
const COMMITTEE_SCOPES = [
  SCOPES.STUDENTS_READ,
  SCOPES.PLACEMENTS_PROPOSE,
  SCOPES.ANALYTICS_READ,
  SCOPES.EXPORT_READ,
  SCOPES.INTEL_READ,
  SCOPES.INTEL_WRITE,
  SCOPES.OUTREACH_READ,
  SCOPES.OUTREACH_WRITE,
  SCOPES.OUTREACH_ENRICH,
  // Alum Base: a PC's day-to-day work — find, split, call, note.
  SCOPES.ALUM_READ,
  SCOPES.ALUM_ASSIGN,
  SCOPES.ALUM_CONTACTS,
  SCOPES.ALUM_CALLS,
  SCOPES.ALUM_COMMENT,
  SCOPES.ALUM_DNC,
]

// Officers: committee + the elevated operations. Notably they can APPROVE
// placement proposals and manage intel records, which today requires being
// made a full `admin` (and thus also granted student deletion).
// They do NOT get financials.read or students.delete.
const OFFICER_SCOPES = [
  ...COMMITTEE_SCOPES,
  SCOPES.STUDENTS_WRITE,
  SCOPES.PLACEMENTS_APPROVE,
  SCOPES.INTEL_UPLOAD,
  SCOPES.INTEL_DELETE,
  // Officers may correct alum records; whole-corpus operations (import,
  // export) stay admin-only.
  SCOPES.ALUM_WRITE,
  SCOPES.IAM_READ,
]

export const ROLE_SCOPES = {
  // Admin keeps full operational access, matching today's `role === 'admin'`
  // short-circuit in usePermissions. iam.write is NOT included: managing
  // people is the isMasterAdmin flag, which is orthogonal to the role.
  [ROLES.ADMIN]: ALL_SCOPES.filter((s) => s !== SCOPES.IAM_WRITE),

  [ROLES.CONVENER]: [...OFFICER_SCOPES],
  [ROLES.TREASURER]: [...OFFICER_SCOPES],
  [ROLES.ASSISTANT_CONVENER]: [...OFFICER_SCOPES],

  [ROLES.COMMITTEE]: [...COMMITTEE_SCOPES],

  // TPO: owns their own outreach, reads shared intel. No student data.
  [ROLES.TPO]: [
    SCOPES.INTEL_READ,
    SCOPES.OUTREACH_READ,
    SCOPES.TPO_WRITE,
    // Read-only alum directory, no contact details: TPOs sit outside the PC.
    SCOPES.ALUM_READ,
  ],

  // Faculty Incharge: oversight. Reads analytics, intel and all TPO outreach,
  // plus the IAM roster. Writes nothing.
  [ROLES.FACULTY_COORDINATOR]: [
    SCOPES.ANALYTICS_READ,
    SCOPES.INTEL_READ,
    SCOPES.OUTREACH_READ,
    SCOPES.TPO_VIEW_ALL,
    SCOPES.ALUM_READ,
    SCOPES.IAM_READ,
  ],
}

export const scopesForRole = (role) =>
  Object.prototype.hasOwnProperty.call(ROLE_SCOPES, role)
    ? [...ROLE_SCOPES[role]]
    : []

/**
 * Every scope a principal holds.
 *
 * `isMasterAdmin` is a FLAG, not a role (docs/IAM.md §2.3): it is what grants
 * iam.write, and it does so on top of whatever the role already allows. This
 * preserves today's semantics, where any role can carry the flag.
 */
export function scopesFor({ role, title, isMasterAdmin = false, active = true } = {}) {
  if (active === false) return []
  const base = scopesForRole(effectiveRole({ role, title }))
  if (!isMasterAdmin) return base
  return [...new Set([...base, SCOPES.IAM_READ, SCOPES.IAM_WRITE])]
}

export function hasScope(principal, scope) {
  if (!principal) return false
  return scopesFor(principal).includes(scope)
}

// ── PC groups ────────────────────────────────────────────────────────────────
// A 2026-2028 committee is 'PC2628'. Distinct from batches/ (student cohorts).
export const groupIdFor = (startYear, endYear) =>
  `PC${String(startYear).slice(-2)}${String(endYear).slice(-2)}`

export const groupLabelFor = (startYear, endYear) => `PC ${startYear}-${endYear}`

export const GROUP_ID_PATTERN = /^PC\d{4}$/

export const isValidGroupId = (id) => GROUP_ID_PATTERN.test(String(id || ''))

// Tenure ends at the close of June in the ending year (docs/IAM.md §2.1).
// Month index 5 = June, day 30 its last. UTC so it does not shift by viewer.
export const tenureEndFor = (endYear) =>
  new Date(Date.UTC(endYear, 5, 30, 23, 59, 59, 999))

const toDate = (v) => {
  if (!v) return null
  const d = v.toDate ? v.toDate() : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export function isExpired(group, now = new Date()) {
  const end = toDate(group?.tenureEnd)
  return end ? now > end : false
}

// Tenure is NOT enforced in rules (docs/IAM.md §5, R3). This is the only thing
// that makes a forgotten handover visible.
export const needsDeactivation = (group, now = new Date()) =>
  !!group && group.active !== false && isExpired(group, now)
