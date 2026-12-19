// Seed Alum Base from the alumni workbook.
//
// Writes four things:
//   /alumni/{id}                      — directory record (NO phone/email)
//   /alumni/{id}/contact/private      — phone[] + email[], gated by alum.contacts
//   /alumCohorts/{cohortId}           — year-wise cohort definitions
//   /alumPcs/{pcId}                   — the 29 PC members, both cohorts
//
// Contact details go in a SUBCOLLECTION on purpose: Firestore rules gate
// documents, not fields, so a phone number on the alum doc would be served to
// anyone who could read the doc (docs/ALUM_BASE_PLAN.md §2).
//
// Idempotent: document ids are derived deterministically from the row, so
// re-running updates in place and never duplicates. Existing committee data
// (assignments, comments, calls, do-not-contact) is never touched — the seed
// uses merge writes and leaves those fields alone.
//
// Safety:
//   - DRY-RUN by default; nothing is written without --commit.
//   - Reports exactly what it would write, including id collisions.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/firebase/<adc>.json" \
//   node scripts/seedAlumBase.mjs --file "/path/Alum Database (1).xlsx" \
//     --project placement-mgmt-staging                 # dry-run
//   ... same + --commit                                 # write

import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const reqFunctions = createRequire(path.join(repoRoot, 'functions', 'package.json'))
const reqRoot = createRequire(path.join(repoRoot, 'package.json'))
const admin = reqFunctions('firebase-admin')
const XLSX = reqRoot('xlsx')

const {
  rowToAlumni, suggestCohorts, alumInCohort, shortHash,
} = await import(path.join(repoRoot, 'src', 'lib', 'alumni.js'))

const args = process.argv.slice(2)
const getArg = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const COMMIT = args.includes('--commit')
const FILE = getArg('file', '/Users/aristodemus/Downloads/Alum Database (1).xlsx')
const SHEET = getArg('sheet', 'Alumdata')
const PROJECT = getArg('project', process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

// ── The 29 PC members ────────────────────────────────────────────────────────
// Both cohorts stay assignable: historical assignments and call logs keep their
// attribution, per the build prompt's "removed PC names stay on alums".
const PC_MEMBERS = [
  ['PC2527', 'ADITYA SINGH', 'adityasingh_d27@iift.edu'],
  ['PC2527', 'ARNAV JOSHI', 'arnav_d27@iift.edu'],
  ['PC2527', 'BASIL RATHI', 'basil_d27@iift.edu'],
  ['PC2527', 'DEV PAHARIA', 'dev_ba27@iift.edu'],
  ['PC2527', 'DIVYAANSH MEHTA', 'divyaansh_d27@iift.edu'],
  ['PC2527', 'JATIN', 'jatin_d27@iift.edu'],
  ['PC2527', 'JAY PRATAP SINGH', 'jay_d27@iift.edu'],
  ['PC2527', 'KHUSHI SHARDA', 'khushi_d27@iift.edu'],
  ['PC2527', 'LAKSHYA CHAUBEY', 'lakshyc_d27@iift.edu'],
  ['PC2527', 'MOHAMED AMEEN', 'mohamed_d27@iift.edu'],
  ['PC2527', 'RAHUL MALIK', 'rahulm_d27@iift.edu'],
  ['PC2527', 'RANISHKA', 'ranishka_d27@iift.edu'],
  ['PC2527', 'SHIBANEE RP', 'shibanee_ba27@iift.edu'],
  ['PC2527', 'SIDHANT DADWAL', 'sidhant_d27@iift.edu'],
  ['PC2527', 'VAIBHAV VERMA', 'vaibhav_ba27@iift.edu'],
  ['PC2628', 'Aditya Pawar', 'adityap_d28@iift.edu'],
  ['PC2628', 'Bobba Devishwar Reddy', 'bobba_d28@iift.edu'],
  ['PC2628', 'Chirayu Dhuratkar', 'chirayud_ba28@iift.edu'],
  ['PC2628', 'Devjit A S', 'devjit_d28@iift.edu'],
  ['PC2628', 'Divyansh Kumar', 'divyansh_d28@iift.edu'],
  ['PC2628', 'Navya Sikka', 'navya_d28@iift.edu'],
  ['PC2628', 'Nishtha Garg', 'nishtha_d28@iift.edu'],
  ['PC2628', 'Parvathy N K', 'parvathy_d28@iift.edu'],
  ['PC2628', 'Sanjana Ishwar Prasad', 'sanjanaishwar_d28@iift.edu'],
  ['PC2628', 'Shashank Gupta', 'shashank_d28@iift.edu'],
  ['PC2628', 'Shreya Pandey', 'shreyapandey_d28@iift.edu'],
  ['PC2628', 'Vibhav Harit', 'vibhav_ba28@iift.edu'],
  ['PC2628', 'Vidhi Narula', 'vidhi_d28@iift.edu'],
  ['PC2628', 'Vikalp Raj Garg', 'vikalp_d28@iift.edu'],
]

// pcId = the email local part: stable, readable in a path, and the join key
// back to roles/{uid}.email for "my alums".
const pcIdFor = (email) => String(email).split('@')[0].toLowerCase()

const BATCH_LIMIT = 450   // under Firestore's 500 writes/batch

async function main() {
  console.log('\n=== Seed Alum Base ===')
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}`)
  console.log(`file:    ${FILE}`)
  console.log(`sheet:   ${SHEET}\n`)

  // ── Parse ──────────────────────────────────────────────────────────────────
  const wb = XLSX.read(readFileSync(FILE), { type: 'buffer', raw: false })
  if (!wb.Sheets[SHEET]) {
    console.error(`Sheet "${SHEET}" not found. Sheets: ${wb.SheetNames.join(', ')}`)
    process.exit(1)
  }
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[SHEET], { defval: '', raw: false })

  const byId = new Map()
  let skipped = 0
  let collisions = 0
  for (const row of rows) {
    const out = rowToAlumni(row)
    if (!out) { skipped++; continue }
    let id = out.id
    if (byId.has(id)) {
      // Same name, same batch, no distinguishing email. These are usually
      // different people (first-name-only records), so suffix rather than
      // overwrite — losing a real alum is far worse than a near-duplicate.
      collisions++
      let n = 2
      while (byId.has(`${id}-${n}`)) n++
      id = `${id}-${n}`
    }
    byId.set(id, out)
  }

  const alumni = [...byId.entries()]
  const withPhone = alumni.filter(([, a]) => a.phone.length).length
  const withEmail = alumni.filter(([, a]) => a.email.length).length
  const withBatch = alumni.filter(([, a]) => a.record.batch).length

  console.log('── Alumni ──')
  console.log(`  source rows       : ${rows.length}`)
  console.log(`  skipped (no name) : ${skipped}`)
  console.log(`  id collisions     : ${collisions} (suffixed, not merged)`)
  console.log(`  unique alumni     : ${alumni.length}`)
  console.log(`  with phone        : ${withPhone}`)
  console.log(`  with email        : ${withEmail}`)
  console.log(`  with batch year   : ${withBatch}  (unknown: ${alumni.length - withBatch})`)

  // ── Cohorts ────────────────────────────────────────────────────────────────
  const years = alumni.map(([, a]) => a.record.batch).filter(Boolean)
  const cohorts = suggestCohorts({
    minYear: Math.min(...years),
    maxYear: Math.max(...years),
    recentFrom: 2000,
  })
  console.log(`\n── Cohorts (${cohorts.length}) ──`)
  let covered = 0
  for (const c of cohorts) {
    const n = alumni.filter(([, a]) => alumInCohort(a.record, c)).length
    covered += n
    console.log(`  ${c.id.padEnd(12)} ${c.label.padEnd(14)} ${String(n).padStart(5)}`)
  }
  console.log(`  covered: ${covered}/${alumni.length}${covered === alumni.length ? ' ✓' : '  ⚠ GAP'}`)

  console.log(`\n── PC members (${PC_MEMBERS.length}) ──`)
  for (const [g, n, e] of PC_MEMBERS) console.log(`  ${g}  ${pcIdFor(e).padEnd(20)} ${n}`)

  if (!COMMIT) {
    console.log('\n(dry-run — re-run with --commit to write)')
    process.exit(0)
  }

  // ── Write ──────────────────────────────────────────────────────────────────
  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const db = admin.firestore()
  const now = admin.firestore.FieldValue.serverTimestamp()

  console.log('\nWriting...')

  // PCs
  let batch = db.batch(); let n = 0
  for (const [groupId, name, email] of PC_MEMBERS) {
    batch.set(db.doc(`alumPcs/${pcIdFor(email)}`), {
      name, email, groupId, active: true, updatedAt: now,
    }, { merge: true })
    if (++n >= BATCH_LIMIT) { await batch.commit(); batch = db.batch(); n = 0 }
  }
  if (n) await batch.commit()
  console.log(`  ✓ ${PC_MEMBERS.length} PC members`)

  // Cohorts
  batch = db.batch(); n = 0
  for (const c of cohorts) {
    batch.set(db.doc(`alumCohorts/${c.id}`), { ...c, updatedAt: now }, { merge: true })
    if (++n >= BATCH_LIMIT) { await batch.commit(); batch = db.batch(); n = 0 }
  }
  if (n) await batch.commit()
  console.log(`  ✓ ${cohorts.length} cohorts`)

  // Alumni + contacts. merge:true so committee data already on the doc
  // (doNotContact, callStatus, counters) survives a re-seed.
  let written = 0
  batch = db.batch(); n = 0
  for (const [id, a] of alumni) {
    batch.set(db.doc(`alumni/${id}`), { ...a.record, updatedAt: now }, { merge: true })
    n++
    if (a.phone.length || a.email.length) {
      batch.set(db.doc(`alumni/${id}/contact/private`), {
        phone: a.phone, email: a.email, updatedAt: now,
      }, { merge: true })
      n++
    }
    if (n >= BATCH_LIMIT) {
      await batch.commit(); batch = db.batch(); n = 0
      written += 1
      if (written % 5 === 0) process.stdout.write(`\r  ... ${written * BATCH_LIMIT} writes`)
    }
  }
  if (n) await batch.commit()
  console.log(`\n  ✓ ${alumni.length} alumni + contact docs`)

  await db.collection('auditLog').add({
    type: 'alum_seed',
    description: `Seeded Alum Base: ${alumni.length} alumni, ${cohorts.length} cohorts, ${PC_MEMBERS.length} PCs`,
    counts: {
      alumni: alumni.length, cohorts: cohorts.length, pcs: PC_MEMBERS.length,
      withPhone, withEmail, withBatch, skipped, collisions,
    },
    source: path.basename(FILE),
    appliedAt: now,
    appliedByName: 'seedAlumBase.mjs',
  })
  console.log('  ✓ audit log')
  console.log('\nDone.')
  process.exit(0)
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1) })
