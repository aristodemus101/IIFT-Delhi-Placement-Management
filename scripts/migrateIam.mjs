// Consolidate the IAM backend onto the committee model.
//
// WHAT IT DOES (additive only — never changes an existing member's role,
// never removes access):
//   1. creates pcGroups/PC2527 and pcGroups/PC2628
//   2. sets groupId on every member who is on one of the two rosters
//   3. creates `committee` role docs for roster members who have none
//      (today they are allow-listed with NO role doc, so what they get on
//      first login is undefined — this closes that hole)
//   4. normalises the three access-override docs (pageAccess, actionAccess,
//      rolePermissions) — the ones usePermissions reads
//   5. rewrites config/authorizedUsers.roleMap so first login bootstraps the
//      right role instead of falling through
//
// WHAT IT NEVER DOES:
//   - change an existing role value
//   - set or clear isMasterAdmin
//   - touch tpo / faculty_coordinator / admin accounts beyond adding groupId
//     (and only when they are on a roster)
//   - delete anything
//
// Idempotent: re-running converges on the same state.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS=... node scripts/migrateIam.mjs --project <id>
//   ... --commit

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const admin = createRequire(path.join(repoRoot, 'functions', 'package.json'))('firebase-admin')

const args = process.argv.slice(2)
const getArg = (n, d) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d
}
const COMMIT = args.includes('--commit')
const PROJECT = getArg('project', process.env.GOOGLE_CLOUD_PROJECT || '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

// ── The two rosters (source of truth, supplied by the user) ──────────────────
const ROSTERS = {
  PC2527: {
    label: 'PC 2025-27', startYear: 2025, endYear: 2027,
    members: [
      ['ADITYA SINGH', 'adityasingh_d27@iift.edu'],
      ['ARNAV JOSHI', 'arnav_d27@iift.edu'],
      ['BASIL RATHI', 'basil_d27@iift.edu'],
      ['DEV PAHARIA', 'dev_ba27@iift.edu'],
      ['DIVYAANSH MEHTA', 'divyaansh_d27@iift.edu'],
      ['JATIN', 'jatin_d27@iift.edu'],
      ['JAY PRATAP SINGH', 'jay_d27@iift.edu'],
      ['KHUSHI SHARDA', 'khushi_d27@iift.edu'],
      ['LAKSHYA CHAUBEY', 'lakshyc_d27@iift.edu'],
      ['MOHAMED AMEEN', 'mohamed_d27@iift.edu'],
      ['RAHUL MALIK', 'rahulm_d27@iift.edu'],
      ['RANISHKA', 'ranishka_d27@iift.edu'],
      ['SHIBANEE RP', 'shibanee_ba27@iift.edu'],
      ['SIDHANT DADWAL', 'sidhant_d27@iift.edu'],
      ['VAIBHAV VERMA', 'vaibhav_ba27@iift.edu'],
    ],
  },
  PC2628: {
    label: 'PC 2026-28', startYear: 2026, endYear: 2028,
    members: [
      ['Aditya Pawar', 'adityap_d28@iift.edu'],
      ['Bobba Devishwar Reddy', 'bobba_d28@iift.edu'],
      ['Chirayu Dhuratkar', 'chirayud_ba28@iift.edu'],
      ['Devjit A S', 'devjit_d28@iift.edu'],
      ['Divyansh Kumar', 'divyansh_d28@iift.edu'],
      ['Navya Sikka', 'navya_d28@iift.edu'],
      ['Nishtha Garg', 'nishtha_d28@iift.edu'],
      ['Parvathy N K', 'parvathy_d28@iift.edu'],
      ['Sanjana Ishwar Prasad', 'sanjanaishwar_d28@iift.edu'],
      ['Shashank Gupta', 'shashank_d28@iift.edu'],
      ['Shreya Pandey', 'shreyapandey_d28@iift.edu'],
      ['Vibhav Harit', 'vibhav_ba28@iift.edu'],
      ['Vidhi Narula', 'vidhi_d28@iift.edu'],
      ['Vikalp Raj Garg', 'vikalp_d28@iift.edu'],
    ],
  },
}

// Tenure ends at the close of June in the ending year (docs/IAM.md §2.1).
const tenureEndFor = (y) => new Date(Date.UTC(y, 5, 30, 23, 59, 59, 999))

const lower = (s) => String(s || '').trim().toLowerCase()

// roleMap is keyed by the email with dots escaped, because a Firestore FIELD
// NAME cannot contain '.' — AuthContext reads it as
// `roleMap[u.email.replace(/\./g, '_')]`. Writing a real-dotted key here
// would silently create a second, dead entry for every person.
const roleMapKey = (email) => lower(email).replace(/\./g, '_')

async function main() {
  console.log('\n=== IAM consolidation ===')
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}\n`)

  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const db = admin.firestore()
  const now = admin.firestore.FieldValue.serverTimestamp()

  // ── Read current state ─────────────────────────────────────────────────────
  const rolesSnap = await db.collection('roles').get()
  const byEmail = new Map()
  rolesSnap.forEach((d) => {
    const data = d.data()
    byEmail.set(lower(data.email || d.id), { uid: d.id, ...data })
  })

  const auSnap = await db.doc('config/authorizedUsers').get()
  const au = auSnap.exists ? auSnap.data() : { emails: [], roleMap: {} }
  const allow = new Set((au.emails || []).map(lower))

  // ── Plan ───────────────────────────────────────────────────────────────────
  const plan = {
    groups: [], setGroupId: [], createRole: [], roleMap: {}, config: null, untouched: [],
  }

  for (const [groupId, g] of Object.entries(ROSTERS)) {
    plan.groups.push({ groupId, ...g })
    for (const [name, emailRaw] of g.members) {
      const email = lower(emailRaw)
      const existing = byEmail.get(email)
      // roleMap drives the first-login bootstrap, so every roster member needs
      // an entry even when they already have a role doc.
      plan.roleMap[roleMapKey(email)] = existing?.role || 'committee'
      if (!existing) {
        plan.createRole.push({ name, email, groupId, role: 'committee', inAllowlist: allow.has(email) })
      } else if (existing.groupId !== groupId) {
        plan.setGroupId.push({ name, email, uid: existing.uid, role: existing.role, groupId, had: existing.groupId || null })
      } else {
        plan.untouched.push(email)
      }
    }
  }

  // Standing roles keep their own roleMap entries; never drop someone.
  // Existing entries are ALREADY escaped — keep their keys verbatim.
  for (const [key, role] of Object.entries(au.roleMap || {})) {
    if (!(key in plan.roleMap)) plan.roleMap[key] = role
  }
  // A live role doc OUTRANKS the roleMap: roleMap only seeds the first login,
  // so where the two disagree the roleMap is stale and would hand the wrong
  // role to anyone who signed out and back in. Production has exactly one such
  // case (mebackup513: faculty_coordinator in roles, tpo in roleMap).
  const repaired = []
  for (const [email, r] of byEmail) {
    const k = roleMapKey(email)
    if (plan.roleMap[k] && plan.roleMap[k] !== r.role) {
      repaired.push(`${email}: roleMap said ${plan.roleMap[k]}, roles/ says ${r.role}`)
    }
    plan.roleMap[k] = r.role
  }
  plan.repaired = repaired

  // Config consolidation
  const [permSnap, actionSnap, fieldSnap, overrideSnap] = await Promise.all([
    db.doc('config/permissions').get(),
    db.doc('config/actionAccess').get(),
    db.doc('config/rolePermissions').get(),
    db.doc('config/accessOverrides').get(),
  ])
  const perm = permSnap.exists ? permSnap.data() : {}
  plan.config = {
    pages: { ...(perm.pages || {}), ...((overrideSnap.data() || {}).pages || {}) },
    actions: {
      ...(perm.actions || {}),
      ...(actionSnap.exists ? actionSnap.data() : {}),
      ...((overrideSnap.data() || {}).actions || {}),
    },
    fields: {
      ...(perm.fields || {}),
      ...(fieldSnap.exists ? fieldSnap.data() : {}),
      ...((overrideSnap.data() || {}).fields || {}),
    },
  }

  // ── Report ─────────────────────────────────────────────────────────────────
  console.log('── Committees to create/update ──')
  for (const g of plan.groups) console.log(`  ${g.groupId}  ${g.label}  (${g.members.length} members)`)

  console.log(`\n── Role docs to CREATE (${plan.createRole.length}) ──`)
  if (!plan.createRole.length) console.log('  (none)')
  for (const r of plan.createRole) {
    console.log(`  ${r.email.padEnd(30)} ${r.role.padEnd(12)} ${r.groupId}  allowlisted=${r.inAllowlist ? 'y' : 'n'}`)
  }

  console.log(`\n── groupId to SET (${plan.setGroupId.length}) ──`)
  if (!plan.setGroupId.length) console.log('  (none)')
  for (const r of plan.setGroupId) {
    console.log(`  ${r.email.padEnd(30)} role=${String(r.role).padEnd(20)} ${r.had || '(none)'} -> ${r.groupId}`)
  }

  console.log(`\n── Already correct (${plan.untouched.length}) ──`)

  console.log('\n── config/accessOverrides (consolidated) ──')
  for (const k of ['pages', 'actions', 'fields']) {
    const keys = Object.keys(plan.config[k] || {})
    console.log(`  ${k.padEnd(8)} ${keys.length} key(s)${keys.length ? ': ' + keys.join(', ').slice(0, 90) : ''}`)
  }
  console.log(`\n── authorizedUsers.roleMap: ${Object.keys(plan.roleMap).length} entries (was ${Object.keys(au.roleMap || {}).length}) ──`)
  if (plan.repaired.length) {
    console.log(`\n── Stale roleMap entries REPAIRED from roles/ (${plan.repaired.length}) ──`)
    plan.repaired.forEach((r) => console.log('   ' + r))
  }

  // Safety: nobody's role value changes.
  const changes = []
  const byKey = new Map([...byEmail].map(([e, r]) => [roleMapKey(e), r]))
  for (const [key, role] of Object.entries(plan.roleMap)) {
    const cur = byKey.get(key)
    if (cur && cur.role !== role) changes.push(`${key}: ${cur.role} -> ${role}`)
  }
  if (changes.length) {
    console.error('\nABORT — this would change existing roles:')
    changes.forEach((c) => console.error('   ' + c))
    process.exit(1)
  }
  console.log('\n✓ No existing role value changes. Migration is additive.')

  if (!COMMIT) { console.log('\n(dry-run — re-run with --commit to write)'); process.exit(0) }

  // ── Write ──────────────────────────────────────────────────────────────────
  const batch = db.batch()

  for (const g of plan.groups) {
    batch.set(db.doc(`pcGroups/${g.groupId}`), {
      groupId: g.groupId,
      label: g.label,
      startYear: g.startYear,
      endYear: g.endYear,
      tenureEnd: admin.firestore.Timestamp.fromDate(tenureEndFor(g.endYear)),
      active: true,
      memberCount: g.members.length,
      updatedAt: now,
    }, { merge: true })
  }

  for (const r of plan.createRole) {
    // Deterministic id from the email so a re-run updates rather than
    // duplicates. AuthContext rebinds the doc to the real uid on first login.
    batch.set(db.doc(`roles/pending_${r.email.replace(/[^a-z0-9]/g, '_')}`), {
      email: r.email, displayName: r.name, role: r.role, groupId: r.groupId,
      isMasterAdmin: false, active: true, pendingFirstLogin: true, updatedAt: now,
    }, { merge: true })
  }

  for (const r of plan.setGroupId) {
    batch.set(db.doc(`roles/${r.uid}`), { groupId: r.groupId, updatedAt: now }, { merge: true })
  }

  // Write back to the docs usePermissions actually reads (config/pageAccess,
  // config/actionAccess, config/rolePermissions). An earlier draft wrote a
  // single config/accessOverrides, which nothing read — a consolidated doc is
  // only a consolidation if the reader moves too, and moving the reader is a
  // riskier change than this migration should carry.
  if (Object.keys(plan.config.pages).length) {
    batch.set(db.doc('config/pageAccess'), plan.config.pages, { merge: true })
  }
  if (Object.keys(plan.config.actions).length) {
    batch.set(db.doc('config/actionAccess'), plan.config.actions, { merge: true })
  }
  if (Object.keys(plan.config.fields).length) {
    batch.set(db.doc('config/rolePermissions'), plan.config.fields, { merge: true })
  }
  batch.set(db.doc('config/authorizedUsers'), {
    // `emails` is a plain array, so it keeps REAL dots. Only roleMap keys are escaped.
    emails: [...new Set([
      ...(au.emails || []).map(lower),
      ...Object.values(ROSTERS).flatMap((g) => g.members.map(([, e]) => lower(e))),
    ])],
    roleMap: plan.roleMap,
    updatedAt: now,
  }, { merge: true })

  await batch.commit()

  await db.collection('auditLog').add({
    type: 'iam_consolidation',
    description: `IAM consolidation: ${plan.groups.length} committees, ${plan.createRole.length} role docs created, ${plan.setGroupId.length} groupIds set`,
    counts: {
      groups: plan.groups.length,
      created: plan.createRole.length,
      groupIdSet: plan.setGroupId.length,
      roleMap: Object.keys(plan.roleMap).length,
    },
    appliedAt: now,
    appliedByName: 'migrateIam.mjs',
  })

  console.log('\n✓ Written + audit log.')
  process.exit(0)
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1) })
