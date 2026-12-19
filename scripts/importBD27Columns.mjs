// One-off: add the BD27 (batch 2027) extra bio columns onto EXISTING student
// docs for cohorts 27-Delhi-IB / 27-Delhi-BA, matched by official email.
//
// New columns written (stored under their exact header label, matching how the
// other bio columns are stored on the doc):
//   SIP Company Domain, SIP Project Details, Major, Minor,
//   CGPA (Till Trimester 3), LinkedIn Profile URL, Passport Size Photograph Link
//
// NEVER creates a doc — unmatched sheet rows are reported, not inserted.
// Only writes the 7 fields (merge update); leaves everything else untouched.
//
// DRY-RUN BY DEFAULT. The dry-run also prints a KEY-CONVENTION CHECK: for a few
// matched docs it shows whether existing bio fields (e.g. "UG College Name" /
// "Major") are already present under their header label, so we can confirm the
// storage convention before committing. Nothing is written unless --commit.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/firebase/<adc>.json" \
//   GOOGLE_CLOUD_PROJECT=placement-management-6133f \
//   node scripts/importBD27Columns.mjs \
//     --file "BD27-Update-7-November 7_30 PM.xlsx" \
//     --project placement-management-6133f            # dry-run
//   ... same + --commit                                # write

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

const args = process.argv.slice(2)
const getArg = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const COMMIT = args.includes('--commit')
const FILE = getArg('file', 'BD27-Update-7-November 7_30 PM.xlsx')
const PROJECT = getArg('project', process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

const COURSE_COHORT = { IB: '27-Delhi-IB', BA: '27-Delhi-BA' }

// The 7 new columns — written under these exact header labels.
const NEW_COLUMNS = [
  'SIP Company Domain',
  'SIP Project Details',
  'Major',
  'Minor',
  'CGPA (Till Trimester 3)',
  'LinkedIn Profile URL',
  'Passport Size Photograph Link',
]

const clean = v => (v === undefined || v === null) ? '' : String(v).trim()

// Read ReadOnly_Combined → one row per student with email + the new column values.
function readCombined(wb) {
  const ws = wb.Sheets['ReadOnly_Combined']
  if (!ws) throw new Error('ReadOnly_Combined sheet not found')
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, cellDates: true })
  const header = rows[0].map(clean)
  const col = {}; header.forEach((h, i) => { if (h && !(h in col)) col[h] = i })
  const emailIdx = col['Official Email ID (d27/ba27)']
  const courseIdx = col['Course']
  if (emailIdx == null) throw new Error('Official Email column not found')
  // Confirm every new column exists in the sheet.
  for (const c of NEW_COLUMNS) if (col[c] == null) throw new Error(`Sheet is missing column: ${c}`)

  const out = []
  for (let i = 1; i < rows.length; i++) {
    const arr = rows[i]
    const email = clean(arr[emailIdx]).toLowerCase()
    if (!email) continue
    const course = clean(arr[courseIdx]).toUpperCase()
    const values = {}
    for (const c of NEW_COLUMNS) {
      const v = clean(arr[col[c]])
      if (v) values[c] = v          // only write non-empty values
    }
    out.push({ email, course, cohort: COURSE_COHORT[course] || '', values })
  }
  return out
}

const EMAIL_FIELDS = ['official_email', 'Official Email ID (d27/ba27)', 'Official Institute Email ID', 'Official Mail ID']
function docEmail(d) {
  for (const f of EMAIL_FIELDS) { const v = clean(d[f]).toLowerCase(); if (v.includes('@')) return v }
  for (const k of Object.keys(d)) { const v = clean(d[k]).toLowerCase(); if (/@iift\.edu$/.test(v)) return v }
  return ''
}

async function main() {
  console.log(`\n=== BD27 extra-columns import (batch 2027) ===`)
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}`)
  console.log(`file:    ${FILE}`)
  console.log(`columns: ${NEW_COLUMNS.join(', ')}\n`)

  const wb = XLSX.read(readFileSync(path.resolve(repoRoot, FILE)), { type: 'buffer', cellDates: true })
  const all = readCombined(wb)
  console.log(`sheet rows with email: ${all.length}`)

  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const fs = admin.firestore()

  let grandMatched = 0, grandUnmatched = 0, grandWrites = 0
  let keyCheckPrinted = false

  for (const [course, cohort] of Object.entries(COURSE_COHORT)) {
    const rows = all.filter(r => r.course === course)
    console.log(`\n── ${course} → ${cohort} ──  (${rows.length} sheet rows)`)

    const snap = await fs.collection('students').where('cohort', '==', cohort).get()
    const byEmail = new Map()
    snap.forEach(doc => { const e = docEmail(doc.data()); if (e) byEmail.set(e, doc) })
    console.log(`   live students in cohort: ${snap.size}  (indexed ${byEmail.size} by email)`)

    const toWrite = []; const unmatched = []
    for (const r of rows) {
      const doc = byEmail.get(r.email)
      if (!doc) { unmatched.push(r); continue }
      toWrite.push({ doc, row: r })
    }
    console.log(`   matched: ${toWrite.length}   unmatched: ${unmatched.length}`)
    if (unmatched.length) { console.log(`   ⚠ UNMATCHED (NOT applied):`); unmatched.forEach(r => console.log(`      - <${r.email}>`)) }

    // KEY-CONVENTION CHECK — show how existing bio fields are keyed on live docs.
    if (!keyCheckPrinted && toWrite.length) {
      keyCheckPrinted = true
      const sampleDoc = toWrite[0].doc.data()
      const probes = ['UG College Name', 'ug_college', 'Major', 'major', 'Full Permanent Address', 'address', "Father's Name", 'father']
      console.log(`   KEY-CONVENTION CHECK (sample doc <${docEmail(sampleDoc)}>):`)
      probes.forEach(k => {
        const present = Object.prototype.hasOwnProperty.call(sampleDoc, k)
        if (present) console.log(`      has key "${k}" = ${JSON.stringify(String(sampleDoc[k]).slice(0, 40))}`)
      })
      // list all header-label-like keys (contain a space) to show the convention
      const labelKeys = Object.keys(sampleDoc).filter(k => /\s/.test(k)).slice(0, 6)
      console.log(`      header-label keys present (sample):`, JSON.stringify(labelKeys))
    }

    // sample of what would be written
    console.log(`   sample writes:`)
    toWrite.slice(0, 3).forEach(({ row }) => {
      const keys = Object.keys(row.values)
      console.log(`      <${row.email}> → ${keys.length} fields: ${keys.map(k => `${k}=${String(row.values[k]).slice(0, 20)}`).join(' | ')}`)
    })
    // how many rows actually have at least one non-empty new value
    const nonEmpty = toWrite.filter(({ row }) => Object.keys(row.values).length).length
    console.log(`   rows with ≥1 new value: ${nonEmpty} / ${toWrite.length}`)

    grandMatched += toWrite.length; grandUnmatched += unmatched.length

    if (COMMIT && toWrite.length) {
      let written = 0
      for (let i = 0; i < toWrite.length; i += 400) {
        const batch = fs.batch()
        toWrite.slice(i, i + 400).forEach(({ doc, row }) => {
          if (Object.keys(row.values).length) {
            batch.set(doc.ref, row.values, { merge: true })   // merge: only adds/updates these keys
            written++
          }
        })
        await batch.commit()
      }
      grandWrites += written

      // Append the new labels to the cohort's column-schema doc so the roster's
      // column-visibility picker lists them in order (config/columnSchema_<cohort>).
      const schemaRef = fs.doc(`config/columnSchema_${cohort}`)
      const schemaSnap = await schemaRef.get()
      const existing = schemaSnap.exists && Array.isArray(schemaSnap.data().headers) ? schemaSnap.data().headers : []
      const merged = [...existing]
      for (const c of NEW_COLUMNS) if (!merged.includes(c)) merged.push(c)
      if (merged.length !== existing.length) {
        await schemaRef.set({
          headers: merged,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          source: 'bd27_columns_script',
          batch: cohort,
        }, { merge: true })
        console.log(`   ✓ schema headers: ${existing.length} → ${merged.length}`)
      }

      await fs.collection('auditLog').add({
        type: 'bd27_columns_script',
        description: `Script: added BD27 columns (${NEW_COLUMNS.join(', ')}) to ${written} students in ${cohort} from ${FILE}`,
        cohort, count: written,
        columns: NEW_COLUMNS,
        unmatched: unmatched.map(r => r.email),
        source: FILE,
        appliedAt: admin.firestore.FieldValue.serverTimestamp(),
        appliedByName: 'importBD27Columns.mjs',
      })
      console.log(`   ✓ committed ${written} updates + audit log`)
    }
  }

  console.log(`\n=== TOTAL ===`)
  console.log(`matched: ${grandMatched}   unmatched: ${grandUnmatched}   writes: ${COMMIT ? grandWrites : 0}`)
  if (!COMMIT) console.log(`(dry-run — review the KEY-CONVENTION CHECK above, then re-run with --commit to apply)`)
  process.exit(0)
}

main().catch(e => { console.error('FAILED:', e); process.exit(1) })
