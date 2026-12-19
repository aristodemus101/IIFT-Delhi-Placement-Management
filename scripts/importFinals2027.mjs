// One-off: apply FINAL placement status for batch 2027 (IB + BA) from the
// "Placement_Status _ Finals_2025-2027..." workbook onto EXISTING student docs.
//
// Reads the COMBINED master sheet (the file's designated source of truth; the
// IB/BA tabs are read-only views of it). A student is "placed" when
// FTE Status == "Placed". Writes _placed_final + _placement_final only; leaves
// _placed_summer / _placement_summer and all bio columns untouched.
//
// Matches live students by official email (primary) then roll+cohort (fallback).
// NEVER creates a student doc — unmatched rows are reported, not inserted.
//
// DRY-RUN BY DEFAULT. Nothing is written unless --commit is passed.
//
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/firebase/<adc>.json" \
//   GOOGLE_CLOUD_PROJECT=placement-management-6133f \
//   node scripts/importFinals2027.mjs \
//     --file "Placement_Status _ Finals_2025-2027-Update-7-November 7_30 PM.xlsx" \
//     --project placement-management-6133f            # dry-run
//   ... same + --commit                                # actually write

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

// ── args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2)
const getArg = (name, def = undefined) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const COMMIT = args.includes('--commit')
const FILE = getArg('file', 'Placement_Status _ Finals_2025-2027-Update-7-November 7_30 PM.xlsx')
const PROJECT = getArg('project', process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '')
if (!PROJECT) { console.error('Missing --project'); process.exit(1) }

// Course value in the sheet → cohort id. Batch 2027, Delhi campus.
const COURSE_COHORT = { IB: '27-Delhi-IB', BA: '27-Delhi-BA' }

// Map the file's "Placed Via" to the app's VIA_OPTIONS_FINAL.
// (VIA_OPTIONS_FINAL: Summer PPO, Summer PPI, Finals Cycle, Case Competition,
//  Lateral / Direct, Other)
const VIA_MAP = {
  'summers ppo': 'Summer PPO',
  'summer ppo': 'Summer PPO',
  'summers ppi': 'Summer PPI',
  'summer ppi': 'Summer PPI',
  'case comp ppo': 'Case Competition',
  'case competition': 'Case Competition',
  'campus hiring': 'Finals Cycle',
  'finals cycle': 'Finals Cycle',
  'lateral': 'Lateral / Direct',
  'lateral / direct': 'Lateral / Direct',
}
const mapVia = v => {
  const k = clean(v).toLowerCase()
  if (!k || k === 'ytp') return ''
  return VIA_MAP[k] || 'Other'
}

// ── helpers ─────────────────────────────────────────────────────────────────
const clean = v => (v === undefined || v === null) ? '' : String(v).trim()

function excelDateToIsoDate(v) {
  let d
  if (v instanceof Date) d = v
  else if (typeof v === 'number') d = new Date(Math.round((v - 25569) * 86400 * 1000))
  else {
    const s = clean(v)
    if (!s) return ''
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    d = new Date(s)
  }
  if (!d || isNaN(d.getTime())) return ''
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// Build _placement_final from a COMBINED row keyed by header label.
function buildPlacement(row) {
  const g = (...keys) => { for (const k of keys) { const v = clean(row[k]); if (v) return v } return '' }
  let date = excelDateToIsoDate(row['DOP'])
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) date = new Date().toISOString().slice(0, 10)
  const iso = (() => { const t = new Date(`${date}T00:00:00`); return isNaN(t.getTime()) ? new Date().toISOString() : t.toISOString() })()

  // Preserve fixed-pay + remarks in ctcNotes (no first-class fixed-pay field).
  const fixed = g('Fixed Pay (₹ L)')
  const remarks = g('Remarks')
  const ctcNotes = [fixed ? `Fixed Pay: ₹${fixed} L` : '', remarks].filter(Boolean).join(' — ')

  return {
    date,
    company:  g('Company'),
    role:     g('Role / Designation'),
    sector:   g('Sector'),
    domain:   g('Domain'),
    location: '',
    package:  g('Total CTC (₹ L)'),   // final CTC in lakhs
    ctcNotes,
    via:      mapVia(g('Placed Via')),
    finalStatus: '',
    placedAtIso: iso,
  }
}

// Read the COMBINED sheet → placed rows. Header row is the one containing 'Roll No'.
function readCombined(wb) {
  const ws = wb.Sheets['COMBINED']
  if (!ws) throw new Error('COMBINED sheet not found')
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, cellDates: true })
  let hdrRow = rows.findIndex(r => r.map(clean).includes('Roll No'))
  if (hdrRow < 0) throw new Error('header row not found')
  const header = rows[hdrRow].map(clean)
  const col = {}; header.forEach((h, i) => { if (h && !(h in col)) col[h] = i })
  const out = []
  for (let i = hdrRow + 1; i < rows.length; i++) {
    const arr = rows[i]
    const roll = clean(arr[col['Roll No']]); const nameV = clean(arr[col['Full Name']])
    if (!roll && !nameV) continue
    const obj = {}; header.forEach((h, idx) => { if (h) obj[h] = arr[idx] })
    const status = clean(obj['FTE Status']).toLowerCase()
    const course = clean(obj['Course']).toUpperCase()
    out.push({
      roll,
      name: nameV,
      email: clean(obj['Official Mail ID']).toLowerCase(),
      course,
      cohort: COURSE_COHORT[course] || '',
      status,
      placed: status === 'placed',
      placement: status === 'placed' ? buildPlacement(obj) : null,
    })
  }
  return out
}

const EMAIL_FIELDS = ['official_email', 'Official Email ID (d27/ba27)', 'Official Institute Email ID', 'Official Mail ID']
const ROLL_FIELDS = ['roll', 'Roll No.', 'Roll No', 'Roll']
function docEmail(d) {
  for (const f of EMAIL_FIELDS) { const v = clean(d[f]).toLowerCase(); if (v.includes('@')) return v }
  for (const k of Object.keys(d)) { const v = clean(d[k]).toLowerCase(); if (/@iift\.edu$/.test(v)) return v }
  return ''
}
function docRoll(d) { for (const f of ROLL_FIELDS) { const v = clean(d[f]); if (v) return v.toUpperCase() } return '' }

// ── main ──────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n=== FINALS 2027 import ===`)
  console.log(`project: ${PROJECT}   mode: ${COMMIT ? 'COMMIT (writing)' : 'DRY-RUN (no writes)'}`)
  console.log(`file:    ${FILE}\n`)

  const wb = XLSX.read(readFileSync(path.resolve(repoRoot, FILE)), { type: 'buffer', cellDates: true })
  const all = readCombined(wb)
  const placedAll = all.filter(r => r.placed)
  console.log(`COMBINED: ${all.length} students, ${placedAll.length} placed (FTE=Placed)`)

  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
  const fs = admin.firestore()

  let grandMatched = 0, grandUnmatched = 0, grandWrites = 0

  for (const [course, cohort] of Object.entries(COURSE_COHORT)) {
    const placedRows = placedAll.filter(r => r.course === course)
    console.log(`\n── ${course} → ${cohort} ──  (${placedRows.length} placed)`)
    if (!placedRows.length) continue

    const snap = await fs.collection('students').where('cohort', '==', cohort).get()
    const byEmail = new Map(), byRoll = new Map()
    snap.forEach(doc => { const d = doc.data(); const e = docEmail(d); const rl = docRoll(d); if (e) byEmail.set(e, doc); if (rl) byRoll.set(rl, doc) })
    console.log(`   live students in cohort: ${snap.size}  (indexed ${byEmail.size} by email, ${byRoll.size} by roll)`)

    const toWrite = []; const unmatched = []
    for (const r of placedRows) {
      let doc = r.email && byEmail.get(r.email); let via = 'email'
      if (!doc && r.roll) { doc = byRoll.get(r.roll.toUpperCase()); via = 'roll' }
      if (!doc) { unmatched.push(r); continue }
      toWrite.push({ doc, row: r, via })
    }
    console.log(`   matched: ${toWrite.length}   unmatched: ${unmatched.length}`)
    if (unmatched.length) { console.log(`   ⚠ UNMATCHED placed rows (NOT applied):`); unmatched.forEach(r => console.log(`      - ${r.roll}  ${r.name}  <${r.email}>`)) }

    console.log(`   sample of changes:`)
    toWrite.slice(0, 6).forEach(({ doc, row, via }) => {
      const p = row.placement
      console.log(`      [${via}] ${row.roll} ${row.name} → ${p.company} | ${p.role} | ${p.sector} | CTC ${p.package || '—'} | ${p.via} | ${p.date}`)
    })

    // Show the Placed-Via mapping distribution so the operator can sanity-check it.
    const viaDist = {}; toWrite.forEach(({ row }) => { const v = row.placement.via || '(blank)'; viaDist[v] = (viaDist[v] || 0) + 1 })
    console.log(`   placed-via mapping:`, JSON.stringify(viaDist))

    grandMatched += toWrite.length; grandUnmatched += unmatched.length

    if (COMMIT && toWrite.length) {
      for (let i = 0; i < toWrite.length; i += 400) {
        const batch = fs.batch()
        toWrite.slice(i, i + 400).forEach(({ doc, row }) => {
          batch.update(doc.ref, { _placed_final: true, _placement_final: row.placement })
        })
        await batch.commit(); grandWrites += Math.min(400, toWrite.length - i)
      }
      await fs.collection('auditLog').add({
        type: 'finals_import_script',
        description: `Script: applied Final placement status to ${toWrite.length} students in ${cohort} from ${FILE}`,
        cohort, count: toWrite.length,
        unmatched: unmatched.map(r => `${r.roll} ${r.name} <${r.email}>`),
        source: FILE,
        appliedAt: admin.firestore.FieldValue.serverTimestamp(),
        appliedByName: 'importFinals2027.mjs',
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
