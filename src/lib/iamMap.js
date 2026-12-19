// Bridge between the legacy page/action/field vocabulary and the scope model.
//
// Phase 1 of the IAM rebuild (docs/IAM.md §4) swaps the *engine* under
// usePermissions without touching a single call site: `canDo('proposePlace')`
// still works, it just resolves through scopes now. These tables are that
// translation, kept as data so src/__tests__/iam.test.js can assert the new
// engine agrees with the old one for every pre-existing role.

import { SCOPES } from './iam.js'

// ── Action → scope ───────────────────────────────────────────────────────────
export const ACTION_SCOPE = {
  proposePlace: SCOPES.PLACEMENTS_PROPOSE,
  proposeUnplace: SCOPES.PLACEMENTS_PROPOSE,
  proposeDelete: SCOPES.PLACEMENTS_PROPOSE,
  // Importing and clearing the whole roster are bulk student writes, not
  // ordinary proposals — they stay with students.write (admin + officers).
  proposeImport: SCOPES.STUDENTS_WRITE,
  proposeClearAll: SCOPES.STUDENTS_DELETE,
  approveChange: SCOPES.PLACEMENTS_APPROVE,
  // Legacy ACTION_ACCESS.manageRoles is ['admin'] — the Admin PAGE is
  // admin-only, and within it the role controls are further gated on
  // isMasterAdmin. Mapping this to iam.write would have silently demoted
  // plain admins, so it stays a student-data-tier capability and the
  // master-admin check remains where it already is.
  manageRoles: SCOPES.STUDENTS_DELETE,
  manageCohorts: SCOPES.STUDENTS_WRITE,
  exportData: SCOPES.EXPORT_READ,
  viewFullRoster: SCOPES.STUDENTS_READ,
  writeTpoOutreach: SCOPES.TPO_WRITE,
  viewAllTpoData: SCOPES.TPO_VIEW_ALL,
  writeIntel: SCOPES.INTEL_WRITE,
  uploadIntel: SCOPES.INTEL_UPLOAD,
  deleteIntel: SCOPES.INTEL_DELETE,
  enrichContacts: SCOPES.OUTREACH_ENRICH,
  // Alum Base. alumContacts gates phone/email, which rules enforce separately
  // via the contact subcollection — this key only decides what the UI offers.
  alumAssign: SCOPES.ALUM_ASSIGN,
  alumContacts: SCOPES.ALUM_CONTACTS,
  alumCalls: SCOPES.ALUM_CALLS,
  alumComment: SCOPES.ALUM_COMMENT,
  alumDnc: SCOPES.ALUM_DNC,
  writeAlum: SCOPES.ALUM_WRITE,
  importAlum: SCOPES.ALUM_IMPORT,
  exportAlum: SCOPES.ALUM_EXPORT,
}

// ── Page → scope ─────────────────────────────────────────────────────────────
// The scope a page needs to be usable at all. `null` means the page has no
// scope gate of its own (everyone who can sign in may open it).
export const PAGE_SCOPE = {
  dashboard: SCOPES.PLACEMENTS_PROPOSE,
  roster: SCOPES.STUDENTS_READ,
  placed: SCOPES.STUDENTS_READ,
  activity: SCOPES.STUDENTS_READ,
  analytics: SCOPES.ANALYTICS_READ,
  // Remapper is a column-mapping tool over the roster: legacy PAGE_ACCESS
  // grants it to committee, who can read the roster but not write students.
  // Gating it on students.write would have taken it away from them.
  remapper: SCOPES.STUDENTS_READ,
  approvals: SCOPES.PLACEMENTS_APPROVE,
  // The Admin page is admin-only today and faculty now holds iam.read (so they
  // can see the roster), so this must NOT be iam.read or faculty would gain
  // the page. Keep it on the admin-tier capability.
  admin: SCOPES.STUDENTS_DELETE,
  tpo: null,
  intel: SCOPES.INTEL_READ,
  // Deliberately NOT OUTREACH_READ: tpo/faculty can read the DATA but the TAB
  // is off by default and granted from the Team Access grid. See
  // OUTREACH_DATA_READERS in permissions.js and docs/IAM.md §2.3.
  outreach: null,
  alumbase: SCOPES.ALUM_READ,
  about: null,
}

// ── Field → scope ────────────────────────────────────────────────────────────
export const FIELD_SCOPE = {
  ctc: SCOPES.FINANCIALS_READ,
  stipend: SCOPES.FINANCIALS_READ,
  _placement_final: SCOPES.STUDENTS_READ,
  _placement_summer: SCOPES.STUDENTS_READ,
}
