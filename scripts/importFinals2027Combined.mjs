// Apply FINAL placement status for batch 2027 (IB + BA) onto EXISTING student
// docs, from the COMBINED sheet of "Placement_Status _ Finals_2025-2027".
//
// MERGE SEMANTICS, NOT MIRROR. A blank cell in the sheet means "not recorded",
// never "erase what is stored". 72 of the 167 placed rows have no DOP (62 of
// them Summers PPO, which converts from the internship and so has no separate
// finals offer date), and 66 of those students already have a good date in
// Firestore. A mirroring import would wipe all 66 and break the placement
// timeline. Every field therefore falls back to the stored value when the
// sheet is blank.
//
// Matches live students by official email. NEVER creates a student doc.
// Touches ONLY _placed_final / _placement_final; the summer slot and all bio
// columns are left exactly as they are (invariant #7).
//
// A row whose FTE Status is not "Placed" is SKIPPED, never un-placed: this
// script records finals results, it does not revoke them.
//
// DRY-RUN BY DEFAULT. Nothing is written unless --commit is passed.
//
// Usage:
//   export GOOGLE_APPLICATION_CREDENTIALS=$(ls ~/.config/firebase/*application_default_credentials.json | head -1)
//   node --experimental-vm-modules scripts/importFinals2027Combined.mjs \
//     --json finals-combined-2027.json --project placement-management-6133f
//   ... same + --commit     # actually write

import { createRequire } from 'node:module'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const admin = createRequire(path.join(repoRoot, 'functions', 'package.json'))('firebase-admin')

const args = process.argv.slice(2)
const getArg = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d }
const COMMIT = args.includes('--commit')
const JSON_FILE = getArg('json', 'finals-combined-2027.json')
const PROJECT = getArg('project', '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

const COURSE_COHORT = { IB: '27-Delhi-IB', BA: '27-Delhi-BA' }
const clean = v => (v === undefined || v === null) ? '' : String(v).trim()

// Calendar-date parsing that never constructs a Date — see the SIP importer and
// src/__tests__/sipDate.test.js for why (UTC/local split shifted 190 records by
// a day).
const MONTHS = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 }
function isoDate(v) {
  const s = clean(v); if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = /^(\d{1,2})[-/ ]+([A-Za-z]+)[-/ ]+(\d{2,4})$/.exec(s)
  if (m) {
    const day = Number(m[1]); const mon = MONTHS[m[2].slice(0,3).toLowerCase()]
    let year = Number(m[3]); if (year < 100) year += 2000
    if (mon && day >= 1 && day <= 31) return `${year}-${String(mon).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  }
  const n = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s)
  if (n) {
    const day = Number(n[1]), mon = Number(n[2]), year = Number(n[3])
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) return `${year}-${String(mon).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  }
  return ''
}

const EMAIL_FIELDS = [
  'official_email', 'Official Email ID (d27/ba27)', 'Official Institute Email ID',
  'Official Mail ID', 'Official Email ID', 'Official Email',
]
function docEmail(d) {
  for (const f of EMAIL_FIELDS) { const v = clean(d[f]).toLowerCase(); if (v.includes('@')) return v }
  for (const k of Object.keys(d)) { const v = clean(d[k]).toLowerCase(); if (/@iift\.edu$/.test(v)) return v }
  return ''
}

async function main() {
  console.log(`\n=== Finals 2027 import (COMBINED) ===`)
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}`)
  console.log(`source:  ${JSON_FILE}\n`)

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
  if (!credPath || !existsSync(credPath)) {
    console.error('No usable GOOGLE_APPLICATION_CREDENTIALS. Try:\n  export GOOGLE_APPLICATION_CREDENTIALS=$(ls ~/.config/firebase/*application_default_credentials.json | head -1)\n')
    process.exit(1)
  }

  const rows = JSON.parse(readFileSync(path.resolve(repoRoot, JSON_FILE), 'utf8'))
  const H = Object.fromEntries(rows[0].map((h, i) => [clean(h), i]))
  const g = (r, name) => clean(r[H[name]])

  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const fs = admin.firestore()

  // Index live students by email across both 2027 cohorts.
  const live = new Map()
  for (const cohort of Object.values(COURSE_COHORT)) {
    const snap = await fs.collection('students').where('cohort', '==', cohort).get()
    snap.forEach(d => { const e = docEmail(d.data() || {}); if (e) live.set(e, d) })
    console.log(`   ${cohort}: ${snap.size} live students`)
  }
  if (live.size === 0) {
    console.log(`\n   No 2027 students in ${PROJECT}. Nothing can match.`)
    process.exit(1)
  }

  const toWrite = []
  const unmatched = []
  const skippedNotPlaced = []
  const keptFields = { date: 0, package: 0, role: 0, sector: 0, via: 0, ctcNotes: 0 }

  for (const r of rows.slice(1)) {
    const email = g(r, 'Official Mail ID').toLowerCase()
    const status = g(r, 'FTE Status').toLowerCase()
    const label = `${g(r, 'Roll No')} ${g(r, 'Full Name')} <${email}>`

    if (status !== 'placed') { skippedNotPlaced.push(label); continue }

    const doc = live.get(email)
    if (!doc) { unmatched.push(label); continue }

    const cur = (doc.data() || {})._placement_final || {}
    // MERGE: sheet value wins when present; otherwise keep what is stored.
    const keep = (sheetVal, curKey) => {
      const v = clean(sheetVal)
      if (v) return v
      const existing = clean(cur[curKey])
      if (existing && keptFields[curKey] !== undefined) keptFields[curKey]++
      return existing
    }

    const date = keep(isoDate(g(r, 'DOP')), 'date')
    const placement = {
      date,
      company:  keep(g(r, 'Company'), 'company'),
      role:     keep(g(r, 'Role / Designation'), 'role'),
      sector:   keep(g(r, 'Sector'), 'sector'),
      domain:   keep(g(r, 'Domain'), 'domain'),
      location: clean(cur.location),           // not in this sheet at all
      package:  keep(g(r, 'Total CTC (₹ L)') || g(r, 'Fixed Pay (₹ L)'), 'package'),
      ctcNotes: keep(g(r, 'Remarks'), 'ctcNotes'),
      via:      keep(g(r, 'Placed Via'), 'via'),
      finalStatus: clean(cur.finalStatus),
      // Keep the stored instant when the date is unchanged, so a re-run does
      // not churn the field; otherwise derive it the way the app does.
      placedAtIso: date && date !== clean(cur.date)
        ? new Date(`${date}T00:00:00`).toISOString()
        : (clean(cur.placedAtIso) || (date ? new Date(`${date}T00:00:00`).toISOString() : '')),
    }
    toWrite.push({ doc, placement, label, wasPlaced: (doc.data() || {})._placed_final === true })
  }

  const newly = toWrite.filter(t => !t.wasPlaced).length
  console.log(`\n   matched & placed : ${toWrite.length}`)
  console.log(`     newly placed   : ${newly}`)
  console.log(`     already placed : ${toWrite.length - newly}`)
  console.log(`   skipped (not placed): ${skippedNotPlaced.length}`)
  console.log(`   unmatched           : ${unmatched.length}`)
  unmatched.slice(0, 20).forEach(u => console.log(`      - ${u}`))

  console.log(`\n   fields PRESERVED because the sheet was blank:`)
  Object.entries(keptFields).forEach(([k, n]) => { if (n) console.log(`      ${k}: ${n}`) })

  console.log(`\n   sample:`)
  toWrite.slice(0, 5).forEach(t => {
    const p = t.placement
    console.log(`      ${t.label.padEnd(44)} ${p.company} | ${p.role || '-'} | ${p.package || '-'} | ${p.via} | ${p.date || '(no date)'}`)
  })

  if (!COMMIT) { console.log(`\n(dry-run — re-run with --commit to apply)\n`); process.exit(0) }

  let writes = 0
  for (let i = 0; i < toWrite.length; i += 400) {
    const batch = fs.batch()
    toWrite.slice(i, i + 400).forEach(({ doc, placement }) => {
      batch.update(doc.ref, { _placed_final: true, _placement_final: placement })
    })
    await batch.commit()
    writes += Math.min(400, toWrite.length - i)
  }
  await fs.collection('auditLog').add({
    type: 'finals_import_script',
    description: `Script: applied Finals status to ${writes} students (27-Delhi-IB + 27-Delhi-BA) from ${JSON_FILE}`,
    count: writes,
    newlyPlaced: newly,
    unmatched,
    source: JSON_FILE,
    appliedAt: admin.firestore.FieldValue.serverTimestamp(),
    appliedByName: 'importFinals2027Combined.mjs',
  })
  console.log(`\n   ✓ committed ${writes} updates + audit log\n`)
  process.exit(0)
}

main().catch(e => { console.error('FAILED:', e); process.exit(1) })
