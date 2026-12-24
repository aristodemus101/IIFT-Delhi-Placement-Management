// Apply Summer (SIP) placement status for batch 2028 (IB + BA) onto EXISTING
// student docs.
//
// TWO SOURCES, same downstream logic:
//   --file  <x.xlsx>   the original workbook, read as separate IB / BA sheets
//   --json  <x.json>   rows exported from the COMBINED Google Sheet, as a
//                      raw array-of-arrays (header row FIRST, then data).
//                      Rows are routed to a cohort by their "Program" column,
//                      so one flat sheet covers both IB and BA.
//
// The COMBINED sheet is the live source of truth
// (Placement_Status_SIP_2026-2028), so --json is the current path.
//
// Matches live students by official email (primary) then roll+cohort (fallback).
// NEVER creates a student doc — unmatched rows are reported, not inserted.
// Writes only the four placement fields (_placed_summer, _placement_summer,
// and leaves _placed_final / _placement_final untouched). SIP bio columns are
// NEVER written onto the student doc (invariant #7).
//
// DRY-RUN BY DEFAULT. Nothing is written unless --commit is passed.
//
// Usage:
//   # Reuses the Firebase CLI login — no service-account key needed:
//   export GOOGLE_APPLICATION_CREDENTIALS=$(ls ~/.config/firebase/*application_default_credentials.json | head -1)
//
//   node --experimental-vm-modules scripts/importSip2028.mjs \
//     --json combined.json \
//     --project placement-mgmt-staging        # dry-run
//   ... same + --commit                        # actually write
//
// Resolve firebase-admin + xlsx from ../functions/node_modules and ./node_modules.

import { createRequire } from 'node:module'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const reqFunctions = createRequire(path.join(repoRoot, 'functions', 'package.json'))
const reqRoot = createRequire(path.join(repoRoot, 'package.json'))

const admin = reqFunctions('firebase-admin')
const XLSX = reqRoot('xlsx')

// ── args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
const getArg = (name, def = undefined) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const COMMIT = args.includes('--commit')
const JSON_FILE = getArg('json', '')
const FILE = getArg('file', JSON_FILE ? '' : 'Placement_Status_SIP_2026-2028 (1).xlsx')
if (!JSON_FILE && !FILE) { console.error('Pass --json <rows.json> or --file <book.xlsx>'); process.exit(1) }
const PROJECT = getArg('project', process.env.GCLOUD_PROJECT || '')
if (!PROJECT) { console.error('Missing --project (e.g. placement-mgmt-staging or placement-management-6133f)'); process.exit(1) }

// Map each worksheet to its cohort id. Batch 2028, Delhi campus.
const SHEET_COHORT = { IB: '28-Delhi-IB', BA: '28-Delhi-BA' }

// ── helpers (mirror src/lib/PendingChangesContext.jsx parseSipColumns) ──────
const clean = v => (v === undefined || v === null) ? '' : String(v).trim()

const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

// A DOP is a calendar date, not an instant, so it must never go through a
// timezone. `new Date("27 July 2026")` yields UTC midnight; reading that back
// with getDate() in IST gives the 27th, but with toISOString() gives the 26th.
// That one-day split is exactly how the existing 2028 records were written a
// day early. Parse the string directly instead and never construct a Date.
function excelDateToIsoDate(v) {
  if (v instanceof Date) {
    // Only reachable via xlsx cellDates:true, which builds UTC-midnight dates.
    const y = v.getUTCFullYear(), m = v.getUTCMonth() + 1, d = v.getUTCDate()
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  if (typeof v === 'number') {
    // Excel serial -> days since epoch, kept in UTC for the same reason.
    const ms = Math.round((v - 25569) * 86400 * 1000)
    const d = new Date(ms)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  }

  const s = clean(v)
  if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s

  // "25-June-2026" / "25 June 2026" / "25-Jun-26" — the COMBINED sheet's format.
  const m = /^(\d{1,2})[-/ ]+([A-Za-z]+)[-/ ]+(\d{2,4})$/.exec(s)
  if (m) {
    const day = Number(m[1])
    const mon = MONTH_NAMES[m[2].slice(0, 3).toLowerCase()]
    let year = Number(m[3])
    if (year < 100) year += 2000
    if (mon && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  // "25/06/2026" — day-first, matching how the sheet is written.
  const n = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s)
  if (n) {
    const day = Number(n[1]), mon = Number(n[2]), year = Number(n[3])
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  return ''
}

// Build a _placement_summer object from a sheet row keyed by header label.
function buildPlacement(row) {
  const g = (...keys) => { for (const k of keys) { const v = clean(row[k]); if (v) return v } return '' }
  let date = excelDateToIsoDate(row['DOP'])
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) date = new Date().toISOString().slice(0, 10)
  const iso = (() => {
    const t = new Date(`${date}T00:00:00`)
    return isNaN(t.getTime()) ? new Date().toISOString() : t.toISOString()
  })()
  return {
    date,
    company:  g('SIP Company'),
    role:     g('SIP Role'),
    // Sheet has both 'Sector' (populated) and 'SIP Company Domain'; app reads
    // sector from SIP Company Sector / SIP Company Domain. Prefer the cleaner
    // 'Sector' column here, falling back to the domain.
    sector:   g('Sector', 'SIP Company Sector', 'SIP Company Domain'),
    location: g('Location'),
    // 'SIP Stipend' holds the lakhs/month figure (1, 1.2). The rupee column is
    // the unlabeled-ish 'SIP Stipend In Lakhs'. Store the lakhs/month value, as
    // PlaceModal's package field expects (e.g. "1.2").
    package:  g('SIP Stipend', 'SIP Stipend \n In Lakhs', 'SIP Stipend In Lakhs'),
    ctcNotes: g('SIP Roles and Responsibilities', 'Remarks'),
    via:      g('Placed Via'),
    placedAtIso: iso,
  }
}

// Extract a placed-row list from one worksheet (header on row index 1).
function readSheet(wb, name) {
  const ws = wb.Sheets[name]
  if (!ws) throw new Error(`Sheet ${name} not found`)
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, cellDates: true })
  const header = rows[1].map(clean)
  const out = []
  for (let i = 2; i < rows.length; i++) {
    const arr = rows[i]
    const roll = clean(arr[0]); const nameV = clean(arr[1])
    if (!roll && !nameV) continue
    const obj = {}
    header.forEach((h, idx) => { if (h) obj[h] = arr[idx] })
    const status = clean(obj['SIP Status']).toLowerCase()
    out.push({
      roll,
      name: nameV,
      email: clean(obj['Official Mail ID']).toLowerCase(),
      status,
      placed: status === 'placed',
      placement: status === 'placed' ? buildPlacement(obj) : null,
    })
  }
  return out
}

// Read the COMBINED sheet: one flat table for both programmes, exported as a
// raw array-of-arrays with the HEADER ROW FIRST.
//
// Unlike the per-sheet workbook, rows here carry a "Program" column (IB / BA)
// and that is what decides the cohort. Returns { [cohortId]: rows[] } so the
// caller can treat it exactly like the per-sheet path.
function readCombined(values) {
  if (!Array.isArray(values) || values.length < 2) throw new Error('COMBINED json: expected [header, ...rows]')
  // Header labels carry stray newlines in the sheet ("SIP Stipend \n In Lakhs").
  const header = values[0].map(h => clean(h).replace(/\s+/g, ' '))
  const iProgram = header.findIndex(h => /^program$/i.test(h))
  if (iProgram < 0) throw new Error('COMBINED json: no "Program" column')

  const out = {}
  const unknownProgram = []
  for (let i = 1; i < values.length; i++) {
    const arr = values[i]
    if (!arr) continue
    const roll = clean(arr[0]); const nameV = clean(arr[1])
    if (!roll && !nameV) continue

    const obj = {}
    header.forEach((h, idx) => { if (h) obj[h] = arr[idx] })

    const programme = clean(obj['Program']).toUpperCase()
    const cohort = SHEET_COHORT[programme]
    if (!cohort) { unknownProgram.push(`${roll} ${nameV} (Program="${programme}")`); continue }

    const status = clean(obj['SIP Status']).toLowerCase()
    ;(out[cohort] ||= []).push({
      roll,
      name: nameV,
      email: clean(obj['Official Mail ID']).toLowerCase(),
      status,
      // Only "placed" is applied. "Pending" and "Signed Out" are left ALONE
      // rather than written as false: this script adds SIP results, it does
      // not un-place anyone, and a blank in a tracking sheet is not an
      // instruction to clear a record.
      placed: status === 'placed',
      placement: status === 'placed' ? buildPlacement(obj) : null,
    })
  }

  if (unknownProgram.length) {
    console.log(`\n   \u26a0 ${unknownProgram.length} row(s) skipped \u2014 unrecognised Program:`)
    unknownProgram.forEach(r => console.log(`      - ${r}`))
  }
  return out
}

// From a live student doc, pull official email + roll defensively.
// Known spellings of the official-email column across cohorts. The parenthesised
// variant is cohort-stamped ("(d27/ba27)"), so a new batch brings a new label —
// hence the regex fallback in docEmail() rather than relying on this list alone.
const EMAIL_FIELDS = [
  'official_email',
  'Official Email ID (d28/ba28)',
  'Official Email ID (d27/ba27)',
  'Official Institute Email ID',
  'Official Mail ID',
  'Official Email ID',
  'Official Email',
]
const ROLL_FIELDS = ['roll', 'Roll No.', 'Roll No', 'Roll']
function docEmail(d) {
  for (const f of EMAIL_FIELDS) { const v = clean(d[f]).toLowerCase(); if (v.includes('@')) return v }
  // last resort: any field value that looks like an iift email
  for (const k of Object.keys(d)) { const v = clean(d[k]).toLowerCase(); if (/@iift\.edu$/.test(v)) return v }
  return ''
}
function docRoll(d) {
  for (const f of ROLL_FIELDS) { const v = clean(d[f]); if (v) return v.toUpperCase() }
  return ''
}

// Shown whenever the Admin SDK has no usable credential. The Firebase CLI
// already writes an `authorized_user` ADC file when you `firebase login`, and
// the Admin SDK accepts it — so in most cases no service-account key needs to
// be created at all.
const CREDENTIAL_HELP = `This script writes to Firestore through the Admin SDK, which needs a credential.

Option 1 — reuse the Firebase CLI login you already have (no key to create):

  ls ~/.config/firebase/*application_default_credentials.json

  export GOOGLE_APPLICATION_CREDENTIALS=~/.config/firebase/<that-file>.json

Option 2 — standard gcloud application-default credentials:

  gcloud auth application-default login

Option 3 — a service-account key (Firebase Console -> Project Settings ->
Service accounts -> Generate new private key), then point the variable at the
downloaded file. Treat that file as a secret and keep it out of the repo.

Then re-run this command. It is DRY-RUN unless you pass --commit.`

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n=== SIP 2028 import ===`)
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}`)
  console.log(`source:  ${JSON_FILE ? `${JSON_FILE} (COMBINED sheet)` : FILE}\n`)

  // Resolve both sources to the same shape: { cohortId: rows[] }.
  let byCohort
  if (JSON_FILE) {
    const values = JSON.parse(readFileSync(path.resolve(repoRoot, JSON_FILE), 'utf8'))
    byCohort = readCombined(values)
  } else {
    const wb = XLSX.read(readFileSync(path.resolve(repoRoot, FILE)), { type: 'buffer', cellDates: true })
    byCohort = {}
    for (const [sheet, cohort] of Object.entries(SHEET_COHORT)) byCohort[cohort] = readSheet(wb, sheet)
  }

  // Check the credential BEFORE touching Firestore. Without this the failure
  // surfaces as a 20-line GoogleAuth stack trace, or — if someone pastes the
  // usage line verbatim — an ENOENT on the literal "/path/to/sa.json".
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
  if (credPath && !existsSync(credPath)) {
    console.error(`\nGOOGLE_APPLICATION_CREDENTIALS points at a file that does not exist:\n  ${credPath}\n`)
    if (/\/path\/to\//.test(credPath)) {
      console.error('That is the placeholder from this script\'s usage comment. Replace it with a real path.\n')
    }
    console.error(CREDENTIAL_HELP)
    process.exit(1)
  }
  if (!credPath) {
    console.error('\nNo GOOGLE_APPLICATION_CREDENTIALS set.\n')
    console.error(CREDENTIAL_HELP)
    process.exit(1)
  }

  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const fs = admin.firestore()

  let grandMatched = 0, grandUnmatched = 0, grandWrites = 0

  for (const [cohort, rows] of Object.entries(byCohort)) {
    const placedRows = rows.filter(r => r.placed)
    const skipped = rows.length - placedRows.length
    console.log(`\n── ${cohort} ──  (${rows.length} rows, ${placedRows.length} placed, ${skipped} not placed — left untouched)`)

    // Load live students for this cohort.
    const snap = await fs.collection('students').where('cohort', '==', cohort).get()
    const byEmail = new Map(), byRoll = new Map()
    snap.forEach(doc => {
      const d = doc.data()
      const e = docEmail(d); const rl = docRoll(d)
      if (e) byEmail.set(e, doc)
      if (rl) byRoll.set(`${rl}`, doc)
    })
    console.log(`   live students in cohort: ${snap.size}  (indexed ${byEmail.size} by email, ${byRoll.size} by roll)`)

    // Distinguish the two very different reasons nothing matches. Reporting
    // "227 unmatched" for an empty cohort reads like a data problem when it is
    // actually "these students are not in this project / under this id".
    if (snap.size === 0) {
      console.log(`   \u26a0 NO students carry cohort == "${cohort}" in ${PROJECT}.`)
      console.log(`     Nothing here can match. Either the batch has not been imported into`)
      console.log(`     this project yet, or it is stored under a different cohort id.`)
      console.log(`     Run: node --experimental-vm-modules scripts/inspectCohorts.mjs --project ${PROJECT}`)
    } else if (byEmail.size === 0) {
      console.log(`   \u26a0 ${snap.size} students found, but NONE expose an official email field.`)
      console.log(`     Matching is email-first; add the field name to EMAIL_FIELDS in this script.`)
    }

    const toWrite = []       // { doc, row }
    const unmatched = []
    for (const r of placedRows) {
      let doc = r.email && byEmail.get(r.email)
      let via = 'email'
      if (!doc && r.roll) { doc = byRoll.get(r.roll.toUpperCase()); via = 'roll' }
      if (!doc) { unmatched.push(r); continue }
      toWrite.push({ doc, row: r, via })
    }

    console.log(`   matched: ${toWrite.length}   unmatched: ${unmatched.length}`)
    if (unmatched.length) {
      console.log(`   ⚠ UNMATCHED placed rows (NOT applied):`)
      unmatched.forEach(r => console.log(`      - ${r.roll}  ${r.name}  <${r.email}>`))
    }

    // Preview first few matches.
    console.log(`   sample of changes:`)
    toWrite.slice(0, 5).forEach(({ doc, row, via }) => {
      const p = row.placement
      console.log(`      [${via}] ${row.roll} ${row.name} → ${p.company} | ${p.role} | ${p.sector} | ${p.package} | ${p.via} | ${p.date}`)
    })

    grandMatched += toWrite.length
    grandUnmatched += unmatched.length

    if (COMMIT && toWrite.length) {
      for (let i = 0; i < toWrite.length; i += 400) {
        const batch = fs.batch()
        toWrite.slice(i, i + 400).forEach(({ doc, row }) => {
          batch.update(doc.ref, {
            _placed_summer: true,
            _placement_summer: row.placement,
          })
        })
        await batch.commit()
        grandWrites += Math.min(400, toWrite.length - i)
      }
      // one audit-log entry per cohort
      await fs.collection('auditLog').add({
        type: 'sip_import_script',
        description: `Script: applied Summer (SIP) status to ${toWrite.length} students in ${cohort} from ${FILE}`,
        cohort,
        count: toWrite.length,
        unmatched: unmatched.map(r => `${r.roll} ${r.name} <${r.email}>`),
        source: FILE,
        appliedAt: admin.firestore.FieldValue.serverTimestamp(),
        appliedByName: 'importSip2028.mjs',
      })
      console.log(`   ✓ committed ${toWrite.length} updates + audit log`)
    }
  }

  console.log(`\n=== TOTAL ===`)
  console.log(`matched: ${grandMatched}   unmatched: ${grandUnmatched}   writes: ${COMMIT ? grandWrites : 0}`)
  if (!COMMIT) console.log(`(dry-run — re-run with --commit to apply)`)
  process.exit(0)
}

main().catch(e => { console.error('FAILED:', e); process.exit(1) })
