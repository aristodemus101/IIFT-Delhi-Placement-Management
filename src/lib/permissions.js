// Central permissions definition.
// PAGE_ACCESS and FIELD_DEFAULTS are the hardcoded minimums.
// Master admin can FURTHER restrict field visibility via Firestore config
// (they can hide fields from committee but never from admin).

// ── Page access ──────────────────────────────────────────────────────────────
// Which roles can access each route
export const PAGE_ACCESS = {
  dashboard:  ['admin', 'committee'],
  roster:     ['admin', 'committee'],
  placed:     ['admin', 'committee'],
  activity:   ['admin', 'committee'],
  analytics:  ['admin', 'committee', 'faculty_coordinator'],
  remapper:   ['admin', 'committee'],
  approvals:  ['admin'],
  admin:      ['admin'],
  tpo:        ['admin', 'tpo', 'faculty_coordinator'],
  intel:      ['admin', 'committee', 'tpo', 'faculty_coordinator'],
  // Outreach: admin + committee by default. tpo / faculty_coordinator are NOT
  // in the default set but CAN be granted this page from the Team Access grid
  // — firestore.rules deliberately allows hasAnyRole() to READ
  // outreachContacts so that grant works without their reads erroring. The
  // page being off by default while the data is readable is intentional, not
  // an oversight: granting the tab is a decision, and writing contacts
  // (hasRole) plus spending Apollo credits (enrichContacts, enforced
  // server-side in the Cloud Function) stay admin + committee regardless of
  // any grid toggle. tests/rules/current.test.js pins both halves.
  outreach:   ['admin', 'committee'],
  // Alum Base: the directory is shared reference, so every recognised role may
  // open it. What differs is what they SEE — phone/email need alum.contacts,
  // which tpo/faculty do not hold, and rules deny the contact subcollection
  // outright rather than trusting the UI (docs/ALUM_BASE_PLAN.md §2).
  alumbase:   ['admin', 'committee', 'tpo', 'faculty_coordinator'],
  about:      ['admin', 'committee', 'tpo', 'faculty_coordinator'],
}

// Roles that may READ outreach contact data. Mirrors hasAnyRole() in
// firestore.rules for /outreachContacts — kept as data so the Outreach page
// can tell "you may see this list" from "you may edit it", and so a rules
// change here is caught by a failing test rather than a runtime permission
// error. Writing is ACTION_ACCESS.enrichContacts / hasRole().
export const OUTREACH_DATA_READERS = ['admin', 'committee', 'tpo', 'faculty_coordinator']

// ── Action permissions ────────────────────────────────────────────────────────
export const ACTION_ACCESS = {
  proposePlace:       ['admin', 'committee'],
  proposeUnplace:     ['admin', 'committee'],
  proposeDelete:      ['admin', 'committee'],
  proposeImport:      ['admin'],
  proposeClearAll:    ['admin'],
  approveChange:      ['admin'],
  manageRoles:        ['admin'],
  manageCohorts:      ['admin'],
  exportData:         ['admin', 'committee'],
  viewFullRoster:     ['admin', 'committee'],
  writeTpoOutreach:   ['admin', 'tpo'],
  viewAllTpoData:     ['admin', 'faculty_coordinator'],
  writeIntel:         ['admin', 'committee'],
  uploadIntel:        ['admin'],
  deleteIntel:        ['admin'],
  enrichContacts:     ['admin', 'committee'],
  // Alum Base. The legacy table lists only the PRE-EXISTING roles, because
  // iamParity.test.js compares the scope engine against this table for exactly
  // those roles. The officer roles get these through OFFICER_SCOPES in iam.js;
  // they are deliberately absent here, as this table predates them.
  alumAssign:         ['admin', 'committee'],
  alumContacts:       ['admin', 'committee'],
  alumCalls:          ['admin', 'committee'],
  alumComment:        ['admin', 'committee'],
  alumDnc:            ['admin', 'committee'],
  writeAlum:          ['admin'],
  importAlum:         ['admin'],
  exportAlum:         ['admin'],
}

// ── Field-level defaults ──────────────────────────────────────────────────────
// Maps field key → roles that can see it.
// Master admin can only restrict these further (not grant more than admin).
export const FIELD_DEFAULTS = {
  ctc:            ['admin'],            // Final placement CTC
  stipend:        ['admin'],            // Summer stipend
  _placement_final:   ['admin', 'committee'],   // Company + role on Placed page
  _placement_summer:  ['admin', 'committee'],
}

// Fields the master admin is allowed to toggle visibility for
export const CONFIGURABLE_FIELDS = [
  { key: 'ctc',             label: 'CTC (final placement)',      defaultRoles: ['admin'] },
  { key: 'stipend',         label: 'Stipend (summer)',            defaultRoles: ['admin'] },
  { key: '_placement_final',  label: 'Placed company / role (Final)', defaultRoles: ['admin', 'committee'] },
  { key: '_placement_summer', label: 'Placed company / role (Summer)',defaultRoles: ['admin', 'committee'] },
]

// ── Role labels ───────────────────────────────────────────────────────────────
export const ROLE_LABELS = {
  admin:               'Admin',
  committee:           'Committee Member',
  tpo:                 'TPO',
  faculty_coordinator: 'Faculty Incharge',
}

export const ROLES = ['admin', 'committee', 'tpo', 'faculty_coordinator']

// ── Page & Action labels (for Admin UI) ───────────────────────────────────────
export const PAGE_LABELS = {
  dashboard: 'Dashboard',
  roster:    'Roster (view)',
  placed:    'Placed Students',
  activity:  'Activity (Opportunities)',
  analytics: 'Analytics',
  remapper:  'Column Remapper',
  approvals: 'Approvals',
  tpo:       'TPO Outreach',
  intel:     'Intel (Recruiter Intelligence)',
  outreach:  'Outreach (Contact Enrichment)',
  alumbase:  'Alum Base (Alumni Directory)',
  about:     'About',
}

export const ACTION_LABELS = {
  proposePlace:    'Propose: Mark Placed',
  proposeUnplace:  'Propose: Unplace Student',
  proposeDelete:   'Propose: Delete Student',
  proposeImport:   'Propose: Import Students',
  proposeClearAll: 'Propose: Clear All Students',
  exportData:      'Export Data (CSV)',
  viewAllTpoData:  'View All TPO Outreach',
  writeIntel:      'Intel: Add / Edit Records',
  uploadIntel:     'Intel: Upload Reports (bulk)',
  deleteIntel:     'Intel: Delete Records',
  enrichContacts:  'Outreach: Fetch Contact Details (email/phone, uses credits)',
  alumContacts:    'Alum Base: See Phone & Email',
  alumAssign:      'Alum Base: Assign Alumni to PCs',
  alumCalls:       'Alum Base: Log Calls',
  alumComment:     'Alum Base: Post Team Notes',
  alumDnc:         'Alum Base: Mark Do Not Contact',
  writeAlum:       'Alum Base: Edit Alumni Records',
}

// Which pages/actions are configurable (admin access is always locked; tpo/fc fixed roles excluded)
// dashboard and approvals are admin/committee only at the Firestore rules level
// (pendingChanges collection requires hasRole = admin|committee). Never expose
// these to tpo/faculty_coordinator via the admin panel — it would always throw
// a Firestore permissions error regardless of what pageAccess config says.
export const CONFIGURABLE_PAGES   = ['roster', 'placed', 'activity', 'analytics', 'remapper', 'tpo', 'intel', 'outreach', 'alumbase']
// importAlum / exportAlum are deliberately ABSENT: moving the whole alumni
// corpus is admin-only and not grantable from the grid, the same reasoning
// that keeps the source workbook sealed in Storage.
export const CONFIGURABLE_ACTIONS = [
  'proposePlace', 'proposeUnplace', 'proposeDelete', 'proposeImport',
  'proposeClearAll', 'exportData', 'viewAllTpoData',
  'writeIntel', 'uploadIntel', 'deleteIntel', 'enrichContacts',
  'alumContacts', 'alumAssign', 'alumCalls', 'alumComment', 'alumDnc', 'writeAlum',
]

// Roles that can be toggled in the permission grid (admin is always locked on)
export const CONFIGURABLE_ROLES = ['committee', 'faculty_coordinator', 'tpo']

